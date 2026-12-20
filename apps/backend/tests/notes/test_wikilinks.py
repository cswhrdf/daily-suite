"""Wiki 链接解析服务测试：标题/别名/锚点/跨用户、非法片段与文本提取。"""

from __future__ import annotations

import allure
import pytest

from notes.services.wikilinks import (
    WIKILINK_KIND_NOTE,
    WIKILINK_KIND_USER,
    ParsedWikilink,
    extract_wikilinks,
    format_wikilink_plain_text,
    parse_wikilink,
)

pytestmark = [
    allure.epic("笔记"),
    allure.feature("wiki 链接解析"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]


def test_parse_own_links_trims_and_splits_alias() -> None:
    assert parse_wikilink("标题") == ParsedWikilink(WIKILINK_KIND_NOTE, None, "标题", None, "标题")
    assert parse_wikilink("  标题  ") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", None, "标题"
    )
    assert parse_wikilink("标题|别名") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", None, "别名"
    )
    assert parse_wikilink(" 标题 | 别名 ") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", None, "别名"
    )
    assert parse_wikilink("a|b|c") == ParsedWikilink(WIKILINK_KIND_NOTE, None, "a|b", None, "c")
    assert parse_wikilink("标题|") == ParsedWikilink(WIKILINK_KIND_NOTE, None, "标题", None, "标题")
    assert parse_wikilink("标题|   ") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", None, "标题"
    )


def test_parse_anchors_supports_alias_and_hash_in_anchor() -> None:
    assert parse_wikilink("标题#小节") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", "小节", "标题"
    )
    assert parse_wikilink(" 标题 # 小节 | 别名 ") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", "小节", "别名"
    )
    assert parse_wikilink("标题#一级#二级") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", "一级#二级", "标题"
    )
    assert parse_wikilink("标题#小节#2") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", "小节#2", "标题"
    )
    assert parse_wikilink("标题#") == ParsedWikilink(WIKILINK_KIND_NOTE, None, "标题", None, "标题")
    assert parse_wikilink("标题#小节|别名#不带锚点") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", "小节", "别名#不带锚点"
    )


def test_parse_remote_links_supports_alias_slash_and_anchor() -> None:
    assert parse_wikilink("@alice/项目") == ParsedWikilink(
        WIKILINK_KIND_USER, "alice", "项目", None, "项目"
    )
    assert parse_wikilink(" @alice / 项目 | 显示 ") == ParsedWikilink(
        WIKILINK_KIND_USER, "alice", "项目", None, "显示"
    )
    assert parse_wikilink("@bob/目录/子页") == ParsedWikilink(
        WIKILINK_KIND_USER, "bob", "目录/子页", None, "目录/子页"
    )
    assert parse_wikilink("@bob/目录/子页|别名") == ParsedWikilink(
        WIKILINK_KIND_USER, "bob", "目录/子页", None, "别名"
    )
    assert parse_wikilink("@bob/项目#小节") == ParsedWikilink(
        WIKILINK_KIND_USER, "bob", "项目", "小节", "项目"
    )
    assert parse_wikilink("@bob/项目#小节|别名") == ParsedWikilink(
        WIKILINK_KIND_USER, "bob", "项目", "小节", "别名"
    )


def test_parse_falls_back_to_own_title_for_incomplete_remote_syntax() -> None:
    assert parse_wikilink("@alice") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "@alice", None, "@alice"
    )
    assert parse_wikilink("@/标题") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "@/标题", None, "@/标题"
    )
    assert parse_wikilink("@alice/") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "@alice/", None, "@alice/"
    )


@pytest.mark.parametrize("raw", ["", "   ", "|b", "#小节", "[a", "a]b", "a\nb"])
def test_parse_rejects_invalid_input(raw: str) -> None:
    assert parse_wikilink(raw) is None


def test_format_plain_text_covers_own_remote_anchor_and_invalid() -> None:
    assert format_wikilink_plain_text("标题") == "标题"
    assert format_wikilink_plain_text("标题|别名") == "标题 别名"
    assert format_wikilink_plain_text("标题|标题") == "标题"
    assert format_wikilink_plain_text("标题#小节") == "标题"
    assert format_wikilink_plain_text("标题#小节#2") == "标题"
    assert format_wikilink_plain_text("@alice/项目") == "alice 项目"
    assert format_wikilink_plain_text("@alice/项目|显示") == "alice 项目 显示"
    assert format_wikilink_plain_text("@alice/项目|项目") == "alice 项目"
    assert format_wikilink_plain_text("@alice/项目#小节|显示") == "alice 项目 显示"
    assert format_wikilink_plain_text("|坏") is None


def test_extract_wikilinks_scans_in_order_and_skips_invalid_fragments() -> None:
    links = extract_wikilinks("前 [[甲]] 与 [[@bob/乙|别名]] [[|坏]] [[丙#小节]] 后")
    assert links == [
        ParsedWikilink(WIKILINK_KIND_NOTE, None, "甲", None, "甲"),
        ParsedWikilink(WIKILINK_KIND_USER, "bob", "乙", None, "别名"),
        ParsedWikilink(WIKILINK_KIND_NOTE, None, "丙", "小节", "丙"),
    ]
    assert extract_wikilinks("") == []
    assert extract_wikilinks("没有链接") == []
    assert extract_wikilinks("[[未闭合") == []
    assert extract_wikilinks("[[甲]] [[乙") == [
        ParsedWikilink(WIKILINK_KIND_NOTE, None, "甲", None, "甲")
    ]
    assert extract_wikilinks("[[]] [[|b]] [[a]b]] [[甲]]") == [
        ParsedWikilink(WIKILINK_KIND_NOTE, None, "甲", None, "甲")
    ]


def test_parse_block_references_and_escaping() -> None:
    assert parse_wikilink("标题^blk") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", None, "标题", block_id="blk"
    )
    assert parse_wikilink("标题^blk|别名") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", None, "别名", block_id="blk"
    )
    assert parse_wikilink("标题^blk#小节|别名") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", "小节", "别名", block_id="blk"
    )
    assert parse_wikilink("@alice/标题^blk-1") == ParsedWikilink(
        WIKILINK_KIND_USER, "alice", "标题", None, "标题", block_id="blk-1"
    )
    assert parse_wikilink("标题#小节^块") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", "小节^块", "标题"
    )
    assert parse_wikilink("标题^含空格") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题^含空格", None, "标题^含空格"
    )
    assert parse_wikilink("^块") == ParsedWikilink(WIKILINK_KIND_NOTE, None, "^块", None, "^块")
    assert parse_wikilink("标题\\^字") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题^字", None, "标题^字"
    )
    assert parse_wikilink("前\\^中^blk") == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "前^中", None, "前^中", block_id="blk"
    )


def test_parse_and_extract_embed_links() -> None:
    assert parse_wikilink("标题", embed=True) == ParsedWikilink(
        WIKILINK_KIND_NOTE, None, "标题", None, "标题", embed=True
    )
    links = extract_wikilinks("嵌入 ![[目标]] 与 ![[@alice/公开|别名]] 及普通 [[本地]]")
    assert links == [
        ParsedWikilink(WIKILINK_KIND_NOTE, None, "目标", None, "目标", embed=True),
        ParsedWikilink(WIKILINK_KIND_USER, "alice", "公开", None, "别名", embed=True),
        ParsedWikilink(WIKILINK_KIND_NOTE, None, "本地", None, "本地"),
    ]


def test_format_plain_text_strips_block_id_and_embed_prefix() -> None:
    assert format_wikilink_plain_text("标题^blk") == "标题"
    assert format_wikilink_plain_text("标题^blk|别名") == "标题 别名"
    assert format_wikilink_plain_text("@alice/目录/标题^blk|别名") == "alice 目录/标题 别名"
