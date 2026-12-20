import MarkdownIt from 'markdown-it'
import { beforeEach, describe, expect, it } from 'vitest'

import { configureMermaidMarkdown } from '@/components/notes/extensions/mermaid'

import { createMarkdownParser } from './testUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/mermaid')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('Mermaid Markdown 规则', () => {
  it('把 Mermaid 代码块转换为保留源文本的预览占位', () => {
    const parser = createMarkdownParser(configureMermaidMarkdown)
    const html = parser.render('```mermaid\ngraph TD\n  A-->B\n```')

    expect(html).toContain('<pre data-type="mermaid"><code>graph TD\n  A--&gt;B\n</code></pre>')
  })

  it('普通代码块继续使用默认 fence 渲染', () => {
    const parser = createMarkdownParser(configureMermaidMarkdown)
    const html = parser.render('```ts\nconst value = 1\n```')

    expect(html).toContain('<code class="language-ts">const value = 1')
    expect(html).not.toContain('data-type="mermaid"')
  })

  it('默认 fence 规则缺失时回退为空字符串', () => {
    const markdownIt = new MarkdownIt()
    markdownIt.renderer.rules.fence = undefined
    configureMermaidMarkdown(markdownIt)
    expect(markdownIt.render('```ts\nconst value = 1\n```')).toBe('')
  })
})
