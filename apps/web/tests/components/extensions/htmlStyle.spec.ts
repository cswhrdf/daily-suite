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

  it('无白名单 class 的节点移除 class，未闭合 span 与普通标签走默认转义', () => {
    expect(sanitizeNoteHtml('<div class="evil other">无白名单</div>')).toBe('<div>无白名单</div>')

    const parser = createMarkdownParser(configureHtmlMarkdown)
    expect(parser.render('<span>未闭合')).toContain('&lt;span&gt;')
    expect(parser.render('<b>加粗</b>')).toContain('&lt;b&gt;加粗&lt;/b&gt;')
  })

  it('静默探测、缩进边界与默认 html 规则均被覆盖', () => {
    const parser = createMarkdownParser(configureHtmlMarkdown)

    const linked = parser.render('[<span class="note-info">说明</span>](https://example.com)')
    expect(linked).toContain('data-note-html-inline')
    expect(linked).toContain('href="https://example.com"')

    const afterParagraph = parser.render('前文\n<div class="note-info">块</div>')
    expect(afterParagraph).toContain('<p>前文</p>')
    expect(afterParagraph).toContain('data-note-html-block')

    expect(parser.render('前文\n    <div>缩进</div>')).not.toContain('data-note-html-block')
    expect(parser.render('<p>普通块标签</p>')).toContain('data-note-html-block')
    expect(parser.render('<pre>保留文本</pre>')).toContain('data-note-html-block')
    expect(parser.render('<script>bad()</script>')).not.toContain('data-note-html-block')

    const inlineKey = 'note_html_inline'
    const blockKey = 'note_html_block'
    const defaultInlineKey = 'html_inline'
    const defaultBlockKey = 'html_block'
    const inlineRule = parser.renderer.rules[inlineKey]
    const blockRule = parser.renderer.rules[blockKey]
    const defaultInlineRule = parser.renderer.rules[defaultInlineKey]
    const defaultBlockRule = parser.renderer.rules[defaultBlockKey]
    if (
      inlineRule === undefined ||
      blockRule === undefined ||
      defaultInlineRule === undefined ||
      defaultBlockRule === undefined
    ) {
      throw new Error('缺少 HTML 渲染规则')
    }
    expect(inlineRule([], 0, parser.options, {}, parser.renderer)).toBe('')
    expect(blockRule([], 0, parser.options, {}, parser.renderer)).toBe('')
    expect(defaultInlineRule([], 0, parser.options, {}, parser.renderer)).toBe('')
    expect(defaultBlockRule([], 0, parser.options, {}, parser.renderer)).toBe('')
  })

  it('style 块经黑名单净化后生成 CSS 占位，危险能力被剔除', () => {
    const parser = createMarkdownParser(configureHtmlMarkdown)
    const rendered = parser.render('<style>h1 { color: red; }</style>')

    expect(rendered).toContain('data-note-css')
    expect(rendered).toContain('h1{color:red}')
    expect(
      parser.render(
        '<style>h1 { position: fixed; background-image: url(x.png); color: red; }</style>',
      ),
    ).toContain('color:red')
    expect(parser.render('<style>h1 { background-image: url(x.png); }</style>')).not.toContain(
      'data-note-css',
    )
    expect(parser.render('<style>a { ??? position: fixed }</style>')).not.toContain('data-note-css')
    expect(parser.render('<style media="all">h1 { color: red; }</style>')).toContain(
      'data-note-css',
    )
  })

  it('style 块遵循 html 开关、缩进与段落探测边界', () => {
    const parser = createMarkdownParser(configureHtmlMarkdown)
    const disabled = createMarkdownParser(configureHtmlMarkdown, false)
    const source = '<style>h1 { color: red; }</style>'

    expect(disabled.render(source)).not.toContain('data-note-css')
    expect(parser.render(`前文\n    ${source}`)).not.toContain('data-note-css')
    const afterParagraph = parser.render(`前文\n${source}`)
    expect(afterParagraph).toContain('<p>前文</p>')
    expect(afterParagraph).toContain('data-note-css')
    expect(parser.render('<p>普通块</p>')).not.toContain('data-note-css')
  })

  it('note_css_block 渲染规则对空 token 返回空字符串', () => {
    const parser = createMarkdownParser(configureHtmlMarkdown)
    const cssRule = parser.renderer.rules['note_css_block']
    if (cssRule === undefined) {
      throw new Error('缺少 CSS 渲染规则')
    }
    expect(cssRule([], 0, parser.options, {}, parser.renderer)).toBe('')
  })
})
