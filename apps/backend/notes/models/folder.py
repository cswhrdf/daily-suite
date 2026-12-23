"""笔记文件夹模型模块。

文件夹支持任意层级（``parent`` 自引用），列表接口返回扁平结构、由前端组树。
删除策略与常规级联删除不同：删除一个文件夹时，它的直接子文件夹上移到祖父层级，
直接挂在该文件夹下的笔记移回根目录（子文件夹及其中笔记保持不动），笔记数据本身
不删除。该策略通过重写模型与查询集的 ``delete`` 实现，因此 ``Model.delete()`` 与
``QuerySet.delete()`` 两条入口行为一致。
"""

from __future__ import annotations

from django.db import models

from core.models.base import OwnedModel, owner_field
from notes.models.note import Note
from notes.models.style import NoteStyleBinding
from plugins.models.plugin import SCOPE_TYPE_FOLDER

# 名称留空时 ``__str__`` 的兜底展示名。
FOLDER_UNTITLED = "未命名文件夹"


class FolderQuerySet(models.QuerySet["Folder"]):
    """文件夹查询集：把「删除时上移子文件夹、笔记移回根目录」落实到批量删除。

    仅重写模型 ``delete()`` 无法拦截 ``Folder.objects.filter(...).delete()``，
    而查询集删除在视图与批量维护脚本中都会被用到；把策略放在查询集上即可让两条
    入口共用同一套规则。逐条读取被删文件夹后再交给父类执行真正的删除，父类收集器
    会处理已经预先置空的笔记外键，不会误删子文件夹。
    """

    def delete(self) -> tuple[int, dict[str, int]]:
        """删除查询集中的文件夹，并把子文件夹与笔记按契约迁移到上层。

        同批被删的多个文件夹中，若某文件夹的父级也在删除集合内，则继续沿父链
        向上找到第一个保留下来的祖先；整条父链都在删除集合内时子文件夹成为根级。
        父链若出现异常环（数据库被手工改坏），兜底按根级处理并终止遍历。
        """
        folders = list(self)
        if not folders:
            return super().delete()
        folder_map = {folder.pk: folder for folder in folders}
        deleted_ids = set(folder_map)
        for folder in folders:
            parent_id = _outer_parent_id(folder, folder_map, deleted_ids)
            self.model.objects.filter(parent_id=folder.pk).exclude(pk__in=deleted_ids).update(
                parent_id=parent_id
            )
        # 显式把笔记移回根目录：查询集删除不会走模型级的 SET_NULL 收集逻辑。
        Note.objects.filter(folder_id__in=deleted_ids).update(folder=None)
        # 被删文件夹自身的样式绑定随作用域消失一并清理，避免留下悬挂绑定。
        NoteStyleBinding.objects.filter(
            scope_type=SCOPE_TYPE_FOLDER,
            scope_id__in=deleted_ids,
        ).delete()
        return super().delete()


class FolderManager(models.Manager["Folder"]):
    """返回 :class:`FolderQuerySet` 的管理器，保证删除策略对 ORM 入口生效。"""

    def get_queryset(self) -> FolderQuerySet:
        """构造带删除策略的查询集。"""
        return FolderQuerySet(self.model, using=self._db)


def _outer_parent_id(
    folder: Folder,
    folder_map: dict[int, Folder],
    deleted_ids: set[int],
) -> int | None:
    """返回 ``folder`` 的直接子文件夹在本次删除后应挂到的父级主键。

    父级不在删除集合内时直接返回它；父级也在删除集合内时沿父链继续向上，
    直到找到保留下来的祖先或到达根级。环检测用于兜底数据库被改坏的情况。
    """
    parent_id = folder.parent_id
    seen: set[int] = set()
    while parent_id is not None and parent_id in deleted_ids:
        if parent_id in seen:
            return None
        seen.add(parent_id)
        parent_id = folder_map[parent_id].parent_id
    return parent_id


class Folder(OwnedModel):
    """用户私有的笔记文件夹。

    ``parent`` 用 ``SET_NULL`` 而不是 ``CASCADE``：删除策略由查询集统一处理，
    即便有漏网的子文件夹落到收集器手里，也只会被移回根级，不会连带删除整棵子树。
    ``position`` 表示同级内手工拖拽后的排序位置。
    """

    owner = owner_field(related_name="folders")
    parent = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="children",
        verbose_name="父文件夹",
    )
    name = models.CharField(max_length=200, verbose_name="名称")
    position = models.PositiveIntegerField(verbose_name="排序位置")
    is_public = models.BooleanField(default=False, verbose_name="公开")

    objects = FolderManager()

    class Meta:
        """模型元信息：同级列表固定按用户 + 父文件夹 + 位置过滤。"""

        # 显式命名数据库表：表名不再随 app label 变化而漂移（Django 推荐做法）。
        db_table = "notes_folder"
        verbose_name = "文件夹"
        verbose_name_plural = "文件夹"
        # 索引名上限 30 字符（Django 校验 E034），故 owner/par/pos 缩写。
        # PostgreSQL 索引名在同一 schema 内全局唯一，迁移图中新旧表共存时
        # 沿用旧名会冲突，故使用与新表前缀一致的名字。
        indexes = (
            models.Index(
                fields=("owner", "parent", "position"),
                name="notes_folder_own_par_pos_idx",
            ),
        )

    def __str__(self) -> str:
        """返回文件夹名称；名称留空时退化为兜底展示名。"""
        return self.name or FOLDER_UNTITLED

    def delete(
        self,
        using: str | None = None,
        keep_parents: bool = False,  # noqa: FBT001, FBT002 - 必须保持与父类签名一致
    ) -> tuple[int, dict[str, int]]:
        """按删除策略删除当前文件夹，等价于按主键走一次查询集删除。

        ``keep_parents`` 对非继承模型没有意义，保留参数只为保持与父类签名一致。
        """
        del using, keep_parents
        return Folder.objects.filter(pk=self.pk).delete()
