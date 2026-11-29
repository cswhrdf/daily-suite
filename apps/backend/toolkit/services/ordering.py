"""排序位置分配与整体重排的服务模块。

便签整体重排与待办跨列移动共用同一套「校验入参 → 按 ``ordered_ids`` 顺序重写
``position`` → 一次 ``bulk_update`` 落库」骨架。两者的分组语义不同（便签按同一
用户的全部未归档记录、待办按「状态 + 父任务」），因此分组的查询集由调用点自行
构造，本模块只提供与分组无关的通用实现。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, NamedTuple, Protocol

from django.db.models import Max
from rest_framework import serializers

if TYPE_CHECKING:
    from collections.abc import Collection, Sequence

    from django.db.models import Manager, QuerySet

# 默认只需落库 ``position``；调用点若还改写了其它字段，显式传入完整字段列表。
POSITION_UPDATE_FIELDS: tuple[str, ...] = ("position",)


class Positioned(Protocol):
    """可参与手工排序的记录：具备主键与 ``position`` 字段。

    用协议而非具体模型做约束，便签与待办都能复用同一套重排实现。
    """

    pk: Any
    position: int


class OrderingMessages(NamedTuple):
    """整体重排校验失败时使用的三条中文错误文案。

    文案随实体不同（便签/待办），由调用点提供，保证既有接口的错误提示逐字不变。
    """

    duplicate: str
    foreign: str
    incomplete: str


def next_position(queryset: QuerySet[Any]) -> int:
    """返回在 ``queryset`` 描述的分组内追加一条记录时应使用的 ``position``。

    ``queryset`` 必须已按业务分组过滤好（便签是同一用户的全部未归档记录，待办是
    「同用户 + 同状态 + 同父任务」），本函数只做「当前最大值 + 1」，空集合从 0
    开始，不感知任何分组语义。
    """
    highest = queryset.aggregate(highest=Max("position"))["highest"]
    return 0 if highest is None else int(highest) + 1


def ensure_ordered_ids(
    ordered_ids: Sequence[int],
    owned_ids: Collection[int],
    messages: OrderingMessages,
    *,
    expected_ids: Collection[int] | None = None,
) -> None:
    """校验整体重排的 ``ordered_ids``，非法时抛出对应实体的中文错误。

    校验顺序固定为「重复 → 归属 → 完整」，让前端能按不同提示定位问题。

    未传 ``expected_ids`` 时以 ``owned_ids`` 为排序范围：先比对数量再比对集合，
    从而把「数量不足」与「混入他人记录」区分成两条提示。传 ``expected_ids`` 时
    它表示本次排序范围的完整主键集合（待办移动只排序目标「状态 + 父任务」分组），
    此时归属校验只要求每个 ID 属于 ``owned_ids``，集合比对对象换成 ``expected_ids``。
    """
    if len(set(ordered_ids)) != len(ordered_ids):
        raise serializers.ValidationError(messages.duplicate)
    if expected_ids is None:
        if len(ordered_ids) != len(owned_ids):
            raise serializers.ValidationError(messages.incomplete)
        if set(ordered_ids) != set(owned_ids):
            raise serializers.ValidationError(messages.foreign)
        return
    if any(identifier not in owned_ids for identifier in ordered_ids):
        raise serializers.ValidationError(messages.foreign)
    if set(ordered_ids) != set(expected_ids):
        raise serializers.ValidationError(messages.incomplete)


def apply_positions[ModelT: Positioned](
    objects: Collection[ModelT],
    ordered_ids: Sequence[int],
    *,
    manager: Manager[Any],
    update_fields: Sequence[str] = POSITION_UPDATE_FIELDS,
) -> list[ModelT]:
    """按 ``ordered_ids`` 的顺序重写各条记录的 ``position`` 并整组落库。

    ``objects`` 是本次排序范围内的全部记录（顺序任意），``ordered_ids`` 必须是
    它的全部主键，合法性由 :func:`ensure_ordered_ids` 先行校验。函数按下标重写
    ``position``，随后对待写入的记录做一次 ``bulk_update``，避免逐条 UPDATE；
    返回按 ``ordered_ids`` 排好的记录，供调用点直接序列化。
    """
    index = {obj.pk: obj for obj in objects}
    ordered = [index[identifier] for identifier in ordered_ids]
    for position, obj in enumerate(ordered):
        obj.position = position
    manager.bulk_update(list(objects), list(update_fields))
    return ordered
