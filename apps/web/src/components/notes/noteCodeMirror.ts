import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { Compartment, EditorState } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  keymap,
  lineNumbers,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'

import type { MarkdownEdit, MarkdownSelection } from '@/components/notes/markdownCommands'

export interface NoteCodeMirrorView {
  applyEdit: (edit: MarkdownEdit) => void
  destroy: () => void
  focus: () => void
  getContent: () => string
  getSelection: () => MarkdownSelection
  runHistory: (command: 'undo' | 'redo') => void
  scrollToLine: (line: number) => void
  setContent: (content: string) => void
  setDisabled: (disabled: boolean) => void
}

export interface NoteCodeMirrorOptions {
  ariaLabel: string
  content: string
  disabled: boolean
  /** 读取候选笔记标题，供 `[[` 补全实时取用；缺省时不提供补全项。 */
  getNoteTitles?: () => readonly string[]
  onChange: (content: string) => void
  onCursor?: (line: number, col: number) => void
  onSave: () => void
  parent: HTMLElement
}

export interface WikilinkRange {
  from: number
  to: number
}

const WIKILINK_QUERY_PATTERN = /\[\[([^[\]|\n]*)$/

const noteSourceEditorTheme = EditorView.theme({
  '&': {
    minHeight: 'var(--note-source-editor-min-height)',
    color: 'rgb(var(--v-theme-on-surface))',
    // 编辑区用次级底色与周边 surface 面板区分，聚焦时不再加外框。
    backgroundColor: 'rgb(var(--v-theme-surface-variant))',
    fontSize: '16px',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-content': {
    padding:
      'var(--v-style-spacing-5) var(--v-style-spacing-5) var(--v-style-spacing-8) var(--v-style-spacing-3)',
    caretColor: 'rgb(var(--v-theme-on-surface))',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'monospace',
    lineHeight: '1.75',
  },
  '.cm-gutters': {
    // 行号槽比正文略深，用派生色区分层次，不新增主题 token。
    backgroundColor:
      'color-mix(in srgb, rgb(var(--v-theme-surface)) 45%, rgb(var(--v-theme-surface-variant)))',
    color: 'rgb(var(--v-theme-on-surface-variant))',
    borderRight: 'var(--v-style-border-divider)',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    padding: '0 var(--v-style-spacing-2)',
    minWidth: 'var(--v-style-spacing-6)',
    textAlign: 'right',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'rgb(var(--v-theme-on-surface), 0.06)',
    color: 'rgb(var(--v-theme-on-surface))',
  },
  '.cm-cursor': {
    borderLeftColor: 'rgb(var(--v-theme-on-surface))',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'rgb(var(--v-theme-primary), 0.22)',
  },
  '.cm-activeLine': {
    backgroundColor: 'rgb(var(--v-theme-on-surface), 0.06)',
  },
  '.cm-placeholder': {
    color: 'rgb(var(--v-theme-on-surface-variant))',
  },
  '.cm-wikilink': {
    color: 'rgb(var(--v-theme-primary))',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
  },
})

const noteHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: 'rgb(var(--v-theme-primary))', fontWeight: '700' },
  { tag: tags.strong, color: 'rgb(var(--v-theme-on-surface))', fontWeight: '700' },
  { tag: tags.emphasis, color: 'rgb(var(--v-theme-secondary))', fontStyle: 'italic' },
  {
    tag: tags.strikethrough,
    color: 'rgb(var(--v-theme-on-surface-variant))',
    textDecoration: 'line-through',
  },
  {
    tag: tags.quote,
    color: 'rgb(var(--v-theme-on-surface-variant))',
    fontStyle: 'italic',
  },
  {
    tag: [tags.link, tags.url],
    color: 'rgb(var(--v-theme-primary))',
    textDecoration: 'underline',
  },
  { tag: tags.monospace, color: 'rgb(var(--v-theme-secondary))' },
  {
    tag: [tags.meta, tags.processingInstruction],
    color: 'rgb(var(--v-theme-on-surface-variant))',
  },
  { tag: tags.comment, color: 'rgb(var(--v-theme-on-surface-variant))', fontStyle: 'italic' },
  { tag: [tags.keyword, tags.typeName], color: 'rgb(var(--v-theme-primary))' },
  { tag: [tags.string, tags.attributeValue], color: 'rgb(var(--v-theme-success))' },
  { tag: [tags.number, tags.bool], color: 'rgb(var(--v-theme-secondary))' },
  { tag: tags.invalid, color: 'rgb(var(--v-theme-error))' },
])

/** 逐行扫描 `[[...]]` 语法块；未闭合的 `[[` 高亮到行尾，嵌套 `[[` 从后一个起点继续。 */
export function wikilinkRanges(text: string): WikilinkRange[] {
  const ranges: WikilinkRange[] = []
  let lineStart = 0
  for (const line of text.split('\n')) {
    let cursor = 0
    while (cursor < line.length) {
      const open = line.indexOf('[[', cursor)
      if (open === -1) {
        break
      }
      const close = line.indexOf(']]', open + 2)
      if (close === -1) {
        ranges.push({ from: lineStart + open, to: lineStart + line.length })
        break
      }
      if (line.slice(open + 2, close).includes('[')) {
        cursor = open + 1
        continue
      }
      ranges.push({ from: lineStart + open, to: lineStart + close + 2 })
      cursor = close + 2
    }
    lineStart += line.length + 1
  }
  return ranges
}

function wikilinkDecorations(text: string): DecorationSet {
  return Decoration.set(
    wikilinkRanges(text).map((range) =>
      Decoration.mark({ class: 'cm-wikilink' }).range(range.from, range.to),
    ),
    true,
  )
}

const wikilinkHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = wikilinkDecorations(view.state.doc.toString())
    }

    update(update: ViewUpdate): void {
      if (update.docChanged) {
        this.decorations = wikilinkDecorations(update.state.doc.toString())
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

function applyWikilinkTitle(view: EditorView, title: string, from: number, to: number): void {
  const hasClosing = view.state.sliceDoc(to, to + 2) === ']]'
  const insert = hasClosing ? title : `${title}]]`
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
  })
}

function createWikilinkCompletionSource(
  getNoteTitles?: () => readonly string[],
): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    const line = context.state.doc.lineAt(context.pos)
    const match = WIKILINK_QUERY_PATTERN.exec(context.state.sliceDoc(line.from, context.pos))
    if (match === null) {
      return null
    }
    const query = match[0].slice(2).toLocaleLowerCase()
    const seen = new Set<string>()
    const options: Completion[] = []
    for (const rawTitle of getNoteTitles?.() ?? []) {
      const title = rawTitle.trim()
      if (title === '' || seen.has(title)) {
        continue
      }
      seen.add(title)
      if (!title.toLocaleLowerCase().includes(query)) {
        continue
      }
      options.push({
        label: title,
        apply: (view, _completion, from, to) => {
          applyWikilinkTitle(view, title, from, to)
        },
      })
    }
    if (options.length === 0) {
      return null
    }
    return { from: context.pos - match[0].length + 2, options, filter: false }
  }
}

/** 建立源码编辑器；颜色全部引用应用主题变量，亮暗切换无需重建实例。 */
export function createNoteCodeMirror(options: NoteCodeMirrorOptions): NoteCodeMirrorView {
  const editable = new Compartment()
  const readOnly = new Compartment()
  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc: options.content,
      extensions: [
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              options.onSave()
              return true
            },
          },
        ]),
        history(),
        markdown(),
        syntaxHighlighting(noteHighlightStyle),
        autocompletion({
          override: [createWikilinkCompletionSource(options.getNoteTitles)],
          icons: false,
        }),
        wikilinkHighlightPlugin,
        noteSourceEditorTheme,
        lineNumbers(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': options.ariaLabel,
          'aria-multiline': 'true',
          'data-test': 'note-markdown-editor',
          role: 'textbox',
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            options.onChange(update.state.doc.toString())
          }
        }),
        // 光标位置单独上报：状态条的行列号只依赖选区，不需要新增视图方法。
        EditorView.updateListener.of((update) => {
          if (update.selectionSet || update.docChanged) {
            const pos = update.state.selection.main.head
            const line = update.state.doc.lineAt(pos)
            options.onCursor?.(line.number, pos - line.from + 1)
          }
        }),
        editable.of(EditorView.editable.of(!options.disabled)),
        readOnly.of(EditorState.readOnly.of(options.disabled)),
        keymap.of([...defaultKeymap, ...historyKeymap]),
      ],
    }),
  })

  return {
    applyEdit(edit) {
      view.dispatch({
        changes: { from: edit.from, to: edit.to, insert: edit.insert },
        selection: edit.selection,
        scrollIntoView: true,
      })
    },
    destroy() {
      view.destroy()
    },
    focus() {
      view.focus()
    },
    getContent() {
      return view.state.doc.toString()
    },
    getSelection() {
      const { from, to } = view.state.selection.main
      return { from, to }
    },
    runHistory(command) {
      if (command === 'undo') {
        undo(view)
      } else {
        redo(view)
      }
    },
    scrollToLine(line) {
      const lines = view.state.doc.toString().split('\n')
      const clamped = Math.min(Math.max(line, 1), lines.length)
      const offset = lines.slice(0, clamped - 1).reduce((total, text) => total + text.length + 1, 0)
      view.dispatch({
        selection: { anchor: offset },
        effects: EditorView.scrollIntoView(offset, { y: 'start' }),
      })
    },
    setContent(content) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
        selection: { anchor: content.length },
      })
    },
    setDisabled(disabled) {
      view.dispatch({
        effects: [
          editable.reconfigure(EditorView.editable.of(!disabled)),
          readOnly.reconfigure(EditorState.readOnly.of(disabled)),
        ],
      })
    },
  }
}
