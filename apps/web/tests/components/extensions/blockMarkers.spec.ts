// @vitest-environment jsdom
import MarkdownIt from 'markdown-it'
import { beforeEach, describe, expect, it } from 'vitest'

import { configureBlockMarkersMarkdown } from '@/components/notes/extensions/blockMarkers'

import { createMarkdownParser } from './testUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/blockMarkers')
  void allure.layer('unit')
  void allure.severity('normal')
})

function render(content: string): Document {
  const parser = createMarkdownParser((markdownIt) => {
    configureBlockMarkersMarkdown(markdownIt)
    configureBlockMarkersMarkdown(markdownIt)
  })
  return new DOMParser().parseFromString(parser.render(content), 'text/html')
}

describe('块标记 Markdown 规则', () => {
  it('段落、列表与标题末尾的块标记不显示，并输出隐藏标记节点', () => {
    const document = render('段落内容 ^para\n\n- 列表项 ^item\n\n## 标题 ^head')
    expect(document.body.textContent).not.toContain('^para')
    expect(document.body.textContent).not.toContain('^item')
    expect(document.body.textContent).not.toContain('^head')
    const markers = [...document.querySelectorAll<HTMLElement>('.note-block-marker')]
    expect(markers.map((marker) => marker.dataset['noteBlockId'])).toEqual(['para', 'item', 'head'])
    expect(markers.every((marker) => marker.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(document.querySelector('p .note-block-marker')).not.toBeNull()
    expect(document.querySelector('li .note-block-marker')).not.toBeNull()
    expect(document.querySelector('h2 .note-block-marker')).not.toBeNull()
  })

  it('独立一行的标记保持原样，普通文本与转义不受影响', () => {
    const standalone = render('^solo')
    expect(standalone.querySelector('.note-block-marker')).toBeNull()
    expect(standalone.body.textContent).toContain('^solo')

    const escaped = render('文本 \\^not-marker')
    expect(escaped.querySelector('.note-block-marker')).toBeNull()
    expect(escaped.body.textContent).toContain('^not-marker')

    const plain = render('普通正文')
    expect(plain.querySelector('.note-block-marker')).toBeNull()
  })

  it('围栏与缩进代码块剥离标记并在块后输出标记节点', () => {
    const fenced = render('```ts\nconst value = 1\n^code\n```')
    expect(fenced.querySelector('code')?.textContent).toBe('const value = 1')
    expect(fenced.querySelector('pre .note-block-marker')).toBeNull()
    const marker = fenced.querySelector('.note-block-marker')
    expect(marker?.getAttribute('data-note-block-id')).toBe('code')
    expect(marker?.previousElementSibling?.tagName).toBe('PRE')

    const sameLine = render('```\ncode ^inline\n```')
    expect(sameLine.querySelector('code')?.textContent).toBe('code')
    expect(sameLine.querySelector('.note-block-marker')?.getAttribute('data-note-block-id')).toBe(
      'inline',
    )

    const indented = render('    indented code\n    ^indent')
    expect(indented.querySelector('code')?.textContent).toBe('indented code')
    expect(indented.querySelector('.note-block-marker')?.getAttribute('data-note-block-id')).toBe(
      'indent',
    )
  })

  it('无 children 的内联 token 也能挂载标记，缺失 meta 时渲染为空 ID', () => {
    const markdownIt = new MarkdownIt()
    configureBlockMarkersMarkdown(markdownIt)
    markdownIt.core.ruler.before('note_block_markers_emit', 'inject_meta_inline', (state) => {
      const token = new state.Token('inline', '', 0)
      token.meta = { blockId: 'raw' }
      state.tokens.push(token)
    })

    const document = new DOMParser().parseFromString(markdownIt.render('正文'), 'text/html')
    expect(document.querySelector('.note-block-marker')?.getAttribute('data-note-block-id')).toBe(
      'raw',
    )

    const rule = markdownIt.renderer.rules['block_marker']
    if (rule === undefined) {
      throw new Error('缺少 block_marker 渲染规则')
    }
    expect(rule([], 0, markdownIt.options, {}, markdownIt.renderer)).toContain(
      'data-note-block-id=""',
    )
  })

  it('无块标记的围栏与缩进代码块不挂载标记', () => {
    const fenced = render('```ts\nconst x = 1\n```')
    expect(fenced.querySelector('.note-block-marker')).toBeNull()
    expect(fenced.querySelector('code')?.textContent).toContain('const x = 1')

    const indented = render('    plain code')
    expect(indented.querySelector('.note-block-marker')).toBeNull()
    expect(indented.querySelector('code')?.textContent).toContain('plain code')
  })
})
