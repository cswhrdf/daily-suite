"""首页聚合视图模块。

首页需要「当天到期与逾期待办、当天日程、最近便签、当月月历标记」四块数据。
若前端逐个调用列表接口，至少要发四次请求，且四次结果来自不同时刻、无法保证一致；
本模块用一个只读端点一次返回全部聚合结果，服务端负责时区换算与月历标记，
前端只按字段渲染。所有查询都按当前用户过滤并预取标签，查询数不随数据量增长。
"""

from __future__ import annotations

import calendar
from datetime import datetime, time, timedelta
from typing import TYPE_CHECKING, Any, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings
from django.db.models import Q
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from events.models.event import Event
from events.serializers import EventSerializer
from stickynotes.models.sticky_note import StickyNote
from stickynotes.serializers import StickyNoteSerializer
from todos.models.todo import TODO_STATUS_DONE, Todo
from todos.serializers import TodoSerializer

if TYPE_CHECKING:
    from datetime import date

    from django.contrib.auth.models import User
    from rest_framework.request import Request

# 首页「最近便签」只取 5 条：卡片高度固定，更多的便签由便签页面承载，
# 取太多会让首页在便签密集时被单块内容挤占，失去「一屏概览」的作用。
RECENT_STICKY_NOTE_LIMIT = 5


def _month_days(target_date: date) -> list[date]:
    """返回 ``target_date`` 所在月份的全部日期，按自然日升序。

    月历天数按月从 ``calendar.monthrange`` 取，二月闰年等情形无需特判；
    返回值同时用于渲染月历与推导当月的时间区间边界。
    """
    first_day = target_date.replace(day=1)
    _, days_in_month = calendar.monthrange(target_date.year, target_date.month)
    return [first_day + timedelta(days=offset) for offset in range(days_in_month)]


def _days_with_events(
    events: list[Event],
    tz: ZoneInfo,
    month_first: date,
    month_last: date,
) -> set[date]:
    """算出月内哪些自然日与日程相交。

    日程用半开区间 ``[starts_at, ends_at)`` 表达占用时间，结束时刻本身不属于该日程；
    因此先减一微秒再取本地日期，避免「恰好结束于零点」的日程把次日也标成有日程。
    起止日期先夹到当月范围再逐日展开：既保证结果只落在月历内，
    也避免跨年长日程按天展开时产生大量无用日期。
    """
    days: set[date] = set()
    for event in events:
        start_day = max(event.starts_at.astimezone(tz).date(), month_first)
        end_moment = event.ends_at.astimezone(tz) - timedelta(microseconds=1)
        end_day = min(end_moment.date(), month_last)
        span = (end_day - start_day).days + 1
        days.update(start_day + timedelta(days=offset) for offset in range(span))
    return days


class DashboardQuerySerializer(serializers.Serializer[Any]):
    """首页聚合的查询参数。

    ``date`` 与 ``timezone`` 都可选：``timezone`` 缺省回退到服务器配置的 ``TIME_ZONE``，
    ``date`` 缺省则回退到「该时区内的当天」，因此跨时区用户在本地零点前后拿到的
    「今天」与其日历一致。时区名用 IANA 名称，非法名称返回中文字段错误。
    """

    date = serializers.DateField(
        required=False,
        help_text="统计基准日期，格式 YYYY-MM-DD，缺省为时区内的当天。",
        error_messages={"invalid": "日期格式不正确，请使用 YYYY-MM-DD 格式。"},
    )
    timezone = serializers.CharField(
        required=False,
        max_length=64,
        help_text="IANA 时区名（如 Asia/Shanghai），缺省为服务器配置的时区。",
        error_messages={
            "blank": "时区名不能为空。",
            "max_length": "时区名最多 64 个字符。",
        },
    )

    def validate_timezone(self, value: str) -> ZoneInfo:
        """把时区名校验并转成 ``ZoneInfo``，非法名称返回中文字段错误。

        时区库缺库（tzdata 未安装）与名称非法在 ``zoneinfo`` 里分别表现为
        ``ZoneInfoNotFoundError`` 与 ``ValueError``，两者都按「无法识别」处理，
        让客户端拿到统一的 400 而不是 500。
        """
        try:
            return ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            msg = "时区名无法识别，请使用 IANA 时区名，如 Asia/Shanghai。"
            raise serializers.ValidationError(msg) from exc

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        """补齐缺省参数：先定下时区，再按时区内的当天回退日期。"""
        tz: ZoneInfo = attrs.get("timezone") or ZoneInfo(settings.TIME_ZONE)
        attrs["timezone"] = tz
        attrs["date"] = attrs.get("date") or datetime.now(tz).date()
        return attrs


class MiniCalendarDaySerializer(serializers.Serializer[Any]):
    """月历中单日的标记：是否有日程、未完成待办与已完成待办。"""

    date = serializers.DateField(help_text="该天的日期，格式 YYYY-MM-DD。")
    has_events = serializers.BooleanField(help_text="该天是否与任一日程相交。")
    has_due_todos = serializers.BooleanField(help_text="该天是否有未完成待办到期。")
    has_completed_todos = serializers.BooleanField(
        help_text="该天是否有已完成待办到期或完成于该天。",
    )


class DashboardSerializer(serializers.Serializer[Any]):
    """首页聚合响应。

    ``today_todos`` 是「当天到期」与「未完成且已逾期」的并集，按截止时间升序，
    逾期项排在前面；``today_events`` 与 ``mini_calendar`` 的判定同样按时区的自然日
    边界计算，因此客户端不必再做一次时区换算。
    """

    date = serializers.DateField(help_text="本次统计实际使用的基准日期。")
    today_todos = TodoSerializer(many=True)
    today_events = EventSerializer(many=True)
    recent_sticky_notes = StickyNoteSerializer(many=True)
    mini_calendar = MiniCalendarDaySerializer(many=True)


class DashboardView(APIView):
    """首页聚合数据的只读端点。

    认证与权限沿用全局 ``IsAuthenticated``，本视图不覆盖认证类；
    所有子查询都限定在当前登录用户名下，`prefetch_related("tags")` 让每个
    列表的标签摘要只多一次查询，避免按条触发 N+1。
    """

    @extend_schema(
        tags=["dashboard"],
        summary="首页聚合数据",
        parameters=[DashboardQuerySerializer],
        responses=OpenApiResponse(response=DashboardSerializer, description="首页聚合数据"),
    )
    def get(self, request: Request) -> Response:
        """返回基准日期的首页聚合数据。

        时间区间统一用「时区内的半开区间」表达：
        当天为 ``[当天 00:00, 次日 00:00)``，当月为 ``[当月 1 日 00:00, 次月 1 日 00:00)``，
        相邻两天、相邻两月的边界值因此不会重复命中。
        """
        query = DashboardQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        target_date: date = query.validated_data["date"]
        tz: ZoneInfo = query.validated_data["timezone"]
        owner = cast("User", request.user)

        day_start = datetime.combine(target_date, time.min, tzinfo=tz)
        day_end = datetime.combine(target_date + timedelta(days=1), time.min, tzinfo=tz)
        month_days = _month_days(target_date)
        month_start = datetime.combine(month_days[0], time.min, tzinfo=tz)
        month_end = datetime.combine(month_days[-1] + timedelta(days=1), time.min, tzinfo=tz)

        # 当天到期与逾期未完成共用一次查询：区间条件天然互斥，顺序由 due_at 决定，
        # 逾期项（早于当天零点且未完成）自然排在当天到期项之前。
        today_todos = list(
            Todo.objects.filter(owner=owner)
            .filter(
                Q(due_at__gte=day_start, due_at__lt=day_end)
                | (Q(due_at__lt=day_start) & ~Q(status=TODO_STATUS_DONE)),
            )
            .prefetch_related("tags")
            .order_by("due_at", "pk")
        )
        # 相交判定固定为 ``starts_at < 次日零点 AND ends_at > 当天零点``，
        # 跨零点的日程因此在两天都会出现。
        today_events = list(
            Event.objects.filter(owner=owner, starts_at__lt=day_end, ends_at__gt=day_start)
            .prefetch_related("tags")
            .order_by("starts_at", "pk")
        )
        recent_sticky_notes = list(
            StickyNote.objects.filter(owner=owner, is_archived=False)
            .prefetch_related("tags")
            .order_by("-updated_at", "-pk")[:RECENT_STICKY_NOTE_LIMIT],
        )

        # 月历需要覆盖「与当月相交的全部日程」，而当天日程已由上面的查询覆盖，
        # 故这里只关心月历标记，不再取标签等展示字段。
        month_events = list(
            Event.objects.filter(
                owner=owner, starts_at__lt=month_end, ends_at__gt=month_start
            ).order_by("starts_at", "pk"),
        )
        event_days = _days_with_events(month_events, tz, month_days[0], month_days[-1])
        # 月历标记与日历视图一致：已完成待办同样留标记。一次查询同时取「当月到期」
        # 与「当月完成」两类待办，避免多一次查询；到期记录按状态分入未完成或已完成
        # 两组，完成时刻落在当月的记录再补进已完成组。重复任务完成后整段时间段会滚动
        # 到下一次实例，只有完成时刻能在完成当日留下标记，因此两种来源缺一不可。
        month_todos = (
            Todo.objects.filter(owner=owner)
            .filter(
                Q(due_at__gte=month_start, due_at__lt=month_end)
                | Q(completed_at__gte=month_start, completed_at__lt=month_end),
            )
            .values_list("due_at", "status", "completed_at")
        )
        # 查询已用 ``due_at``/``completed_at`` 的范围条件过滤，循环内的区间判断只用于
        # 区分「到期命中」与「完成命中」，两组日期集合都按时区内的自然日归档。
        due_days: set[date] = set()
        completed_days: set[date] = set()
        for due_at, status, completed_at in month_todos:
            if due_at is not None and month_start <= due_at < month_end:
                due_day = due_at.astimezone(tz).date()
                if status == TODO_STATUS_DONE:
                    completed_days.add(due_day)
                else:
                    due_days.add(due_day)
            if completed_at is not None and month_start <= completed_at < month_end:
                completed_days.add(completed_at.astimezone(tz).date())

        payload = {
            "date": target_date,
            "today_todos": today_todos,
            "today_events": today_events,
            "recent_sticky_notes": recent_sticky_notes,
            "mini_calendar": [
                {
                    "date": day,
                    "has_events": day in event_days,
                    "has_due_todos": day in due_days,
                    "has_completed_todos": day in completed_days,
                }
                for day in month_days
            ],
        }
        return Response(DashboardSerializer(payload).data)
