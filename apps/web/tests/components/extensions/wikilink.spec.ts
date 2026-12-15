// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import { configureHtmlMarkdown } from '@/components/notes/extensions/htmlStyle'
import { configureMathMarkdown } from '@/components/notes/extensions/math'
import { configureMermaidMarkdown } from '@/components/notes/extensions/mermaid'
import {
  configureWikilinkMarkdown,
  type WikilinkTitleResolver,
} from '@/components/notes/extensions/wikilink'

import { createMarkdownParser } from './testUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/wikilink')
  void allure.layer('unit')
  void allure.severity('normal')
})

const knownTitles: WikilinkTitleResolver = (title) => {
  if (title === '目标') {
    return [12]
  }
  if (title === '歧义') {
    return [3, 4]
  }
  if (title === '空数组') {
    return []
  }
  return undefined
}

function renderHtml(content: string, resolver: WikilinkTitleResolver = knownTitles): string {
  const parser = createMarkdownParser((markdownIt) => {
    configureWikilinkMarkdown(markdownIt, resolver)
  })
  return parser.render(content)
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

describe('wiki 链接 Markdown 规则', () => {
  it('唯一命中渲染为带 data-note-id 与 href 的链接', () => {
    const document = parse(renderHtml('[[目标]]'))
    const link = document.querySelector('a.note-wikilink')

    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe('/notes?note=12')
    expect(link?.getAttribute('data-note-id')).toBe('12')
    expect(link?.textContent).toBe('目标')
    expect(document.querySelector('.note-wikilink-ambiguous')).toBeNull()
  })

  it('别名只改变显示文本，目标仍按标题解析', () => {
    const document = parse(renderHtml('[[目标|显示文本]]'))
    const link = document.querySelector('a.note-wikilink')

    expect(link?.textContent).toBe('显示文本')
    expect(link?.getAttribute('href')).toBe('/notes?note=12')
    expect(link?.getAttribute('data-note-id')).toBe('12')
  })

  it('歧义标题输出候选列表且不输出 href 与 data-note-id', () => {
    const document = parse(renderHtml('[[歧义|可选]]'))
    const link = document.querySelector('a.note-wikilink-ambiguous')

    expect(link).not.toBeNull()
    expect(link?.getAttribute('data-note-title')).toBe('歧义')
    expect(link?.getAttribute('data-note-ids')).toBe('3,4')
    expect(link?.getAttribute('tabindex')).toBe('0')
    expect(link?.hasAttribute('href')).toBe(false)
    expect(link?.hasAttribute('data-note-id')).toBe(false)
    expect(link?.textContent).toBe('可选')
  })

  it('未命中与空候选列表都降级为失效 span', () => {
    const missing = parse(renderHtml('[[不存在]]'))
    const broken = missing.querySelector('span.note-wikilink-broken')
    expect(broken?.getAttribute('data-note-title')).toBe('不存在')
    expect(broken?.textContent).toBe('不存在')
    expect(missing.querySelector('a.note-wikilink')).toBeNull()

    const empty = parse(renderHtml('[[空数组]]'))
    expect(empty.querySelector('span.note-wikilink-broken')?.textContent).toBe('空数组')
  })

  it('转义标题与别名中的 HTML 特殊字符', () => {
    const titleHtml = renderHtml('[[<script>]]')
    expect(titleHtml).not.toContain('<script>')
    const titleDoc = parse(titleHtml)
    expect(titleDoc.querySelector('script')).toBeNull()
    expect(
      titleDoc.querySelector('span.note-wikilink-broken')?.getAttribute('data-note-title'),
    ).toBe('<script>')

    const labelHtml = renderHtml('[[目标|a"b]]')
    expect(labelHtml).toContain('a&quot;b')
    expect(parse(labelHtml).querySelector('a.note-wikilink')?.textContent).toBe('a"b')

    const ambiguousHtml = renderHtml('[[歧义|<b>]]')
    expect(ambiguousHtml).toContain('&lt;b&gt;')
    expect(parse(ambiguousHtml).querySelector('a.note-wikilink-ambiguous')?.textContent).toBe('<b>')
  })

  it('未闭合与非法语法不渲染为链接', () => {
    for (const content of ['[[未闭合', '[[]]', '[[|b]]', '[[a]b]]']) {
      const document = parse(renderHtml(content))
      expect(document.querySelector('.note-wikilink')).toBeNull()
    }
  })

  it('重复配置同一解析器时规则保持幂等', () => {
    const html = renderHtml('[[目标]]')
    expect((html.match(/class="note-wikilink"/g) ?? []).length).toBe(1)
    expect(parse(html).querySelectorAll('a.note-wikilink')).toHaveLength(1)
  })

  it('在强调语法与链接标签内仍能推进位置，与数学公式插件互不干扰', () => {
    const emphasized = parse(renderHtml('**[[目标]]**'))
    expect(emphasized.querySelector('strong a.note-wikilink')?.getAttribute('data-note-id')).toBe(
      '12',
    )

    const labelled = parse(renderHtml('[见 [[目标]]](https://example.com)'))
    expect(labelled.querySelector('a.note-wikilink')?.getAttribute('data-note-id')).toBe('12')

    const parser = createMarkdownParser((markdownIt) => {
      configureWikilinkMarkdown(markdownIt, knownTitles)
      configureMathMarkdown(markdownIt)
    })
    const document = parse(parser.render('[[目标]] $x$'))
    expect(document.querySelector('a.note-wikilink')?.getAttribute('data-note-id')).toBe('12')
    expect(document.querySelector('[data-type="math-inline"]')?.getAttribute('data-source')).toBe(
      'x',
    )

    const combined = createMarkdownParser((markdownIt) => {
      configureWikilinkMarkdown(markdownIt, knownTitles)
      configureMathMarkdown(markdownIt)
      configureMermaidMarkdown(markdownIt)
      configureHtmlMarkdown(markdownIt)
    })
    const combinedDoc = parse(
      combined.render(
        '[[目标]] $x$\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n<div class="note-info">提示</div>',
      ),
    )
    expect(combinedDoc.querySelector('a.note-wikilink')?.getAttribute('data-note-id')).toBe('12')
    expect(
      combinedDoc.querySelector('[data-type="math-inline"]')?.getAttribute('data-source'),
    ).toBe('x')
    expect(combinedDoc.querySelector('pre[data-type="mermaid"]')?.textContent).toContain('graph TD')
    expect(combinedDoc.querySelector('[data-note-html-block]')).not.toBeNull()
  })
})
