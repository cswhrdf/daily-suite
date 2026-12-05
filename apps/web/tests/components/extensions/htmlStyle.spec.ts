// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import {
  NOTE_ALLOWED_CLASSES,
  configureHtmlMarkdown,
  sanitizeNoteHtml,
} from '@/components/notes/extensions/htmlStyle'

import { createMarkdownParser } from './testUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/htmlStyle')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('HTML 样式 Markdown 规则', () => {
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

  it('块级与行内 HTML 都生成带净化源文本的预览占位', () => {
    const parser = createMarkdownParser(configureHtmlMarkdown)
    const block = parser.render(
      '<div class="note-warning unsafe" style="position:fixed"><span class="note-highlight">重点</span></div>',
    )
    const inline = parser.render('前文 <span class="note-muted">辅助说明</span> 后文')

    expect(block).toContain('data-note-html-block')
    expect(block).toContain('note-warning')
    expect(block).not.toContain('unsafe')
    expect(block).not.toContain('position:fixed')
    expect(inline).toContain('data-note-html-inline')
    expect(inline).toContain('note-muted')
  })

  it('Markdown html 选项关闭时不生成 HTML 占位节点', () => {
    const parser = createMarkdownParser(configureHtmlMarkdown, false)
    const html = parser.render('<div class="note-warning">纯文本</div>')

    expect(html).toBe('<p>&lt;div class=&quot;note-warning&quot;&gt;纯文本&lt;/div&gt;</p>\n')
    expect(html).not.toContain('data-note-html-block')
  })
})
