// @vitest-environment jsdom
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MermaidExtension } from '@/components/notes/extensions/mermaid'

import { createMarkdownEditor, destroyMarkdownEditors, getMarkdown, setMarkdown } from './testUtils'

const mermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn<(config: { securityLevel: 'strict'; startOnLoad: false }) => void>(),
  render: vi.fn<(id: string, source: string) => Promise<{ svg: string }>>(),
}))

vi.mock('mermaid', () => ({
  default: {
    initialize: mermaidMocks.initialize,
    render: mermaidMocks.render,
  },
}))

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/mermaid')
  void allure.layer('unit')
  void allure.severity('normal')
  mermaidMocks.initialize.mockReset()
  mermaidMocks.render.mockReset()
  mermaidMocks.render.mockResolvedValue({ svg: '<svg><text>流程图</text></svg>' })
})

afterEach(() => {
  destroyMarkdownEditors()
})

describe('MermaidExtension', () => {
  it('以严格安全级别异步渲染 SVG，并保持 Mermaid 源文本往返', async () => {
    mermaidMocks.render.mockResolvedValueOnce({
      svg: '<svg><text>流程图</text><script>window.bad()</script></svg>',
    })
    const editor = createMarkdownEditor(MermaidExtension)
    const markdown = '```mermaid\ngraph TD\n  A-->B\n```'

    setMarkdown(editor, markdown)
    await flushPromises()

    expect(getMarkdown(editor)).toBe(markdown)
    expect(mermaidMocks.initialize).toHaveBeenCalledWith({
      securityLevel: 'strict',
      startOnLoad: false,
    })
    expect(mermaidMocks.render).toHaveBeenCalledWith(
      expect.stringMatching(/^note-mermaid-\d+$/),
      'graph TD\n  A-->B',
    )
    await vi.waitFor(() => {
      expect(editor.view.dom.querySelector('.note-mermaid-preview svg')).not.toBeNull()
    })
    expect(editor.view.dom.querySelector('.note-mermaid-preview script')).toBeNull()
    expect(editor.view.dom.querySelector('.note-mermaid-source')?.textContent).toBe(
      'graph TD\n  A-->B',
    )
  })

  it('普通代码块仍由 StarterKit 处理，不触发 Mermaid', () => {
    const editor = createMarkdownEditor(MermaidExtension)
    const markdown = '```ts\nconst value = 1\n```'

    setMarkdown(editor, markdown)

    expect(getMarkdown(editor)).toBe(markdown)
    expect(mermaidMocks.render).not.toHaveBeenCalled()
    expect(editor.view.dom.querySelector('code.language-ts')).not.toBeNull()
  })

  it('销毁后忽略尚未完成的异步渲染并清理临时节点', async () => {
    let resolveRender: ((result: { svg: string }) => void) | undefined
    mermaidMocks.render.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRender = resolve
      }),
    )
    const editor = createMarkdownEditor(MermaidExtension)
    setMarkdown(editor, '```mermaid\ngraph LR\n  A-->B\n```')
    const preview = editor.view.dom.querySelector('.note-mermaid-preview')
    expect(preview).not.toBeNull()

    destroyMarkdownEditors()
    resolveRender?.({ svg: '<svg><text>迟到结果</text></svg>' })
    await flushPromises()

    expect(preview?.innerHTML).toBe('')
    expect(document.querySelector('[id^="note-mermaid-"]')).toBeNull()
  })

  it('渲染失败时仅展示文本错误，不写入未净化 HTML', async () => {
    mermaidMocks.render.mockRejectedValueOnce(new Error('Mermaid 语法错误'))
    const editor = createMarkdownEditor(MermaidExtension)

    setMarkdown(editor, '```mermaid\ninvalid\n```')
    await flushPromises()

    const preview = editor.view.dom.querySelector('.note-mermaid-preview')
    expect(preview?.textContent).toBe('Mermaid 语法错误')
    expect(preview?.querySelector('svg')).toBeNull()
    expect(editor.view.dom.querySelector('.note-mermaid')?.getAttribute('data-status')).toBe(
      'error',
    )
  })
})
