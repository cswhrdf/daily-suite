"""归属用户行锁定的共享服务模块。

排序位置分配需要按用户串行执行，锁住用户行是这条约束的通用实现；调用点只关心
「锁住当前用户」，不关心具体加锁语句，故集中到本模块供各业务应用复用。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from django.contrib.auth.models import User


def lock_owner_row(owner: User) -> None:
    """在事务内锁住当前用户行，串行化同一用户的排序位置分配。

    便签、待办、笔记与文件夹的 ``position`` 都由「当前最大值 + 1」算出，同一用户
    并发新建时两个请求可能读到同一个最大值而抢到相同位置；锁住用户行后位置分配
    按用户串行，不同用户之间互不阻塞。
    """
    type(owner).objects.select_for_update().get(pk=owner.pk)
