"""笔记与文件夹公开可见性的判定服务。

公开采用递归语义：某笔记对其他用户可见，当且仅当该笔记自身 ``is_public``
为真，或其所属文件夹、以及该文件夹的任意祖先文件夹 ``is_public`` 为真。
判定在每次读取时实时进行、不落任何快照，因此取消公开、移动笔记或删除文件夹
都会立刻生效；父链出现异常环时按未公开处理并终止遍历，避免死循环。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db.models import Q

from notes.models.folder import Folder
from notes.models.note import Note

if TYPE_CHECKING:
    from collections.abc import Iterable

    from django.contrib.auth.models import User
    from django.db.models import QuerySet


def _folder_is_public(folder: Folder, folder_map: dict[int, Folder]) -> bool:
    """按预加载的文件夹映射判定 ``folder`` 或其祖先是否公开。

    ``folder_map`` 按主键索引全部文件夹，避免逐层触发数据库查询；
    父链出现异常环时返回 ``False``，防止判定死循环。
    """
    seen: set[int] = set()
    current: Folder | None = folder
    while current is not None:
        if current.pk in seen:
            return False
        seen.add(current.pk)
        if current.is_public:
            return True
        parent_id = current.parent_id
        current = folder_map.get(parent_id) if parent_id is not None else None
    return False


def is_folder_public(folder: Folder) -> bool:
    """判定文件夹对他人是否公开：自身或任意祖先 ``is_public`` 为真。

    沿 ``parent`` 链逐级上溯；父链出现异常环时按未公开处理。
    """
    seen: set[int] = set()
    current: Folder | None = folder
    while current is not None:
        if current.pk in seen:
            return False
        seen.add(current.pk)
        if current.is_public:
            return True
        current = current.parent
    return False


def is_note_public(note: Note) -> bool:
    """判定单篇笔记对他人是否公开。

    笔记自身公开即公开；否则回落到所属文件夹的递归公开判定，根目录笔记
    没有文件夹，直接视为未公开。
    """
    if note.is_public:
        return True
    if note.folder is None:
        return False
    return is_folder_public(note.folder)


def public_note_queryset() -> QuerySet[Note]:
    """返回全部满足公开条件的笔记查询集（含笔记自身或所属文件夹链公开）。

    不按用户过滤，供共享详情与复制动作按需再叠加归属或可见性条件。
    """
    folders = list(Folder.objects.all())
    folder_map = {folder.pk: folder for folder in folders}
    public_folder_ids = [folder.pk for folder in folders if _folder_is_public(folder, folder_map)]
    return Note.objects.filter(Q(is_public=True) | Q(folder_id__in=public_folder_ids)).order_by(
        "pk"
    )


def visible_shared_queryset(user: User) -> QuerySet[Note]:
    """返回「非 ``user`` 所有且对 ``user`` 可见」的公开笔记查询集。

    查询集按主键升序返回，供共享标题索引接口稳定排序；``user`` 自己的笔记
    即使公开也不会出现在共享索引中，自己的标题由前端 `titleIndex` 提供。
    """
    return public_note_queryset().exclude(owner=user)


def visible_note_ids_for(user: User) -> list[int]:
    """返回对 ``user`` 可见的全部公开笔记主键列表（不含自己的笔记）。"""
    return list(visible_shared_queryset(user).values_list("pk", flat=True))


def _public_path_for_folder(folder: Folder, folder_map: dict[int, Folder]) -> list[str] | None:
    """返回从根到 ``folder`` 的公开文件夹名称路径，链上无公开文件夹时返回 ``None``。

    路径包含中间层级的名称，只要文件夹自身或任意祖先 ``is_public`` 为真即可
    对外暴露；父链出现异常环时按不可公开处理，避免无限循环。
    """
    names: list[str] = []
    seen: set[int] = set()
    current: Folder | None = folder
    public = False
    while current is not None:
        if current.pk in seen:
            return None
        seen.add(current.pk)
        names.append(current.name)
        if current.is_public:
            public = True
        parent_id = current.parent_id
        current = folder_map.get(parent_id) if parent_id is not None else None
    if not public:
        return None
    names.reverse()
    return names


def public_folder_paths(notes: Iterable[Note]) -> dict[int, list[str] | None]:
    """计算每篇笔记的公开文件夹路径映射。

    根目录笔记映射为空列表；所属文件夹或任意祖先公开时，返回从根到所属文件夹
    的名称数组；所属文件夹链没有公开文件夹、文件夹缺失或出现异常环时返回
    ``None``，避免向其他用户泄露私有文件夹名。
    """
    note_rows = list(notes)
    owner_ids = {note.owner_id for note in note_rows}
    folders_by_owner: dict[int, dict[int, Folder]] = {}
    if owner_ids:
        for folder in Folder.objects.filter(owner_id__in=owner_ids):
            folders_by_owner.setdefault(folder.owner_id, {})[folder.pk] = folder
    paths: dict[int, list[str] | None] = {}
    for note in note_rows:
        if note.folder_id is None:
            paths[note.pk] = []
            continue
        folder_map = folders_by_owner.get(note.owner_id, {})
        current_folder = folder_map.get(note.folder_id)
        paths[note.pk] = (
            None if current_folder is None else _public_path_for_folder(current_folder, folder_map)
        )
    return paths
