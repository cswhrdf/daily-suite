// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { MathExtension } from '@/components/notes/extensions/math'

import { createMarkdownEditor, destroyMarkdownEditors, getMarkdown, setMarkdown } from './testUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/math')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  destroyMarkdownEditors()
})

describe('MathExtension', () => {
  it('解析行内公式、调用 KaTeX 并稳定序列化', () => {
    const editor = createMarkdownEditor(MathExtension)
    const markdown = '行内 $x + 1$ 与 $y$。'

    setMarkdown(editor, markdown)

    expect(getMarkdown(editor)).toBe(markdown)
    expect(editor.view.dom.querySelectorAll('.note-math-inline .katex')).toHaveLength(2)
    expect(editor.view.dom.querySelector('.note-math-inline')?.getAttribute('data-source')).toBe(
      'x + 1',
    )
  })

  it('保留多行块公式的源文本与定界符', () => {
    const editor = createMarkdownEditor(MathExtension)
    const markdown = String.raw`$$
\frac{a}{b} + \sqrt{c}
$$`

    setMarkdown(editor, markdown)

    expect(getMarkdown(editor)).toBe(markdown)
    expect(editor.view.dom.querySelector('.note-math-block .katex')).not.toBeNull()
    expect(editor.view.dom.querySelector('.note-math-block')?.getAttribute('data-source')).toBe(
      String.raw`\frac{a}{b} + \sqrt{c}`,
    )
  })

  it('支持单行块公式，重复设置内容不会重复注册解析规则', () => {
    const editor = createMarkdownEditor(MathExtension)

    setMarkdown(editor, '$$a=b$$')
    expect(getMarkdown(editor)).toBe('$$\na=b\n$$')

    const markdown = '再次解析 $z$。'
    setMarkdown(editor, markdown)
    expect(getMarkdown(editor)).toBe(markdown)
    expect(editor.view.dom.querySelectorAll('.note-math-inline')).toHaveLength(1)
  })

  it('不会把普通文本或未闭合定界符误识别为公式', () => {
    const editor = createMarkdownEditor(MathExtension)
    const markdown = '价格 5 与未闭合 $x\n\n$$\n没有结束'

    setMarkdown(editor, markdown)

    expect(getMarkdown(editor)).toBe(markdown)
    expect(editor.view.dom.querySelector('.note-math-inline')).toBeNull()
    expect(editor.view.dom.querySelector('.note-math-block')).toBeNull()
  })
})
