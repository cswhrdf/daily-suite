import type { NoteGraph } from '@/utils/noteGraph'
import {
  classifyEdgeRelation,
  classifyRelations,
  type GraphEdgeRelation,
  type GraphRelation,
  type NoteGraphology,
} from '@/utils/noteGraphology'

/** 主题色 token 映射（来自 Vuetify useTheme().current.value.colors）。 */
export type ThemeColorMap = Record<string, string>

/** 图谱调色板：全部来自运行时主题 token，不硬编码颜色。 */
export interface GraphPalette {
  node: Record<GraphRelation, string>
  edge: Record<GraphEdgeRelation, string>
  community: readonly string[]
  communityOverflow: string
  label: string
  surface: string
  ring: string
}

/** 社区外环在常规与 hover 状态下的颜色。 */
export interface CommunityRingColors {
  idle: string
  hover: string
}

/** 图谱视觉属性应用参数。 */
export interface GraphVisualOptions {
  focusId: number | null
  palette: GraphPalette
  communities: ReadonlyMap<string, number>
}

interface Coordinates {
  x: number
  y: number
}

/** 取景所需的归一化函数（对齐 sigma 的 NormalizationFunction）。 */
export interface GraphNormalization {
  (point: Coordinates): Coordinates
  ratio: number
}

/** 适配视口的相机状态。 */
export interface FitCameraState extends Coordinates {
  ratio: number
  angle: number
}

/** 由节点数决定的大图设置（仅包含与图谱规模相关的项）。 */
export interface GraphSigmaSettings {
  labelGridCellSize: number
  labelRenderedSizeThreshold: number
  hideEdgesOnMove: boolean
  hideLabelsOnMove: boolean
  enableEdgeEvents: boolean
  enableNodeDrag: boolean
  enableCameraRotation: boolean
  minCameraRatio: number
  maxCameraRatio: number
}

export const CURVATURE = 0.25

const RING_ALPHA = 0.55
const OVERFLOW_RING_ALPHA = 0.35
const NODE_INDIRECT_ALPHA = 0.6
const EDGE_INDIRECT_ALPHA = 0.45
const COMMUNITY_MIX_WEIGHT = 0.45
const FIT_PADDING_FACTOR = 1.15
const MIN_FIT_RATIO = 0.25
const DEFAULT_FIT_STATE: FitCameraState = { x: 0.5, y: 0.5, ratio: 1, angle: 0 }

type Rgb = [number, number, number]

function parseRgb(color: string): Rgb {
  const hex = color.startsWith('#') ? color.slice(1) : color
  const normalized = hex.length === 3 ? hex.replace(/./g, (char) => `${char}${char}`) : hex
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ]
}

function formatRgb([red, green, blue]: Rgb, alpha?: number): string {
  if (alpha === undefined) {
    return `rgb(${String(red)}, ${String(green)}, ${String(blue)})`
  }
  return `rgba(${String(red)}, ${String(green)}, ${String(blue)}, ${String(alpha)})`
}

/** 给颜色叠加上透明度（sigma 可解析的逗号分隔 rgba 字符串）。 */
export function withAlpha(color: string, alpha: number): string {
  return formatRgb(parseRgb(color), alpha)
}

/** 按权重混合两种颜色，权重为第一种颜色的占比。 */
export function mixColors(first: string, second: string, firstWeight: number): string {
  const left = parseRgb(first)
  const right = parseRgb(second)
  const mixChannel = (a: number, b: number): number =>
    Math.round(a * firstWeight + b * (1 - firstWeight))
  return formatRgb([
    mixChannel(left[0], right[0]),
    mixChannel(left[1], right[1]),
    mixChannel(left[2], right[2]),
  ])
}

/** 取运行时主题颜色 token；缺失即抛错，避免带着空颜色继续渲染。 */
export function requireToken(colors: ThemeColorMap, token: string): string {
  const value = colors[token]
  if (value === undefined) {
    throw new Error(`缺少主题颜色 token：${token}`)
  }
  return value
}

/** 从主题 token 生成图谱调色板（relation 主色、边色、10 槽社区色板与溢出兜底）。 */
export function resolveGraphPalette(colors: ThemeColorMap): GraphPalette {
  const primary = requireToken(colors, 'primary')
  const secondary = requireToken(colors, 'secondary')
  const surface = requireToken(colors, 'surface')
  const onSurface = requireToken(colors, 'on-surface')
  const onSurfaceVariant = requireToken(colors, 'on-surface-variant')
  const primaryContainer = requireToken(colors, 'primary-container')
  const success = requireToken(colors, 'success')
  const warning = requireToken(colors, 'warning')
  const error = requireToken(colors, 'error')
  const outline = requireToken(colors, 'outline')

  return {
    node: {
      current: primaryContainer,
      backlink: secondary,
      outlink: primary,
      indirect: withAlpha(onSurfaceVariant, NODE_INDIRECT_ALPHA),
    },
    edge: {
      backlink: secondary,
      outlink: primary,
      indirect: withAlpha(onSurfaceVariant, EDGE_INDIRECT_ALPHA),
    },
    community: [
      success,
      warning,
      error,
      mixColors(primary, surface, COMMUNITY_MIX_WEIGHT),
      mixColors(secondary, surface, COMMUNITY_MIX_WEIGHT),
      mixColors(success, surface, COMMUNITY_MIX_WEIGHT),
      mixColors(warning, surface, COMMUNITY_MIX_WEIGHT),
      mixColors(error, surface, COMMUNITY_MIX_WEIGHT),
      mixColors(primary, secondary, COMMUNITY_MIX_WEIGHT),
      mixColors(onSurfaceVariant, surface, NODE_INDIRECT_ALPHA),
    ],
    communityOverflow: outline,
    label: onSurface,
    surface,
    ring: primary,
  }
}

/** 计算社区外环颜色：常规 55% 透明、hover 100%，超出色槽用 outline 35% 兜底。 */
export function communityRingColors(palette: GraphPalette, rank: number): CommunityRingColors {
  const color = palette.community[rank]
  if (color === undefined) {
    return {
      idle: withAlpha(palette.communityOverflow, OVERFLOW_RING_ALPHA),
      hover: palette.communityOverflow,
    }
  }
  return { idle: withAlpha(color, RING_ALPHA), hover: color }
}

/** 按社区规模降序、同规模按最小节点 id 升序，为每个节点社区分配色槽序号。 */
export function rankCommunities(
  graph: NoteGraphology,
  communities: ReadonlyMap<string, number>,
): Map<string, number> {
  const stats = new Map<number, { size: number; minId: number }>()
  for (const [key, community] of communities) {
    const id = graph.getNodeAttribute(key, 'id')
    const existing = stats.get(community)
    if (existing === undefined) {
      stats.set(community, { size: 1, minId: id })
    } else {
      existing.size += 1
      existing.minId = Math.min(existing.minId, id)
    }
  }
  const ordered = [...stats.entries()]
    .sort(([, left], [, right]) => right.size - left.size || left.minId - right.minId)
    .map(([community]) => community)
  const ranks = new Map<string, number>()
  for (const [key, community] of communities) {
    ranks.set(key, ordered.indexOf(community))
  }
  return ranks
}

/** 节点尺寸：当前 14，反向/出链 9、2 跳 6，非焦点另加度数加成（上限 6）。 */
export function nodeSizeFor(relation: GraphRelation, degree: number): number {
  const bonus = Math.min(degree, 6) * 0.6
  switch (relation) {
    case 'current':
      return 14
    case 'backlink':
    case 'outlink':
      return 9 + bonus
    case 'indirect':
      return 6 + bonus
  }
}

/** 单个字符的视觉宽度：CJK 与全角字符计 2，其余计 1。 */
export function charVisualWidth(char: string): number {
  return char.charCodeAt(0) >= 0x2e80 ? 2 : 1
}

/** 按视觉宽度截断标题，超长时保留 `…` 结尾且总宽度不超过上限。 */
export function truncateToVisualWidth(title: string, maxWidth: number): string {
  let total = 0
  for (const char of title) {
    total += charVisualWidth(char)
  }
  if (total <= maxWidth) {
    return title
  }
  let width = 0
  let result = ''
  for (const char of title) {
    const charWidth = charVisualWidth(char)
    if (width + charWidth > maxWidth - 1) {
      break
    }
    result += char
    width += charWidth
  }
  return `${result}…`
}

/** 按 E2.1 规范决定节点标签：大图不显示 indirect，度数不足的 indirect 也不显示。 */
export function labelForNode(
  title: string,
  relation: GraphRelation,
  degree: number,
  largeGraph: boolean,
): string {
  if (largeGraph && relation === 'indirect') {
    return ''
  }
  if (relation === 'indirect' && degree < 2) {
    return ''
  }
  const maxWidth = relation === 'current' ? 24 : relation === 'indirect' ? 14 : 20
  return truncateToVisualWidth(title, maxWidth)
}

/** 按节点数分档的 forceatlas2 迭代次数上限。 */
export function forceIterationsFor(nodeCount: number): number {
  if (nodeCount <= 50) {
    return 300
  }
  if (nodeCount <= 150) {
    return 200
  }
  return 120
}

/** 按节点数决定 sigma 的标签密度、大图降级与交互设置。 */
export function sigmaSettingsFor(nodeCount: number): GraphSigmaSettings {
  const large = nodeCount > 100
  return {
    labelGridCellSize: large ? 120 : 60,
    labelRenderedSizeThreshold: large ? 10 : 8,
    hideEdgesOnMove: large,
    hideLabelsOnMove: large,
    enableEdgeEvents: !large,
    enableNodeDrag: false,
    enableCameraRotation: false,
    minCameraRatio: 0.05,
    maxCameraRatio: 8,
  }
}

function degreeMap(noteGraph: NoteGraph): Map<number, number> {
  const degrees = new Map<number, number>()
  for (const edge of noteGraph.edges) {
    if (edge.source === edge.target) {
      continue
    }
    degrees.set(edge.source, (degrees.get(edge.source) ?? 0) + 1)
    degrees.set(edge.target, (degrees.get(edge.target) ?? 0) + 1)
  }
  return degrees
}

/**
 * 把 relation、社区色、尺寸、标签、边样式与曲线标记写入 graphology 属性。
 * 颜色全部来自传入的调色板，供 sigma 的 styles 通过属性绑定读取。
 */
export function applyGraphVisualAttributes(
  graph: NoteGraphology,
  noteGraph: NoteGraph,
  options: GraphVisualOptions,
): void {
  const { focusId, palette, communities } = options
  const relations = classifyRelations(noteGraph, focusId)
  const ranks = rankCommunities(graph, communities)
  const degrees = degreeMap(noteGraph)
  const largeGraph = noteGraph.nodes.length > 300

  for (const key of graph.nodes()) {
    const attributes = graph.getNodeAttributes(key)
    const relation = relations.get(attributes.id) ?? 'indirect'
    const degree = degrees.get(attributes.id) ?? 0
    const rank = ranks.get(key) ?? 0
    const ring = communityRingColors(palette, rank)
    const isCurrent = relation === 'current'
    graph.mergeNodeAttributes(key, {
      relation,
      size: nodeSizeFor(relation, degree),
      color: palette.node[relation],
      label: labelForNode(attributes.title, relation, degree, largeGraph),
      labelColor: palette.label,
      backdropColor: palette.surface,
      backdropBorderColor: palette.ring,
      communityRank: rank,
      communityColor: isCurrent ? palette.node.current : ring.idle,
      communityColorHover: isCurrent ? palette.node.current : ring.hover,
    })
  }

  for (const edgeKey of graph.edges()) {
    const sourceKey = graph.source(edgeKey)
    const targetKey = graph.target(edgeKey)
    const relation = classifyEdgeRelation(focusId, {
      source: Number(sourceKey),
      target: Number(targetKey),
    })
    const curved = graph.hasDirectedEdge(targetKey, sourceKey)
    graph.mergeEdgeAttributes(edgeKey, {
      relation,
      size: relation === 'indirect' ? 1 : 2,
      color: palette.edge[relation],
      path: curved ? 'curved' : 'straight',
      head: 'arrow',
      tail: 'none',
      curvature: CURVATURE,
    })
  }
}

/** 计算适配视口与目标节点集合的相机状态；空集合返回整图默认取景。 */
export function computeFitState(
  graph: NoteGraphology,
  keys: readonly string[],
  normalization: GraphNormalization,
): FitCameraState {
  if (keys.length === 0) {
    return DEFAULT_FIT_STATE
  }
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const key of keys) {
    const attributes = graph.getNodeAttributes(key)
    const x = Number(attributes.x)
    const y = Number(attributes.y)
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const center = normalization({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 })
  const spanX = (maxX - minX) / normalization.ratio
  const spanY = (maxY - minY) / normalization.ratio
  const ratio = Math.max(Math.max(spanX, spanY) * FIT_PADDING_FACTOR, MIN_FIT_RATIO)
  return { x: center.x, y: center.y, ratio, angle: 0 }
}

/** 是否开启了系统「减少动态效果」偏好。 */
export function prefersReducedMotion(): boolean {
  if (typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
