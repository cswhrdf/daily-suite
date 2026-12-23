"""样式模板就近覆盖解析与作用域绑定写入的服务模块。

解析按「笔记 → 最近祖先文件夹 → 用户全局」由近及远，整组取用命中的第一层绑定
样式（每层可有多个样式，按模板固定顺序叠加）；写入按作用域整组覆盖，笔记与
文件夹删除时统一清理对应作用域的绑定，避免留下悬挂记录。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction

from notes.models.style import NoteStyle, NoteStyleBinding
from plugins.models.plugin import SCOPE_TYPE_FOLDER, SCOPE_TYPE_NOTE, SCOPE_TYPE_USER

if TYPE_CHECKING:
    from collections.abc import Sequence

    from django.contrib.auth.models import User

    from notes.models.folder import Folder
    from notes.models.note import Note


def resolve_note_styles(user: User, note: Note) -> list[NoteStyle]:
    """返回 ``user`` 在 ``note`` 上生效的样式模板列表，可能为空。

    先取笔记自身绑定的样式；为空时沿父链从近到远找第一个有绑定的祖先文件夹，
    取该文件夹的整组样式；仍为空时取用户全局绑定；都没有则返回空列表。
    每一层的多个样式按模板固定顺序返回，父链环检测兜底异常数据。
    """
    styles = _scope_styles(user.pk, SCOPE_TYPE_NOTE, note.pk)
    if styles:
        return styles
    for folder in _folder_chain(note.folder):
        styles = _scope_styles(user.pk, SCOPE_TYPE_FOLDER, folder.pk)
        if styles:
            return styles
    return _scope_styles(user.pk, SCOPE_TYPE_USER, None)


def scope_style_ids(owner_id: int, scope_type: str, scope_id: int | None) -> list[int]:
    """返回某作用域当前绑定的样式主键列表，顺序与解析结果一致。"""
    return list(
        NoteStyle.objects.filter(
            owner_id=owner_id,
            bindings__owner_id=owner_id,
            bindings__scope_type=scope_type,
            bindings__scope_id=scope_id,
        ).values_list("pk", flat=True),
    )


def replace_scope_bindings(
    owner_id: int,
    scope_type: str,
    scope_id: int | None,
    style_ids: Sequence[int],
) -> None:
    """以 ``style_ids`` 完整快照覆盖某作用域的样式绑定。

    先删后建在事务内完成，调用方可在外层事务中继续包裹其它写入。
    """
    with transaction.atomic():
        NoteStyleBinding.objects.filter(
            owner_id=owner_id,
            scope_type=scope_type,
            scope_id=scope_id,
        ).delete()
        NoteStyleBinding.objects.bulk_create(
            [
                NoteStyleBinding(
                    owner_id=owner_id,
                    style_id=style_id,
                    scope_type=scope_type,
                    scope_id=scope_id,
                )
                for style_id in style_ids
            ],
        )


def clear_scope_bindings(scope_type: str, scope_ids: Sequence[int]) -> None:
    """删除指定作用域主键集合上的全部样式绑定。"""
    NoteStyleBinding.objects.filter(scope_type=scope_type, scope_id__in=list(scope_ids)).delete()


def inject_styles_into_markdown(content_md: str, styles: Sequence[NoteStyle]) -> str:
    """把解析出的样式 CSS 作为 ``<style>`` 块追加到 Markdown 源末尾。

    无样式或样式 CSS 全为空白时原样返回源文本；多份样式按解析顺序在同一个
    ``<style>`` 块内换行拼接，正文为空时只写入该样式块。
    """
    css = "\n".join(stripped for style in styles if (stripped := style.css.strip()))
    if not css:
        return content_md
    block = f"<style>\n{css}\n</style>"
    if not content_md:
        return block
    return f"{content_md}\n\n{block}"


def _scope_styles(owner_id: int, scope_type: str, scope_id: int | None) -> list[NoteStyle]:
    """读取某作用域绑定的样式模板，按模板固定顺序返回。"""
    style_ids = NoteStyleBinding.objects.filter(
        owner_id=owner_id,
        scope_type=scope_type,
        scope_id=scope_id,
    ).values_list("style_id", flat=True)
    return list(NoteStyle.objects.filter(owner_id=owner_id, pk__in=style_ids))


def _folder_chain(folder: Folder | None) -> list[Folder]:
    """返回从 ``folder`` 自身到根级的父链；父链异常成环时在重复节点处终止。"""
    chain: list[Folder] = []
    seen: set[int] = set()
    current: Folder | None = folder
    while current is not None:
        current_id = current.pk
        if current_id in seen:
            break
        seen.add(current_id)
        chain.append(current)
        current = current.parent
    return chain
