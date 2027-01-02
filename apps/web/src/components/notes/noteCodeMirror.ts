import {
  acceptCompletion,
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
import { createMarkdownEdit, isInCodeContext } from '@/components/notes/markdownCommands'
import { extractBlockEntries } from '@/utils/noteBlocks'
import { extractMarkdownHeadings } from '@/utils/noteResolution'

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
  /** 按标题读取目标笔记正文，供 `[[标题#锚点` 与 `[[标题^块` 联想；缺省时只补全标题。 */
  getNoteContent?: (title: string) => string | undefined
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

/** 选中文本后可直接键入的内联标记字符；输入时改为包裹选区。 */
const INLINE_WRAP_CHARS = new Set(['*', '~', '`'])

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

/** 在 `[[` 语法内写入片段：光标后已有 `]]` 时不重复补闭合括号。 */
function applyWikilinkSegment(view: EditorView, segment: string, from: number, to: number): void {
  const hasClosing = view.state.sliceDoc(to, to + 2) === ']]'
  const insert = hasClosing ? segment : `${segment}]]`
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
  })
}

/** 定位最后一个未转义的 `^`：块引用分隔符，标题里的字面量 `^` 需写成 `\^`。 */
function lastUnescapedCaret(text: string): number {
  for (let index = text.length - 1; index >= 0; index -= 1) {
    if (text.charAt(index) !== '^') {
      continue
    }
    if (index > 0 && text.charAt(index - 1) === '\\') {
      continue
    }
    return index
  }
  return -1
}

function noteContentOf(
  title: string,
  getNoteContent?: (title: string) => string | undefined,
): string | undefined {
  if (title === '' || getNoteContent === undefined) {
    return undefined
  }
  return getNoteContent(title)
}

function titleCompletions(
  query: string,
  contentStart: number,
  getNoteTitles?: () => readonly string[],
): CompletionResult | null {
  const lowered = query.toLocaleLowerCase()
  const seen = new Set<string>()
  const options: Completion[] = []
  for (const rawTitle of getNoteTitles?.() ?? []) {
    const title = rawTitle.trim()
    if (title === '' || seen.has(title)) {
      continue
    }
    seen.add(title)
    if (!title.toLocaleLowerCase().includes(lowered)) {
      continue
    }
    options.push({
      label: title,
      apply: (view, _completion, from, to) => {
        applyWikilinkSegment(view, title, from, to)
      },
    })
  }
  if (options.length === 0) {
    return null
  }
  return { from: contentStart, options, filter: false }
}

function anchorCompletions(
  raw: string,
  hashIndex: number,
  contentStart: number,
  getNoteContent?: (title: string) => string | undefined,
): CompletionResult | null {
  const target = raw.slice(0, hashIndex)
  const caretIndex = lastUnescapedCaret(target)
  const title = (caretIndex === -1 ? target : target.slice(0, caretIndex)).trim()
  const content = noteContentOf(title, getNoteContent)
  if (content === undefined) {
    return null
  }
  const query = raw.slice(hashIndex + 1).toLocaleLowerCase()
  const occurrences = new Map<string, number>()
  const options: Completion[] = []
  for (const heading of extractMarkdownHeadings(content)) {
    // 同名小节按出现顺序追加 `#N` 后缀，首个小节保持纯标题，与解析层的序号回退一致。
    const ordinal = (occurrences.get(heading.text) ?? 0) + 1
    occurrences.set(heading.text, ordinal)
    const anchor = ordinal === 1 ? heading.text : `${heading.text}#${String(ordinal)}`
    if (query !== '' && !anchor.toLocaleLowerCase().includes(query)) {
      continue
    }
    options.push({
      label: anchor,
      apply: (view, _completion, from, to) => {
        applyWikilinkSegment(view, anchor, from, to)
      },
    })
  }
  if (options.length === 0) {
    return null
  }
  return { from: contentStart + hashIndex + 1, options, filter: false }
}

function blockCompletions(
  raw: string,
  caretIndex: number,
  contentStart: number,
  getNoteContent?: (title: string) => string | undefined,
): CompletionResult | null {
  const title = raw.slice(0, caretIndex).trim()
  const content = noteContentOf(title, getNoteContent)
  if (content === undefined) {
    return null
  }
  const query = raw.slice(caretIndex + 1).toLocaleLowerCase()
  const seen = new Set<string>()
  const options: Completion[] = []
  for (const entry of extractBlockEntries(content)) {
    if (seen.has(entry.id)) {
      continue
    }
    seen.add(entry.id)
    if (query !== '' && !entry.id.toLocaleLowerCase().includes(query)) {
      continue
    }
    options.push({
      label: entry.id,
      apply: (view, _completion, from, to) => {
        applyWikilinkSegment(view, entry.id, from, to)
      },
    })
  }
  if (options.length === 0) {
    return null
  }
  return { from: contentStart + caretIndex + 1, options, filter: false }
}

function createWikilinkCompletionSource(
  getNoteTitles?: () => readonly string[],
  getNoteContent?: (title: string) => string | undefined,
): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    const line = context.state.doc.lineAt(context.pos)
    const match = WIKILINK_QUERY_PATTERN.exec(context.state.sliceDoc(line.from, context.pos))
    if (match === null) {
      return null
    }
    const raw = match[0].slice(2)
    const contentStart = context.pos - raw.length
    const hashIndex = raw.indexOf('#')
    if (hashIndex !== -1) {
      return anchorCompletions(raw, hashIndex, contentStart, getNoteContent)
    }
    const caretIndex = lastUnescapedCaret(raw)
    if (caretIndex !== -1) {
      return blockCompletions(raw, caretIndex, contentStart, getNoteContent)
    }
    return titleCompletions(raw, contentStart, getNoteTitles)
  }
}

/**
 * 选中文本后键入 `*` / `~` / `` ` `` 的快捷处理。
 *
 * `*` 与 `~` 在选区两侧各插一个字符并保留内文选区（连续两次自然叠成 `**`/`~~`），
 * 位于围栏或行内代码内时交回字面插入；反引号复用代码块命令：单行选区切换行内代码、
 * 多行选区切换围栏，命令返回 null（如围栏行或纯换行选区）时交回字面插入。
 * 返回 true 时必须派发一次事务，否则浏览器已改动的 DOM 会与文档失同步。
 */
function handleInlineWrapInput(view: EditorView, from: number, to: number, text: string): boolean {
  if (view.composing || from === to || text.length !== 1 || !INLINE_WRAP_CHARS.has(text)) {
    return false
  }
  const content = view.state.doc.toString()
  if (text === '`') {
    const codeEdit = createMarkdownEdit(content, { from, to }, 'codeBlock')
    if (codeEdit === null) {
      return false
    }
    view.dispatch({
      changes: { from: codeEdit.from, to: codeEdit.to, insert: codeEdit.insert },
      selection: codeEdit.selection,
    })
    return true
  }
  if (isInCodeContext(content, from)) {
    return false
  }
  view.dispatch({
    changes: [
      { from, insert: text },
      { from: to, insert: text },
    ],
    selection: { anchor: from + 1, head: to + 1 },
  })
  return true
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
          {
            // 补全弹层打开时按 Tab 接受候选；未打开时 acceptCompletion 返回 false，
            // 事件继续交给后续键位与默认行为。
            key: 'Tab',
            run: acceptCompletion,
          },
        ]),
        history(),
        markdown(),
        syntaxHighlighting(noteHighlightStyle),
        autocompletion({
          override: [createWikilinkCompletionSource(options.getNoteTitles, options.getNoteContent)],
          icons: false,
        }),
        EditorView.inputHandler.of(handleInlineWrapInput),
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
