import { AxiosError } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  create,
  fetchRange,
  get,
  list,
  listNext,
  listPage,
  move,
  remove,
  update,
} from '@/api/todos'

import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('待办')
  void allure.feature('api/todos')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('@/api/http', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    patch: mocks.patch,
    delete: mocks.delete,
  },
}))

const fixtures = copyTodoFixtures()
const first = at(fixtures, 0)
const second = at(fixtures, 1)

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.patch.mockReset()
  mocks.delete.mockReset()
})

describe('todos api', () => {
  it('映射全部查询参数并自动翻页', async () => {
    mocks.get
      .mockResolvedValueOnce({
        data: { count: 2, next: '/todos/?page=2', previous: null, results: [first] },
      })
      .mockResolvedValueOnce({
        data: { count: 2, next: null, previous: '/todos/', results: [second] },
      })

    await expect(
      list({
        tag: 1,
        search: '  采购  ',
        status: 'pending',
        priority: 'high',
        parent_id: 2,
        group: 'today',
        due_after: '2026-11-28T00:00:00Z',
        due_before: '2026-11-29T00:00:00Z',
        overdue: false,
        ordering: 'due_at',
      }),
    ).resolves.toEqual([first, second])
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/todos/', {
      params: {
        tag: 1,
        search: '采购',
        status: 'pending',
        priority: 'high',
        parent_id: 2,
        group: 'today',
        due_after: '2026-11-28T00:00:00Z',
        due_before: '2026-11-29T00:00:00Z',
        overdue: 'false',
        ordering: 'due_at',
      },
    })
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/todos/?page=2')
  })

  it('首屏单页与下一页游标分别请求，不重复携带查询参数', async () => {
    const page = { count: 2, next: '/todos/?page=2', previous: null, results: [first] }
    mocks.get
      .mockResolvedValueOnce({ data: page })
      .mockResolvedValueOnce({ data: { ...page, next: null, results: [second] } })

    await expect(listPage({ search: '采购' })).resolves.toEqual(page)
    await expect(listNext('/todos/?page=2')).resolves.toMatchObject({ results: [second] })
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/todos/', { params: { search: '采购' } })
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/todos/?page=2')
  })

  it('范围查询复用自动翻页并省略空筛选', async () => {
    mocks.get.mockResolvedValue({
      data: { count: 1, next: null, previous: null, results: [first] },
    })
    await expect(list()).resolves.toEqual([first])
    await fetchRange({
      due_after: '2026-11-28T00:00:00Z',
      due_before: '2026-12-05T00:00:00Z',
      overdue: true,
    })
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/todos/', { params: {} })
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/todos/', {
      params: {
        due_after: '2026-11-28T00:00:00Z',
        due_before: '2026-12-05T00:00:00Z',
        overdue: 'true',
      },
    })
  })

  it('访问带尾斜杠的详情、新建、更新、删除和移动端点', async () => {
    const input = { title: '新待办', tag_ids: [1] }
    mocks.get.mockResolvedValue({ data: first })
    mocks.post.mockResolvedValue({ data: first })
    mocks.patch.mockResolvedValue({ data: { ...first, title: '更新' } })
    mocks.delete.mockResolvedValue({})

    await expect(get(1)).resolves.toEqual(first)
    await expect(create(input)).resolves.toEqual(first)
    await expect(update(1, { title: '更新' })).resolves.toMatchObject({ title: '更新' })
    await remove(1)
    await move(1, { status: 'in_progress', ordered_ids: [2, 1] })

    expect(mocks.get).toHaveBeenCalledWith('/todos/1/')
    expect(mocks.post).toHaveBeenNthCalledWith(1, '/todos/', input)
    expect(mocks.patch).toHaveBeenCalledWith('/todos/1/', { title: '更新' })
    expect(mocks.delete).toHaveBeenCalledWith('/todos/1/')
    expect(mocks.post).toHaveBeenNthCalledWith(2, '/todos/1/move/', {
      status: 'in_progress',
      ordered_ids: [2, 1],
    })
  })

  it('所有端点错误统一转换为 ApiError', async () => {
    const error = new AxiosError('Network Error')
    mocks.get.mockRejectedValue(error)
    mocks.post.mockRejectedValue(error)
    mocks.patch.mockRejectedValue(error)
    mocks.delete.mockRejectedValue(error)

    await expect(list()).rejects.toMatchObject({ kind: 'network' })
    await expect(listPage()).rejects.toMatchObject({ kind: 'network' })
    await expect(listNext('/todos/?page=2')).rejects.toMatchObject({ kind: 'network' })
    await expect(fetchRange({})).rejects.toMatchObject({ kind: 'network' })
    await expect(get(1)).rejects.toMatchObject({ kind: 'network' })
    await expect(create({ title: '标题' })).rejects.toMatchObject({ kind: 'network' })
    await expect(update(1, { title: '更新' })).rejects.toMatchObject({ kind: 'network' })
    await expect(remove(1)).rejects.toMatchObject({ kind: 'network' })
    await expect(move(1, { status: 'done', ordered_ids: [1] })).rejects.toMatchObject({
      kind: 'network',
    })
  })
})
