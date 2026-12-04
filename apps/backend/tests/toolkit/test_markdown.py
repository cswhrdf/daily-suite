"""Markdown 索引提取与 HTML 清洗测试。"""

from __future__ import annotations

import allure
import pytest

from toolkit.services.markdown import extract_plain_text, sanitize_html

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
