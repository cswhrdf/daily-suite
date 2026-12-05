// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  HtmlStyleExtension,
  NOTE_ALLOWED_CLASSES,
  sanitizeNoteHtml,
} from '@/components/notes/extensions/htmlStyle'

import { createMarkdownEditor, destroyMarkdownEditors, getMarkdown, setMarkdown } from './testUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/htmlStyle')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  destroyMarkdownEditors()
})

describe('HtmlStyleExtension', () => {
  it('仅保留结构标签和白名单 class，剔除 style、事件与主动内容', () => {
    const sanitized = sanitizeNoteHtml(
      '<section class="note-info evil" style="color:red" onclick="window.bad()">' +
        '<span class="note-highlight other">保留</span>' +
        '<script>window.bad()</script><iframe src="https://evil.invalid"></iframe>' +
        '<object data="evil"></object></section>',
    )

    expect(sanitized).toBe(
      '<section class="note-info"><span class="note-highlight">保留</span></section>',
    )
    expect(sanitized).not.toContain('style=')
    expect(sanitized).not.toContain('onclick')
    expect(NOTE_ALLOWED_CLASSES).toContain('note-info')
  })

  it('保留允许的 HTML 块并完成 Markdown 往返', () => {
    const editor = createMarkdownEditor(HtmlStyleExtension)
    const markdown = '<div class="note-warning"><span class="note-highlight">重点</span></div>'

    setMarkdown(editor, markdown)

    expect(getMarkdown(editor)).toBe(markdown)
    const rendered = editor.view.dom.querySelector('[data-note-html="block"] > div')
    expect(rendered?.getAttribute('class')).toBe('note-warning')
    expect(rendered?.querySelector('span')?.textContent).toBe('重点')
  })

  it('支持 section 与行内 span，不在源文本中引入内部属性', () => {
    const editor = createMarkdownEditor(HtmlStyleExtension)
    const block = '<section class="note-success">完成</section>'
    const inline = '前文 <span class="note-muted">辅助说明</span> 后文'

    setMarkdown(editor, block)
    expect(getMarkdown(editor)).toBe(block)

    setMarkdown(editor, inline)
    expect(getMarkdown(editor)).toBe(inline)
    expect(editor.view.dom.querySelector('[data-note-html="inline"] > span')?.textContent).toBe(
      '辅助说明',
    )
  })

  it('Markdown 输入与 NodeView 展示都经过同一套净化规则', () => {
    const editor = createMarkdownEditor(HtmlStyleExtension)

    setMarkdown(
      editor,
      '<div class="note-error unsafe" style="position:fixed" onmouseover="bad()">' +
        '危险内容<script>bad()</script></div>',
    )

    expect(getMarkdown(editor)).toBe('<div class="note-error">危险内容</div>')
    expect(editor.view.dom.querySelector('[style]')).toBeNull()
    expect(editor.view.dom.querySelector('script')).toBeNull()
  })

  it('Markdown html 选项关闭时按纯文本转义，不生成 HTML 节点', () => {
    const editor = createMarkdownEditor(HtmlStyleExtension, false)

    setMarkdown(editor, '<div class="note-warning">纯文本</div>')

    expect(getMarkdown(editor)).toBe('&lt;div class="note-warning"&gt;纯文本&lt;/div&gt;')
    expect(editor.view.dom.querySelector('[data-note-html]')).toBeNull()
  })
})
