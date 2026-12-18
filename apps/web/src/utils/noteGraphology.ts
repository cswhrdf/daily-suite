import Graph from 'graphology'
import louvain from 'graphology-communities-louvain'
import { random } from 'graphology-layout'

import { hopsFrom, type NoteGraph, type NoteGraphEdge } from '@/utils/noteGraph'

/** 节点相对焦点的关系四态。 */
export type GraphRelation = 'current' | 'backlink' | 'outlink' | 'indirect'

/** 边相对焦点的关系三态（边没有 current）。 */
export type GraphEdgeRelation = 'backlink' | 'outlink' | 'indirect'

/** graphology 节点属性（含视觉层写入的 relation / 尺寸 / 颜色 / 标签）。 */
export interface GraphNodeAttributes {
  id: number
  title: string
  folderId: number | null
  x?: number
  y?: number
  community?: number
  communityRank?: number
  relation?: GraphRelation
  size?: number
  color?: string
  label?: string
  labelColor?: string
  backdropColor?: string
  backdropBorderColor?: string
  communityColor?: string
  communityColorHover?: string
}

/** graphology 边属性（含视觉层写入的 relation / 尺寸 / 颜色 / 路径与曲线）。 */
export interface GraphEdgeAttributes {
  title: string
  relation?: GraphEdgeRelation
  size?: number
  color?: string
  path?: 'straight' | 'curved'
  head?: string
  tail?: string
  curvature?: number
}

/** graphology 图谱实例类型。 */
export type NoteGraphology = Graph<GraphNodeAttributes, GraphEdgeAttributes>

/** 社区检测的默认随机种子，固定后同数据同划分。 */
export const DEFAULT_COMMUNITY_SEED = 1

/** 初始布局的默认随机种子，固定后同数据同初始坐标。 */
export const DEFAULT_LAYOUT_SEED = 1

/** mulberry32 确定性随机数生成器，返回 [0, 1) 区间的值。 */
function createSeededRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

/** 把图数据转换为 graphology 有向图；节点键为笔记主键字符串，边去重策略与 buildGraph 一致。 */
export function toGraphologyGraph(noteGraph: NoteGraph): NoteGraphology {
  const graph = new Graph<GraphNodeAttributes, GraphEdgeAttributes>({ type: 'directed' })
  for (const node of noteGraph.nodes) {
    graph.addNode(String(node.id), {
      id: node.id,
      title: node.title,
      folderId: node.folderId,
    })
  }
  const seenEdges = new Set<string>()
  for (const edge of noteGraph.edges) {
    const key = `${String(edge.source)}->${String(edge.target)}`
    if (seenEdges.has(key)) {
      continue
    }
    seenEdges.add(key)
    graph.addEdgeWithKey(key, String(edge.source), String(edge.target), { title: edge.title })
  }
  return graph
}

/** 用 Louvain 检测社区；固定种子的 rng 保证同数据同结果，并写回节点 community 属性。 */
export function detectCommunities(
  graph: NoteGraphology,
  options: { randomSeed?: number } = {},
): Map<string, number> {
  const randomSeed = options.randomSeed ?? DEFAULT_COMMUNITY_SEED
  const mapping = louvain(graph, { rng: createSeededRng(randomSeed) })
  const communities = new Map<string, number>()
  for (const [key, community] of Object.entries(mapping)) {
    communities.set(key, community)
    graph.setNodeAttribute(key, 'community', community)
  }
  return communities
}

/** 用固定种子的随机布局写入初始坐标，作为力导向布局的确定性起点。 */
export function applyInitialLayout(graph: NoteGraphology, options: { seed?: number } = {}): void {
  const seed = options.seed ?? DEFAULT_LAYOUT_SEED
  random.assign(graph, { rng: createSeededRng(seed) })
}

/** 计算单条边相对焦点的关系；焦点缺失或自环统一视为 indirect。 */
export function classifyEdgeRelation(
  focusId: number | null,
  edge: Pick<NoteGraphEdge, 'source' | 'target'>,
): GraphEdgeRelation {
  if (focusId === null || edge.source === edge.target) {
    return 'indirect'
  }
  if (edge.source === focusId) {
    return 'outlink'
  }
  if (edge.target === focusId) {
    return 'backlink'
  }
  return 'indirect'
}

/**
 * 计算每个节点相对焦点的关系。
 * 先用 hopsFrom 判定 1 跳邻接范围，再按有向边区分反向链接与出链（双向时反向链接优先）。
 */
export function classifyRelations(
  noteGraph: NoteGraph,
  focusId: number | null,
): Map<number, GraphRelation> {
  const hops = focusId === null ? new Map<number, number>() : hopsFrom(noteGraph, focusId)
  const relations = new Map<number, GraphRelation>()
  for (const node of noteGraph.nodes) {
    if (node.id === focusId) {
      relations.set(node.id, 'current')
      continue
    }
    if (hops.get(node.id) !== 1) {
      relations.set(node.id, 'indirect')
      continue
    }
    const isBacklink = noteGraph.edges.some(
      (edge) => edge.source === node.id && edge.target === focusId,
    )
    relations.set(node.id, isBacklink ? 'backlink' : 'outlink')
  }
  return relations
}

/** sigma 渲染组件的节点视觉属性。 */
export interface GraphVisualNode {
  id: number
  key: string
  title: string
  folderId: number | null
  relation: GraphRelation
  community: number
  communityRank: number
  size: number
  colorKey: string
  label: string | null
}

/** sigma 渲染组件的边视觉属性。 */
export interface GraphVisualEdge {
  key: string
  source: number
  target: number
  title: string
  relation: GraphEdgeRelation
  size: number
  colorKey: string
  curved: boolean
}
