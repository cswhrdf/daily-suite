/** 块引用（L3）相关的纯函数工具：块标记识别、索引统计与预览定位。 */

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
 * 按出现顺序提取 Markdown 正文中的全部块 ID。
 *
 * 普通行按行尾标记识别（要求标记前有非空正文），围栏代码块按最后一条非空
 * 代码行识别（允许标记独占一行），与预览块标记插件的解析口径一致。
 */
export function extractBlockIds(content: string): string[] {
  const ids: string[] = []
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
      if (marker !== null && line.slice(0, marker.index).trim() !== '') {
        ids.push(marker.id)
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
        ids.push(stripped.id)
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
      ids.push(stripped.id)
    }
  }
  return ids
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
