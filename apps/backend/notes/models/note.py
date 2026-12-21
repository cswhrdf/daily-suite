"""笔记模型模块。

笔记以 Markdown 源为唯一事实来源：``content_md`` 保存用户编辑的原文，
``content_text`` 是由服务端在保存时从原文提取的纯文本，仅供列表关键字搜索使用，
客户端传入一律忽略。笔记可归属到某个文件夹，文件夹被删除时笔记回到根目录而不是
被级联删除。
"""

from __future__ import annotations

from django.db import models

from core.models.base import OwnedModel, owner_field

# 标题为空时 ``__str__`` 的兜底展示名。
NOTE_UNTITLED = "未命名笔记"


class Note(OwnedModel):
    """用户私有的 Markdown 笔记。

    ``folder`` 可空，为空表示笔记位于根目录；删除文件夹时由数据库的
    ``SET_NULL`` 把笔记移回根目录，笔记内容不随文件夹一起删除。
    ``position`` 表示「同一用户 + 同一文件夹」组内手工拖拽后的排序位置，
    新建时追加到目标文件夹末尾，移动时由接口按 ``ordered_ids`` 整体重排。
    ``version`` 是供乐观锁判定的版本号，新建为 0，仅在携带 ``expected_version``
    的局部更新成功后递增。
    """

    owner = owner_field(related_name="notes")
    folder = models.ForeignKey(
        "notes.Folder",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="notes",
        verbose_name="所属文件夹",
    )
    title = models.CharField(max_length=200, verbose_name="标题")
    content_md = models.TextField(blank=True, verbose_name="Markdown 源")
    content_text = models.TextField(blank=True, default="", verbose_name="纯文本")
    position = models.PositiveIntegerField(verbose_name="排序位置")
    is_public = models.BooleanField(default=False, verbose_name="公开")
    version = models.PositiveIntegerField(default=0, verbose_name="版本号")

    class Meta:
        """模型元信息：列表按手工位置升序，并按用户 + 文件夹 + 位置聚合查询。"""

        # 显式命名数据库表：表名不再随 app label 变化而漂移（Django 推荐做法）。
        db_table = "notes_note"
        verbose_name = "笔记"
        verbose_name_plural = "笔记"
        ordering = ("position",)
        # 索引名上限 30 字符（Django 校验 E034），故 owner/fol/pos 缩写。
        # PostgreSQL 索引名在同一 schema 内全局唯一，迁移图中新旧表共存时
        # 沿用旧名会冲突，故使用与新表前缀一致的名字。
        indexes = (
            models.Index(
                fields=("owner", "folder", "position"),
                name="notes_note_own_fol_pos_idx",
            ),
        )

    def __str__(self) -> str:
        """返回标题；标题为空时退化为兜底展示名，便于在 admin 与日志中辨认。"""
        return self.title or NOTE_UNTITLED
