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

const INLINE_MARKERS = {
  bold: '**',
  italic: '*',
  strikethrough: '~~',
} as const

type InlineCommand = keyof typeof INLINE_MARKERS

/** 判断位置是否落在围栏代码块或行内代码内：命中时内联命令只包裹，不做取消。 */
export function isInCodeContext(content: string, position: number): boolean {
  const lastNewline = content.lastIndexOf('\n', position - 1)
  const precedingLines = content
    .slice(0, lastNewline + 1)
    .split('\n')
    .slice(0, -1)
  let inFence = false
  for (const line of precedingLines) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence
    }
  }
  if (inFence) {
    return true
  }
  let backticks = 0
  for (const char of content.slice(lastNewline + 1, position)) {
    if (char === '`') {
      backticks += 1
    }
  }
  return backticks % 2 === 1
}

/** 统计紧邻某位置一侧的同字符连续段长度：`direction` 为 -1 向左、1 向右。 */
function adjacentRun(content: string, index: number, char: string, direction: -1 | 1): number {
  let count = 0
  while (content.charAt(direction === -1 ? index - count - 1 : index + count) === char) {
    count += 1
  }
  return count
}

interface CharRun {
  start: number
  end: number
}

/** 扫描一行中某字符的极大连续段。 */
function charRuns(line: string, char: string): CharRun[] {
  const runs: CharRun[] = []
  let index = 0
  while (index < line.length) {
    if (line.charAt(index) !== char) {
      index += 1
      continue
    }
    const start = index
    while (line.charAt(index) === char) {
      index += 1
    }
    runs.push({ start, end: index })
  }
  return runs
}

/**
 * 判断两侧同字符连续段是否构成一层内联格式，返回每侧需要移除的字符数。
 *
 * 斜体按星号段长度的奇偶判定：两侧等长且为奇数时视为已倾斜（`***粗***` 里加粗
 * 与斜体叠加，再点斜体只剥一层单星；`**粗**` 为偶数段，视为未倾斜）；加粗与
 * 删除线只要求两侧连续段都不短于标记长度。
 */
function inlineLayer(command: InlineCommand, before: number, after: number): number | null {
  if (command === 'italic') {
    return before === after && before % 2 === 1 ? 1 : null
  }
  const size = INLINE_MARKERS[command].length
  return before >= size && after >= size ? size : null
}

/** 空选区时按光标左右最近的标记段判定外层标记，命中则去掉一层并把光标留在内文原偏移。 */
function unwrapEnclosing(
  content: string,
  caret: number,
  command: InlineCommand,
  marker: string,
): MarkdownEdit | null {
  const lineStart = content.lastIndexOf('\n', caret - 1) + 1
  const newlineIndex = content.indexOf('\n', caret)
  const lineEnd = newlineIndex === -1 ? content.length : newlineIndex
  const line = content.slice(lineStart, lineEnd)
  const caretInLine = caret - lineStart
  const runs = charRuns(line, marker.charAt(0))
  // 斜体看最近两段星号（奇偶判定）；加粗与删除线跳过短于标记的杂星段。
  const usable =
    command === 'italic' ? runs : runs.filter((run) => run.end - run.start >= marker.length)
  let left: CharRun | undefined
  let right: CharRun | undefined
  for (const run of usable) {
    if (run.end <= caretInLine) {
      left = run
      continue
    }
    if (run.start >= caretInLine) {
      right = run
      break
    }
  }
  if (left === undefined || right === undefined) {
    return null
  }
  const layer = inlineLayer(command, left.end - left.start, right.end - right.start)
  if (layer === null) {
    return null
  }
  const inner = line.slice(left.end, right.start)
  if (inner.trim() !== inner) {
    return null
  }
  const openStart = lineStart + left.end - layer
  const caretOffset = openStart + (caretInLine - left.end)
  return {
    from: openStart,
    to: lineStart + right.start + layer,
    insert: inner,
    selection: { anchor: caretOffset, head: caretOffset },
  }
}

/** 已格式化时取消外层标记，其余情况一律包裹；只增删标记本身，不改写内文。 */
function unwrapInline(
  content: string,
  from: number,
  to: number,
  command: InlineCommand,
  marker: string,
): MarkdownEdit | null {
  if (from === to) {
    return unwrapEnclosing(content, from, command, marker)
  }
  const selected = content.slice(from, to)
  const char = marker.charAt(0)
  const lead = adjacentRun(selected, 0, char, 1)
  const trail = adjacentRun(selected, selected.length, char, -1)
  const selectedLayer = inlineLayer(command, lead, trail)
  if (selectedLayer !== null && selected.length > selectedLayer * 2) {
    const inner = selected.slice(selectedLayer, selected.length - selectedLayer)
    return {
      from,
      to,
      insert: inner,
      selection: { anchor: from, head: from + inner.length },
    }
  }
  const before = adjacentRun(content, from, char, -1)
  const after = adjacentRun(content, to, char, 1)
  const surroundingLayer = inlineLayer(command, before, after)
  if (surroundingLayer === null) {
    return null
  }
  const openStart = from - surroundingLayer
  return {
    from: openStart,
    to: to + surroundingLayer,
    insert: selected,
    selection: { anchor: openStart, head: openStart + selected.length },
  }
}

function createFormatEdit(
  content: string,
  selection: MarkdownSelection,
  command: InlineCommand,
): MarkdownEdit {
  const marker: string = INLINE_MARKERS[command]
  const from = Math.min(selection.from, selection.to)
  const to = Math.max(selection.from, selection.to)
  if (!isInCodeContext(content, from)) {
    const unwrapped = unwrapInline(content, from, to, command, marker)
    if (unwrapped !== null) {
      return unwrapped
    }
  }
  return createInlineEdit(content, selection, marker)
}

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
  if (command === 'bold' || command === 'italic' || command === 'strikethrough') {
    return createFormatEdit(content, selection, command)
  }
  if (command === 'codeBlock') {
    return createCodeBlockEdit(content, selection)
  }
  return createLineEdit(content, selection, LINE_PREFIXES[command])
}
