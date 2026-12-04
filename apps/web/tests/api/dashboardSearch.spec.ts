import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchDashboard } from '@/api/dashboard'
import { search } from '@/api/search'

import { dashboardFixture, searchResponseFixture } from '../fixtures/dashboard'
beforeEach(() => {
  void allure.epic('聚合与搜索')
  void allure.feature('api/dashboardSearch')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/api/http', () => ({ default: { get: mocks.get } }))

beforeEach(() => {
  mocks.get.mockReset()
})

describe('首页聚合与全局搜索 API', () => {
  it('聚合请求复用业务 HTTP 实例并传递日期与时区', async () => {
    const response = dashboardFixture()
    mocks.get.mockResolvedValue({ data: response })
    await expect(
      fetchDashboard({ date: '2026-11-28', timezone: 'Asia/Shanghai' }),
    ).resolves.toEqual(response)
    expect(mocks.get).toHaveBeenCalledWith('/dashboard/', {
      params: { date: '2026-11-28', timezone: 'Asia/Shanghai' },
    })
  })

  it('搜索过滤类型并转发取消信号，过短关键词不发出请求', async () => {
    const response = searchResponseFixture()
    mocks.get.mockResolvedValue({ data: response })
    const controller = new AbortController()
    await expect(
      search({ q: '  采购  ', types: ['sticky_note', 'todo'] }, controller.signal),
    ).resolves.toEqual(response)
    expect(mocks.get).toHaveBeenCalledWith('/search/', {
      params: { q: '采购', types: 'sticky_note,todo' },
      signal: controller.signal,
    })

    mocks.get.mockClear()
    await expect(search({ q: '采' })).resolves.toEqual({
      sticky_notes: { items: [], total: 0 },
      todos: { items: [], total: 0 },
      events: { items: [], total: 0 },
      notes: { items: [], total: 0 },
    })
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('聚合与搜索的底层异常统一转换为业务错误', async () => {
    mocks.get.mockRejectedValueOnce(new Error('后端异常'))
    await expect(fetchDashboard()).rejects.toMatchObject({
      kind: 'unknown',
      i18nKey: 'apiErrors.unknown',
    })

    mocks.get.mockRejectedValueOnce(new Error('后端异常'))
    await expect(search({ q: '采购' })).rejects.toMatchObject({
      kind: 'unknown',
      i18nKey: 'apiErrors.unknown',
    })
  })
})
