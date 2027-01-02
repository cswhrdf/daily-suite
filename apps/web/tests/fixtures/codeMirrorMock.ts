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

interface MockPluginView {
  state: { doc: { toString: () => string } }
}

interface MockPluginUpdate {
  docChanged: boolean
  state: { doc: { toString: () => string } }
}

export interface MockPluginInstance {
  decorations: unknown
  update: (update: MockPluginUpdate) => void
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
  redoDepth: vi.fn<() => number>(() => 0),
  undo: vi.fn(),
  undoDepth: vi.fn<() => number>(() => 0),
}

export const codeMirrorAutocompleteMocks = {
  acceptCompletion: vi.fn<() => boolean>(() => true),
}

export const codeMirrorExtensionMocks: {
  autocompleteConfig: unknown
  pluginClass: (new (view: MockPluginView) => MockPluginInstance) | null
  pluginSpec: { decorations?: (plugin: MockPluginInstance) => unknown } | null
  decorationMarks: { class?: string }[]
  decorationSets: unknown[]
} = {
  autocompleteConfig: null,
  pluginClass: null,
  pluginSpec: null,
  decorationMarks: [],
  decorationSets: [],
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

  static inputHandler = {
    of: (handler: unknown) => ({ inputHandler: handler }),
  }

  static scrollIntoView = (
    pos: number,
    options?: unknown,
  ): { scrollIntoView: { pos: number; options: unknown } } => ({
    scrollIntoView: { pos, options },
  })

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

  setState(state: MockEditorState): void {
    this.state = state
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
  Decoration: {
    mark: (spec: { class?: string }) => {
      codeMirrorExtensionMocks.decorationMarks.push(spec)
      return {
        spec,
        range: (from: number, to: number) => ({ from, to, spec }),
      }
    },
    set: (ranges: unknown[], sort: boolean) => {
      const value = { ranges, sort }
      codeMirrorExtensionMocks.decorationSets.push(value)
      return value
    },
  },
  EditorView: MockEditorView,
  keymap: { of: (bindings: unknown[]) => ({ bindings }) },
  lineNumbers: () => 'lineNumbers',
  placeholder: (content: string) => ({ placeholder: content }),
  ViewPlugin: {
    fromClass: (
      cls: new (view: MockPluginView) => MockPluginInstance,
      spec: { decorations?: (plugin: MockPluginInstance) => unknown },
    ) => {
      codeMirrorExtensionMocks.pluginClass = cls
      codeMirrorExtensionMocks.pluginSpec = spec
      return { viewPlugin: { cls, spec } }
    },
  },
}

export const autocompleteModule = {
  acceptCompletion: codeMirrorAutocompleteMocks.acceptCompletion,
  autocompletion: (config: unknown) => {
    codeMirrorExtensionMocks.autocompleteConfig = config
    return { autocompletion: config }
  },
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
  redoDepth: codeMirrorCommandMocks.redoDepth,
  undo: codeMirrorCommandMocks.undo,
  undoDepth: codeMirrorCommandMocks.undoDepth,
}

export const markdownModule = { markdown: () => 'markdown' }

export const cssModule = { css: () => 'css' }

export const highlightTags = {
  atom: 'atom',
  attributeValue: 'attributeValue',
  blockComment: 'blockComment',
  bool: 'bool',
  brace: 'brace',
  bracket: 'bracket',
  className: 'className',
  color: 'color',
  comment: 'comment',
  constant: (tag: unknown) => `constant(${String(tag)})`,
  definitionKeyword: 'definitionKeyword',
  definitionOperator: 'definitionOperator',
  emphasis: 'emphasis',
  heading: 'heading',
  invalid: 'invalid',
  keyword: 'keyword',
  labelName: 'labelName',
  link: 'link',
  meta: 'meta',
  modifier: 'modifier',
  monospace: 'monospace',
  namespace: 'namespace',
  number: 'number',
  operatorKeyword: 'operatorKeyword',
  paren: 'paren',
  processingInstruction: 'processingInstruction',
  propertyName: 'propertyName',
  punctuation: 'punctuation',
  quote: 'quote',
  separator: 'separator',
  squareBracket: 'squareBracket',
  string: 'string',
  strikethrough: 'strikethrough',
  strong: 'strong',
  tagName: 'tagName',
  typeName: 'typeName',
  unit: 'unit',
  url: 'url',
  variableName: 'variableName',
}

export function resetCodeMirrorMock(): void {
  // 主题与高亮规格在模块加载时一次性生成，属于静态产物，重置时保留供用例断言。
  codeMirrorMockState.view = null
  codeMirrorCommandMocks.redo.mockReset()
  codeMirrorCommandMocks.redoDepth.mockReset().mockReturnValue(0)
  codeMirrorCommandMocks.undo.mockReset()
  codeMirrorCommandMocks.undoDepth.mockReset().mockReturnValue(0)
  codeMirrorAutocompleteMocks.acceptCompletion.mockReset().mockReturnValue(true)
  codeMirrorExtensionMocks.autocompleteConfig = null
  codeMirrorExtensionMocks.decorationMarks = []
  codeMirrorExtensionMocks.decorationSets = []
}
