import { beforeEach, describe, expect, it } from 'vitest'

import type { Note } from '@/api/notes'
import { buildGraph, type NoteGraph } from '@/utils/noteGraph'
import {
  applyInitialLayout,
  classifyEdgeRelation,
  classifyRelations,
  detectCommunities,
  toGraphologyGraph,
} from '@/utils/noteGraphology'

import { copyMarkdownNoteFixtures } from '../fixtures/entities'
import { at } from './data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/noteGraphology')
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

/** 两个互不相连的三角形社区，用于验证社区检测的稳定性。 */
function clusterGraph(): NoteGraph {
  return buildGraph(
    [
      note(1, null, '甲', '[[乙]]'),
      note(2, null, '乙', '[[丙]]'),
      note(3, null, '丙', '[[甲]]'),
      note(4, null, '丁', '[[戊]]'),
      note(5, null, '戊', '[[己]]'),
      note(6, null, '己', '[[丁]]'),
    ],
    { type: 'all' },
  )
}

describe('graphology 图适配', () => {
  it('节点与边属性与 buildGraph 一致，重复边只保留一条', () => {
    const notes = [
      note(1, 2, '甲', '[[乙]] [[丙]]'),
      note(2, 1, '乙', '[[甲]]'),
      note(3, null, '丙', '[[丙]]'),
    ]
    const source = buildGraph(notes, { type: 'all' })
    const graph = toGraphologyGraph(source)

    expect(graph.order).toBe(3)
    expect(graph.size).toBe(4)
    expect(graph.getNodeAttribute('1', 'id')).toBe(1)
    expect(graph.getNodeAttribute('1', 'title')).toBe('甲')
    expect(graph.getNodeAttribute('1', 'folderId')).toBe(2)
    expect(graph.getNodeAttribute('3', 'folderId')).toBeNull()
    expect(graph.getEdgeAttribute('1->2', 'title')).toBe('乙')
    expect(graph.hasEdge('3->3')).toBe(true)

    const duplicated: NoteGraph = {
      nodes: [
        { id: 1, title: '甲', folderId: null },
        { id: 2, title: '乙', folderId: null },
      ],
      edges: [
        { source: 1, target: 2, title: '乙' },
        { source: 1, target: 2, title: '乙' },
      ],
    }
    expect(toGraphologyGraph(duplicated).size).toBe(1)

    const empty = toGraphologyGraph({ nodes: [], edges: [] })
    expect(empty.order).toBe(0)
    expect(empty.size).toBe(0)
  })
})

describe('社区检测与初始布局', () => {
  it('固定 randomSeed 下社区划分稳定并写回节点属性', () => {
    const first = toGraphologyGraph(clusterGraph())
    const second = toGraphologyGraph(clusterGraph())
    const firstMap = detectCommunities(first, { randomSeed: 42 })
    const secondMap = detectCommunities(second, { randomSeed: 42 })

    expect(firstMap).toEqual(secondMap)
    expect(firstMap.size).toBe(6)
    expect(firstMap.get('1')).toBe(firstMap.get('2'))
    expect(firstMap.get('1')).toBe(firstMap.get('3'))
    expect(firstMap.get('4')).toBe(firstMap.get('5'))
    expect(firstMap.get('4')).toBe(firstMap.get('6'))
    expect(firstMap.get('1')).not.toBe(firstMap.get('4'))
    expect(first.getNodeAttribute('1', 'community')).toBe(firstMap.get('1'))
  })

  it('未传 randomSeed 使用默认种子，孤立节点各自成社区且空图不报错', () => {
    const isolated = toGraphologyGraph({
      nodes: [
        { id: 1, title: '甲', folderId: null },
        { id: 2, title: '乙', folderId: null },
      ],
      edges: [],
    })
    const communities = detectCommunities(isolated)
    expect(communities.size).toBe(2)
    expect(new Set(communities.values()).size).toBe(2)
    expect(isolated.getNodeAttribute('1', 'community')).toBe(communities.get('1'))

    expect(detectCommunities(toGraphologyGraph({ nodes: [], edges: [] })).size).toBe(0)
  })

  it('固定种子下初始坐标确定，空图与单节点不抛异常', () => {
    const first = toGraphologyGraph(clusterGraph())
    const second = toGraphologyGraph(clusterGraph())
    applyInitialLayout(first, { seed: 7 })
    applyInitialLayout(second, { seed: 7 })

    for (const key of first.nodes()) {
      expect(typeof first.getNodeAttribute(key, 'x')).toBe('number')
      expect(typeof first.getNodeAttribute(key, 'y')).toBe('number')
      expect(second.getNodeAttribute(key, 'x')).toBe(first.getNodeAttribute(key, 'x'))
      expect(second.getNodeAttribute(key, 'y')).toBe(first.getNodeAttribute(key, 'y'))
    }

    const empty = toGraphologyGraph({ nodes: [], edges: [] })
    expect(() => {
      applyInitialLayout(empty)
    }).not.toThrow()

    const single = toGraphologyGraph({
      nodes: [{ id: 1, title: '甲', folderId: null }],
      edges: [],
    })
    applyInitialLayout(single)
    expect(typeof single.getNodeAttribute('1', 'x')).toBe('number')
  })
})

describe('关系分类', () => {
  it('边关系区分出链、反向链接、间接与自环/焦点缺失', () => {
    expect(classifyEdgeRelation(1, { source: 1, target: 2 })).toBe('outlink')
    expect(classifyEdgeRelation(1, { source: 2, target: 1 })).toBe('backlink')
    expect(classifyEdgeRelation(1, { source: 2, target: 3 })).toBe('indirect')
    expect(classifyEdgeRelation(1, { source: 1, target: 1 })).toBe('indirect')
    expect(classifyEdgeRelation(null, { source: 1, target: 2 })).toBe('indirect')
  })

  it('节点关系覆盖四态，双向邻接按反向链接优先', () => {
    const graph = buildGraph(
      [
        note(1, null, '焦点', '[[出链]] [[双向]]'),
        note(2, null, '出链', '[[间接]]'),
        note(3, null, '反向', '[[焦点]]'),
        note(4, null, '间接', ''),
        note(5, null, '双向', '[[焦点]]'),
      ],
      { type: 'all' },
    )
    const relations = classifyRelations(graph, 1)

    expect(relations).toEqual(
      new Map([
        [1, 'current'],
        [2, 'outlink'],
        [3, 'backlink'],
        [4, 'indirect'],
        [5, 'backlink'],
      ]),
    )
  })

  it('焦点缺失或焦点不在图谱内时全部兜底为间接', () => {
    const graph = buildGraph([note(1, null, '甲', '[[乙]]'), note(2, null, '乙', '')], {
      type: 'all',
    })

    expect(classifyRelations(graph, null)).toEqual(
      new Map([
        [1, 'indirect'],
        [2, 'indirect'],
      ]),
    )
    expect(classifyRelations(graph, 99)).toEqual(
      new Map([
        [1, 'indirect'],
        [2, 'indirect'],
      ]),
    )
    expect(classifyRelations({ nodes: [], edges: [] }, 1)).toEqual(new Map())
  })
})
