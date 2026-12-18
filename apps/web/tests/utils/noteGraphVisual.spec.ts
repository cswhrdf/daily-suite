import { beforeEach, describe, expect, it, vi } from 'vitest'

import { THEME_COLORS } from '@/theme/colors'
import type { NoteGraph } from '@/utils/noteGraph'
import { toGraphologyGraph } from '@/utils/noteGraphology'
import {
  applyGraphVisualAttributes,
  charVisualWidth,
  communityRingColors,
  computeFitState,
  CURVATURE,
  forceIterationsFor,
  labelForNode,
  mixColors,
  nodeSizeFor,
  prefersReducedMotion,
  rankCommunities,
  resolveGraphPalette,
  sigmaSettingsFor,
  truncateToVisualWidth,
  withAlpha,
} from '@/utils/noteGraphVisual'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/noteGraphVisual')
  void allure.layer('unit')
  void allure.severity('normal')
})

function mediaQuery(matches: boolean): MediaQueryList {
  return { matches } as unknown as MediaQueryList
}

describe('颜色工具与调色板', () => {
  it('withAlpha 支持 #rrggbb、#rgb 与无 # 写法，mixColors 按比例混合', () => {
    expect(withAlpha('#1867C0', 0.5)).toBe('rgba(24, 103, 192, 0.5)')
    expect(withAlpha('#abc', 0.5)).toBe('rgba(170, 187, 204, 0.5)')
    expect(withAlpha('abc', 1)).toBe('rgba(170, 187, 204, 1)')
    expect(mixColors('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)')
    expect(mixColors('#1867C0', '#ffffff', 0.45)).toBe('rgb(151, 187, 227)')
  })

  it('从主题 token 解析节点、边、社区与标签调色板', () => {
    const palette = resolveGraphPalette(THEME_COLORS.light)

    expect(palette.node.current).toBe('#DCEAFF')
    expect(palette.node.backlink).toBe('#C2410C')
    expect(palette.node.outlink).toBe('#1867C0')
    expect(palette.node.indirect).toBe('rgba(93, 100, 112, 0.6)')
    expect(palette.edge.backlink).toBe('#C2410C')
    expect(palette.edge.outlink).toBe('#1867C0')
    expect(palette.edge.indirect).toBe('rgba(93, 100, 112, 0.45)')
    expect(palette.community).toHaveLength(10)
    expect(palette.community[0]).toBe('#217A46')
    expect(palette.community[3]).toBe('rgb(151, 187, 227)')
    expect(palette.community[9]).toBe('rgb(158, 162, 169)')
    expect(palette.communityOverflow).toBe('#D8D4D0')
    expect(palette.label).toBe('#20242B')
    expect(palette.surface).toBe('#FFFFFF')
    expect(palette.ring).toBe('#1867C0')
  })

  it('缺少主题 token 时抛出明确错误', () => {
    expect(() => resolveGraphPalette({})).toThrow('缺少主题颜色 token：primary')
  })

  it('社区外环按色槽取色，超出槽位用 outline 35% 兜底', () => {
    const palette = resolveGraphPalette(THEME_COLORS.light)
    expect(communityRingColors(palette, 0)).toEqual({
      idle: withAlpha(palette.community[0] ?? '', 0.55),
      hover: palette.community[0],
    })
    expect(communityRingColors(palette, 10)).toEqual({
      idle: withAlpha(palette.communityOverflow, 0.35),
      hover: palette.communityOverflow,
    })
  })
})

describe('社区排序、尺寸与标签', () => {
  it('社区按规模降序、同规模按最小节点 id 升序分配色槽', () => {
    const graph = toGraphologyGraph({
      nodes: [
        { id: 2, title: '乙', folderId: null },
        { id: 1, title: '甲', folderId: null },
        { id: 5, title: '戊', folderId: null },
        { id: 4, title: '丁', folderId: null },
      ],
      edges: [],
    })
    const ranks = rankCommunities(
      graph,
      new Map([
        ['2', 10],
        ['1', 10],
        ['5', 20],
        ['4', 20],
      ]),
    )
    expect(ranks.get('2')).toBe(0)
    expect(ranks.get('1')).toBe(0)
    expect(ranks.get('5')).toBe(1)
    expect(ranks.get('4')).toBe(1)

    const sized = rankCommunities(
      graph,
      new Map([
        ['2', 1],
        ['1', 1],
        ['5', 2],
      ]),
    )
    expect(sized.get('2')).toBe(0)
    expect(sized.get('5')).toBe(1)
    expect(rankCommunities(graph, new Map()).size).toBe(0)
  })

  it('节点尺寸按关系分档并叠加度数加成', () => {
    expect(nodeSizeFor('current', 10)).toBe(14)
    expect(nodeSizeFor('backlink', 10)).toBeCloseTo(12.6)
    expect(nodeSizeFor('outlink', 2)).toBeCloseTo(10.2)
    expect(nodeSizeFor('indirect', 0)).toBe(6)
  })

  it('字符视觉宽度区分半角与全角', () => {
    expect(charVisualWidth('a')).toBe(1)
    expect(charVisualWidth('中')).toBe(2)
    expect(charVisualWidth('，')).toBe(2)
  })

  it('按视觉宽度截断标题且保留省略号', () => {
    expect(truncateToVisualWidth('你好', 4)).toBe('你好')
    expect(truncateToVisualWidth('', 4)).toBe('')
    expect(truncateToVisualWidth('一二三四五', 4)).toBe('一…')
    expect(truncateToVisualWidth('一二', 2)).toBe('…')
    expect(truncateToVisualWidth('abcdef', 5)).toBe('abcd…')
  })

  it('标签策略覆盖大图、度数门槛与四态宽度阈值', () => {
    const long = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸'
    expect(labelForNode('间接', 'indirect', 2, true)).toBe('')
    expect(labelForNode('间接', 'indirect', 1, false)).toBe('')
    expect(labelForNode('双向', 'backlink', 1, true)).toBe('双向')
    expect(labelForNode(long, 'current', 0, false)).toBe('一二三四五六七八九十甲…')
    expect(labelForNode(long, 'backlink', 1, false)).toBe('一二三四五六七八九…')
    expect(labelForNode(long, 'outlink', 1, false)).toBe('一二三四五六七八九…')
    expect(labelForNode(long, 'indirect', 2, false)).toBe('一二三四五六…')
  })
})

describe('力导向与 sigma 规模设置', () => {
  it('迭代次数按节点数分档', () => {
    expect(forceIterationsFor(10)).toBe(300)
    expect(forceIterationsFor(50)).toBe(300)
    expect(forceIterationsFor(51)).toBe(200)
    expect(forceIterationsFor(150)).toBe(200)
    expect(forceIterationsFor(151)).toBe(120)
  })

  it('节点数超过 100 时启用大图降级与关闭边事件', () => {
    expect(sigmaSettingsFor(10)).toEqual({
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
    expect(sigmaSettingsFor(101)).toEqual({
      labelGridCellSize: 120,
      labelRenderedSizeThreshold: 10,
      hideEdgesOnMove: true,
      hideLabelsOnMove: true,
      enableEdgeEvents: false,
      enableNodeDrag: false,
      enableCameraRotation: false,
      minCameraRatio: 0.05,
      maxCameraRatio: 8,
    })
  })
})

describe('视觉属性应用', () => {
  function visualFixture(): { noteGraph: NoteGraph; graph: ReturnType<typeof toGraphologyGraph> } {
    const noteGraph: NoteGraph = {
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
        { source: 5, target: 5, title: '孤立' },
      ],
    }
    const graph = toGraphologyGraph({
      nodes: noteGraph.nodes,
      edges: noteGraph.edges.filter((edge) => edge.source !== edge.target),
    })
    return { noteGraph, graph }
  }

  it('写入节点与边的 relation、尺寸、社区色与曲线属性', () => {
    const { noteGraph, graph } = visualFixture()
    const palette = resolveGraphPalette(THEME_COLORS.light)
    const communities = new Map([
      ['1', 0],
      ['2', 0],
      ['3', 1],
      ['5', 2],
    ])
    applyGraphVisualAttributes(graph, noteGraph, { focusId: 1, palette, communities })

    const focus = graph.getNodeAttributes('1')
    expect(focus.relation).toBe('current')
    expect(focus.size).toBe(14)
    expect(focus.color).toBe(palette.node.current)
    expect(focus.label).toBe('焦点')
    expect(focus.labelColor).toBe(palette.label)
    expect(focus.backdropColor).toBe(palette.surface)
    expect(focus.backdropBorderColor).toBe(palette.ring)
    expect(focus.communityColor).toBe(palette.node.current)
    expect(focus.communityColorHover).toBe(palette.node.current)

    const backlink = graph.getNodeAttributes('2')
    expect(backlink.relation).toBe('backlink')
    expect(backlink.size).toBeCloseTo(9 + 3 * 0.6)
    expect(backlink.color).toBe(palette.node.backlink)
    expect(backlink.communityColor).toBe(withAlpha(palette.community[0] ?? '', 0.55))
    expect(backlink.communityColorHover).toBe(palette.community[0])

    const indirect = graph.getNodeAttributes('4')
    expect(indirect.relation).toBe('indirect')
    expect(indirect.communityRank).toBe(0)
    expect(indirect.label).toBe('')

    const isolated = graph.getNodeAttributes('5')
    expect(isolated.relation).toBe('indirect')
    expect(isolated.size).toBe(6)
    expect(isolated.label).toBe('')

    expect(graph.getEdgeAttributes('1->2')).toMatchObject({
      relation: 'outlink',
      size: 2,
      color: palette.edge.outlink,
      path: 'curved',
      head: 'arrow',
      tail: 'none',
      curvature: CURVATURE,
    })
    expect(graph.getEdgeAttributes('2->4')).toMatchObject({
      relation: 'indirect',
      size: 1,
      color: palette.edge.indirect,
      path: 'straight',
    })
    expect(graph.getEdgeAttributes('3->1')).toMatchObject({
      relation: 'backlink',
      size: 2,
      color: palette.edge.backlink,
      path: 'straight',
    })
  })
})

describe('视觉属性兜底', () => {
  it('图节点不在 noteGraph 中时关系与度数兜底', () => {
    const noteGraph: NoteGraph = {
      nodes: [{ id: 1, title: '甲', folderId: null }],
      edges: [],
    }
    const graph = toGraphologyGraph({
      nodes: [...noteGraph.nodes, { id: 2, title: '乙', folderId: null }],
      edges: [],
    })
    applyGraphVisualAttributes(graph, noteGraph, {
      focusId: null,
      palette: resolveGraphPalette(THEME_COLORS.light),
      communities: new Map(),
    })
    expect(graph.getNodeAttributes('2').relation).toBe('indirect')
    expect(graph.getNodeAttributes('2').size).toBe(6)
  })
})

describe('取景与动态偏好', () => {
  it('按目标节点范围计算取景中心与缩放，空集合回退整图默认', () => {
    const graph = toGraphologyGraph({
      nodes: [
        { id: 1, title: '甲', folderId: null },
        { id: 2, title: '乙', folderId: null },
      ],
      edges: [],
    })
    graph.mergeNodeAttributes('1', { x: 0, y: 0 })
    graph.mergeNodeAttributes('2', { x: 10, y: 20 })
    const normalization = Object.assign(
      (point: { x: number; y: number }) => ({
        x: point.x / 10 + 0.5,
        y: point.y / 10 + 0.5,
      }),
      { ratio: 10 },
    )

    expect(computeFitState(graph, [], normalization)).toEqual({
      x: 0.5,
      y: 0.5,
      ratio: 1,
      angle: 0,
    })
    expect(computeFitState(graph, ['1', '2'], normalization)).toEqual({
      x: 1,
      y: 1.5,
      ratio: 2.3,
      angle: 0,
    })
    expect(computeFitState(graph, ['1'], normalization)).toEqual({
      x: 0.5,
      y: 0.5,
      ratio: 0.25,
      angle: 0,
    })
  })

  it('读取系统减少动态效果偏好并处理 matchMedia 缺失', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
    const mockMatchMedia = vi.fn<(query: string) => MediaQueryList>()
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: mockMatchMedia,
    })
    mockMatchMedia.mockReturnValue(mediaQuery(true))
    expect(prefersReducedMotion()).toBe(true)
    mockMatchMedia.mockReturnValue(mediaQuery(false))
    expect(prefersReducedMotion()).toBe(false)

    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: undefined,
    })
    expect(prefersReducedMotion()).toBe(false)

    if (originalDescriptor !== undefined) {
      Object.defineProperty(window, 'matchMedia', originalDescriptor)
    }
  })
})
