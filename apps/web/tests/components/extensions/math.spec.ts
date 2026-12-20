// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import { configureMathMarkdown } from '@/components/notes/extensions/math'
import { type MarkdownBlockRule } from '@/components/notes/extensions/markdownUtils'

import { createMarkdownParser } from './testUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/math')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('数学 Markdown 规则', () => {
  it('把行内公式渲染为带源文本的安全占位节点', () => {
    const parser = createMarkdownParser(configureMathMarkdown)
    const html = parser.render('行内 $x + 1$ 与 $y$。')
    const document = new DOMParser().parseFromString(html, 'text/html')
    const formulas = document.querySelectorAll('[data-type="math-inline"]')

    expect(formulas).toHaveLength(2)
    expect(formulas[0]?.getAttribute('data-source')).toBe('x + 1')
    expect(formulas[1]?.getAttribute('data-source')).toBe('y')
  })

  it('保留多行与单行块公式的源文本', () => {
    const parser = createMarkdownParser(configureMathMarkdown)
    const multiline = new DOMParser().parseFromString(
      parser.render(String.raw`$$
\frac{a}{b} + \sqrt{c}
$$`),
      'text/html',
    )
    expect(multiline.querySelector('[data-type="math-block"]')?.getAttribute('data-source')).toBe(
      String.raw`\frac{a}{b} + \sqrt{c}`,
    )

    const singleLine = new DOMParser().parseFromString(parser.render('$$a=b$$'), 'text/html')
    expect(singleLine.querySelector('[data-type="math-block"]')?.getAttribute('data-source')).toBe(
      'a=b',
    )
  })

  it('未闭合行内公式保持文本，未闭合块公式使用独立占位类型', () => {
    const parser = createMarkdownParser(configureMathMarkdown)
    const document = new DOMParser().parseFromString(
      parser.render('价格 5 与未闭合 $x\n\n$$\n没有结束'),
      'text/html',
    )

    expect(document.querySelector('[data-type="math-inline"]')).toBeNull()
    expect(document.querySelector('[data-type="math-block"]')).toBeNull()
    expect(document.querySelector('[data-type="math-unclosed-block"]')?.textContent).toContain(
      '没有结束',
    )
  })

  it('行内公式遇换行与转义反斜杠时按规则截断或跳过', () => {
    const parser = createMarkdownParser(configureMathMarkdown)
    expect(parser.render('$a\nb$')).not.toContain('data-type="math-inline"')

    const escaped = parser.render('$a\\b$')
    expect(escaped).toContain('data-source="a\\b"')
  })

  it('链接标签静默探测、块终止、缩进边界与空 token 渲染均可覆盖', () => {
    const parser = createMarkdownParser(configureMathMarkdown)
    const linked = parser.render('[公式 $x$](https://example.com)')
    expect(linked).toContain('data-type="math-inline"')
    expect(linked).toContain('href="https://example.com"')

    expect(parser.render('前文\n$$\nx\n$$')).toContain('data-type="math-block"')
    expect(parser.render('前文\n$$\n未闭合')).toContain('data-type="math-unclosed-block"')
    expect(parser.render('前文\n    $$x$$')).not.toContain('data-type="math-block"')

    const inlineRule = parser.renderer.rules['math_inline']
    const blockRule = parser.renderer.rules['math_block']
    const unclosedRule = parser.renderer.rules['math_unclosed_block']
    if (inlineRule === undefined || blockRule === undefined || unclosedRule === undefined) {
      throw new Error('缺少数学渲染规则')
    }
    expect(inlineRule([], 0, parser.options, {}, parser.renderer)).toContain('data-source=""')
    expect(blockRule([], 0, parser.options, {}, parser.renderer)).toContain('data-source=""')
    expect(unclosedRule([], 0, parser.options, {}, parser.renderer)).toContain('data-source=""')
  })

  it('块规则在缩进达到 4 格时直接放弃匹配', () => {
    const parser = createMarkdownParser(configureMathMarkdown)
    const rules = (
      parser.block.ruler as unknown as {
        __rules__: { name: string; fn: MarkdownBlockRule }[]
      }
    ).__rules__
    const rule = rules.find((entry) => entry.name === 'math_block')?.fn
    if (rule === undefined) {
      throw new Error('缺少 math_block 规则')
    }
    const state = {
      bMarks: [0],
      tShift: [0],
      eMarks: [5],
      sCount: [4],
      blkIndent: 0,
      src: '$$x$$',
    } as unknown as Parameters<MarkdownBlockRule>[0]
    expect(rule(state, 0, 1, false)).toBe(false)
  })
})
