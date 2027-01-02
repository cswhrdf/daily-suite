import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createNoteCodeMirror,
  wikilinkRanges,
  type NoteCodeMirrorOptions,
} from '@/components/notes/noteCodeMirror'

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

interface MockUpdate {
  docChanged: boolean
  selectionSet: boolean
  state: {
    doc: { lineAt: (pos: number) => { from: number; number: number }; toString: () => string }
    selection: { main: { head: number } }
  }
}

type UpdateListener = (update: MockUpdate) => void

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

/** 取出全部 updateListener 监听器函数（extensions() 返回的是 { updateListener: fn } 包装对象）。 */
function updateListeners(): UpdateListener[] {
  return extensions('updateListener').map(
    (item) => (item as Record<string, unknown>)['updateListener'] as UpdateListener,
  )
}

/** 构造只带行列信息的 update：正文变更监听器只看 docChanged，光标监听器读选区与行信息。 */
function mockUpdate(options: {
  docChanged?: boolean
  selectionSet?: boolean
  head?: number
  lineFrom?: number
  lineNumber?: number
  text?: string
}): MockUpdate {
  const text = options.text ?? '未修改'
  const head = options.head ?? 0
  const lineFrom = options.lineFrom ?? 0
  const lineNumber = options.lineNumber ?? 1
  return {
    docChanged: options.docChanged ?? false,
    selectionSet: options.selectionSet ?? false,
    state: {
      doc: { lineAt: () => ({ from: lineFrom, number: lineNumber }), toString: () => text },
      selection: { main: { head } },
    },
  }
}

function mountAdapter(
  disabled = false,
  onCursor?: (line: number, col: number) => void,
  getNoteTitles?: () => readonly string[],
  getNoteContent?: (title: string) => string | undefined,
): {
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
  if (onCursor !== undefined) {
    options.onCursor = onCursor
  }
  if (getNoteTitles !== undefined) {
    options.getNoteTitles = getNoteTitles
  }
  if (getNoteContent !== undefined) {
    options.getNoteContent = getNoteContent
  }
  return { onChange, onSave, options, view: createNoteCodeMirror(options) }
}

/** 带重复小节与重复块 ID 的正文，供锚点/块补全用例复用。 */
const NOTE_CONTENT = [
  '# 总览',
  '',
  '## 小节',
  '',
  '正文 ^blockA',
  '',
  '## 小节',
  '',
  '更多 ^blockB',
  '',
  '> 重复块 ^blockA',
].join('\n')

interface CompletionOption {
  label: string
  apply: (view: unknown, completion: unknown, from: number, to: number) => void
}

interface CompletionResultLike {
  from: number
  options: CompletionOption[]
  filter: boolean
}

function completionSource(): (context: unknown) => CompletionResultLike | null {
  const config = codeMirrorExtensionMocks.autocompleteConfig as {
    override: ((context: unknown) => CompletionResultLike | null)[]
  }
  const source = config.override[0]
  if (source === undefined) {
    throw new Error('未配置补全源')
  }
  return source
}

function completionContext(text: string, pos = text.length): unknown {
  return {
    pos,
    state: {
      doc: {
        lineAt: (target: number) => ({ from: text.lastIndexOf('\n', target - 1) + 1 }),
      },
      sliceDoc: (from: number, to: number) => text.slice(from, to),
    },
  }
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
    updateListener(mockUpdate({ text: '未修改' }))
    expect(onChange).not.toHaveBeenCalled()
    updateListener(mockUpdate({ docChanged: true, text: '已修改' }))
    expect(onChange).toHaveBeenCalledWith('已修改')

    const serializedTheme = JSON.stringify(codeMirrorMockState.themeSpec)
    const serializedHighlight = JSON.stringify(codeMirrorMockState.highlightSpec)
    expect(serializedTheme).toContain('--v-theme-primary')
    expect(serializedTheme).toContain('--v-style-spacing-5')
    expect(serializedHighlight).toContain('--v-theme-secondary')
    expect(serializedTheme).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(serializedHighlight).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    const theme = codeMirrorMockState.themeSpec as Record<string, Record<string, string>>
    expect(theme['.cm-wikilink']).toEqual({
      color: 'rgb(var(--v-theme-primary))',
      textDecoration: 'underline',
      textUnderlineOffset: '2px',
    })
  })

  it('用次级底色区分编辑区、聚焦不画外框并显示右对齐行号槽', () => {
    mountAdapter()
    const theme = codeMirrorMockState.themeSpec as Record<string, Record<string, string>>
    expect(theme['&']?.['backgroundColor']).toBe('rgb(var(--v-theme-surface-variant))')
    expect(theme['&.cm-focused']?.['outline']).toBe('none')
    // 行号槽底色由 surface 与 surface-variant 派生，比正文略深，且保留右分隔线。
    expect(theme['.cm-gutters']?.['backgroundColor']).toBe(
      'color-mix(in srgb, rgb(var(--v-theme-surface)) 45%, rgb(var(--v-theme-surface-variant)))',
    )
    expect(theme['.cm-gutters']?.['color']).toBe('rgb(var(--v-theme-on-surface-variant))')
    expect(theme['.cm-gutters']?.['borderRight']).toBe('var(--v-style-border-divider)')
    expect(theme['.cm-lineNumbers .cm-gutterElement']).toMatchObject({
      padding: '0 var(--v-style-spacing-2)',
      minWidth: 'var(--v-style-spacing-6)',
      textAlign: 'right',
    })
    expect(theme['.cm-activeLineGutter']?.['backgroundColor']).toContain('--v-theme-on-surface')

    const allExtensions = codeMirrorMockState.view?.state.extensions ?? []
    expect(allExtensions).toContain('lineNumbers')
  })

  it('选区或正文变化时通过 onCursor 上报行列，其余更新不上报', () => {
    const onCursor = vi.fn<(line: number, col: number) => void>()
    mountAdapter(false, onCursor)
    const cursorListener = updateListeners()[1]
    if (cursorListener === undefined) {
      throw new Error('缺少光标监听器')
    }

    cursorListener(mockUpdate({ selectionSet: true, head: 7, lineFrom: 5, lineNumber: 2 }))
    expect(onCursor).toHaveBeenCalledWith(2, 3)

    cursorListener(mockUpdate({ docChanged: true, head: 4, lineFrom: 0, lineNumber: 1 }))
    expect(onCursor).toHaveBeenLastCalledWith(1, 5)

    cursorListener(mockUpdate({ head: 9, lineFrom: 0, lineNumber: 1 }))
    expect(onCursor).toHaveBeenCalledTimes(2)
  })

  it('未提供 onCursor 时选区变化不会抛错', () => {
    mountAdapter()
    const cursorListener = updateListeners()[1]
    if (cursorListener === undefined) {
      throw new Error('缺少光标监听器')
    }

    expect(() => {
      cursorListener(mockUpdate({ selectionSet: true, head: 2, lineFrom: 0, lineNumber: 1 }))
    }).not.toThrow()
  })

  it('扫描 [[ 语法区间：支持别名、跨行、未闭合与嵌套括号', () => {
    expect(wikilinkRanges('')).toEqual([])
    expect(wikilinkRanges('普通文本')).toEqual([])
    expect(wikilinkRanges('甲 [[乙]] 丙')).toEqual([{ from: 2, to: 7 }])
    expect(wikilinkRanges('[[乙|别名]]')).toEqual([{ from: 0, to: 8 }])
    expect(wikilinkRanges('第一行\n[[乙]]')).toEqual([{ from: 4, to: 9 }])
    expect(wikilinkRanges('前 [[未闭合\n后')).toEqual([{ from: 2, to: 7 }])
    expect(wikilinkRanges('[[a[[b]]')).toEqual([{ from: 3, to: 8 }])
  })

  it('语法高亮插件为 wikilink 生成装饰，并在文档变化时刷新', () => {
    const pluginClass = codeMirrorExtensionMocks.pluginClass
    const pluginSpec = codeMirrorExtensionMocks.pluginSpec
    if (pluginClass === null || pluginSpec?.decorations === undefined) {
      throw new Error('缺少 wikilink 高亮插件')
    }
    const viewFor = (text: string): { state: { doc: { toString: () => string } } } => ({
      state: { doc: { toString: () => text } },
    })
    const instance = new pluginClass(viewFor('前 [[甲]] 后'))
    expect(instance.decorations).toEqual({
      ranges: [{ from: 2, to: 7, spec: { class: 'cm-wikilink' } }],
      sort: true,
    })
    expect(pluginSpec.decorations(instance)).toBe(instance.decorations)

    const unchanged = instance.decorations
    instance.update({ docChanged: false, state: viewFor('后').state })
    expect(instance.decorations).toBe(unchanged)
    instance.update({ docChanged: true, state: viewFor('[[乙]]').state })
    expect(instance.decorations).toEqual({
      ranges: [{ from: 0, to: 5, spec: { class: 'cm-wikilink' } }],
      sort: true,
    })
    expect(codeMirrorExtensionMocks.decorationMarks).toContainEqual({ class: 'cm-wikilink' })
  })

  it('在 [[ 后按笔记标题补全，并在文档与选区中写入闭合括号', () => {
    mountAdapter(false, undefined, () => [' 项目决策记录 ', '', '项目决策记录', '会议清单'])
    const source = completionSource()

    expect(source(completionContext('参考 [[项目'))).toEqual({
      from: 5,
      filter: false,
      options: [
        expect.objectContaining({
          label: '项目决策记录',
          apply: expect.any(Function) as unknown,
        }),
      ],
    })
    expect(source(completionContext('普通文本'))).toBeNull()
    expect(source(completionContext('[[不存在'))).toBeNull()

    const result = source(completionContext('参考 [['))
    if (result === null) {
      throw new Error('未返回补全结果')
    }
    expect(result.from).toBe(5)
    expect(result.options.map((option) => option.label)).toEqual(['项目决策记录', '会议清单'])

    const option = result.options[0]
    if (option === undefined) {
      throw new Error('缺少补全项')
    }
    const transactions: unknown[] = []
    const applyView = {
      state: {
        sliceDoc: (from: number, to: number) => '参考 [['.slice(from, to),
      },
      dispatch: (transaction: unknown) => {
        transactions.push(transaction)
      },
    }
    option.apply(applyView, option, 5, 7)
    expect(transactions[0]).toEqual({
      changes: { from: 5, to: 7, insert: '项目决策记录]]' },
      selection: { anchor: 13 },
    })

    const closingView = {
      state: {
        sliceDoc: () => ']]',
      },
      dispatch: (transaction: unknown) => {
        transactions.push(transaction)
      },
    }
    option.apply(closingView, option, 2, 4)
    expect(transactions[1]).toEqual({
      changes: { from: 2, to: 4, insert: '项目决策记录' },
      selection: { anchor: 8 },
    })
  })

  it('缺省标题候选或未处于 [[ 语法中时不返回补全项', () => {
    mountAdapter()
    const source = completionSource()
    expect(source(completionContext('[[项目'))).toBeNull()
    // 锚点、块与转义 ^ 都需先命中目标笔记正文，缺省时直接不给候选。
    expect(source(completionContext('[[甲#'))).toBeNull()
    expect(source(completionContext('[[甲^'))).toBeNull()
    expect(source(completionContext('[[甲\\^'))).toBeNull()
  })

  it('Tab 绑定接受补全候选，并原样返回 acceptCompletion 的结果', () => {
    mountAdapter()
    const bindings = extensions('bindings').flatMap(
      (item) => (item as { bindings: { key: string; run: () => boolean }[] }).bindings,
    )
    const tabBinding = bindings.find((binding) => binding.key === 'Tab')
    if (tabBinding === undefined) {
      throw new Error('缺少 Tab 键位')
    }
    codeMirrorAutocompleteMocks.acceptCompletion.mockReturnValueOnce(false)
    expect(tabBinding.run()).toBe(false)
    codeMirrorAutocompleteMocks.acceptCompletion.mockReturnValueOnce(true)
    expect(tabBinding.run()).toBe(true)
    expect(codeMirrorAutocompleteMocks.acceptCompletion).toHaveBeenCalledTimes(2)
  })

  it('选中文本后键入 * ~ ` 改为包裹选区，无选区与代码区内保持字面插入', () => {
    mountAdapter()
    interface WrapView {
      composing: boolean
      state: { doc: { toString: () => string } }
      dispatch: (transaction: unknown) => void
    }
    const handler = extension('inputHandler') as (
      view: WrapView,
      from: number,
      to: number,
      text: string,
    ) => boolean
    const transactions: unknown[] = []
    const viewFor = (content: string, composing = false): WrapView => ({
      composing,
      state: { doc: { toString: () => content } },
      dispatch: (transaction: unknown) => {
        transactions.push(transaction)
      },
    })

    expect(handler(viewFor('前文本后'), 1, 3, '*')).toBe(true)
    expect(transactions[0]).toEqual({
      changes: [
        { from: 1, insert: '*' },
        { from: 3, insert: '*' },
      ],
      selection: { anchor: 2, head: 4 },
    })

    // 保持选区再按一次同一符号会在两侧各再包一层，自然得到 ** / ~~。
    expect(handler(viewFor('*文本*'), 1, 3, '*')).toBe(true)
    expect(transactions[1]).toEqual({
      changes: [
        { from: 1, insert: '*' },
        { from: 3, insert: '*' },
      ],
      selection: { anchor: 2, head: 4 },
    })
    expect(handler(viewFor('前文本后'), 1, 3, '~')).toBe(true)
    expect(transactions[2]).toMatchObject({
      changes: [
        { from: 1, insert: '~' },
        { from: 3, insert: '~' },
      ],
    })

    // 反引号复用代码块命令：单行选区包裹行内代码、已包裹时再按一次取消。
    expect(handler(viewFor('前文本后'), 1, 3, '`')).toBe(true)
    expect(transactions[3]).toEqual({
      changes: { from: 1, to: 3, insert: '`文本`' },
      selection: { anchor: 2, head: 4 },
    })
    expect(handler(viewFor('`文本`'), 1, 3, '`')).toBe(true)
    expect(transactions[4]).toEqual({
      changes: { from: 0, to: 4, insert: '文本' },
      selection: { anchor: 0, head: 2 },
    })
    // 选区左侧紧邻反引号但右侧没有闭合时照常包裹。
    expect(handler(viewFor('`a`文本'), 3, 5, '`')).toBe(true)
    expect(transactions[5]).toEqual({
      changes: { from: 3, to: 5, insert: '`文本`' },
      selection: { anchor: 4, head: 6 },
    })

    // 多行选区键入反引号改为切换围栏，再按一次取消围栏而不是替换文本。
    expect(handler(viewFor('甲\n乙'), 0, 3, '`')).toBe(true)
    expect(transactions[6]).toEqual({
      changes: { from: 0, to: 3, insert: '```\n甲\n乙\n```' },
      selection: { anchor: 4, head: 7 },
    })
    expect(handler(viewFor('```\n甲\n乙\n```'), 4, 7, '`')).toBe(true)
    expect(transactions[7]).toEqual({
      changes: { from: 0, to: 11, insert: '甲\n乙\n' },
      selection: { anchor: 0, head: 3 },
    })

    // 无选区、多字符粘贴、非标记字符、IME 组合输入、代码区内与空操作选区都不拦截。
    expect(handler(viewFor('文本'), 1, 1, '*')).toBe(false)
    expect(handler(viewFor('文本'), 0, 2, '**')).toBe(false)
    expect(handler(viewFor('文本'), 0, 2, '_')).toBe(false)
    expect(handler(viewFor('文本', true), 0, 2, '*')).toBe(false)
    expect(handler(viewFor('```\n**粗**\n```'), 6, 7, '*')).toBe(false)
    expect(handler(viewFor('行内 `粗` 文本'), 4, 5, '*')).toBe(false)
    expect(handler(viewFor('前\n后'), 1, 2, '`')).toBe(false)
    expect(transactions).toHaveLength(8)
  })

  it('在 [[标题# 后按目标笔记正文补全小节，同名小节追加序号', () => {
    mountAdapter(
      false,
      undefined,
      () => ['项目决策记录'],
      (title) => (title === '项目决策记录' ? NOTE_CONTENT : undefined),
    )
    const source = completionSource()

    expect(source(completionContext('[[项目决策记录#'))).toEqual({
      from: 9,
      filter: false,
      options: [
        expect.objectContaining({ label: '总览' }),
        expect.objectContaining({ label: '小节' }),
        expect.objectContaining({ label: '小节#2' }),
      ],
    })

    // 目标写成 `标题^块` 时同样按标题取正文，且过滤串含 `#序号` 时也能命中。
    const scoped = source(completionContext('[[项目决策记录^块1#'))
    expect(scoped?.options.map((option) => option.label)).toEqual(['总览', '小节', '小节#2'])

    const filtered = source(completionContext('[[项目决策记录#小节#2'))
    if (filtered === null) {
      throw new Error('未返回小节补全结果')
    }
    expect(filtered.from).toBe(9)
    expect(filtered.options.map((option) => option.label)).toEqual(['小节#2'])
    const option = filtered.options[0]
    if (option === undefined) {
      throw new Error('缺少小节补全项')
    }
    const transactions: unknown[] = []
    option.apply(
      {
        state: { sliceDoc: () => ']]' },
        dispatch: (transaction: unknown) => {
          transactions.push(transaction)
        },
      },
      option,
      9,
      13,
    )
    expect(transactions[0]).toEqual({
      changes: { from: 9, to: 13, insert: '小节#2' },
      selection: { anchor: 13 },
    })

    expect(source(completionContext('[[#'))).toBeNull()
    expect(source(completionContext('[[项目决策记录#不存在'))).toBeNull()
    expect(source(completionContext('[[不存在#'))).toBeNull()
  })

  it('在 [[标题^ 后按目标笔记正文补全块 ID 并去重', () => {
    mountAdapter(
      false,
      undefined,
      () => ['项目决策记录'],
      (title) => (title === '项目决策记录' ? NOTE_CONTENT : undefined),
    )
    const source = completionSource()

    expect(source(completionContext('[[项目决策记录^'))).toEqual({
      from: 9,
      filter: false,
      options: [
        expect.objectContaining({ label: 'blockA' }),
        expect.objectContaining({ label: 'blockB' }),
      ],
    })

    const filtered = source(completionContext('[[项目决策记录^lockb'))
    if (filtered === null) {
      throw new Error('未返回块补全结果')
    }
    expect(filtered.options.map((option) => option.label)).toEqual(['blockB'])
    const option = filtered.options[0]
    if (option === undefined) {
      throw new Error('缺少块补全项')
    }
    const transactions: unknown[] = []
    option.apply(
      {
        state: { sliceDoc: () => '' },
        dispatch: (transaction: unknown) => {
          transactions.push(transaction)
        },
      },
      option,
      9,
      14,
    )
    expect(transactions[0]).toEqual({
      changes: { from: 9, to: 14, insert: 'blockB]]' },
      selection: { anchor: 17 },
    })

    expect(source(completionContext('[[^'))).toBeNull()
    expect(source(completionContext('[[不存在^'))).toBeNull()
    expect(source(completionContext('[[项目决策记录^不存在'))).toBeNull()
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

  it('按行号滚动到对应行并把光标移到行首，超出范围时夹紧到首尾行', () => {
    const { view } = mountAdapter()
    const mockView = codeMirrorMockState.view
    if (mockView === null) {
      throw new Error('编辑器实例未创建')
    }
    view.setContent('第一行\n第二行\n第三行')
    view.scrollToLine(2)
    expect(view.getSelection()).toEqual({ from: 4, to: 4 })
    expect(mockView.transactions.at(-1)?.effects).toEqual({
      scrollIntoView: { pos: 4, options: { y: 'start' } },
    })
    view.scrollToLine(99)
    expect(view.getSelection()).toEqual({ from: 8, to: 8 })
    view.scrollToLine(0)
    expect(view.getSelection()).toEqual({ from: 0, to: 0 })
  })
})
