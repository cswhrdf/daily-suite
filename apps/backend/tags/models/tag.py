"""全局标签模型模块。

标签归属于单个用户，同一用户内名称唯一，跨用户允许重名；
颜色取自受控色板，取值由后端统一定义。
"""

from __future__ import annotations

from django.db import models

from core.models.base import OwnedModel, owner_field

# 受控色板：后端为权威定义，前端镜像同一组值，新增颜色必须两端同步。
TAG_COLOR_CHOICES: tuple[str, ...] = (
    "#C2410C",
    "#1867C0",
    "#217A46",
    "#8A5A00",
    "#BA1A1A",
    "#5E35B1",
    "#00838F",
    "#546E7A",
)


class Tag(OwnedModel):
    """用户私有的全局标签。

    手写 ``__str__`` 以便在 admin、日志与调试输出中直接看到标签名称。
    """

    owner = owner_field(related_name="tags")
    name = models.CharField(max_length=50, verbose_name="名称")
    color = models.CharField(max_length=7, verbose_name="颜色")

    class Meta:
        """模型元信息：同一用户名下标签不重名，并为归属字段建索引。"""

        # 显式命名数据库表：表名不再随 app label 变化而漂移（Django 推荐做法）。
        db_table = "tags_tag"
        verbose_name = "标签"
        verbose_name_plural = "标签"
        # 名字唯一性按用户隔离：不同用户可以各自拥有同名标签。
        unique_together = (("owner", "name"),)
        # 索引名随表重命名同步为 tags_tag_owner_idx：PostgreSQL 的索引名在同一
        # schema 内全局唯一，沿用旧的 toolkit_tag_owner_idx 会与旧表索引冲突。
        indexes = (models.Index(fields=("owner",), name="tags_tag_owner_idx"),)

    def __str__(self) -> str:
        """返回标签名称。"""
        return self.name
