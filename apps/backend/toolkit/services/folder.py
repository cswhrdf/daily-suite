"""文件夹层级校验的服务模块。

文件夹的 ``parent`` 是自引用外键，序列化器在写入前必须拦住两类非法指向：把自己
设为上级，或把上级设成自己的任意后代（会在树中形成环）。校验收敛在这里，供笔记
模块的文件夹序列化器复用；函数直接抛出 DRF 的 ``ValidationError``，错误文案是
中文，能原样出现在接口响应里。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from rest_framework import serializers

if TYPE_CHECKING:
    from toolkit.models.folder import Folder

# 指向自身时的错误文案。
FOLDER_PARENT_SELF_MESSAGE = "文件夹不能作为自己的上级。"
# 指向上级后代时的错误文案。
FOLDER_PARENT_DESCENDANT_MESSAGE = "上级文件夹不能是当前文件夹的下级。"


def validate_folder_parent(parent: Folder | None, *, current: Folder | None = None) -> None:
    """校验把 ``current`` 的上级设为 ``parent`` 是否合法，非法时抛出中文错误。

    ``current`` 为空或尚未保存（``pk`` 为空）时不可能是任何文件夹的后代，直接
    放行；``parent`` 为空表示移到根级，同样放行。已保存的文件夹从新上级沿父链
    向上查找，途中遇到 ``current`` 说明 ``parent`` 位于当前文件夹的子树内。
    父链出现异常环时按合法处理并终止遍历，避免校验本身死循环。
    """
    if parent is None or current is None or current.pk is None:
        return
    if parent.pk == current.pk:
        raise serializers.ValidationError(FOLDER_PARENT_SELF_MESSAGE)

    seen = {parent.pk}
    ancestor = parent.parent
    while ancestor is not None:
        if ancestor.pk == current.pk:
            raise serializers.ValidationError(FOLDER_PARENT_DESCENDANT_MESSAGE)
        if ancestor.pk in seen:
            return
        seen.add(ancestor.pk)
        ancestor = ancestor.parent
