import { AxiosError } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { create, fetchRange, get, list, remove, update } from '@/api/events'

import { eventAt } from '../fixtures/events'
beforeEach(() => {
  void allure.epic('日程')
  void allure.feature('api/events')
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

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
})

describe('events api', () => {
  it('范围请求翻页聚合直到取完后端总数，并且后续游标不重复查询参数', async () => {
    const first = eventAt(0)
    const second = eventAt(1)
    const third = eventAt(2)
    mocks.get
      .mockResolvedValueOnce({
        data: {
          count: 3,
          next: '/events/?page=2',
          previous: null,
          results: [first],
        },
      })
      .mockResolvedValueOnce({
        data: {
          count: 3,
          next: '/events/?page=3',
          previous: '/events/',
          results: [second],
        },
      })
      .mockResolvedValueOnce({
        data: {
          count: 3,
          next: null,
          previous: '/events/?page=2',
          results: [third],
        },
      })

    const events = await fetchRange({
      start: '2026-11-01T00:00:00.000Z',
      end: '2026-12-01T00:00:00.000Z',
    })

    expect(events).toEqual([first, second, third])
    expect(events).toHaveLength(3)
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/events/', {
      params: {
        start: '2026-11-01T00:00:00.000Z',
        end: '2026-12-01T00:00:00.000Z',
      },
    })
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/events/?page=2')
    expect(mocks.get).toHaveBeenNthCalledWith(3, '/events/?page=3')
  })

  it('列表省略空筛选，详情、新建、更新和删除均使用带尾斜杠端点', async () => {
    const event = eventAt(0)
    mocks.get.mockResolvedValue({
      data: { count: 1, next: null, previous: null, results: [event] },
    })
    await expect(list()).resolves.toEqual([event])
    expect(mocks.get).toHaveBeenCalledWith('/events/', { params: {} })

    mocks.get.mockResolvedValue({ data: event })
    mocks.post.mockResolvedValue({ data: event })
    mocks.patch.mockResolvedValue({ data: { ...event, title: '更新日程' } })
    mocks.delete.mockResolvedValue({})
    const input = {
      title: event.title,
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      tag_ids: [1],
    }
    await expect(get(1)).resolves.toEqual(event)
    await expect(create(input)).resolves.toEqual(event)
    await expect(update(1, { title: '更新日程' })).resolves.toMatchObject({ title: '更新日程' })
    await remove(1)
    expect(mocks.get).toHaveBeenLastCalledWith('/events/1/')
    expect(mocks.post).toHaveBeenCalledWith('/events/', input)
    expect(mocks.patch).toHaveBeenCalledWith('/events/1/', { title: '更新日程' })
    expect(mocks.delete).toHaveBeenCalledWith('/events/1/')
  })

  it('所有端点错误统一转换为 ApiError', async () => {
    const error = new AxiosError('Network Error')
    Object.values(mocks).forEach((mock) => mock.mockRejectedValue(error))
    await expect(list()).rejects.toMatchObject({ kind: 'network' })
    await expect(fetchRange({})).rejects.toMatchObject({ kind: 'network' })
    await expect(get(1)).rejects.toMatchObject({ kind: 'network' })
    await expect(
      create({ title: '日程', starts_at: eventAt(0).starts_at, ends_at: eventAt(0).ends_at }),
    ).rejects.toMatchObject({ kind: 'network' })
    await expect(update(1, { title: '更新' })).rejects.toMatchObject({ kind: 'network' })
    await expect(remove(1)).rejects.toMatchObject({ kind: 'network' })
  })
})
