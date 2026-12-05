import { beforeEach, describe, expect, it } from 'vitest'

import type { Folder } from '@/api/folders'
import {
  buildFolderTree,
  flattenFolderTree,
  folderDescendantIds,
  isFolderParentInvalid,
} from '@/utils/notes'

import { folderFixtures } from '../fixtures/entities'
beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/notes')
  void allure.layer('unit')
  void allure.severity('normal')
})

function folder(id: number, parentId: number | null, position = 0): Folder {
  return {
    id,
    parent_id: parentId,
    name: `文件夹 ${String(id)}`,
    position,
    created_at: '2026-11-01T08:00:00Z',
    updated_at: '2026-11-01T08:00:00Z',
  }
}

describe('文件夹树工具', () => {
  it('忽略空条目，按位置与主键排序、组树并压平缩进，缺失父级归入根级', () => {
    const tree = buildFolderTree([
      folder(3, null, 1),
      undefined,
      folder(2, 1),
      folder(1, null),
      folder(4, 99),
      folder(5, 2),
    ])

    expect(tree.map((node) => node.id)).toEqual([1, 4, 3])
    expect(tree[0]?.children.map((node) => node.id)).toEqual([2])
    expect(tree[0]?.children[0]?.children.map((node) => node.id)).toEqual([5])
    expect(flattenFolderTree(tree).map(({ folder: item, depth }) => [item.id, depth])).toEqual([
      [1, 0],
      [2, 1],
      [5, 2],
      [4, 0],
      [3, 0],
    ])
  })

  it('异常循环数据不会导致递归失控', () => {
    expect(buildFolderTree([folder(1, 2), folder(2, 1)])).toEqual([])
    expect(folderDescendantIds([folder(1, 2), folder(2, 1)], 1)).toEqual(new Set([1, 2]))
  })

  it('父级校验覆盖新建、根级、自身、后代、同级与重复访问', () => {
    expect(isFolderParentInvalid(folderFixtures, null, 1)).toBe(false)
    expect(isFolderParentInvalid(folderFixtures, 1, null)).toBe(false)
    expect(isFolderParentInvalid(folderFixtures, 1, 1)).toBe(true)
    expect(isFolderParentInvalid(folderFixtures, 1, 2)).toBe(true)
    expect(isFolderParentInvalid(folderFixtures, 1, 3)).toBe(false)
    expect(folderDescendantIds(folderFixtures, 1)).toEqual(new Set([1, 2]))
  })
})
