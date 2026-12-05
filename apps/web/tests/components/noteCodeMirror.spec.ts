import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createNoteCodeMirror, type NoteCodeMirrorOptions } from '@/components/notes/noteCodeMirror'

import {
  codeMirrorCommandMocks,
  codeMirrorMockState,
  resetCodeMirrorMock,
} from '../fixtures/codeMirrorMock'

vi.mock('@codemirror/commands', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.commandsModule
})
vi.mock('@codemirror/language', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.languageModule
})
vi.mock('@codemirror/lang-markdown', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.markdownModule
})
vi.mock('@codemirror/state', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.stateModule
})
vi.mock('@codemirror/view', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.viewModule
})
vi.mock('@lezer/highlight', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return { tags: mocks.highlightTags }
})

interface SaveBinding {
  key: string
  preventDefault: boolean
  run: () => boolean
}

type UpdateListener = (update: {
  docChanged: boolean
  state: { doc: { toString: () => string } }
}) => void

function extension(key: string): unknown {
  const view = codeMirrorMockState.view
  const found = view?.state.extensions.find(
    (item) => typeof item === 'object' && item !== null && key in item,
  )
  if (found === undefined) {
    throw new Error(`找不到扩展：${key}`)
  }
  const value = (found as Record<string, unknown>)[key]
  if (value === undefined) {
    throw new Error(`扩展值为空：${key}`)
  }
  return value
}

function mountAdapter(disabled = false): {
  onChange: ReturnType<typeof vi.fn<(content: string) => void>>
  onSave: ReturnType<typeof vi.fn<() => void>>
  options: NoteCodeMirrorOptions
  view: ReturnType<typeof createNoteCodeMirror>
} {
  const parent = document.createElement('div')
  document.body.append(parent)
  const onChange = vi.fn<(content: string) => void>()
  const onSave = vi.fn<() => void>()
  const options: NoteCodeMirrorOptions = {
    ariaLabel: 'Markdown 正文编辑区',
    content: '初始文本',
    disabled,
    onChange,
    onSave,
    parent,
  }
  return { onChange, onSave, options, view: createNoteCodeMirror(options) }
}

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/noteCodeMirror')
  void allure.layer('unit')
  void allure.severity('normal')
  resetCodeMirrorMock()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('CodeMirror 适配层', () => {
  it('配置 Markdown、无障碍属性、只读状态与主题变量', () => {
    const { onChange, onSave, options } = mountAdapter(true)
    const mockView = codeMirrorMockState.view
    expect(mockView?.parent).toBe(options.parent)
    expect(mockView?.state.doc).toBe('初始文本')
    expect(extension('editable')).toBe(false)
    expect(extension('readOnly')).toBe(true)
    expect(extension('contentAttributes')).toEqual({
      'aria-label': 'Markdown 正文编辑区',
      'aria-multiline': 'true',
      'data-test': 'note-markdown-editor',
      role: 'textbox',
    })

    const [saveBinding] = extension('bindings') as SaveBinding[]
    expect(saveBinding).toMatchObject({ key: 'Mod-s', preventDefault: true })
    expect(saveBinding?.run()).toBe(true)
    expect(onSave).toHaveBeenCalledOnce()

    const updateListener = extension('updateListener') as UpdateListener
    updateListener({ docChanged: false, state: { doc: '未修改' } })
    expect(onChange).not.toHaveBeenCalled()
    updateListener({ docChanged: true, state: { doc: '已修改' } })
    expect(onChange).toHaveBeenCalledWith('已修改')

    const serializedTheme = JSON.stringify(codeMirrorMockState.themeSpec)
    const serializedHighlight = JSON.stringify(codeMirrorMockState.highlightSpec)
    expect(serializedTheme).toContain('--v-theme-primary')
    expect(serializedTheme).toContain('--v-style-spacing-5')
    expect(serializedHighlight).toContain('--v-theme-secondary')
    expect(serializedTheme).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(serializedHighlight).not.toMatch(/#[0-9a-fA-F]{3,8}/)
  })

  it('用次级底色区分编辑区、聚焦不画外框并显示行号', () => {
    mountAdapter()
    const theme = codeMirrorMockState.themeSpec as Record<string, Record<string, string>>
    expect(theme['&']?.['backgroundColor']).toBe('rgb(var(--v-theme-surface-variant))')
    expect(theme['&.cm-focused']?.['outline']).toBe('none')
    expect(theme['.cm-gutters']?.['backgroundColor']).toBe('rgb(var(--v-theme-surface-variant))')
    expect(theme['.cm-gutters']?.['color']).toBe('rgb(var(--v-theme-on-surface-variant))')
    expect(theme['.cm-lineNumbers .cm-gutterElement']).toMatchObject({
      padding: '0 var(--v-style-spacing-2)',
      minWidth: 'var(--v-style-spacing-6)',
    })
    expect(theme['.cm-activeLineGutter']?.['backgroundColor']).toContain('--v-theme-on-surface')

    const extensions = codeMirrorMockState.view?.state.extensions ?? []
    expect(extensions).toContain('lineNumbers')
  })

  it('把文本变更、选区、历史、禁用与销毁操作映射到编辑器实例', () => {
    const { view } = mountAdapter()
    const mockView = codeMirrorMockState.view
    expect(view.getContent()).toBe('初始文本')
    if (mockView === null) {
      throw new Error('编辑器实例未创建')
    }
    mockView.state.selection.main = { from: 1, to: 3 }
    expect(view.getSelection()).toEqual({ from: 1, to: 3 })

    view.applyEdit({
      from: 0,
      to: 4,
      insert: '**文本**',
      selection: { anchor: 2, head: 4 },
    })
    expect(view.getContent()).toBe('**文本**')
    expect(view.getSelection()).toEqual({ from: 2, to: 4 })
    expect(mockView.transactions[0]).toMatchObject({ scrollIntoView: true })

    view.runHistory('undo')
    view.runHistory('redo')
    expect(codeMirrorCommandMocks.undo).toHaveBeenCalledWith(mockView)
    expect(codeMirrorCommandMocks.redo).toHaveBeenCalledWith(mockView)

    view.setContent('外部内容')
    expect(view.getContent()).toBe('外部内容')
    expect(view.getSelection()).toEqual({ from: 4, to: 4 })
    view.setDisabled(true)
    expect(mockView.transactions.at(-1)?.effects).toHaveLength(2)

    view.focus()
    expect(mockView.focused).toBe(true)
    view.destroy()
    expect(mockView.destroyed).toBe(true)
  })
})
