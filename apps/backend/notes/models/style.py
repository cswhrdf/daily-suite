"""笔记样式模板与作用域绑定模型模块。

样式模板（``NoteStyle``）是用户私有的可复用 CSS 片段，``css`` 原样落库，净化完全
交给前端预览层；绑定（``NoteStyleBinding``）把样式挂到全局、文件夹、笔记三级
作用域上，每个作用域允许绑定多份样式，同一作用域下同一份样式仅绑定一次。
全局作用域的 ``scope_id`` 恒为空，因此拆成两段条件唯一约束兼容 NULL 语义。
"""

from __future__ import annotations

from django.db import models
from django.db.models import Q

from core.models.base import OwnedModel, owner_field
from plugins.models.plugin import SCOPE_TYPE_CHOICES, SCOPE_TYPE_USER


class NoteStyle(OwnedModel):
    """用户私有的可复用样式模板。

    ``name`` 在同一用户下唯一；``css`` 为原始 CSS 文本，后端不校验也不清洗；
    ``Meta.ordering`` 使用「更新时间倒序 + 主键升序」，保证同一作用域绑定多份
    样式时解析顺序固定可复现。
    """

    owner = owner_field(related_name="note_styles")
    name = models.CharField(max_length=100, verbose_name="名称")
    css = models.TextField(blank=True, default="", verbose_name="CSS 样式")

    class Meta:
        """模型元信息：同一用户下名称唯一，列表按更新时间倒序稳定排序。"""

        # 显式命名数据库表：表名不再随 app label 变化而漂移（Django 推荐做法）。
        db_table = "notes_notestyle"
        verbose_name = "笔记样式模板"
        verbose_name_plural = "笔记样式模板"
        ordering = ("-updated_at", "id")
        constraints = (
            models.UniqueConstraint(
                fields=("owner", "name"),
                name="notes_notestyle_own_name_uniq",
            ),
        )

    def __str__(self) -> str:
        """返回样式名称，便于在 admin 与日志中辨认。"""
        return self.name


class NoteStyleBinding(OwnedModel):
    """样式模板在某作用域上的绑定记录。

    同一用户下「样式 + 作用域类型 + 作用域主键」唯一；用户级（全局）作用域的
    ``scope_id`` 恒为空，而 PostgreSQL 唯一约束默认把 NULL 视为互不相等，故拆
    成两段条件唯一约束：用户级只比对前三列，其余作用域再带上 ``scope_id``。
    同一作用域允许绑定多份不同样式，不做「全局唯一」之类的额外限制。
    """

    owner = owner_field(related_name="style_bindings")
    style = models.ForeignKey(
        "notes.NoteStyle",
        on_delete=models.CASCADE,
        related_name="bindings",
        verbose_name="样式模板",
    )
    scope_type = models.CharField(
        max_length=20,
        choices=SCOPE_TYPE_CHOICES,
        verbose_name="作用域类型",
    )
    scope_id = models.PositiveIntegerField(null=True, blank=True, verbose_name="作用域主键")

    class Meta:
        """模型元信息：按作用域两段条件唯一约束，并按作用域建立查询索引。"""

        # 显式命名数据库表：表名不再随 app label 变化而漂移（Django 推荐做法）。
        db_table = "notes_notestylebinding"
        verbose_name = "笔记样式绑定"
        verbose_name_plural = "笔记样式绑定"
        constraints = (
            models.UniqueConstraint(
                fields=("owner", "style", "scope_type"),
                condition=Q(scope_type=SCOPE_TYPE_USER),
                name="notes_style_bind_user_uniq",
            ),
            models.UniqueConstraint(
                fields=("owner", "style", "scope_type", "scope_id"),
                condition=~Q(scope_type=SCOPE_TYPE_USER),
                name="notes_style_bind_scope_uniq",
            ),
        )
        # 索引名上限 30 字符（Django 校验 E034），故用 sty/bind 缩写。
        indexes = (
            models.Index(
                fields=("owner", "scope_type", "scope_id"),
                name="notes_sty_bind_scope_idx",
            ),
        )

    def __str__(self) -> str:
        """返回「样式主键@作用域」形式，便于在 admin 与日志中辨认。"""
        return f"{self.style_id}@{self.scope_type}"
