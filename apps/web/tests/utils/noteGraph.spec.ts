import { beforeEach, describe, expect, it } from 'vitest'

import type { Note } from '@/api/notes'
import {
  attributeText,
  backlinksOf,
  buildGraph,
  buildSharedIndex,
  buildTitleIndex,
  extractWikilinks,
  hopsFrom,
  neighbors,
  parseNoteIdList,
  parseWikilink,
  sharedIndexKey,
} from '@/utils/noteGraph'

import { copyMarkdownNoteFixtures } from '../fixtures/entities'
import { at } from './data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/noteGraph')
  void allure.layer('unit')
  void allure.severity('normal')
})

function note(id: number, folderId: number | null, title: string, content: string): Note {
  return {
    ...at(copyMarkdownNoteFixtures(), 0),
    id,
    folder_id: folderId,
    title,
    content_md: content,
  }
}

function parsedLink(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const title = typeof overrides['title'] === 'string' ? overrides['title'] : ''
  return {
    username: null,
    title,
    anchor: null,
    label: title,
    blockId: null,
    embed: false,
    ...overrides,
  }
}

describe('wiki 链接语法解析', () => {
  it('解析普通链接、别名与多竖线取最后并去除首尾空白', () => {
    expect(parseWikilink('目标')).toEqual(parsedLink({ title: '目标' }))
    expect(parseWikilink('  目标  ')).toEqual(parsedLink({ title: '目标' }))
    expect(parseWikilink('目标|别名')).toEqual(parsedLink({ title: '目标', label: '别名' }))
    expect(parseWikilink(' 目标 | 别名 ')).toEqual(parsedLink({ title: '目标', label: '别名' }))
    expect(parseWikilink('a|b|c')).toEqual(parsedLink({ title: 'a|b', label: 'c' }))
    expect(parseWikilink('目标|')).toEqual(parsedLink({ title: '目标' }))
    expect(parseWikilink('目标|   ')).toEqual(parsedLink({ title: '目标' }))
  })

  it('解析锚点、别名组合与锚点内包含井号', () => {
    expect(parseWikilink('目标#小节')).toEqual(parsedLink({ title: '目标', anchor: '小节' }))
    expect(parseWikilink(' 目标 # 小节 | 别名 ')).toEqual(
      parsedLink({ title: '目标', anchor: '小节', label: '别名' }),
    )
    expect(parseWikilink('目标#一级#二级')).toEqual(
      parsedLink({ title: '目标', anchor: '一级#二级' }),
    )
    expect(parseWikilink('目标#小节#2')).toEqual(parsedLink({ title: '目标', anchor: '小节#2' }))
    expect(parseWikilink('目标#')).toEqual(parsedLink({ title: '目标' }))
    expect(parseWikilink('目标#小节|别名#保留')).toEqual(
      parsedLink({ title: '目标', anchor: '小节', label: '别名#保留' }),
    )
  })

  it('解析跨用户引用并支持标题内斜杠与非法目标回退', () => {
    expect(parseWikilink('@alice/公开笔记')).toEqual(
      parsedLink({ username: 'alice', title: '公开笔记' }),
    )
    expect(parseWikilink(' @alice / 子目录/标题 | 别名 ')).toEqual(
      parsedLink({ username: 'alice', title: '子目录/标题', label: '别名' }),
    )
    expect(parseWikilink('@alice/标题|')).toEqual(parsedLink({ username: 'alice', title: '标题' }))
    expect(parseWikilink('@alice/标题#小节')).toEqual(
      parsedLink({ username: 'alice', title: '标题', anchor: '小节' }),
    )
    expect(parseWikilink('@alice/标题#小节|别名')).toEqual(
      parsedLink({ username: 'alice', title: '标题', anchor: '小节', label: '别名' }),
    )
    expect(parseWikilink('@/标题')).toEqual(parsedLink({ title: '@/标题' }))
    expect(parseWikilink('@alice/')).toEqual(parsedLink({ title: '@alice/' }))
    expect(parseWikilink('@alice')).toEqual(parsedLink({ title: '@alice' }))
  })

  it('解析块引用、别名锚点组合与转义写法', () => {
    expect(parseWikilink('标题^blk')).toEqual(parsedLink({ title: '标题', blockId: 'blk' }))
    expect(parseWikilink('标题^blk|别名')).toEqual(
      parsedLink({ title: '标题', label: '别名', blockId: 'blk' }),
    )
    expect(parseWikilink('标题^blk#小节|别名')).toEqual(
      parsedLink({ title: '标题', anchor: '小节', label: '别名', blockId: 'blk' }),
    )
    expect(parseWikilink('@alice/目录/标题^blk-1')).toEqual(
      parsedLink({ username: 'alice', title: '目录/标题', blockId: 'blk-1' }),
    )
    expect(parseWikilink('标题#小节^块')).toEqual(parsedLink({ title: '标题', anchor: '小节^块' }))
    expect(parseWikilink('标题^含空格')).toEqual(parsedLink({ title: '标题^含空格' }))
    expect(parseWikilink('^块')).toEqual(parsedLink({ title: '^块' }))
    expect(parseWikilink('标题\\^字')).toEqual(parsedLink({ title: '标题^字' }))
    expect(parseWikilink('前\\^中^blk')).toEqual(parsedLink({ title: '前^中', blockId: 'blk' }))
  })

  it('解析嵌入标记并保留嵌入标志', () => {
    expect(parseWikilink('标题', true)).toEqual(parsedLink({ title: '标题', embed: true }))
    expect(parseWikilink('@alice/公开#小节|别名', true)).toEqual(
      parsedLink({
        username: 'alice',
        title: '公开',
        anchor: '小节',
        label: '别名',
        embed: true,
      }),
    )
  })

  it('空原文、非法字符与空标题返回 null', () => {
    expect(parseWikilink('')).toBeNull()
    expect(parseWikilink('   ')).toBeNull()
    expect(parseWikilink('|b')).toBeNull()
    expect(parseWikilink('#小节')).toBeNull()
    expect(parseWikilink('[a')).toBeNull()
    expect(parseWikilink('a]b')).toBeNull()
    expect(parseWikilink('a\nb')).toBeNull()
  })

  it('按出现顺序提取链接，跳过非法片段并支持相邻链接与嵌入', () => {
    expect(extractWikilinks('前 [[甲]] 与 [[乙|别名]] 后')).toEqual([
      parsedLink({ title: '甲' }),
      parsedLink({ title: '乙', label: '别名' }),
    ])
    expect(extractWikilinks('[[甲]][[乙]]')).toEqual([
      parsedLink({ title: '甲' }),
      parsedLink({ title: '乙' }),
    ])
    expect(extractWikilinks('[[]] [[|b]] [[a]b]] [[甲#小节]]')).toEqual([
      parsedLink({ title: '甲', anchor: '小节' }),
    ])
    expect(extractWikilinks('[[@alice/公开|别名]] 与 [[甲]]')).toEqual([
      parsedLink({ username: 'alice', title: '公开', label: '别名' }),
      parsedLink({ title: '甲' }),
    ])
    expect(extractWikilinks('嵌入 ![[目标]] 与 ![[@alice/公开|别名]] 及 [[本地]]')).toEqual([
      parsedLink({ title: '目标', embed: true }),
      parsedLink({ username: 'alice', title: '公开', label: '别名', embed: true }),
      parsedLink({ title: '本地' }),
    ])
  })

  it('空内容、无链接与未闭合链接停止扫描', () => {
    expect(extractWikilinks('')).toEqual([])
    expect(extractWikilinks('没有链接')).toEqual([])
    expect(extractWikilinks('[[甲]] [[乙')).toEqual([parsedLink({ title: '甲' })])
    expect(extractWikilinks('[[未闭合')).toEqual([])
  })
})

describe('共享索引与跨用户图谱排除', () => {
  it('按用户名与标题聚合共享索引并裁剪复合键空白', () => {
    expect(sharedIndexKey(' alice ', ' 标题 ')).toBe('alice\u0000标题')
    const index = buildSharedIndex([
      { id: 1, username: ' alice ', title: ' 标题 ' },
      { id: 2, username: 'alice', title: '标题' },
      { id: 3, username: 'bob', title: '标题' },
    ])
    expect(index.get('alice\u0000标题')).toEqual([1, 2])
    expect(index.get('bob\u0000标题')).toEqual([3])
    expect(buildSharedIndex([]).size).toBe(0)
  })

  it('图谱与反向链接忽略跨用户引用，仅本地标题生效', () => {
    const notes = [note(1, null, '甲', '[[@alice/乙]] [[乙]]'), note(2, null, '乙', '')]
    expect(buildGraph(notes, { type: 'all' }).edges).toEqual([
      { source: 1, target: 2, title: '乙' },
    ])
    expect(backlinksOf(notes, 2)).toEqual([notes[0]])
    expect(backlinksOf([note(1, null, '甲', '[[@alice/乙]]'), note(2, null, '乙', '')], 2)).toEqual(
      [],
    )
  })
})

describe('渲染层属性解析', () => {
  it('attributeText 空值返回空字符串，否则原样返回', () => {
    expect(attributeText(null)).toBe('')
    expect(attributeText('')).toBe('')
    expect(attributeText('标题')).toBe('标题')
  })

  it('parseNoteIdList 解析逗号分隔候选 ID 并跳过空项', () => {
    expect(parseNoteIdList(null)).toEqual([])
    expect(parseNoteIdList('')).toEqual([])
    expect(parseNoteIdList('   ')).toEqual([])
    expect(parseNoteIdList('3,4')).toEqual([3, 4])
    expect(parseNoteIdList('3, 4')).toEqual([3, 4])
    expect(parseNoteIdList('3,,4')).toEqual([3, 4])
  })
})

describe('标题索引与关系图构建', () => {
  it('构建标题索引时裁剪标题并将重名映射到多个主键', () => {
    const index = buildTitleIndex([
      note(1, 2, ' 甲 ', ''),
      note(2, null, '乙', ''),
      note(3, 1, '乙', ''),
    ])

    expect(index.get('甲')).toEqual([1])
    expect(index.get('乙')).toEqual([2, 3])
    expect(index.size).toBe(2)
    expect(buildTitleIndex([]).size).toBe(0)
  })

  it('全量图谱只保留唯一命中的去重有向边，失效与歧义不建边', () => {
    const notes = [
      note(1, 2, '甲', '[[乙]] [[乙]] [[不存在]] [[重名]]'),
      note(2, 1, '乙', '无链接'),
      note(3, null, '重名', ''),
      note(4, null, '重名', ''),
    ]
    const graph = buildGraph(notes, { type: 'all' })

    expect(graph.nodes).toEqual([
      { id: 1, title: '甲', folderId: 2 },
      { id: 2, title: '乙', folderId: 1 },
      { id: 3, title: '重名', folderId: null },
      { id: 4, title: '重名', folderId: null },
    ])
    expect(graph.edges).toEqual([{ source: 1, target: 2, title: '乙' }])
  })

  it('局部图谱按无向跳数裁剪节点与边', () => {
    const notes = [
      note(1, null, '甲', '[[乙]]'),
      note(2, null, '乙', '[[丙]]'),
      note(3, null, '丙', '[[丁]]'),
      note(4, null, '丁', ''),
    ]
    const oneHop = buildGraph(notes, { type: 'focus', focusId: 2, hops: 1 })
    expect(oneHop.nodes.map((node) => node.id)).toEqual([1, 2, 3])
    expect(oneHop.edges).toEqual([
      { source: 1, target: 2, title: '乙' },
      { source: 2, target: 3, title: '丙' },
    ])

    const zeroHop = buildGraph(notes, { type: 'focus', focusId: 2, hops: 0 })
    expect(zeroHop.nodes.map((node) => node.id)).toEqual([2])
    expect(zeroHop.edges).toEqual([])
  })

  it('自环保留为指向自身的边，无链接时边为空', () => {
    const selfGraph = buildGraph([note(1, null, '甲', '[[甲]]')], { type: 'all' })
    expect(selfGraph.edges).toEqual([{ source: 1, target: 1, title: '甲' }])

    const focused = buildGraph([note(1, null, '甲', '[[甲]]')], {
      type: 'focus',
      focusId: 1,
      hops: 0,
    })
    expect(focused.nodes.map((node) => node.id)).toEqual([1])
    expect(focused.edges).toEqual([{ source: 1, target: 1, title: '甲' }])

    expect(buildGraph([note(1, null, '甲', '普通正文')], { type: 'all' }).edges).toEqual([])
  })
})

describe('反向链接与邻居遍历', () => {
  it('返回唯一引用目标的其他笔记并排除目标自身', () => {
    const first = note(1, null, '甲', '[[乙]]')
    const selfRef = note(2, null, '乙', '[[乙]]')
    const third = note(3, null, '丙', '前 [[乙|别名]] 后')
    const plain = note(4, null, '丁', '没有链接')

    expect(backlinksOf([first, selfRef, third, plain], 2)).toEqual([first, third])
  })

  it('目标不存在、重名标题或指向自身时返回空列表', () => {
    const notes = [
      note(1, null, '甲', '[[重名]]'),
      note(2, null, '重名', ''),
      note(3, null, '重名', ''),
    ]
    expect(backlinksOf(notes, 2)).toEqual([])
    expect(backlinksOf(notes, 3)).toEqual([])
    expect(backlinksOf(notes, 99)).toEqual([])
    expect(backlinksOf([note(1, null, '甲', '[[甲]]')], 1)).toEqual([])
  })

  it('无向 BFS 覆盖 0 跳、多跳、环、自环与无邻接节点', () => {
    const chain = {
      nodes: [],
      edges: [
        { source: 1, target: 2, title: '乙' },
        { source: 2, target: 3, title: '丙' },
        { source: 3, target: 4, title: '丁' },
      ],
    }
    expect(neighbors(chain, 1, 0)).toEqual(new Set([1]))
    expect(neighbors(chain, 1, 1)).toEqual(new Set([1, 2]))
    expect(neighbors(chain, 1, 2)).toEqual(new Set([1, 2, 3]))
    expect(neighbors(chain, 4, 1)).toEqual(new Set([3, 4]))

    const cycle = {
      nodes: [],
      edges: [
        { source: 1, target: 2, title: '乙' },
        { source: 2, target: 3, title: '丙' },
        { source: 3, target: 1, title: '甲' },
      ],
    }
    expect(neighbors(cycle, 1, 10)).toEqual(new Set([1, 2, 3]))
    expect(neighbors(cycle, 3, 1)).toEqual(new Set([1, 2, 3]))

    const selfLoop = { nodes: [], edges: [{ source: 1, target: 1, title: '甲' }] }
    expect(neighbors(selfLoop, 1, 2)).toEqual(new Set([1]))

    const isolated = { nodes: [], edges: [] }
    expect(neighbors(isolated, 7, 2)).toEqual(new Set([7]))
  })
})

describe('跳数计算 hopsFrom', () => {
  it('连通图按无向 BFS 返回焦点到各可达节点的跳数', () => {
    const graph = {
      nodes: [],
      edges: [
        { source: 1, target: 2, title: '乙' },
        { source: 2, target: 3, title: '丙' },
        { source: 3, target: 4, title: '丁' },
      ],
    }
    expect(hopsFrom(graph, 1)).toEqual(
      new Map([
        [1, 0],
        [2, 1],
        [3, 2],
        [4, 3],
      ]),
    )
  })

  it('环、双向边与自环不会重复访问节点', () => {
    const graph = {
      nodes: [],
      edges: [
        { source: 1, target: 2, title: '乙' },
        { source: 2, target: 1, title: '甲' },
        { source: 2, target: 2, title: '乙' },
        { source: 2, target: 3, title: '丙' },
        { source: 3, target: 1, title: '甲' },
      ],
    }
    expect(hopsFrom(graph, 1)).toEqual(
      new Map([
        [1, 0],
        [2, 1],
        [3, 1],
      ]),
    )
  })

  it('断开节点不进入结果，空图或焦点不在图中仍返回焦点 0 跳', () => {
    const graph = {
      nodes: [],
      edges: [{ source: 1, target: 2, title: '乙' }],
    }
    const disconnected = hopsFrom(graph, 3)
    expect(disconnected).toEqual(new Map([[3, 0]]))
    expect(disconnected.has(1)).toBe(false)
    expect(disconnected.has(2)).toBe(false)

    expect(hopsFrom({ nodes: [], edges: [] }, 9)).toEqual(new Map([[9, 0]]))
  })
})
