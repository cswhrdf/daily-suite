import type { ToolbarCommand } from '@/components/notes/editorToolbar'

export type MarkdownTextCommand = Exclude<ToolbarCommand, 'undo' | 'redo'>

export interface MarkdownSelection {
  from: number
  to: number
}

export interface MarkdownEdit {
  from: number
  insert: string
  selection: {
    anchor: number
    head: number
  }
  to: number
}

const LINE_PREFIXES = {
  blockquote: '> ',
  bulletList: '- ',
  heading: '## ',
  orderedList: '1. ',
} as const

function createInlineEdit(
  content: string,
  selection: MarkdownSelection,
  marker: string,
): MarkdownEdit {
  const from = Math.min(selection.from, selection.to)
  const to = Math.max(selection.from, selection.to)
  const selected = content.slice(from, to)
  const text = selected === '' ? '文本' : selected
  const textStart = from + marker.length
  return {
    from,
    to,
    insert: `${marker}${text}${marker}`,
    selection: { anchor: textStart, head: textStart + text.length },
  }
}

function createCodeBlockEdit(content: string, selection: MarkdownSelection): MarkdownEdit {
  const from = Math.min(selection.from, selection.to)
  const to = Math.max(selection.from, selection.to)
  const selected = content.slice(from, to)
  const text = selected === '' ? '代码' : selected
  const textStart = from + 4
  return {
    from,
    to,
    insert: `\`\`\`\n${text}\n\`\`\``,
    selection: { anchor: textStart, head: textStart + text.length },
  }
}

function createLineEdit(
  content: string,
  selection: MarkdownSelection,
  prefix: string,
): MarkdownEdit {
  const from = Math.min(selection.from, selection.to)
  const to = Math.max(selection.from, selection.to)
  const lineStart = content.lastIndexOf('\n', from - 1) + 1
  // 选区恰好止于下一行行首时，不为未选中的空行额外添加前缀。
  const replacementEnd = to > from && content[to - 1] === '\n' ? to - 1 : to
  const selectedLines = content.slice(lineStart, replacementEnd)
  const insert = selectedLines
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n')
  const cursor = from + prefix.length
  return {
    from: lineStart,
    to: replacementEnd,
    insert,
    selection:
      from === to
        ? { anchor: cursor, head: cursor }
        : { anchor: lineStart, head: lineStart + insert.length },
  }
}

/** 在选区（或光标处）插入指定文本，并将光标落在插入文本末尾。 */
export function createInsertEdit(selection: MarkdownSelection, text: string): MarkdownEdit {
  const from = Math.min(selection.from, selection.to)
  const to = Math.max(selection.from, selection.to)
  const cursor = from + text.length
  return {
    from,
    to,
    insert: text,
    selection: { anchor: cursor, head: cursor },
  }
}

/** 把工具栏格式命令转换成可撤销的单次 Markdown 文本变更。 */
export function createMarkdownEdit(
  content: string,
  selection: MarkdownSelection,
  command: MarkdownTextCommand,
): MarkdownEdit {
  if (command === 'bold') {
    return createInlineEdit(content, selection, '**')
  }
  if (command === 'italic') {
    return createInlineEdit(content, selection, '*')
  }
  if (command === 'codeBlock') {
    return createCodeBlockEdit(content, selection)
  }
  return createLineEdit(content, selection, LINE_PREFIXES[command])
}
