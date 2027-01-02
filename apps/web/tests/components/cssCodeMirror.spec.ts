import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createStyleCssCodeMirror,
  type StyleCssCodeMirrorOptions,
} from '@/components/notes/cssCodeMirror'

import {
  codeMirrorAutocompleteMocks,
  codeMirrorCommandMocks,
  codeMirrorExtensionMocks,
  codeMirrorMockState,
  resetCodeMirrorMock,
} from '../fixtures/codeMirrorMock'

vi.mock('@codemirror/autocomplete', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.autocompleteModule
})
vi.mock('@codemirror/commands', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.commandsModule
})
vi.mock('@codemirror/lang-css', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.cssModule
})
vi.mock('@codemirror/language', async () => {
  const mocks = await import('../fixtures/codeMirrorMock')
  return mocks.languageModule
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

interface MockUpdate {
  docChanged: boolean
  state: { doc: { toString: () => string } }
}

type UpdateListener = (update: MockUpdate) => void

interface HighlightRule {
  color?: string
  fontWeight?: string
  tag: unknown
}

function extensions(key: string): unknown[] {
  const view = codeMirrorMockState.view
  return (view?.state.extensions ?? []).filter(
    (item) => typeof item === 'object' && item !== null && key in item,
  )
}

function extension(key: string): unknown {
  const found = extensions(key)[0]
  if (found === undefined) {
    throw new Error(`找不到扩展：${key}`)
  }
  const value = (found as Record<string, unknown>)[key]
  if (value === undefined) {
    throw new Error(`扩展值为空：${key}`)
  }
  return value
}

function updateListeners(): UpdateListener[] {
  return extensions('updateListener').map(
    (item) => (item as Record<string, unknown>)['updateListener'] as UpdateListener,
  )
}

function mockUpdate(docChanged: boolean, text = '初始文本'): MockUpdate {
  return { docChanged, state: { doc: { toString: () => text } } }
}

function mountAdapter(
  options: { disabled?: boolean } = {},
  includeHistory = true,
): {
  onChange: ReturnType<typeof vi.fn<(content: string) => void>>
  onHistoryChange: ReturnType<typeof vi.fn<(canUndo: boolean, canRedo: boolean) => void>>
  onSave: ReturnType<typeof vi.fn<() => void>>
  view: ReturnType<typeof createStyleCssCodeMirror>
} {
  const parent = document.createElement('div')
  document.body.append(parent)
  const onChange = vi.fn<(content: string) => void>()
  const onHistoryChange = vi.fn<(canUndo: boolean, canRedo: boolean) => void>()
  const onSave = vi.fn<() => void>()
  const config: StyleCssCodeMirrorOptions = {
    ariaLabel: '样式 A 的 CSS',
    content: '初始文本',
    disabled: options.disabled ?? false,
    onChange,
    onSave,
    parent,
    placeholder: '在此编写 CSS',
  }
  if (includeHistory) {
    config.onHistoryChange = onHistoryChange
  }
  return { onChange, onHistoryChange, onSave, view: createStyleCssCodeMirror(config) }
}

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/cssCodeMirror')
  void allure.layer('unit')
  void allure.severity('normal')
  resetCodeMirrorMock()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('CSS CodeMirror 适配层', () => {
  it('配置 CSS 语言、高亮主题、补全与无障碍属性', () => {
    const { onSave } = mountAdapter({ disabled: true })
    const mockView = codeMirrorMockState.view
    expect(mockView?.state.doc).toBe('初始文本')
    expect(extension('editable')).toBe(false)
    expect(extension('readOnly')).toBe(true)
    expect(extension('contentAttributes')).toEqual({
      'aria-label': '样式 A 的 CSS',
      'aria-multiline': 'true',
      'data-test': 'style-css-editor',
      role: 'textbox',
    })
    expect(extension('placeholder')).toBe('在此编写 CSS')
    expect(codeMirrorExtensionMocks.autocompleteConfig).toEqual({ icons: false })
    const allExtensions = codeMirrorMockState.view?.state.extensions ?? []
    expect(allExtensions).toContain('css')
    expect(allExtensions).toContain('history')
    expect(allExtensions).toContain('lineNumbers')
    expect(allExtensions).toContain('lineWrapping')

    const bindings = extensions('bindings')
      .map((item) => (item as Record<string, unknown>)['bindings'] as SaveBinding[])
      .flat()
    const saveBinding = bindings.find((binding) => binding.key === 'Mod-s')
    expect(saveBinding).toMatchObject({ key: 'Mod-s', preventDefault: true })
    expect(saveBinding?.run()).toBe(true)
    expect(onSave).toHaveBeenCalledOnce()

    const serializedTheme = JSON.stringify(codeMirrorMockState.themeSpec)
    const serializedHighlight = JSON.stringify(codeMirrorMockState.highlightSpec)
    expect(serializedTheme).toContain('--v-style-radius-md')
    expect(serializedTheme).toContain('--v-theme-surface-variant')
    expect(serializedTheme).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(serializedHighlight).toContain('--v-theme-primary')
    expect(serializedHighlight).toContain('--v-theme-secondary')
    expect(serializedHighlight).toContain('--v-theme-success')
    expect(serializedHighlight).toContain('--v-theme-warning')
    expect(serializedHighlight).toContain('--v-theme-error')
    expect(serializedHighlight).not.toContain('--v-theme-info')
    expect(serializedHighlight).not.toMatch(/#[0-9a-fA-F]{3,8}/)

    const theme = codeMirrorMockState.themeSpec as Record<string, Record<string, string>>
    expect(theme['.cm-tooltip.cm-tooltip-autocomplete']).toMatchObject({
      backgroundColor: 'rgb(var(--v-theme-surface))',
      border: 'var(--v-style-border-outline)',
      borderRadius: 'var(--v-style-radius-md)',
      boxShadow: 'var(--v-style-shadow-floating)',
    })
    expect(theme['.cm-gutters']?.['borderRight']).toBe('var(--v-style-border-divider)')
    expect(theme['.cm-placeholder']?.['color']).toBe('rgb(var(--v-theme-on-surface-variant))')
    expect(theme['.cm-content']?.['padding']).toBe('var(--style-css-editor-content-padding)')

    const highlight = codeMirrorMockState.highlightSpec as HighlightRule[]
    expect(highlight.find((rule) => rule.tag === 'propertyName')).toMatchObject({
      color: 'rgb(var(--v-theme-on-surface))',
      fontWeight: '600',
    })
    expect(highlight.find((rule) => rule.tag === 'constant(className)')?.color).toBe(
      'rgb(var(--v-theme-secondary))',
    )
    expect(highlight.find((rule) => rule.tag === 'color')?.color).toBe(
      'rgb(var(--v-theme-on-surface))',
    )
  })

  it('Tab 绑定接受补全候选，并原样返回 acceptCompletion 的结果', () => {
    mountAdapter()
    const bindings = extensions('bindings')
      .map((item) => (item as { bindings: { key: string; run: () => boolean }[] }).bindings)
      .flat()
    const tabBinding = bindings.find((binding) => binding.key === 'Tab')
    if (tabBinding === undefined) {
      throw new Error('缺少 Tab 键位')
    }
    codeMirrorAutocompleteMocks.acceptCompletion.mockReturnValueOnce(false)
    expect(tabBinding.run()).toBe(false)
    expect(codeMirrorAutocompleteMocks.acceptCompletion).toHaveBeenCalledOnce()
    expect(tabBinding.run()).toBe(true)
  })

  it('正文变化与历史深度变化向上上报，重复深度不重复回调，缺省回调不报错', () => {
    const { onChange, onHistoryChange } = mountAdapter()
    const listener = updateListeners()[0]
    if (listener === undefined) {
      throw new Error('缺少更新监听器')
    }

    listener(mockUpdate(false))
    expect(onChange).not.toHaveBeenCalled()
    expect(onHistoryChange).not.toHaveBeenCalled()

    listener(mockUpdate(true, '已修改'))
    expect(onChange).toHaveBeenCalledWith('已修改')
    expect(onHistoryChange).not.toHaveBeenCalled()

    codeMirrorCommandMocks.undoDepth.mockReturnValue(1)
    listener(mockUpdate(false))
    expect(onHistoryChange).toHaveBeenLastCalledWith(true, false)
    expect(onHistoryChange).toHaveBeenCalledTimes(1)

    listener(mockUpdate(false))
    expect(onHistoryChange).toHaveBeenCalledTimes(1)

    codeMirrorCommandMocks.undoDepth.mockReturnValue(0)
    codeMirrorCommandMocks.redoDepth.mockReturnValue(1)
    listener(mockUpdate(false))
    expect(onHistoryChange).toHaveBeenLastCalledWith(false, true)
    expect(onHistoryChange).toHaveBeenCalledTimes(2)

    resetCodeMirrorMock()
    const noHistory = mountAdapter({}, false)
    codeMirrorCommandMocks.undoDepth.mockReturnValue(1)
    const noHistoryListener = updateListeners()[0]
    expect(() => noHistoryListener?.(mockUpdate(true, '无回调'))).not.toThrow()
    expect(noHistory.onChange).toHaveBeenCalledWith('无回调')
  })

  it('重置内容清空历史，并映射撤销重做、禁用、标签与销毁操作', () => {
    const { view, onHistoryChange } = mountAdapter()
    const mockView = codeMirrorMockState.view
    if (mockView === null) {
      throw new Error('编辑器实例未创建')
    }
    expect(view.getContent()).toBe('初始文本')

    view.runHistory('undo')
    view.runHistory('redo')
    expect(codeMirrorCommandMocks.undo).toHaveBeenCalledWith(mockView)
    expect(codeMirrorCommandMocks.redo).toHaveBeenCalledWith(mockView)

    const setStateSpy = vi.spyOn(mockView, 'setState')
    view.resetContent('新内容')
    expect(setStateSpy).toHaveBeenCalledOnce()
    expect(view.getContent()).toBe('新内容')
    expect(onHistoryChange).toHaveBeenCalledWith(false, false)

    view.setAriaLabel('样式 B 的 CSS')
    expect(JSON.stringify(mockView.transactions.at(-1))).toContain('样式 B 的 CSS')

    view.setDisabled(true)
    const disabledTransaction = mockView.transactions.at(-1)
    expect(disabledTransaction?.effects).toHaveLength(2)
    expect(JSON.stringify(disabledTransaction)).toContain('"editable":false')
    expect(JSON.stringify(disabledTransaction)).toContain('"readOnly":true')

    view.focus()
    expect(mockView.focused).toBe(true)
    view.destroy()
    expect(mockView.destroyed).toBe(true)
  })
})
