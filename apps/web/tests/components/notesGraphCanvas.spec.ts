import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { EdgeDisplayData, NodeDisplayData } from 'sigma/types'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import NotesGraphCanvas from '@/components/notes/NotesGraphCanvas.vue'
import { THEME_COLORS } from '@/theme/colors'
import type { NoteGraph } from '@/utils/noteGraph'
import type { NoteGraphology } from '@/utils/noteGraphology'
import { computeFitState } from '@/utils/noteGraphVisual'

import { required } from '../utils/data'

interface MockCamera {
  ratio: number
  setState: ReturnType<typeof vi.fn>
  animate: ReturnType<typeof vi.fn>
}

const sigmaMock = vi.hoisted(() => {
  const normalization = Object.assign(
    (point: { x: number; y: number }) => ({ x: point.x, y: point.y }),
    { ratio: 1 },
  )
  class MockSigma {
    static instances: MockSigma[] = []
    graph: unknown
    container: HTMLElement
    options: Record<string, unknown>
    handlers = new Map<string, (payload: never) => void>()
    camera: MockCamera = {
      ratio: 1,
      setState: vi.fn(),
      animate: vi.fn(() => Promise.resolve()),
    }
    refresh = vi.fn()
    resize = vi.fn()
    kill = vi.fn()
    setGraph = vi.fn()
    graphToViewport = vi.fn(() => ({ x: 120, y: 80 }))
    scaleSize = vi.fn((size: number) => size)
    on = vi.fn((event: string, handler: (payload: never) => void) => {
      this.handlers.set(event, handler)
      return this
    })
    getCamera = vi.fn(() => this.camera)
    getNormalizationFunction = vi.fn(() => normalization)

    constructor(graph: unknown, container: HTMLElement, options: Record<string, unknown>) {
      this.graph = graph
      this.container = container
      this.options = options
      MockSigma.instances.push(this)
    }

    emit(event: string, payload: unknown): void {
      const handler = this.handlers.get(event)
      if (handler === undefined) {
        throw new Error(`未注册事件处理器：${event}`)
      }
      handler(payload as never)
    }
  }
  return { MockSigma }
})

const borderMock = vi.hoisted(() => ({ layerBorder: vi.fn() }))
const forceMock = vi.hoisted(() => ({ assign: vi.fn() }))
const themeState = vi.hoisted(() => ({
  current: null as { value: { colors: Record<string, string> } } | null,
}))
const mediaMocks = vi.hoisted(() => ({
  matchMedia: vi.fn<(query: string) => MediaQueryList>(),
}))

vi.mock('sigma', () => ({
  Sigma: sigmaMock.MockSigma,
  DEFAULT_STYLES: {
    nodes: { label: { attribute: 'label' } },
    edges: { label: { attribute: 'label' } },
  },
}))

vi.mock('sigma/rendering', () => ({
  sdfCircle: () => ({ name: 'circle' }),
  pathLine: () => ({ name: 'straight' }),
  pathCurved: () => ({ name: 'curved' }),
  extremityArrow: () => ({ name: 'arrow' }),
  layerPlain: () => ({ name: 'plain' }),
}))

vi.mock('@sigma/node-border', () => ({
  layerBorder: borderMock.layerBorder,
}))

vi.mock('graphology-layout-forceatlas2', () => ({
  default: { assign: forceMock.assign },
}))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  const { ref } = await import('vue')
  const { THEME_COLORS: colors } = await import('@/theme/colors')
  const current = ref<{ colors: Record<string, string> }>({ colors: { ...colors.light } })
  themeState.current = current
  return {
    ...actual,
    useTheme: () => ({ current }),
  }
})

class MockResizeObserver {
  static instances: MockResizeObserver[] = []
  observe = vi.fn()
  disconnect = vi.fn()
  callback: () => void

  constructor(callback: () => void) {
    this.callback = callback
    MockResizeObserver.instances.push(this)
  }

  trigger(): void {
    this.callback()
  }
}

function mediaQuery(matches: boolean): MediaQueryList {
  return { matches } as unknown as MediaQueryList
}

function nodeDisplayData(size: number): NodeDisplayData {
  return { size } as unknown as NodeDisplayData
}

function edgeDisplayData(size: number): EdgeDisplayData {
  return { size } as unknown as EdgeDisplayData
}

function graphFixture(): NoteGraph {
  return {
    nodes: [
      { id: 1, title: '焦点', folderId: null },
      { id: 2, title: '双向', folderId: null },
      { id: 3, title: '反向', folderId: null },
      { id: 4, title: '间接', folderId: null },
      { id: 5, title: '孤立', folderId: null },
    ],
    edges: [
      { source: 1, target: 2, title: '双向' },
      { source: 2, target: 1, title: '焦点' },
      { source: 2, target: 4, title: '间接' },
      { source: 3, target: 1, title: '焦点' },
    ],
  }
}

function emptyGraph(): NoteGraph {
  return { nodes: [], edges: [] }
}

async function mountCanvas(
  graph: NoteGraph,
  focusId: number | null = 1,
  scope: 'local' | 'all' = 'local',
): Promise<VueWrapper> {
  const wrapper = mount(NotesGraphCanvas, {
    attachTo: document.body,
    props: { graph, focusId, ariaLabel: '笔记关系图谱', scope },
  })
  await flushPromises()
  return wrapper
}

function latestInstance(): InstanceType<typeof sigmaMock.MockSigma> {
  return required(sigmaMock.MockSigma.instances.at(-1), 'Sigma 实例')
}

type NodeReducerFn = (key: string, data: NodeDisplayData) => Partial<NodeDisplayData>
type EdgeReducerFn = (key: string, data: EdgeDisplayData) => Partial<EdgeDisplayData>

function nodeReducerOf(instance: InstanceType<typeof sigmaMock.MockSigma>): NodeReducerFn {
  return instance.options['nodeReducer'] as NodeReducerFn
}

function edgeReducerOf(instance: InstanceType<typeof sigmaMock.MockSigma>): EdgeReducerFn {
  return instance.options['edgeReducer'] as EdgeReducerFn
}

function setThemeColors(colors: Record<string, string>): void {
  const theme = required(themeState.current, '主题 ref')
  theme.value = { colors }
}

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NotesGraphCanvas')
  void allure.layer('unit')
  void allure.severity('normal')
  sigmaMock.MockSigma.instances = []
  borderMock.layerBorder.mockReset()
  borderMock.layerBorder.mockImplementation((options: unknown) => ({ name: 'border', options }))
  forceMock.assign.mockReset()
  MockResizeObserver.instances = []
  vi.stubGlobal('ResizeObserver', MockResizeObserver)
  mediaMocks.matchMedia.mockReset()
  mediaMocks.matchMedia.mockReturnValue(mediaQuery(false))
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: mediaMocks.matchMedia,
  })
  setThemeColors({ ...THEME_COLORS.light })
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('NotesGraphCanvas', () => {
  it('实例化 Sigma、应用视觉属性与初始取景，并展示焦点叠加层', async () => {
    const wrapper = await mountCanvas(graphFixture(), 1)
    const instance = latestInstance()
    const graph = instance.graph as NoteGraphology

    expect(wrapper.get('[data-test="notes-graph-canvas"]').attributes('role')).toBe('img')
    expect(wrapper.get('[data-test="notes-graph-canvas"]').attributes('aria-label')).toBe(
      '笔记关系图谱',
    )
    expect(instance.container).toBe(wrapper.get('[data-test="notes-graph-canvas"]').element)
    expect(graph.order).toBe(5)
    expect(graph.size).toBe(4)

    const focus = graph.getNodeAttributes('1')
    expect(focus.relation).toBe('current')
    expect(focus.size).toBe(14)
    expect(focus.color).toBe('#DCEAFF')
    expect(focus.label).toBe('焦点')
    expect(focus.communityColor).toBe('#DCEAFF')
    expect(typeof focus.community).toBe('number')

    const backlink = graph.getNodeAttributes('2')
    expect(backlink.relation).toBe('backlink')
    expect(backlink.size).toBeCloseTo(10.8)
    expect(backlink.color).toBe('#C2410C')

    const indirect = graph.getNodeAttributes('4')
    expect(indirect.relation).toBe('indirect')
    expect(indirect.color).toBe('rgba(93, 100, 112, 0.6)')
    expect(indirect.label).toBe('')
    expect(graph.getNodeAttributes('5').size).toBe(6)

    expect(graph.getEdgeAttributes('1->2')).toMatchObject({
      relation: 'outlink',
      size: 2,
      color: '#1867C0',
      path: 'curved',
      head: 'arrow',
      tail: 'none',
      curvature: 0.25,
    })
    expect(graph.getEdgeAttributes('2->4')).toMatchObject({
      relation: 'indirect',
      size: 1,
      color: 'rgba(93, 100, 112, 0.45)',
      path: 'straight',
    })
    expect(graph.getEdgeAttributes('3->1')).toMatchObject({ relation: 'backlink', size: 2 })

    expect(instance.options['settings']).toMatchObject({
      stagePadding: 48,
      itemSizesReference: 'screen',
      labelGridCellSize: 60,
      labelRenderedSizeThreshold: 8,
      hideEdgesOnMove: false,
      hideLabelsOnMove: false,
      enableEdgeEvents: true,
      enableNodeDrag: false,
      enableCameraRotation: false,
      minCameraRatio: 0.05,
      maxCameraRatio: 8,
    })
    expect(borderMock.layerBorder).toHaveBeenCalledWith({
      borders: [
        { size: 0.22, color: { attribute: 'communityColor' }, mode: 'relative' },
        { size: 0, color: { attribute: 'color' }, fill: true },
      ],
    })
    expect(instance.options['primitives']).toMatchObject({
      nodes: { shapes: [{ name: 'circle' }], layers: [{ name: 'border' }] },
      edges: {
        paths: [{ name: 'straight' }, { name: 'curved' }],
        extremities: [{ name: 'arrow' }],
        layers: [{ name: 'plain' }],
        defaultHead: 'arrow',
      },
    })
    expect(instance.options['styles']).toMatchObject({
      nodes: {
        labelSize: 12,
        labelPosition: 'below',
        backdropBorderWidth: 2,
        backdropColor: { attribute: 'backdropColor', defaultValue: '#FFFFFF' },
        backdropBorderColor: { attribute: 'backdropBorderColor', defaultValue: '#1867C0' },
      },
      edges: { tail: 'none' },
    })
    expect(forceMock.assign).toHaveBeenCalledWith(graph, {
      iterations: 300,
      settings: { barnesHutOptimize: false },
    })
    expect(instance.camera.setState).toHaveBeenCalledTimes(1)
    expect(instance.camera.animate).not.toHaveBeenCalled()

    expect(instance.graphToViewport).toHaveBeenCalled()
    expect(instance.scaleSize).toHaveBeenCalledWith(28, 1)
    const overlay = wrapper.get('[data-test="notes-graph-focus-overlay"]')
    expect(overlay.attributes('style')).toContain('--focus-x: 120px')
    expect(overlay.attributes('style')).toContain('--focus-y: 80px')
    expect(overlay.attributes('style')).toContain('--focus-size: 28px')
    expect(wrapper.get('[data-test="notes-graph-focus-badge"]').text()).toBe('当前')

    wrapper.unmount()
    expect(instance.kill).toHaveBeenCalledTimes(1)
  })

  it('全部笔记范围按整图节点取景', async () => {
    const wrapper = await mountCanvas(graphFixture(), 1, 'all')
    const instance = latestInstance()
    const graph = instance.graph as NoteGraphology

    const expected = computeFitState(graph, graph.nodes(), instance.getNormalizationFunction())
    expect(instance.camera.setState).toHaveBeenCalledWith(expected)

    instance.camera.animate.mockClear()
    await wrapper.setProps({ scope: 'local' })
    await flushPromises()
    expect(instance.camera.animate).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('焦点缺失时全部节点为 indirect 且不展示焦点叠加层', async () => {
    const wrapper = await mountCanvas(graphFixture(), null)
    const instance = latestInstance()
    const graph = instance.graph as NoteGraphology

    expect(graph.getNodeAttributes('1').relation).toBe('indirect')
    expect(graph.getNodeAttributes('1').color).toBe('rgba(93, 100, 112, 0.6)')
    expect(graph.getNodeAttributes('5').label).toBe('')
    expect(instance.camera.setState).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="notes-graph-focus-overlay"]').attributes('style')).toContain(
      'display: none',
    )
    wrapper.unmount()
  })

  it('空图不实例化 Sigma，后续收到图数据时再挂载', async () => {
    const wrapper = await mountCanvas(emptyGraph(), null)
    expect(sigmaMock.MockSigma.instances).toHaveLength(0)

    // 无 Sigma 时切换主题、触发 ResizeObserver 回调均安全返回。
    setThemeColors({ ...THEME_COLORS.dark })
    await nextTick()
    const observer = required(MockResizeObserver.instances[0], 'ResizeObserver')
    observer.trigger()

    await wrapper.setProps({ graph: graphFixture(), focusId: 1 })
    await flushPromises()
    expect(sigmaMock.MockSigma.instances).toHaveLength(1)
    expect(wrapper.get('[data-test="notes-graph-focus-overlay"]').attributes('style')).toContain(
      '--focus-x: 120px',
    )
    const instance = latestInstance()
    wrapper.unmount()
    expect(instance.kill).toHaveBeenCalled()
  })

  it('图数据变为空时清空画布并保持 Sigma 存活', async () => {
    const wrapper = await mountCanvas(graphFixture(), 1)
    const instance = latestInstance()
    instance.refresh.mockClear()

    await wrapper.setProps({ graph: emptyGraph() })
    await flushPromises()
    expect(instance.setGraph).toHaveBeenLastCalledWith(expect.objectContaining({ order: 0 }))
    expect(instance.refresh).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="notes-graph-focus-overlay"]').attributes('style')).toContain(
      'display: none',
    )

    // 图已为空但 Sigma 仍存活时，主题切换应安全返回且不再刷新。
    instance.refresh.mockClear()
    setThemeColors({ ...THEME_COLORS.dark })
    await nextTick()
    expect(instance.refresh).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('主题切换后重算节点与边颜色并刷新 Sigma', async () => {
    const wrapper = await mountCanvas(graphFixture(), 1)
    const instance = latestInstance()
    const graph = instance.graph as NoteGraphology

    setThemeColors({ ...THEME_COLORS.dark })
    await nextTick()

    expect(graph.getNodeAttributes('1').color).toBe('#5B2A12')
    expect(graph.getNodeAttributes('1').backdropColor).toBe('#1B1E23')
    expect(graph.getNodeAttributes('1').backdropBorderColor).toBe('#FF9B66')
    expect(graph.getNodeAttributes('2').color).toBe('#8AB8FF')
    expect(graph.getEdgeAttributes('2->4').color).toBe('rgba(187, 194, 204, 0.45)')
    expect(instance.refresh).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('处理节点与边交互事件，并覆盖 hover reducer 的高亮与 dim 分支', async () => {
    const wrapper = await mountCanvas(graphFixture(), 1)
    const instance = latestInstance()
    const nodeReducer = nodeReducerOf(instance)
    const edgeReducer = edgeReducerOf(instance)

    expect(nodeReducer('1', nodeDisplayData(10))).toEqual({})
    expect(edgeReducer('1->2', edgeDisplayData(2))).toEqual({})

    instance.emit('clickNode', { node: '2' })
    expect(wrapper.emitted('open-note')).toEqual([[2]])

    instance.refresh.mockClear()
    instance.emit('enterNode', { node: '1' })
    expect(wrapper.emitted('hover-note')).toEqual([[1]])
    expect(instance.refresh).toHaveBeenCalledTimes(1)
    expect(nodeReducer('1', nodeDisplayData(10))).toMatchObject({
      zIndex: 10,
      labelVisibility: 'visible',
    })
    expect(nodeReducer('1', nodeDisplayData(10)).size).toBeCloseTo(11.5)
    expect(nodeReducer('2', nodeDisplayData(10))).toEqual({})
    expect(nodeReducer('3', nodeDisplayData(10))).toEqual({})
    expect(nodeReducer('4', nodeDisplayData(10))).toEqual({ opacity: 0.25, label: '' })
    expect(edgeReducer('1->2', edgeDisplayData(2))).toEqual({ size: 3, zIndex: 10, opacity: 1 })
    expect(edgeReducer('3->1', edgeDisplayData(2))).toEqual({ size: 3, zIndex: 10, opacity: 1 })
    expect(edgeReducer('2->4', edgeDisplayData(1))).toEqual({ opacity: 0.15 })

    instance.emit('leaveNode', {})
    expect(wrapper.emitted('hover-note')).toEqual([[1], [null]])
    expect(nodeReducer('1', nodeDisplayData(10))).toEqual({})

    instance.emit('enterNode', { node: '2' })
    expect(nodeReducer('1', nodeDisplayData(10))).toEqual({})
    expect(nodeReducer('2', nodeDisplayData(10))).toMatchObject({ zIndex: 10 })
    expect(nodeReducer('3', nodeDisplayData(10))).toEqual({ opacity: 0.25, label: '' })

    instance.emit('enterEdge', { edge: '2->4' })
    expect(edgeReducer('2->4', edgeDisplayData(1))).toEqual({ size: 2, zIndex: 10, opacity: 1 })
    expect(edgeReducer('1->2', edgeDisplayData(2))).toEqual({ opacity: 0.15 })
    expect(nodeReducer('1', nodeDisplayData(10))).toEqual({})
    expect(nodeReducer('2', nodeDisplayData(10))).toEqual({})
    expect(nodeReducer('4', nodeDisplayData(10))).toEqual({})
    expect(nodeReducer('3', nodeDisplayData(10))).toEqual({ opacity: 0.25, label: '' })

    instance.emit('leaveEdge', {})
    expect(edgeReducer('2->4', edgeDisplayData(1))).toEqual({})

    instance.graphToViewport.mockClear()
    instance.emit('afterRender', {})
    expect(instance.graphToViewport).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('焦点或图数据变化时重排并平滑取景，减少动态效果时直接设置相机', async () => {
    const wrapper = await mountCanvas(graphFixture(), 1)
    const instance = latestInstance()
    instance.camera.setState.mockClear()
    instance.camera.animate.mockClear()
    instance.setGraph.mockClear()

    await wrapper.setProps({ focusId: 2 })
    await flushPromises()
    expect(instance.setGraph).toHaveBeenCalledTimes(1)
    expect(instance.camera.animate).toHaveBeenCalledTimes(1)
    expect(instance.camera.animate.mock.calls[0]?.[1]).toEqual({ duration: 400 })
    expect(instance.camera.setState).not.toHaveBeenCalled()

    mediaMocks.matchMedia.mockReturnValue(mediaQuery(true))
    await wrapper.setProps({ focusId: 3 })
    await flushPromises()
    expect(instance.camera.animate).toHaveBeenCalledTimes(1)
    expect(instance.camera.setState).toHaveBeenCalledTimes(1)
    expect(instance.camera.setState.mock.calls[0]?.[0]).toMatchObject({ angle: 0 })

    await wrapper.setProps({ focusId: 99 })
    await flushPromises()
    expect(wrapper.get('[data-test="notes-graph-focus-overlay"]').attributes('style')).toContain(
      'display: none',
    )
    wrapper.unmount()
  })

  it('ResizeObserver 触发时 resize 并重算取景', async () => {
    const wrapper = await mountCanvas(graphFixture(), 1)
    const instance = latestInstance()
    instance.camera.setState.mockClear()
    instance.camera.animate.mockClear()
    const observer = required(MockResizeObserver.instances[0], 'ResizeObserver')

    expect(observer.observe).toHaveBeenCalledWith(instance.container)
    observer.trigger()
    expect(instance.resize).toHaveBeenCalledTimes(1)
    expect(instance.camera.setState).toHaveBeenCalledTimes(1)
    expect(instance.camera.animate).not.toHaveBeenCalled()

    wrapper.unmount()
    expect(observer.disconnect).toHaveBeenCalledTimes(1)
  })

  it('没有 ResizeObserver 时仍可挂载与卸载', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const wrapper = await mountCanvas(graphFixture(), 1)
    expect(MockResizeObserver.instances).toHaveLength(0)
    expect(sigmaMock.MockSigma.instances).toHaveLength(1)
    wrapper.unmount()
    expect(latestInstance().kill).toHaveBeenCalledTimes(1)
  })

  it('大图使用大图设置与对应迭代次数', async () => {
    const nodes = Array.from({ length: 101 }, (_, index) => ({
      id: index + 1,
      title: `笔记 ${String(index + 1)}`,
      folderId: null,
    }))
    const wrapper = await mountCanvas({ nodes, edges: [] }, null)
    const instance = latestInstance()

    expect(instance.options['settings']).toMatchObject({
      labelGridCellSize: 120,
      labelRenderedSizeThreshold: 10,
      hideEdgesOnMove: true,
      hideLabelsOnMove: true,
      enableEdgeEvents: false,
    })
    expect(forceMock.assign).toHaveBeenCalledWith(instance.graph, {
      iterations: 200,
      settings: { barnesHutOptimize: true },
    })
    wrapper.unmount()
  })

  it('过滤自环边，单节点图不报错并可展示焦点叠加层', async () => {
    const graph = graphFixture()
    graph.edges.push({ source: 5, target: 5, title: '孤立' })
    const wrapper = await mountCanvas(graph, 5)
    const instance = latestInstance()
    const rendered = instance.graph as NoteGraphology

    expect(rendered.order).toBe(5)
    expect(rendered.size).toBe(4)
    expect(rendered.hasEdge('5->5')).toBe(false)
    expect(wrapper.get('[data-test="notes-graph-focus-overlay"]').attributes('style')).toContain(
      '--focus-x: 120px',
    )
    wrapper.unmount()

    const single = await mountCanvas(
      { nodes: [{ id: 1, title: '单节点', folderId: null }], edges: [] },
      1,
    )
    expect((latestInstance().graph as NoteGraphology).order).toBe(1)
    single.unmount()
  })

  it('空图挂载后卸载不调用 Sigma.kill', async () => {
    const wrapper = await mountCanvas(emptyGraph(), null)
    expect(sigmaMock.MockSigma.instances).toHaveLength(0)
    wrapper.unmount()
  })

  it('容器缺失时内部挂载与 ResizeObserver 初始化安全返回', async () => {
    const wrapper = await mountCanvas(graphFixture(), 1)
    const count = sigmaMock.MockSigma.instances.length
    const vm = wrapper.vm as unknown as {
      container: HTMLDivElement | undefined
      mountSigma: () => void
      setupResizeObserver: () => void
    }
    vm.container = undefined
    vm.mountSigma()
    vm.setupResizeObserver()
    expect(sigmaMock.MockSigma.instances).toHaveLength(count)
    wrapper.unmount()
  })
})
