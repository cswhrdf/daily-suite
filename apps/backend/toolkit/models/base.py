"""toolkit 模型共用的抽象基类模块。

四个业务实体（日程、便签、标签、待办）都归属单个用户，并且都记录创建时间与
更新时间；把这两组逐字相同的字段集中到抽象基类，避免各模型重复声明后逐渐漂移。
抽象基类不建表、不产生迁移，子类继承后的落库结构与原先逐字段声明完全一致。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.conf import settings
from django.db import models

if TYPE_CHECKING:
    from django.contrib.auth.models import User


def owner_field(*, related_name: str) -> models.ForeignKey[models.Model, User]:
    """构造「所属用户」外键，供各模型以各自的 ``related_name`` 复用同一份定义。

    参数只有反向名：四个实体的归属字段除反向名外逐字相同（级联删除、展示名
    都是「所属用户」），集中在这里声明可避免各模型单独书写后漂移。
    """
    return models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name=related_name,
        verbose_name="所属用户",
    )


class TimestampedModel(models.Model):
    """带创建时间与更新时间的抽象基类。

    ``auto_now_add`` 只在首次保存时写入，``auto_now`` 在每次保存时刷新，
    子类不要重复声明这两个字段。
    """

    created_at = models.DateTimeField(auto_now_add=True, verbose_name="创建时间")
    updated_at = models.DateTimeField(auto_now=True, verbose_name="更新时间")

    class Meta:
        """抽象基类不建表，子类各自定义 verbose_name 等元信息。"""

        abstract = True


class OwnedModel(TimestampedModel):
    """「归属单个用户 + 记录时间戳」的抽象基类。

    ``owner`` 字段不在这里直接声明：反向名因模型而异，统一成模板会让迁移状态
    与既有值不一致。各模型改用 :func:`owner_field` 传入自己的反向名，本基类
    负责时间戳与「归属用户」这一共同语义的文档约定。

    反向名不写 ``%(class)s`` 模板：Django 的迁移状态保存的是字段声明时的原始
    ``related_name``，用模板会与既有迁移里的具体反向名（``events`` 等）不一致，
    从而凭空产生一次 ``AlterField``。
    """

    class Meta:
        """抽象基类不建表；删除用户时其名下记录随之级联删除。"""

        abstract = True
