<script setup lang="ts">
import { layerBorder } from '@sigma/node-border'
import forceAtlas2 from 'graphology-layout-forceatlas2'
import { DEFAULT_STYLES, Sigma } from 'sigma'
import { extremityArrow, layerPlain, pathCurved, pathLine, sdfCircle } from 'sigma/rendering'
import type { EdgeDisplayData, NodeDisplayData } from 'sigma/types'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTheme } from 'vuetify'

import type { NoteGraph } from '@/utils/noteGraph'
import {
  applyInitialLayout,
  DEFAULT_COMMUNITY_SEED,
  DEFAULT_LAYOUT_SEED,
  detectCommunities,
  toGraphologyGraph,
  type GraphEdgeAttributes,
  type GraphNodeAttributes,
  type NoteGraphology,
} from '@/utils/noteGraphology'
import {
  applyGraphVisualAttributes,
  computeFitState,
  CURVATURE,
  forceIterationsFor,
  prefersReducedMotion,
  resolveGraphPalette,
  sigmaSettingsFor,
  type GraphPalette,
} from '@/utils/noteGraphVisual'

const props = defineProps<{
  graph: NoteGraph
  focusId: number | null
  ariaLabel: string
  scope?: 'local' | 'all'
}>()

const emit = defineEmits<{
  'open-note': [id: number]
  'hover-note': [id: number | null]
}>()

interface FocusPosition {
  x: number
  y: number
  size: number
}

interface GraphBuildResult {
  graph: NoteGraphology
  communities: ReadonlyMap<string, number>
  focusKey: string | null
}

type CanvasSigma = Sigma<GraphNodeAttributes, GraphEdgeAttributes>

const FOCUS_NODE_SIZE = 14
const FOCUS_ANIMATION_DURATION = 400
const LAYOUT_STAGE_PADDING = 48

const { t } = useI18n()
const theme = useTheme()
const container = ref<HTMLDivElement>()
const focusPosition = ref<FocusPosition | null>(null)

const palette = computed<GraphPalette>(() =>
  resolveGraphPalette(theme.current.value.colors as Record<string, string>),
)

const focusOverlayStyle = computed<Record<string, string> | undefined>(() => {
  const position = focusPosition.value
  if (position === null) {
    return undefined
  }
  return {
    '--focus-x': `${String(position.x)}px`,
    '--focus-y': `${String(position.y)}px`,
    '--focus-size': `${String(position.size)}px`,
  }
})

let sigmaInstance: CanvasSigma | null = null
let activeGraph: NoteGraphology = toGraphologyGraph({ nodes: [], edges: [] })
let activeCommunities: ReadonlyMap<string, number> = new Map()
let activeFocusKey: string | null = null
let hoveredNodeKey: string | null = null
let hoveredEdgeKey: string | null = null
let resizeObserver: ResizeObserver | null = null

function nodeReducer(key: string, data: NodeDisplayData): Partial<NodeDisplayData> {
  if (hoveredNodeKey !== null) {
    if (key === hoveredNodeKey) {
      return {
        size: data.size * 1.15,
        zIndex: 10,
        labelVisibility: 'visible',
        label: activeGraph.getNodeAttributes(key).title,
      }
    }
    if (key === activeFocusKey) {
      return {}
    }
    if (activeGraph.neighbors(hoveredNodeKey).includes(key)) {
      return {}
    }
    return { opacity: 0.25, label: '' }
  }
  if (hoveredEdgeKey !== null) {
    if (
      key === activeFocusKey ||
      activeGraph.source(hoveredEdgeKey) === key ||
      activeGraph.target(hoveredEdgeKey) === key
    ) {
      return {}
    }
    return { opacity: 0.25, label: '' }
  }
  return {}
}

function edgeReducer(edgeKey: string, data: EdgeDisplayData): Partial<EdgeDisplayData> {
  if (hoveredNodeKey !== null) {
    const touchesNode =
      activeGraph.source(edgeKey) === hoveredNodeKey ||
      activeGraph.target(edgeKey) === hoveredNodeKey
    if (touchesNode) {
      return { size: data.size + 1, zIndex: 10, opacity: 1 }
    }
    return { opacity: 0.15 }
  }
  if (hoveredEdgeKey !== null) {
    if (edgeKey === hoveredEdgeKey) {
      return { size: data.size + 1, zIndex: 10, opacity: 1 }
    }
    return { opacity: 0.15 }
  }
  return {}
}

function buildGraphData(): GraphBuildResult | null {
  if (props.graph.nodes.length === 0) {
    return null
  }
  const graph = toGraphologyGraph({
    nodes: props.graph.nodes,
    edges: props.graph.edges.filter((edge) => edge.source !== edge.target),
  })
  const communities = detectCommunities(graph, { randomSeed: DEFAULT_COMMUNITY_SEED })
  applyInitialLayout(graph, { seed: DEFAULT_LAYOUT_SEED })
  forceAtlas2.assign(graph, {
    iterations: forceIterationsFor(graph.order),
    settings: { barnesHutOptimize: graph.order > 50 },
  })
  applyGraphVisualAttributes(graph, props.graph, {
    focusId: props.focusId,
    palette: palette.value,
    communities,
  })
  const focusKey =
    props.focusId !== null && graph.hasNode(String(props.focusId)) ? String(props.focusId) : null
  return { graph, communities, focusKey }
}

function fitActiveCamera(instance: CanvasSigma, animate: boolean): void {
  const fitAll = props.scope === 'all'
  const keys =
    fitAll || activeFocusKey === null
      ? activeGraph.nodes()
      : [activeFocusKey, ...activeGraph.neighbors(activeFocusKey)]
  const state = computeFitState(activeGraph, keys, instance.getNormalizationFunction())
  const camera = instance.getCamera()
  if (animate && !prefersReducedMotion()) {
    void camera.animate(state, { duration: FOCUS_ANIMATION_DURATION })
  } else {
    camera.setState(state)
  }
}

function updateFocusOverlay(instance: CanvasSigma): void {
  if (activeFocusKey === null) {
    focusPosition.value = null
    return
  }
  const attributes = activeGraph.getNodeAttributes(activeFocusKey)
  const point = instance.graphToViewport({ x: Number(attributes.x), y: Number(attributes.y) })
  const size = instance.scaleSize(FOCUS_NODE_SIZE * 2, instance.getCamera().ratio)
  focusPosition.value = { x: point.x, y: point.y, size }
}

function bindEvents(instance: CanvasSigma): void {
  instance.on('clickNode', ({ node }) => {
    emit('open-note', Number(node))
  })
  instance.on('enterNode', ({ node }) => {
    hoveredNodeKey = node
    hoveredEdgeKey = null
    emit('hover-note', Number(node))
    instance.refresh()
  })
  instance.on('leaveNode', () => {
    hoveredNodeKey = null
    emit('hover-note', null)
    instance.refresh()
  })
  instance.on('enterEdge', ({ edge }) => {
    hoveredNodeKey = null
    hoveredEdgeKey = edge
    instance.refresh()
  })
  instance.on('leaveEdge', () => {
    hoveredEdgeKey = null
    instance.refresh()
  })
  instance.on('afterRender', () => {
    updateFocusOverlay(instance)
  })
}

function mountSigma(): void {
  const element = container.value
  if (element === undefined) {
    return
  }
  const instance = new Sigma(activeGraph, element, {
    primitives: {
      nodes: {
        shapes: [sdfCircle()],
        layers: [
          layerBorder({
            borders: [
              { size: 0.22, color: { attribute: 'communityColor' }, mode: 'relative' },
              { size: 0, color: { attribute: 'color' }, fill: true },
            ],
          }),
        ],
        variables: {
          communityColor: { type: 'color' as const, default: palette.value.ring },
        },
      },
      edges: {
        paths: [pathLine(), pathCurved()],
        extremities: [extremityArrow()],
        layers: [layerPlain()],
        variables: {
          curvature: { type: 'number' as const, default: CURVATURE },
        },
        defaultHead: 'arrow',
      },
    },
    styles: {
      nodes: {
        ...DEFAULT_STYLES.nodes,
        size: { attribute: 'size', defaultValue: 6 },
        color: { attribute: 'color', defaultValue: palette.value.node.indirect },
        label: { attribute: 'label', defaultValue: '' },
        labelColor: { attribute: 'labelColor', defaultValue: palette.value.label },
        labelSize: 12,
        labelPosition: 'below' as const,
        backdropColor: { attribute: 'backdropColor', defaultValue: palette.value.surface },
        backdropBorderColor: { attribute: 'backdropBorderColor', defaultValue: palette.value.ring },
        backdropBorderWidth: 2,
        communityColor: {
          whenState: 'isHovered' as const,
          then: { attribute: 'communityColorHover' },
          else: { attribute: 'communityColor' },
        },
      },
      edges: {
        ...DEFAULT_STYLES.edges,
        size: { attribute: 'size', defaultValue: 1 },
        color: { attribute: 'color', defaultValue: palette.value.edge.indirect },
        path: { attribute: 'path', defaultValue: 'straight' },
        head: { attribute: 'head', defaultValue: 'arrow' },
        tail: 'none',
        curvature: { attribute: 'curvature', defaultValue: CURVATURE },
      },
    },
    settings: {
      stagePadding: LAYOUT_STAGE_PADDING,
      // sigma v4 的 positions 模式把 size 当作图坐标半径；力导向坐标跨度只有几十，
      // 直接写 6~14 会让节点远大于坐标跨度并铺满画布。这里改用 screen 像素校准，
      // 节点仍按 zoomToSizeRatioFunction 随缩放变化。
      itemSizesReference: 'screen' as const,
      ...sigmaSettingsFor(activeGraph.order),
    },
    nodeReducer,
    edgeReducer,
  })
  sigmaInstance = instance
  bindEvents(instance)
  fitActiveCamera(instance, false)
  updateFocusOverlay(instance)
}

function syncGraph(animate: boolean): void {
  const data = buildGraphData()
  if (data === null) {
    activeGraph = toGraphologyGraph({ nodes: [], edges: [] })
    activeCommunities = new Map()
    activeFocusKey = null
    hoveredNodeKey = null
    hoveredEdgeKey = null
    focusPosition.value = null
    if (sigmaInstance !== null) {
      sigmaInstance.setGraph(activeGraph)
      sigmaInstance.refresh()
    }
    return
  }
  activeGraph = data.graph
  activeCommunities = data.communities
  activeFocusKey = data.focusKey
  hoveredNodeKey = null
  hoveredEdgeKey = null
  const instance = sigmaInstance
  if (instance === null) {
    mountSigma()
    return
  }
  instance.setGraph(activeGraph)
  instance.refresh()
  fitActiveCamera(instance, animate)
  updateFocusOverlay(instance)
}

function refreshVisualAttributes(): void {
  if (sigmaInstance === null) {
    return
  }
  if (props.graph.nodes.length === 0) {
    return
  }
  applyGraphVisualAttributes(activeGraph, props.graph, {
    focusId: props.focusId,
    palette: palette.value,
    communities: activeCommunities,
  })
  sigmaInstance.refresh()
}

function setupResizeObserver(): void {
  if (typeof ResizeObserver === 'undefined') {
    return
  }
  const element = container.value
  if (element === undefined) {
    return
  }
  resizeObserver = new ResizeObserver(() => {
    const instance = sigmaInstance
    if (instance === null) {
      return
    }
    instance.resize()
    fitActiveCamera(instance, false)
  })
  resizeObserver.observe(element)
}

onMounted(() => {
  setupResizeObserver()
  syncGraph(false)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (sigmaInstance !== null) {
    sigmaInstance.kill()
    sigmaInstance = null
  }
})

watch([() => props.graph, () => props.focusId, () => props.scope], () => {
  syncGraph(true)
})

watch(
  () => theme.current.value.colors,
  () => {
    refreshVisualAttributes()
  },
)
</script>

<template>
  <div class="notes-graph-canvas">
    <div
      ref="container"
      :aria-label="ariaLabel"
      class="notes-graph-canvas-stage"
      data-test="notes-graph-canvas"
      role="img"
    />
    <div
      v-show="focusPosition !== null"
      aria-hidden="true"
      class="notes-graph-focus-overlay"
      data-test="notes-graph-focus-overlay"
      :style="focusOverlayStyle"
    >
      <span class="notes-graph-focus-ring" data-test="notes-graph-focus-ring" />
      <span class="notes-graph-focus-badge" data-test="notes-graph-focus-badge">
        {{ t('notes.graph.currentBadge') }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.notes-graph-canvas {
  position: relative;
  width: 100%;
  height: min(64vh, 720px);
  min-height: 420px;
}

.notes-graph-canvas-stage {
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
  border-radius: var(--v-style-radius-lg);
}

.notes-graph-focus-overlay {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  border-radius: var(--v-style-radius-lg);
}

.notes-graph-focus-ring {
  position: absolute;
  top: var(--focus-y);
  left: var(--focus-x);
  width: var(--focus-size);
  height: var(--focus-size);
  border-radius: var(--v-style-radius-circle);
  box-shadow: 0 0 0 2px rgb(var(--v-theme-primary));
  transform: translate(-50%, -50%);
}

.notes-graph-focus-badge {
  position: absolute;
  top: calc(var(--focus-y) - var(--focus-size) / 2 - var(--v-style-spacing-1));
  left: calc(var(--focus-x) + var(--focus-size) / 2 + var(--v-style-spacing-1));
  padding: var(--v-style-spacing-0) var(--v-style-spacing-2);
  color: rgb(var(--v-theme-on-primary));
  font-size: 10px;
  font-weight: 500;
  line-height: 1.6;
  white-space: nowrap;
  background: rgb(var(--v-theme-primary));
  border-radius: var(--v-style-radius-full);
  transform: translateY(-100%);
}
</style>
