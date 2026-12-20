/** 块引用（L3）相关的纯函数工具：块标记识别、索引统计与预览定位。 */
import MarkdownIt from 'markdown-it'

export const BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]+$/
export const BLOCK_MARKER_CLASS = 'note-block-marker'
export const BLOCK_HIGHLIGHT_CLASS = 'note-block-highlight'
export const BLOCK_HIGHLIGHT_DURATION_MS = 2400
export const BLOCK_HIGHLIGHT_REDUCED_DURATION_MS = 1800
export const BLOCK_CONTAINER_SELECTOR = 'p, li, pre, blockquote, h1, h2, h3, h4, h5, h6, td, th'

export interface BlockMarker {
  id: string
  index: number
}

export interface BlockEntry {
  id: string
  text: string
}

const BLOCK_SNIPPET_LIMIT = 60

function blockSnippet(text: string): string {
  const lastLine =
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .at(-1) ?? ''
  return lastLine.replace(/\s+/g, ' ').slice(0, BLOCK_SNIPPET_LIMIT)
}

/** 识别一行末尾的块标记：`^id` 前必须是行首或空白，且 ID 符合受限字符集。 */
export function trailingBlockMarker(line: string): BlockMarker | null {
  const trimmedEnd = line.trimEnd()
  const caret = trimmedEnd.lastIndexOf('^')
  if (caret === -1) {
    return null
  }
  if (caret > 0 && trimmedEnd[caret - 1] === '\\') {
    return null
  }
  if (caret > 0 && trimmedEnd[caret - 1] !== ' ' && trimmedEnd[caret - 1] !== '\t') {
    return null
  }
  const id = trimmedEnd.slice(caret + 1)
  if (id === '' || !BLOCK_ID_PATTERN.test(id)) {
    return null
  }
  return { id, index: caret }
}

/**
 * 从一段文本末尾剥离块标记。
 *
 * `allowEmptyPrefix` 为 false 时要求标记前还有非空正文（段落/列表行内标记）；
 * 为 true 时允许标记独占最后一行（代码块块标记）。
 */
export function stripTrailingBlockMarker(
  text: string,
  options: { allowEmptyPrefix: boolean },
): { id: string; text: string } | null {
  const lines = text.split('\n')
  let lastIndex = lines.length - 1
  while (lastIndex >= 0 && (lines[lastIndex] ?? '') === '') {
    lastIndex -= 1
  }
  if (lastIndex < 0) {
    return null
  }
  const line = lines[lastIndex] ?? ''
  const marker = trailingBlockMarker(line)
  if (marker === null) {
    return null
  }
  const before = line.slice(0, marker.index)
  if (!options.allowEmptyPrefix && before.trim() === '') {
    return null
  }
  lines[lastIndex] = before.replace(/[ \t]+$/, '')
  const stripped = lines
    .slice(0, lastIndex + 1)
    .join('\n')
    .replace(/\s+$/, '')
  return { id: marker.id, text: stripped }
}

/**
 * 按出现顺序提取 Markdown 正文中的全部块条目（ID 与摘要）。
 *
 * 普通行按行尾标记识别（要求标记前有非空正文），围栏代码块按最后一条非空
 * 代码行识别（允许标记独占一行），与预览块标记插件的解析口径一致。
 */
export function extractBlockEntries(content: string): BlockEntry[] {
  const entries: BlockEntry[] = []
  const lines = content.split(/\r?\n/)
  let fenceChar = ''
  let fenceLength = 0
  let codeLines: string[] = []
  for (const line of lines) {
    if (fenceChar === '') {
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line)
      if (fenceMatch !== null) {
        const fence = fenceMatch[1] ?? ''
        fenceChar = fence[0] ?? ''
        fenceLength = fence.length
        codeLines = []
        continue
      }
      const marker = trailingBlockMarker(line)
      const prefix = marker === null ? '' : line.slice(0, marker.index)
      if (marker !== null && prefix.trim() !== '') {
        entries.push({ id: marker.id, text: blockSnippet(prefix) })
      }
      continue
    }
    const closeMatch = /^\s*(`{3,}|~{3,})\s*$/.exec(line)
    const closeFence = closeMatch?.[1] ?? ''
    if (
      closeFence !== '' &&
      (closeFence[0] ?? '') === fenceChar &&
      closeFence.length >= fenceLength
    ) {
      const stripped = stripTrailingBlockMarker(codeLines.join('\n'), { allowEmptyPrefix: true })
      if (stripped !== null) {
        entries.push({ id: stripped.id, text: blockSnippet(stripped.text) })
      }
      fenceChar = ''
      fenceLength = 0
      codeLines = []
      continue
    }
    codeLines.push(line)
  }
  if (fenceChar !== '') {
    const stripped = stripTrailingBlockMarker(codeLines.join('\n'), { allowEmptyPrefix: true })
    if (stripped !== null) {
      entries.push({ id: stripped.id, text: blockSnippet(stripped.text) })
    }
  }
  return entries
}

/** 按出现顺序提取 Markdown 正文中的全部块 ID。 */
export function extractBlockIds(content: string): string[] {
  return extractBlockEntries(content).map((entry) => entry.id)
}

export interface BlockContentEntry {
  id: string
  content: string
}

let blockParser: MarkdownIt | null = null

function getBlockParser(): MarkdownIt {
  blockParser ??= new MarkdownIt()
  return blockParser
}

function rawLineBlock(
  lines: readonly string[],
  start: number,
  end: number,
  allowEmptyPrefix: boolean,
): string | null {
  const rawLines = lines.slice(start, end)
  const stripped = stripTrailingBlockMarker(rawLines.join('\n'), { allowEmptyPrefix })
  return stripped === null ? null : stripped.text
}

function rawFenceBlock(
  lines: readonly string[],
  start: number,
  end: number,
  bodyText: string,
): string {
  const rawLines = lines.slice(start, end)
  const opening = rawLines[0] ?? ''
  const lastIndex = rawLines.length - 1
  const lastLine = rawLines[lastIndex] ?? ''
  const hasClosing = lastIndex > 0 && /^\s*(`{3,}|~{3,})\s*$/.test(lastLine)
  const body = bodyText === '' ? [] : bodyText.split('\n')
  return [opening, ...body, ...(hasClosing ? [lastLine] : [])].join('\n')
}

/**
 * 提取 Markdown 中每个块的原始片段（去掉块标记，保留 Markdown 结构）。
 *
 * 使用 Markdown-it 的块级行映射定位标记所在的段落/列表项/引用段/代码块，
 * 确保嵌入块从被定位到的块本身作为首行，不带出前面的内容。
 */
export function extractBlockContents(content: string): BlockContentEntry[] {
  const lines = content.split(/\r?\n/)
  const tokens = getBlockParser().parse(content, {})
  const blocks: BlockContentEntry[] = []
  let rowMap: [number, number] | null = null
  for (const token of tokens) {
    if (token.type === 'tr_open') {
      rowMap = token.map === null ? null : [token.map[0], token.map[1]]
      continue
    }
    if (token.type === 'tr_close') {
      rowMap = null
      continue
    }
    if (token.type !== 'inline' && token.type !== 'fence' && token.type !== 'code_block') {
      continue
    }
    const allowEmptyPrefix = token.type !== 'inline'
    const stripped = stripTrailingBlockMarker(token.content, { allowEmptyPrefix })
    if (stripped === null) {
      continue
    }
    const map = token.map ?? rowMap
    let blockContent = stripped.text
    if (map !== null) {
      if (token.type === 'fence') {
        blockContent = rawFenceBlock(lines, map[0], map[1], stripped.text)
      } else {
        blockContent = rawLineBlock(lines, map[0], map[1], allowEmptyPrefix) ?? stripped.text
      }
    }
    blocks.push({ id: stripped.id, content: blockContent })
  }
  return blocks
}

/** 提取唯一指定块 ID 的原始 Markdown；缺失或重复时返回 `null`。 */
export function extractBlockContent(content: string, blockId: string): string | null {
  const matches = extractBlockContents(content).filter((block) => block.id === blockId)
  if (matches.length !== 1) {
    return null
  }
  return matches[0]?.content ?? null
}

/** 统计指定块 ID 在正文中出现的次数，用于判断缺失与重复。 */
export function countBlockId(content: string, blockId: string): number {
  return extractBlockIds(content).filter((id) => id === blockId).length
}

/** 在预览根节点内查找首个指定块 ID 的标记元素。 */
export function findBlockMarker(root: HTMLElement, blockId: string): HTMLElement | null {
  return (
    [...root.querySelectorAll<HTMLElement>(`.${BLOCK_MARKER_CLASS}`)].find(
      (element) => element.dataset['noteBlockId'] === blockId,
    ) ?? null
  )
}

/** 返回块标记对应的块级容器，优先匹配语义块元素或紧邻的前一个块元素。 */
export function resolveBlockContainer(marker: HTMLElement): HTMLElement {
  const container = marker.closest<HTMLElement>(BLOCK_CONTAINER_SELECTOR)
  if (container !== null) {
    return container
  }
  const previous = marker.previousElementSibling
  if (previous instanceof HTMLElement && previous.matches(BLOCK_CONTAINER_SELECTOR)) {
    return previous
  }
  return marker.parentElement ?? marker
}
