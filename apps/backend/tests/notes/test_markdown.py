"""Markdown 索引提取与 HTML 清洗测试。"""

from __future__ import annotations

import allure
import pytest

from notes.services.markdown import extract_plain_text, sanitize_html

pytestmark = [
    allure.epic("笔记"),
    allure.feature("Markdown 管线"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]

MIXED_SOURCE = """# 标题

段落 **粗体**、`行内代码` 与公式 $a+b$，还有链接 [站点](https://example.com)。

$$
x^2 + y^2
$$

```python
print(1)
```

    缩进代码块

![图注](https://example.com/a.png)
"""


def test_extract_plain_text_keeps_text_code_and_math() -> None:
    text = extract_plain_text(MIXED_SOURCE)

    assert "标题" in text
    assert "粗体" in text
    assert "行内代码" in text
    # 行内公式源码进入索引。
    assert "a+b" in text
    # 独立公式块源码进入索引。
    assert "x^2 + y^2" in text
    # 围栏代码块与缩进代码块正文进入索引。
    assert "print(1)" in text
    assert "缩进代码块" in text
    # 图片替代文本进入索引。
    assert "图注" in text
    # Markdown 结构标记与链接地址不进入索引。
    assert "**" not in text
    assert "https://example.com" not in text
    assert "```" not in text


def test_extract_plain_text_skips_empty_blocks() -> None:
    text = extract_plain_text("```\n```\n\n![](https://example.com/a.png)\n")

    assert text == ""


def test_extract_plain_text_keeps_markdown_after_single_line_html_block() -> None:
    # markdown-it 把整行识别为 html_block，尾部 ``# 正常`` 不能随标签一起丢失。
    text = extract_plain_text('<div onclick="x">内容</div># 正常')

    assert "内容" in text
    assert "正常" in text
    assert "onclick" not in text
    assert "<div>" not in text


def test_extract_plain_text_drops_dangerous_html_inside_block() -> None:
    text = extract_plain_text("<div>含 <b>强调</b> 与 <script>bad()</script></div>")

    assert "含" in text
    assert "强调" in text
    assert "与" in text
    assert "bad()" not in text
    assert "<script>" not in text


def test_extract_plain_text_keeps_text_around_inline_html() -> None:
    # dollarmath 把 $x=1$ 解析为 math_inline，索引里保留公式源码（不含定界符）。
    text = extract_plain_text('前文 <span class="katex">$x=1$</span> 后文')

    assert "前文" in text
    assert "后文" in text
    assert "x=1" in text


def test_extract_plain_text_decodes_entities_and_separates_br() -> None:
    text = extract_plain_text("<div>甲 &amp; 乙<br>丙</div>")

    assert "甲 & 乙" in text
    assert "丙" in text


def test_extract_plain_text_ignores_html_only_fragment() -> None:
    # 仅剩被丢弃的脚本时，html_block 清洗后为空，不应产生空文本块。
    assert extract_plain_text("<script>alert(1)</script>") == ""


def test_extract_plain_text_parses_wikilinks_for_search() -> None:
    text = extract_plain_text(
        "见 [[目标笔记]]、[[目标|别名]]、[[同名|同名]]、[[空|]]，以及 [[无标题|]] 后文"
    )

    assert "目标笔记" in text
    assert "目标 别名" in text
    assert "同名" in text
    assert "同名 同名" not in text
    assert "空" in text
    assert "无标题" in text
    assert "[[]" not in text
    assert "]]" not in text
    assert "后文" in text


def test_extract_plain_text_parses_remote_wikilinks_for_search() -> None:
    text = extract_plain_text("见 [[@alice/项目]] 与 [[@bob/标题|别名]]，以及 [[@/坏]]")

    assert "alice 项目" in text
    assert "bob 标题 别名" in text
    assert "[[" not in text
    assert "]]" not in text


def test_extract_plain_text_handles_embed_block_and_path_links() -> None:
    text = extract_plain_text(
        "见 ![[嵌入目标]]、![[@alice/公开|别名]]、[[标题^blk]] 与 [[目录/标题]]"
    )

    assert "嵌入目标" in text
    assert "alice 公开 别名" in text
    assert "标题" in text
    assert "blk" not in text
    assert "目录/标题" in text
    assert "!" not in text
    assert "[[" not in text
    assert "]]" not in text


def test_extract_plain_text_keeps_exclamation_before_malformed_embed() -> None:
    assert extract_plain_text("前![[坏[值]] 后") == "前![[坏[值]] 后"


def test_extract_plain_text_keeps_malformed_or_unclosed_wikilinks() -> None:
    assert extract_plain_text("[[]][[a[b]][[|别名]]") == "[[]][[a[b]][[|别名]]"
    assert extract_plain_text("前文 [[未闭合") == "前文 [[未闭合"


def test_extract_plain_text_handles_multiple_wikilinks_after_invalid_fragment() -> None:
    assert extract_plain_text("[[坏[值]] 与 [[有效]]") == "[[坏[值]] 与 有效"
    assert extract_plain_text("[[有效]]") == "有效"


def test_extract_plain_text_keeps_wikilink_syntax_in_code_and_math() -> None:
    text = extract_plain_text("`[[行内]]` 与 $[[公式]]$\n\n```\n[[代码块]]\n```")

    assert "[[行内]]" in text
    assert "[[公式]]" in text
    assert "[[代码块]]" in text


def test_sanitize_html_keeps_whitelisted_tags_attributes_and_classes() -> None:
    cleaned = sanitize_html(
        '<p class="note">文字</p>'
        '<span class="katex evil">公式</span>'
        '<code class="language-python evil">x</code>'
        '<a href="https://example.com" title="站点" onclick="steal()">链接</a>'
    )

    assert "<p>文字</p>" in cleaned
    assert 'class="katex"' in cleaned
    assert "evil" not in cleaned
    assert 'class="language-python"' in cleaned
    assert 'href="https://example.com"' in cleaned
    assert 'title="站点"' in cleaned
    assert "onclick" not in cleaned


def test_sanitize_html_drops_script_and_style_with_content() -> None:
    cleaned = sanitize_html("<script>alert(1)</script><style>.x{color:red}</style>安全")

    assert "安全" in cleaned
    assert "alert" not in cleaned
    assert "color:red" not in cleaned


def test_sanitize_html_drops_iframe_and_style_attribute() -> None:
    cleaned = sanitize_html(
        '<iframe src="https://example.com"></iframe><p style="color:red">正文</p>'
    )

    assert "iframe" not in cleaned
    assert "style" not in cleaned
    assert "正文" in cleaned


def test_sanitize_html_drops_javascript_url() -> None:
    cleaned = sanitize_html('<a href="javascript:alert(1)">链接</a>')

    assert "javascript" not in cleaned
    assert ">链接</a>" in cleaned


@pytest.mark.parametrize(
    ("fragment", "expected"),
    [
        ('<img src="https://example.com/a.png" alt="图注" onerror="x">', "图注"),
        ('<table><tr><th colspan="2">表头</th></tr><tr><td>单元格</td></tr></table>', "单元格"),
    ],
)
def test_sanitize_html_allows_controlled_structure(fragment: str, expected: str) -> None:
    cleaned = sanitize_html(fragment)

    assert expected in cleaned
    assert "onerror" not in cleaned
