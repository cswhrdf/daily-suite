import type { Note } from '@/api/notes'

/**
 * 解析出的 wiki 链接：``username`` 在跨用户引用（``@用户名/标题``）时为用户
 * 名，自己的笔记链接为 ``null``；``title`` 是目标标题，``label`` 是显示文本
 * （无别名时等于标题）。
 */
export interface WikilinkMatch {
  username: string | null
  title: string
  anchor: string | null
  label: string
}

/** 共享标题索引条目，与 ``GET /api/notes/shared/index/`` 的响应结构一致。 */
export interface SharedIndexEntry {
  id: number
  username: string
  title: string
}

/** 读取渲染层属性文本的兜底：空值返回空字符串。 */
export function attributeText(value: string | null): string {
  return value ?? ''
}

/** 解析渲染层写回的候选 ID 列表（逗号分隔）；空值或空白返回空数组。 */
export function parseNoteIdList(raw: string | null): number[] {
  if (raw === null || raw.trim() === '') {
    return []
  }
  return raw
    .split(',')
    .filter((value) => value.trim() !== '')
    .map((value) => Number(value.trim()))
}

/**
 * 解析 `[[...]]` 的内部原文，兼容自己的笔记、锚点与 `@用户名/标题` 跨用户引用。
 *
 * `|` 取最末一个分隔显示文本；`#` 取首个分隔锚点（锚点可继续包含 `#`）；
 * `@` 仅允许出现在目标开头，按首个 `/` 拆分为用户名与标题（标题可继续包含 `/`）；
 * 用户名或标题为空时回退为普通标题，锚点为空时省略。
 */
export function parseWikilink(raw: string): WikilinkMatch | null {
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed.includes('[') || trimmed.includes(']') || trimmed.includes('\n')) {
    return null
  }
  const separator = trimmed.lastIndexOf('|')
  const targetWithAnchor = separator === -1 ? trimmed : trimmed.slice(0, separator).trim()
  if (targetWithAnchor === '') {
    return null
  }
  const hashIndex = targetWithAnchor.indexOf('#')
  const target = hashIndex === -1 ? targetWithAnchor : targetWithAnchor.slice(0, hashIndex).trim()
  const rawAnchor = hashIndex === -1 ? '' : targetWithAnchor.slice(hashIndex + 1).trim()
  if (target === '') {
    return null
  }
  const anchor = rawAnchor === '' ? null : rawAnchor
  const rawLabel = separator === -1 ? '' : trimmed.slice(separator + 1).trim()
  if (target.startsWith('@')) {
    const slash = target.indexOf('/')
    if (slash !== -1) {
      const username = target.slice(1, slash).trim()
      const title = target.slice(slash + 1).trim()
      if (username !== '' && title !== '') {
        return { username, title, anchor, label: rawLabel === '' ? title : rawLabel }
      }
    }
  }
  return { username: null, title: target, anchor, label: rawLabel === '' ? target : rawLabel }
}

/** 按出现顺序提取正文中全部 wiki 链接；未闭合的 `[[` 直接结束扫描。 */
export function extractWikilinks(contentMd: string): WikilinkMatch[] {
  const matches: WikilinkMatch[] = []
  let cursor = 0
  while (cursor < contentMd.length) {
    const open = contentMd.indexOf('[[', cursor)
    if (open === -1) {
      break
    }
    const close = contentMd.indexOf(']]', open + 2)
    if (close === -1) {
      break
    }
    const parsed = parseWikilink(contentMd.slice(open + 2, close))
    if (parsed !== null) {
      matches.push(parsed)
    }
    cursor = close + 2
  }
  return matches
}

/** 标题 → 笔记主键列表；同名标题映射多个 ID，供歧义解析。 */
export function buildTitleIndex(notes: readonly Note[]): Map<string, readonly number[]> {
  const index = new Map<string, number[]>()
  for (const note of notes) {
    const key = note.title.trim()
    const existing = index.get(key)
    if (existing === undefined) {
      index.set(key, [note.id])
    } else {
      existing.push(note.id)
    }
  }
  return index
}

/** 跨用户链接与共享索引共用的复合键：用户名 + 空字符分隔 + 标题。 */
export function sharedIndexKey(username: string, title: string): string {
  return `${username.trim()}\u0000${title.trim()}`
}

/** `username + title` → 公开笔记主键列表；同作者同标题映射多个 ID，供歧义解析。 */
export function buildSharedIndex(
  entries: readonly SharedIndexEntry[],
): Map<string, readonly number[]> {
  const index = new Map<string, number[]>()
  for (const entry of entries) {
    const key = sharedIndexKey(entry.username, entry.title)
    const existing = index.get(key)
    if (existing === undefined) {
      index.set(key, [entry.id])
    } else {
      existing.push(entry.id)
    }
  }
  return index
}

export interface NoteGraphNode {
  id: number
  title: string
  folderId: number | null
}

export interface NoteGraphEdge {
  source: number
  target: number
  title: string
}

export interface NoteGraph {
  nodes: NoteGraphNode[]
  edges: NoteGraphEdge[]
}

export type NoteGraphScope = { type: 'all' } | { type: 'focus'; focusId: number; hops: number }

export function buildGraph(notes: readonly Note[], scope: NoteGraphScope): NoteGraph {
  const titleIndex = buildTitleIndex(notes)
  const nodes: NoteGraphNode[] = notes.map((note) => ({
    id: note.id,
    title: note.title,
    folderId: note.folder_id,
  }))
  const edges: NoteGraphEdge[] = []
  const seenEdges = new Set<string>()
  for (const note of notes) {
    for (const link of extractWikilinks(note.content_md)) {
      if (link.username !== null) {
        continue
      }
      const ids = titleIndex.get(link.title)
      if (ids?.length !== 1) {
        continue
      }
      for (const target of ids) {
        const key = `${String(note.id)}->${String(target)}`
        if (seenEdges.has(key)) {
          continue
        }
        seenEdges.add(key)
        edges.push({ source: note.id, target, title: link.title })
      }
    }
  }
  const graph: NoteGraph = { nodes, edges }
  if (scope.type === 'all') {
    return graph
  }
  const reachable = neighbors(graph, scope.focusId, scope.hops)
  return {
    nodes: nodes.filter((node) => reachable.has(node.id)),
    edges: edges.filter((edge) => reachable.has(edge.source) && reachable.has(edge.target)),
  }
}

/** 返回在正文中唯一引用到目标笔记的笔记列表（按传入顺序，排除目标自身）。 */
export function backlinksOf(notes: readonly Note[], targetId: number): Note[] {
  const target = notes.find((note) => note.id === targetId)
  if (target === undefined) {
    return []
  }
  const targetTitle = target.title.trim()
  if (notes.filter((note) => note.title.trim() === targetTitle).length !== 1) {
    return []
  }
  return notes.filter(
    (note) =>
      note.id !== targetId &&
      extractWikilinks(note.content_md).some(
        (link) => link.username === null && link.title === targetTitle,
      ),
  )
}

/** 无向 BFS 返回 startId 在 hops 跳内可达的节点集合（含自身），visited 集合防环。 */
export function neighbors(graph: NoteGraph, startId: number, hops: number): Set<number> {
  const adjacency = new Map<number, Set<number>>()
  const addNeighbor = (from: number, to: number): void => {
    let linked = adjacency.get(from)
    if (linked === undefined) {
      linked = new Set<number>()
      adjacency.set(from, linked)
    }
    linked.add(to)
  }
  for (const edge of graph.edges) {
    addNeighbor(edge.source, edge.target)
    addNeighbor(edge.target, edge.source)
  }
  const visited = new Set<number>([startId])
  let frontier: number[] = [startId]
  for (let depth = 0; depth < hops; depth += 1) {
    const next: number[] = []
    for (const current of frontier) {
      for (const neighbor of adjacency.get(current) ?? []) {
        if (visited.has(neighbor)) {
          continue
        }
        visited.add(neighbor)
        next.push(neighbor)
      }
    }
    frontier = next
  }
  return visited
}

/** 无向 BFS 距离：返回 startId 到各可达节点的跳数（含自身 0）。 */
export function hopsFrom(graph: NoteGraph, startId: number): Map<number, number> {
  const adjacency = new Map<number, Set<number>>()
  const addNeighbor = (from: number, to: number): void => {
    let linked = adjacency.get(from)
    if (linked === undefined) {
      linked = new Set<number>()
      adjacency.set(from, linked)
    }
    linked.add(to)
  }
  for (const edge of graph.edges) {
    addNeighbor(edge.source, edge.target)
    addNeighbor(edge.target, edge.source)
  }
  const distance = new Map<number, number>([[startId, 0]])
  let frontier: number[] = [startId]
  let depth = 0
  while (frontier.length > 0) {
    depth += 1
    const next: number[] = []
    for (const current of frontier) {
      for (const neighbor of adjacency.get(current) ?? []) {
        if (distance.has(neighbor)) {
          continue
        }
        distance.set(neighbor, depth)
        next.push(neighbor)
      }
    }
    frontier = next
  }
  return distance
}
