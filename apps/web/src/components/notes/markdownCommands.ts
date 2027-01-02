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

const FENCE_PATTERN = /^\s*(`{3,}|~{3,})/

/** 判断位置是否位于围栏代码块内（不含行内代码）。 */
function isInFencedBlock(content: string, position: number): boolean {
  const lastNewline = content.lastIndexOf('\n', position - 1)
  const precedingLines = content
    .slice(0, lastNewline + 1)
    .split('\n')
    .slice(0, -1)
  let inFence = false
  for (const line of precedingLines) {
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence
    }
  }
  return inFence
}

/** 判断位置是否落在围栏代码块或行内代码内：命中时内联命令只包裹，不做取消。 */
export function isInCodeContext(content: string, position: number): boolean {
  if (isInFencedBlock(content, position)) {
    return true
  }
  const lastNewline = content.lastIndexOf('\n', position - 1)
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

interface LineBounds {
  start: number
  end: number
}

/** 返回包含指定偏移的整行起止（不含行尾换行符）。 */
function lineBounds(content: string, index: number): LineBounds {
  const start = index === 0 ? 0 : content.lastIndexOf('\n', index - 1) + 1
  const newlineIndex = content.indexOf('\n', index)
  return { start, end: newlineIndex === -1 ? content.length : newlineIndex }
}

/** 单行按引用状态切换：空行跳过，已引用行只剥一层 `>`，未引用行补 `> `。 */
function toggleQuoteLine(line: string, removing: boolean): string {
  if (line.trim() === '') {
    return line
  }
  if (removing) {
    return line.replace(/^> ?/, '')
  }
  return line.startsWith('>') ? line : `> ${line}`
}

/** 引用切换：选区非空行全已引用时剥一层 `>`，否则只给未引用行补 `> `。 */
function createBlockquoteEdit(content: string, selection: MarkdownSelection): MarkdownEdit {
  const from = Math.min(selection.from, selection.to)
  const to = Math.max(selection.from, selection.to)
  const lineStart = from === 0 ? 0 : content.lastIndexOf('\n', from - 1) + 1
  const newlineAfter = content.indexOf('\n', from)
  const lineEnd = newlineAfter === -1 ? content.length : newlineAfter
  const replacementEnd = from === to ? lineEnd : content.charAt(to - 1) === '\n' ? to - 1 : to
  const lines = content.slice(lineStart, replacementEnd).split('\n')
  const filledLines = lines.filter((line) => line.trim() !== '')
  const removing = filledLines.length > 0 && filledLines.every((line) => line.startsWith('>'))
  const insert = lines.map((line) => toggleQuoteLine(line, removing)).join('\n')
  if (from !== to) {
    return {
      from: lineStart,
      to: replacementEnd,
      insert,
      selection: { anchor: lineStart, head: lineStart + insert.length },
    }
  }
  const cursor = Math.max(lineStart, from + insert.length - (replacementEnd - lineStart))
  return {
    from: lineStart,
    to: replacementEnd,
    insert,
    selection: { anchor: cursor, head: cursor },
  }
}

/** 行内代码切换：单行选区已由等长反引号段包裹时剥一层，其余情况一律包裹。 */
function createInlineCodeEdit(content: string, from: number, to: number): MarkdownEdit {
  const selected = content.slice(from, to)
  if (!isInFencedBlock(content, from)) {
    const lead = adjacentRun(selected, 0, '`', 1)
    const trail = adjacentRun(selected, selected.length, '`', -1)
    if (lead >= 1 && lead === trail && selected.length > lead + trail) {
      const inner = selected.slice(1, selected.length - 1)
      if (inner.trim() === inner) {
        return {
          from,
          to,
          insert: inner,
          selection: { anchor: from, head: from + inner.length },
        }
      }
    }
    const before = adjacentRun(content, from, '`', -1)
    const after = adjacentRun(content, to, '`', 1)
    if (before >= 1 && before === after && selected.trim() === selected) {
      const openStart = from - 1
      return {
        from: openStart,
        to: to + 1,
        insert: selected,
        selection: { anchor: openStart, head: openStart + selected.length },
      }
    }
  }
  return createInlineEdit(content, { from, to }, '`')
}

interface FencePair {
  open: LineBounds
  close: LineBounds
}

/** 按出现顺序配对文档中的围栏行，未闭合的围栏忽略。 */
function fencePairs(content: string): FencePair[] {
  const pairs: FencePair[] = []
  let open: LineBounds | null = null
  let lineStart = 0
  for (;;) {
    const newlineIndex = content.indexOf('\n', lineStart)
    const lineEnd = newlineIndex === -1 ? content.length : newlineIndex
    if (FENCE_PATTERN.test(content.slice(lineStart, lineEnd))) {
      if (open === null) {
        open = { start: lineStart, end: lineEnd }
      } else {
        pairs.push({ open, close: { start: lineStart, end: lineEnd } })
        open = null
      }
    }
    if (newlineIndex === -1) {
      break
    }
    lineStart = newlineIndex + 1
  }
  return pairs
}

/**
 * 删掉一对围栏行并保留中间内容。
 *
 * `exact` 表示选区本身就是从开围栏行到关围栏行，此时选中整段中间内容；
 * 否则选区在围栏内部，按删掉的前缀长度平移原选区。
 */
function removeFencePair(
  content: string,
  pair: FencePair,
  selection: { from: number; to: number; exact: boolean },
): MarkdownEdit {
  const middle = content.slice(pair.open.end + 1, pair.close.start)
  const edit = {
    from: pair.open.start,
    to: pair.close.end < content.length ? pair.close.end + 1 : pair.close.end,
    insert: middle,
  }
  if (selection.exact) {
    return {
      ...edit,
      selection: { anchor: pair.open.start, head: pair.open.start + middle.length },
    }
  }
  const removedPrefix = pair.open.end + 1 - pair.open.start
  return {
    ...edit,
    selection: {
      anchor: selection.from - removedPrefix,
      head: selection.to - removedPrefix,
    },
  }
}

/**
 * 多行围栏切换：选区首尾行就是围栏行、或选区落在某个围栏块内部时删掉对应围栏行；
 * 只命中单侧围栏行时不动，其余情况包裹成围栏。
 */
function createFencedCodeEdit(content: string, from: number, to: number): MarkdownEdit | null {
  const firstLine = lineBounds(content, from)
  const lastLine = lineBounds(content, content.charAt(to - 1) === '\n' ? to - 1 : to)
  const pairs = fencePairs(content)
  const firstIsFence = FENCE_PATTERN.test(content.slice(firstLine.start, firstLine.end))
  const lastIsFence = FENCE_PATTERN.test(content.slice(lastLine.start, lastLine.end))
  if (firstIsFence || lastIsFence) {
    const selectedPair = pairs.find(
      (pair) => firstLine.start === pair.open.start && lastLine.start === pair.close.start,
    )
    if (selectedPair === undefined) {
      return null
    }
    return removeFencePair(content, selectedPair, { from, to, exact: true })
  }
  const enclosingPair = pairs.find(
    (pair) => from > pair.open.end && lastLine.start < pair.close.start,
  )
  if (enclosingPair !== undefined) {
    return removeFencePair(content, enclosingPair, { from, to, exact: false })
  }
  const selected = content.slice(from, to)
  const textStart = from + 4
  return {
    from,
    to,
    insert: `\`\`\`\n${selected}\n\`\`\``,
    selection: { anchor: textStart, head: textStart + selected.length },
  }
}

/** 代码块命令：单行选区切换行内代码，多行选区切换围栏，空选区插入围栏占位。 */
function createCodeBlockEdit(content: string, selection: MarkdownSelection): MarkdownEdit | null {
  const from = Math.min(selection.from, selection.to)
  const to = Math.max(selection.from, selection.to)
  if (from === to) {
    return {
      from,
      to,
      insert: '```\n代码\n```',
      selection: { anchor: from + 4, head: from + 6 },
    }
  }
  const selected = content.slice(from, to)
  const trimmed = selected.endsWith('\n') ? selected.slice(0, -1) : selected
  if (trimmed === '') {
    return null
  }
  if (!trimmed.includes('\n')) {
    const line = lineBounds(content, from)
    if (FENCE_PATTERN.test(content.slice(line.start, line.end))) {
      return null
    }
    return createInlineCodeEdit(content, from, from + trimmed.length)
  }
  return createFencedCodeEdit(content, from, to)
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

/** 把工具栏格式命令转换成可撤销的单次 Markdown 文本变更；空操作返回 null。 */
export function createMarkdownEdit(
  content: string,
  selection: MarkdownSelection,
  command: MarkdownTextCommand,
): MarkdownEdit | null {
  if (command === 'bold' || command === 'italic' || command === 'strikethrough') {
    return createFormatEdit(content, selection, command)
  }
  if (command === 'blockquote') {
    return createBlockquoteEdit(content, selection)
  }
  if (command === 'codeBlock') {
    return createCodeBlockEdit(content, selection)
  }
  return createLineEdit(content, selection, LINE_PREFIXES[command])
}
