"""日程序列化器与带偏移时间的字段。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from rest_framework import serializers

from events.models.event import EVENT_COLOR_CHOICES, Event
from tags.serializers import TagRelatedFieldsMixin

if TYPE_CHECKING:
    from datetime import datetime


class OffsetDateTimeField(serializers.DateTimeField):
    """以带显式时区偏移的 ISO 8601 输出时间。

    DRF 默认把 UTC 的 ``+00:00`` 改写成 ``Z``；日历接口需要显式偏移，
    便于前端直接按偏移解析并与其他时区的时间比较，故在此覆盖输出实现。
    """

    def to_representation(self, value: datetime) -> str:
        """按当前时区输出带偏移的 ISO 8601 字符串。"""
        return self.enforce_timezone(value).isoformat()


class EventSerializer(TagRelatedFieldsMixin, serializers.ModelSerializer[Event]):
    """日程读写序列化器。

    结束时刻必须晚于开始时刻，违反时错误定位到 ``ends_at``。
    全天事件的日历日边界由客户端按用户本地时区生成，并提交带偏移的 ISO 8601 时刻；
    后端只原样保存时刻并校验起止先后，不按服务器时区二次规整，因此 ``all_day``
    仅标记展示形态，不影响起止时刻。``USE_TZ=True`` 下库中存 UTC 时刻，
    读回为带偏移的 ISO 8601 字符串。
    写操作接收 ``tag_ids`` 主键列表，读操作返回 ``tags`` 摘要数组。
    """

    # 显式声明时间字段：格式错误给出中文提示，必填性在 ``validate`` 里统一校验，
    # 以便部分更新只带一个时间字段时能沿用实例上的现值。
    starts_at = OffsetDateTimeField(
        required=False,
        error_messages={"invalid": "开始时间格式不正确，请使用 ISO 8601 格式。"},
    )
    ends_at = OffsetDateTimeField(
        required=False,
        error_messages={"invalid": "结束时间格式不正确，请使用 ISO 8601 格式。"},
    )
    # 颜色必须落在受控色板内；未传时沿用模型默认色，故声明为可选。
    color = serializers.ChoiceField(
        choices=EVENT_COLOR_CHOICES,
        required=False,
        error_messages={"invalid_choice": "颜色不在受控色板内，请选择允许的颜色值。"},
    )

    class Meta:
        """序列化器配置：暴露字段与只读约束。"""

        model = Event
        fields = (
            "id",
            "title",
            "description",
            "location",
            "starts_at",
            "ends_at",
            "all_day",
            "color",
            "tags",
            "tag_ids",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        """校验起止时间必填与先后顺序。

        部分更新只带一个字段时，未出现在请求里的字段沿用实例上的现值；
        全天事件的边界由客户端按用户本地时区生成，这里不再按服务器时区规整，
        只按原始入参校验先后顺序，避免改写客户端提交的时刻。
        """
        instance = self.instance
        starts_at: datetime | None = attrs.get("starts_at", getattr(instance, "starts_at", None))
        ends_at: datetime | None = attrs.get("ends_at", getattr(instance, "ends_at", None))
        if starts_at is None:
            msg = "请填写开始时间。"
            raise serializers.ValidationError({"starts_at": msg})
        if ends_at is None:
            msg = "请填写结束时间。"
            raise serializers.ValidationError({"ends_at": msg})
        if ends_at <= starts_at:
            msg = "结束时间必须晚于开始时间。"
            raise serializers.ValidationError({"ends_at": msg})
        return attrs
