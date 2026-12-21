/** 笔记互链解析辅助：L4 路径索引、路径优先回退与 L2 锚点小节提取。 */
import { sharedIndexKey } from '@/utils/noteGraph'

export interface FolderPathNode {
  id: number
  name: string
  parent_id: number | null
}

export interface NotePathNode {
  id: number
  title: string
  folder_id: number | null
}

export interface SharedFolderEntry {
  id: number
  title: string
  username: string
  folder_path: readonly string[] | null
}

const SEGMENT_SEPARATOR = '\u0000'
const TITLE_SEPARATOR = '\u0001'

function pathSegmentsKey(folderPath: readonly string[]): string {
  return folderPath.map((segment) => segment.trim()).join(SEGMENT_SEPARATOR)
}
export interface MarkdownHeading {
  level: number
  text: string
}
/** 自己的笔记路径索引键：文件夹路径 + 标题。 */
export function ownPathIndexKey(folderPath: readonly string[], title: string): string {
  return `${pathSegmentsKey(folderPath)}${TITLE_SEPARATOR}${title.trim()}`
}

/** 跨用户路径索引键：用户名 + 文件夹路径 + 标题。 */
export function sharedPathIndexKey(
  username: string,
  folderPath: readonly string[],
  title: string,
): string {
  return `${username.trim()}${SEGMENT_SEPARATOR}${pathSegmentsKey(folderPath)}${TITLE_SEPARATOR}${title.trim()}`
}

function folderChain(
  folderId: number,
  foldersById: ReadonlyMap<number, FolderPathNode>,
): string[] | null {
  const chain: string[] = []
  const seen = new Set<number>()
  let currentId: number | null = folderId
  while (currentId !== null) {
    if (seen.has(currentId)) {
      return null
    }
    seen.add(currentId)
    const folder = foldersById.get(currentId)
    if (folder === undefined) {
      return null
    }
    chain.unshift(folder.name)
    currentId = folder.parent_id
  }
  return chain
}

/** 构建自己笔记的「文件夹路径 + 标题 → 主键列表」索引；根目录与异常环不入索引。 */
export function buildOwnPathIndex(
  notes: readonly NotePathNode[],
  folders: readonly FolderPathNode[],
): ReadonlyMap<string, readonly number[]> {
  const foldersById = new Map(folders.map((folder) => [folder.id, folder]))
  const index = new Map<string, number[]>()
  for (const note of notes) {
    if (note.folder_id === null) {
      continue
    }
    const chain = folderChain(note.folder_id, foldersById)
    if (chain === null || chain.length === 0) {
      continue
    }
    const key = ownPathIndexKey(chain, note.title)
    const existing = index.get(key)
    if (existing === undefined) {
      index.set(key, [note.id])
    } else {
      existing.push(note.id)
    }
  }
  return index
}

/** 构建公开笔记的路径索引，跳过没有公开路径（`null` 或根目录）的条目。 */
export function buildSharedFolderPathIndex(
  entries: readonly SharedFolderEntry[],
): ReadonlyMap<string, readonly number[]> {
  const index = new Map<string, number[]>()
  for (const entry of entries) {
    if (entry.folder_path === null || entry.folder_path.length === 0) {
      continue
    }
    const key = sharedPathIndexKey(entry.username, entry.folder_path, entry.title)
    const existing = index.get(key)
    if (existing === undefined) {
      index.set(key, [entry.id])
    } else {
      existing.push(entry.id)
    }
  }
  return index
}

/** 构建公开笔记主键 → 文件夹路径字符串映射，供插入链接对话框回填路径。 */
export function buildSharedFolderPathMap(
  entries: readonly SharedFolderEntry[],
): ReadonlyMap<number, string> {
  const paths = new Map<number, string>()
  for (const entry of entries) {
    if (entry.folder_path === null || entry.folder_path.length === 0) {
      continue
    }
    paths.set(entry.id, entry.folder_path.map((segment) => segment.trim()).join('/'))
  }
  return paths
}

/** 返回文件夹主键对应的路径字符串；根目录、缺失或异常环返回空字符串。 */
export function folderPathOf(folderId: number | null, folders: readonly FolderPathNode[]): string {
  if (folderId === null) {
    return ''
  }
  const chain = folderChain(folderId, new Map(folders.map((folder) => [folder.id, folder])))
  return chain === null ? '' : chain.join('/')
}

function resolveWithPath(
  rawTitle: string,
  exactLookup: (title: string) => readonly number[] | undefined,
  pathLookup: (folderPath: readonly string[], title: string) => readonly number[] | undefined,
): readonly number[] {
  const title = rawTitle.trim()
  if (title === '') {
    return []
  }
  const exact = exactLookup(title)
  if (exact !== undefined && exact.length > 0) {
    return exact
  }
  if (!title.includes('/')) {
    return []
  }
  const segments = title.split('/').map((segment) => segment.trim())
  const found = new Set<number>()
  for (let depth = 1; depth < segments.length; depth += 1) {
    const folderPath = segments.slice(0, depth)
    const titleCandidate = segments.slice(depth).join('/').trim()
    if (folderPath.some((segment) => segment === '') || titleCandidate === '') {
      continue
    }
    const ids = pathLookup(folderPath, titleCandidate)
    if (ids !== undefined) {
      for (const id of ids) {
        found.add(id)
      }
    }
  }
  return [...found]
}

/**
 * 解析自己的目标标题：优先完整标题命中，未命中且含 `/` 时按文件夹路径逐层尝试。
 *
 * 完整标题优先保证既有 L1「标题可含 `/`」语义不被破坏；路径匹配收集所有
 * 可能的分段结果，多主键时交由调用方按歧义处理。
 */
export function resolveOwnTarget(
  title: string,
  titleIndex: ReadonlyMap<string, readonly number[]>,
  pathIndex: ReadonlyMap<string, readonly number[]>,
): readonly number[] {
  return resolveWithPath(
    title,
    (candidate) => titleIndex.get(candidate),
    (folderPath, candidate) => pathIndex.get(ownPathIndexKey(folderPath, candidate)),
  )
}

/** 解析跨用户目标标题：完整标题优先，未命中且含 `/` 时按公开文件夹路径尝试。 */
export function resolveSharedTarget(
  username: string,
  title: string,
  sharedIndex: ReadonlyMap<string, readonly number[]>,
  sharedPathIndex: ReadonlyMap<string, readonly number[]>,
): readonly number[] {
  return resolveWithPath(
    title,
    (candidate) => sharedIndex.get(sharedIndexKey(username, candidate)),
    (folderPath, candidate) =>
      sharedPathIndex.get(sharedPathIndexKey(username, folderPath, candidate)),
  )
}

interface HeadingLine extends MarkdownHeading {
  index: number
  line: number
}

function scanHeadingLines(content: string): HeadingLine[] {
  const headings: HeadingLine[] = []
  const lines = content.split(/\r?\n/)
  let fenceChar = ''
  let fenceLength = 0
  for (const [index, line] of lines.entries()) {
    if (fenceChar === '') {
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line)
      if (fenceMatch !== null) {
        const fence = fenceMatch[0].trimStart()
        fenceChar = fence.charAt(0)
        fenceLength = fence.length
        continue
      }
      const headingMatch = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(line)
      if (headingMatch === null) {
        continue
      }
      const raw = headingMatch[0]
      let level = 0
      while (raw.charAt(level) === '#') {
        level += 1
      }
      const text = raw
        .slice(level)
        .replace(/^[ \t]+/, '')
        .replace(/[ \t]*#*[ \t]*$/, '')
        .trim()
      if (text !== '') {
        headings.push({ level, text, index, line: index + 1 })
      }
      continue
    }
    const closeMatch = /^\s*(`{3,}|~{3,})\s*$/.exec(line)
    const closeFence = closeMatch?.[1] ?? ''
    if (closeFence !== '' && closeFence.startsWith(fenceChar) && closeFence.length >= fenceLength) {
      fenceChar = ''
      fenceLength = 0
    }
  }
  return headings
}

/** 带 1 起行号的 Markdown 标题，供目录跳转定位源码行。 */
export interface MarkdownHeadingLine extends MarkdownHeading {
  line: number
}

/** 提取 Markdown 中的全部 ATX 标题及行号，跳过围栏代码块并忽略空标题。 */
export function extractMarkdownHeadingLines(content: string): MarkdownHeadingLine[] {
  return scanHeadingLines(content).map((heading) => ({
    level: heading.level,
    text: heading.text,
    line: heading.line,
  }))
}

/** 提取 Markdown 中的全部 ATX 标题，跳过围栏代码块并忽略空标题。 */
export function extractMarkdownHeadings(content: string): MarkdownHeading[] {
  return extractMarkdownHeadingLines(content).map((heading) => ({
    level: heading.level,
    text: heading.text,
  }))
}

/** 小节锚点解析结果：`text` 是标题基名，`ordinal` 是 1 起的出现序号。 */
export interface SectionAnchor {
  text: string
  ordinal: number | null
}

/** 解析锚点文本：末尾 `#N`（N 为正整数）视为第 N 个同名小节，否则序号为 `null`。 */
export function parseSectionAnchor(anchor: string): SectionAnchor | null {
  const trimmed = anchor.trim()
  if (trimmed === '') {
    return null
  }
  const match = /^(.*)#([1-9][0-9]*)$/.exec(trimmed)
  if (match !== null) {
    const base = String(match[1]).trim()
    if (base !== '') {
      return { text: base, ordinal: Number(match[2]) }
    }
  }
  return { text: trimmed, ordinal: null }
}

/** 提取 Markdown 中指定标题的全部小节（按出现顺序），跳过围栏代码块。 */
export function extractMarkdownSections(content: string, headingText: string): string[] {
  const target = headingText.trim()
  if (target === '') {
    return []
  }
  const lines = content.split(/\r?\n/)
  const headings = scanHeadingLines(content)
  const sections: string[] = []
  for (const [position, heading] of headings.entries()) {
    if (heading.text !== target) {
      continue
    }
    const next = headings.slice(position + 1).find((candidate) => candidate.level <= heading.level)
    const end = next?.index ?? lines.length
    sections.push(lines.slice(heading.index, end).join('\n').trim())
  }
  return sections
}

/** 提取 Markdown 中指定锚点的小节：完整文本优先取首个，未命中再按 `#N` 取第 N 个。 */
export function extractMarkdownSection(content: string, anchor: string): string | null {
  const parsed = parseSectionAnchor(anchor)
  if (parsed === null) {
    return null
  }
  const exact = extractMarkdownSections(content, anchor.trim())[0]
  if (exact !== undefined) {
    return exact
  }
  if (parsed.ordinal === null) {
    return null
  }
  const sections = extractMarkdownSections(content, parsed.text)
  return sections[parsed.ordinal - 1] ?? null
}
