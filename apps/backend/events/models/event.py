"""日程事件模型模块。

日程按用户私有，用半开区间 ``[starts_at, ends_at)`` 表达占用时间：
事件的结束时刻本身不属于该事件，因此相邻事件首尾相接时不会重叠。
全天事件由客户端按用户本地日历日边界生成起止时刻，模型层只存时刻，
读取时统一按 ``USE_TZ=True`` 的约定以 UTC 存库、带偏移的 ISO 8601 呈现。
"""

from __future__ import annotations

from django.db import models

from core.models.base import OwnedModel, owner_field

# 受控色板：取自设计稿的语义色（主色蓝、辅助橙、成功绿、警告棕、错误红），
# ``info`` 与 ``primary`` 同值故不重复列出。后端为权威定义，
# 前端镜像同一组值，新增颜色必须两端同步。
EVENT_COLOR_CHOICES: tuple[str, ...] = (
    "#1867C0",
    "#C2410C",
    "#217A46",
    "#8A5A00",
    "#BA1A1A",
)

# 默认颜色：主色蓝。
DEFAULT_EVENT_COLOR = EVENT_COLOR_CHOICES[0]

# 模型 ``choices`` 需要「值 + 展示名」成对形式；色值本身即展示内容，
# 故展示名直接复用色值，避免展示文案与色板两处维护导致不一致。
EVENT_COLOR_OPTIONS: tuple[tuple[str, str], ...] = tuple(
    (value, value) for value in EVENT_COLOR_CHOICES
)

# 标题为空时 ``__str__`` 的兜底展示名。
EVENT_UNTITLED = "未命名日程"


class Event(OwnedModel):
    """用户私有的日程事件。

    ``all_day`` 只标记展示形态：无论是否全天，``starts_at``/``ends_at`` 都是
    带时区的具体时刻，范围查询与相交判断无需再按展示形态分支。
    """

    owner = owner_field(related_name="events")
    title = models.CharField(max_length=200, verbose_name="标题")
    description = models.TextField(blank=True, default="", verbose_name="描述")
    location = models.CharField(max_length=200, blank=True, default="", verbose_name="地点")
    starts_at = models.DateTimeField(verbose_name="开始时间")
    ends_at = models.DateTimeField(verbose_name="结束时间")
    all_day = models.BooleanField(default=False, verbose_name="是否全天")
    color = models.CharField(
        max_length=7,
        choices=EVENT_COLOR_OPTIONS,
        default=DEFAULT_EVENT_COLOR,
        verbose_name="颜色",
    )
    tags = models.ManyToManyField(
        "tags.Tag",
        blank=True,
        related_name="events",
        verbose_name="标签",
    )

    class Meta:
        """模型元信息：列表与范围查询固定按用户 + 开始时间过滤。"""

        # 显式命名数据库表：表名不再随 app label 变化而漂移（Django 推荐做法）。
        db_table = "events_event"
        verbose_name = "日程"
        verbose_name_plural = "日程"
        # 日历按用户拉取某段时间范围的事件，组合索引可让「某用户的日程」查询
        # 直接走索引；索引名上限 30 字符（Django 校验 E034），故用缩写控制长度。
        # PostgreSQL 的索引名在 schema 内全局唯一，模型搬到独立应用后必须换掉
        # 旧应用的 ``toolkit_event_`` 前缀，否则与历史索引重名导致迁移失败。
        indexes = (
            models.Index(
                fields=("owner", "starts_at"),
                name="events_event_owner_start_idx",
            ),
        )

    def __str__(self) -> str:
        """返回标题；标题为空时退化为兜底展示名，便于在 admin 与日志中辨认。"""
        return self.title or EVENT_UNTITLED
