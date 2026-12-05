import { vi } from 'vitest'

interface MockEditorState {
  doc: string
  extensions: unknown[]
  selection: { main: { from: number; to: number } }
}

interface MockTransaction {
  changes?: { from: number; insert: string; to: number }
  effects?: unknown[]
  selection?: { anchor: number; head?: number }
}

export const codeMirrorMockState: {
  highlightSpec: unknown
  themeSpec: unknown
  view: MockEditorView | null
} = {
  highlightSpec: null,
  themeSpec: null,
  view: null,
}

export const codeMirrorCommandMocks = {
  redo: vi.fn(),
  undo: vi.fn(),
}

export class MockEditorView {
  static lineWrapping = 'lineWrapping'

  static contentAttributes = {
    of: (attributes: unknown) => ({ contentAttributes: attributes }),
  }

  static updateListener = {
    of: (listener: unknown) => ({ updateListener: listener }),
  }

  static editable = {
    of: (editable: boolean) => ({ editable }),
  }

  static theme(spec: unknown): unknown {
    codeMirrorMockState.themeSpec = spec
    return { theme: spec }
  }

  destroyed = false
  focused = false
  parent: HTMLElement
  state: MockEditorState
  transactions: MockTransaction[] = []

  constructor(options: { parent: HTMLElement; state: MockEditorState }) {
    this.parent = options.parent
    this.state = options.state
    codeMirrorMockState.view = this
  }

  destroy(): void {
    this.destroyed = true
  }

  dispatch(transaction: MockTransaction): void {
    this.transactions.push(transaction)
    if (transaction.changes !== undefined) {
      const { from, insert, to } = transaction.changes
      this.state.doc = `${this.state.doc.slice(0, from)}${insert}${this.state.doc.slice(to)}`
    }
    if (transaction.selection !== undefined) {
      this.state.selection.main = {
        from: transaction.selection.anchor,
        to: transaction.selection.head ?? transaction.selection.anchor,
      }
    }
  }

  focus(): void {
    this.focused = true
  }
}

class MockCompartment {
  of(value: unknown): unknown {
    return value
  }

  reconfigure(value: unknown): unknown {
    return { reconfigured: value }
  }
}

export const viewModule = {
  EditorView: MockEditorView,
  keymap: { of: (bindings: unknown[]) => ({ bindings }) },
  lineNumbers: () => 'lineNumbers',
}

export const stateModule = {
  Compartment: MockCompartment,
  EditorState: {
    create: (options: { doc: string; extensions: unknown[] }): MockEditorState => ({
      doc: options.doc,
      extensions: options.extensions,
      selection: { main: { from: 0, to: 0 } },
    }),
    readOnly: { of: (readOnly: boolean) => ({ readOnly }) },
  },
}

export const languageModule = {
  HighlightStyle: {
    define: (spec: unknown): unknown => {
      codeMirrorMockState.highlightSpec = spec
      return spec
    },
  },
  syntaxHighlighting: (style: unknown) => ({ syntaxHighlighting: style }),
}

export const commandsModule = {
  defaultKeymap: ['defaultKeymap'],
  history: () => 'history',
  historyKeymap: ['historyKeymap'],
  redo: codeMirrorCommandMocks.redo,
  undo: codeMirrorCommandMocks.undo,
}

export const markdownModule = { markdown: () => 'markdown' }

export const highlightTags = {
  attributeValue: 'attributeValue',
  bool: 'bool',
  comment: 'comment',
  emphasis: 'emphasis',
  heading: 'heading',
  invalid: 'invalid',
  keyword: 'keyword',
  link: 'link',
  meta: 'meta',
  monospace: 'monospace',
  number: 'number',
  processingInstruction: 'processingInstruction',
  quote: 'quote',
  string: 'string',
  strikethrough: 'strikethrough',
  strong: 'strong',
  typeName: 'typeName',
  url: 'url',
}

export function resetCodeMirrorMock(): void {
  // 主题与高亮规格在模块加载时一次性生成，属于静态产物，重置时保留供用例断言。
  codeMirrorMockState.view = null
  codeMirrorCommandMocks.redo.mockReset()
  codeMirrorCommandMocks.undo.mockReset()
}
