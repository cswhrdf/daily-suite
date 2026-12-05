// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import { configureMathMarkdown } from '@/components/notes/extensions/math'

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
})
