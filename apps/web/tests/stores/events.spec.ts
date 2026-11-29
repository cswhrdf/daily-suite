import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Event, EventPatch } from '@/api/events'
import { useEventsStore } from '@/stores/events'
import { useTagsStore } from '@/stores/tags'
import { eventReschedulePatch, localDayKey } from '@/utils/calendar'

import { tagFixtures } from '../fixtures/entities'
import { eventAt } from '../fixtures/events'
beforeEach(() => {
  void allure.epic('日程')
  void allure.feature('stores/events')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  fetchRange: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('@/api/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/events')>()
  return {
    ...actual,
    fetchRange: mocks.fetchRange,
    create: mocks.create,
    update: mocks.update,
    remove: mocks.remove,
  }
})

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function localIso(day: string, time: string): string {
  return new Date(`${day}T${time}`).toISOString()
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.fetchRange.mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('events store', () => {
  it('范围结果全部进入视图并维护范围请求状态', async () => {
    const events = [eventAt(0), eventAt(1), eventAt(2)]
    mocks.fetchRange.mockResolvedValue(events)
    const store = useEventsStore()
    const start = '2026-11-01T00:00:00.000Z'
    const end = '2026-12-01T00:00:00.000Z'

    await expect(store.fetchRange(start, end)).resolves.toHaveLength(3)

    expect(store.ids).toHaveLength(3)
    expect(store.inRange.map((event) => event.id)).toEqual([1, 2, 3])
    expect(store.rangeRequests[`${start}~${end}`]?.status).toBe('success')
    expect(mocks.fetchRange).toHaveBeenCalledWith({ start, end })
    store.filters.tag = 1
    expect(store.visible.map((event) => event.id)).toEqual([1])
  })

  it('reschedule 失败回滚到原实体并解除提交锁', async () => {
    const original = eventAt(0)
    const store = useEventsStore()
    store.upsertMany([original])
    mocks.update.mockRejectedValue(new ApiError('network', 'apiErrors.network', '保存失败', null))
    const nextStart = '2026-12-02T08:00:00.000Z'

    await expect(store.reschedule(original.id, nextStart)).rejects.toMatchObject({
      message: '保存失败',
    })

    expect(store.byId(original.id)).toEqual(original)
    expect(store.byId(original.id)?.starts_at).toBe(original.starts_at)
    expect(store.mutationPendingIds.has(String(original.id))).toBe(false)
  })

  it('改期同时平移起止时间并保留原时长和全天转换标记', async () => {
    const original = eventAt(0)
    const store = useEventsStore()
    store.upsertMany([original])
    mocks.update.mockImplementation((id: number, patch: EventPatch) =>
      Promise.resolve({ ...original, ...patch, id }),
    )
    const nextStart = '2026-12-02T08:00:00.000Z'
    const expectedDuration =
      new Date(original.ends_at).getTime() - new Date(original.starts_at).getTime()

    const result = await store.reschedule(original.id, nextStart, true)

    expect(result?.starts_at).toBe(new Date(nextStart).toISOString())
    expect(result?.all_day).toBe(true)
    expect(new Date(result?.ends_at ?? '').getTime() - new Date(nextStart).getTime()).toBe(
      expectedDuration,
    )
    expect(mocks.update).toHaveBeenCalledWith(
      original.id,
      eventReschedulePatch(original, nextStart, true),
    )
  })

  it('同一实体提交期间阻止重复更新', async () => {
    const original = eventAt(0)
    const request = deferred<Event>()
    const store = useEventsStore()
    store.upsertMany([original])
    mocks.update.mockReturnValue(request.promise)

    const first = store.update(original.id, { title: '第一次' })
    await expect(store.update(original.id, { title: '第二次' })).resolves.toBeUndefined()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    request.resolve({ ...original, title: '第一次' })
    await first
    expect(store.byId(original.id)?.title).toBe('第一次')
  })

  it('byDay 将跨日事件归属每个相交本地日并排除结束零点', () => {
    const store = useEventsStore()
    const crossing: Event = {
      ...eventAt(0),
      id: 20,
      starts_at: localIso('2026-11-27', '22:00:00'),
      ends_at: localIso('2026-11-29', '02:00:00'),
    }
    const endsAtMidnight: Event = {
      ...eventAt(1),
      id: 21,
      starts_at: localIso('2026-11-28', '20:00:00'),
      ends_at: localIso('2026-11-30', '00:00:00'),
    }
    store.upsertMany([crossing, endsAtMidnight])

    expect(store.byDay('2026-11-27').map((event) => event.id)).toEqual([20])
    expect(store.byDay('2026-11-28').map((event) => event.id)).toEqual([20, 21])
    expect(store.byDay('2026-11-29').map((event) => event.id)).toEqual([20, 21])
    expect(store.byDay('2026-11-30')).toEqual([])
    expect(store.byDay('invalid')).toEqual([])
  })

  it('同一范围旧响应和旧错误不能覆盖新结果', async () => {
    const store = useEventsStore()
    const stale = deferred<Event[]>()
    const latest = deferred<Event[]>()
    const start = '2026-11-01T00:00:00.000Z'
    const end = '2026-12-01T00:00:00.000Z'
    mocks.fetchRange.mockReturnValueOnce(stale.promise).mockReturnValueOnce(latest.promise)

    const oldFetch = store.fetchRange(start, end)
    const newFetch = store.fetchRange(start, end)
    latest.resolve([{ ...eventAt(0), title: '最新结果' }])
    await newFetch
    stale.resolve([{ ...eventAt(0), title: '旧结果' }])
    await expect(oldFetch).resolves.toEqual([])
    expect(store.byId(1)?.title).toBe('最新结果')

    const failedOld = deferred<Event[]>()
    const newest = deferred<Event[]>()
    mocks.fetchRange.mockReturnValueOnce(failedOld.promise).mockReturnValueOnce(newest.promise)
    const failedFetch = store.fetchRange(start, end)
    const newestFetch = store.fetchRange(start, end)
    newest.resolve([eventAt(0)])
    await newestFetch
    failedOld.reject(new ApiError('network', 'apiErrors.network', '旧失败', null))
    await expect(failedFetch).resolves.toEqual([])
    expect(store.rangeRequests[`${start}~${end}`]?.status).toBe('success')
  })

  it('创建失败移除临时实体，删除失败恢复原顺序', async () => {
    const original = eventAt(0)
    const store = useEventsStore()
    store.upsertMany([original])
    mocks.create.mockRejectedValue(new ApiError('network', 'apiErrors.network', '新建失败', null))
    await expect(
      store.create({
        title: '临时日程',
        starts_at: original.starts_at,
        ends_at: original.ends_at,
      }),
    ).rejects.toMatchObject({ message: '新建失败' })
    expect(store.ids).toEqual(['1'])

    mocks.remove.mockRejectedValue(new ApiError('network', 'apiErrors.network', '删除失败', null))
    await expect(store.remove(original.id)).rejects.toMatchObject({ message: '删除失败' })
    expect(store.ids).toEqual(['1'])
    expect(store.byId(original.id)).toEqual(original)
  })

  it('创建成功用服务端实体替换临时 ID，并按已知标签汇总标签', async () => {
    const tagsStore = useTagsStore()
    tagsStore.itemsById = Object.fromEntries(tagFixtures.map((tag) => [String(tag.id), { ...tag }]))
    tagsStore.ids = tagFixtures.map((tag) => String(tag.id))
    const store = useEventsStore()
    const created = { ...eventAt(0), id: 42, title: '新建日程' }
    mocks.create.mockResolvedValue(created)

    const pending = store.create({
      title: '新建日程',
      starts_at: created.starts_at,
      ends_at: created.ends_at,
      tag_ids: [1, 1, 999],
    })
    // 乐观临时实体先以负 ID 入队，并按已知标签汇总；未知标签被忽略。
    expect(store.ids).toEqual(['-1'])
    expect(store.byId(-1)?.tags).toEqual([
      { id: 1, name: '家庭', color: '#C2410C' },
      { id: 1, name: '家庭', color: '#C2410C' },
    ])
    await expect(pending).resolves.toEqual(created)
    expect(store.ids).toEqual(['42'])
    expect(store.byId(42)?.tags).toEqual([{ id: 1, name: '家庭', color: '#C2410C' }])
  })

  it('创建提交期间阻止重复创建', async () => {
    const request = deferred<Event>()
    mocks.create.mockReturnValue(request.promise)
    const store = useEventsStore()
    const input = {
      title: '并发日程',
      starts_at: eventAt(0).starts_at,
      ends_at: eventAt(0).ends_at,
    }

    const first = store.create(input)
    await expect(store.create(input)).resolves.toBeUndefined()
    request.resolve(eventAt(0))
    await first
    expect(mocks.create).toHaveBeenCalledTimes(1)
  })

  it('改期缺失实体直接返回 undefined，删除缺失实体返回 false', async () => {
    const store = useEventsStore()
    await expect(store.reschedule(999, '2026-11-29T09:00:00.000Z')).resolves.toBeUndefined()
    await expect(store.remove(999)).resolves.toBe(false)

    const original = eventAt(1)
    store.upsertMany([original])
    mocks.remove.mockResolvedValue(undefined)
    await expect(store.remove(original.id)).resolves.toBe(true)
    expect(store.ids).toEqual([])
  })

  it('本地存储不可读时视图偏好回退月视图', () => {
    const getItem = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('存储不可用')
    })
    setActivePinia(createPinia())
    expect(useEventsStore().viewMode).toBe('month')
    getItem.mockRestore()

    vi.stubGlobal('localStorage', undefined)
    setActivePinia(createPinia())
    expect(useEventsStore().viewMode).toBe('month')
    vi.unstubAllGlobals()
  })

  it('手动视图选择持久化，非法存储值回退月视图', () => {
    const store = useEventsStore()
    expect(store.viewMode).toBe('month')
    expect(store.hasViewPreference).toBe(false)
    store.setViewMode('week')
    expect(localStorage.getItem('daily-suite.calendar.view-mode')).toBe('week')
    expect(store.hasViewPreference).toBe(true)
    setActivePinia(createPinia())
    expect(useEventsStore().viewMode).toBe('week')
    localStorage.setItem('daily-suite.calendar.view-mode', 'invalid')
    setActivePinia(createPinia())
    expect(useEventsStore().viewMode).toBe('month')
  })

  it('today 使用本地日归属而不是 UTC 日期字符串', () => {
    vi.useFakeTimers()
    const store = useEventsStore()
    const event = {
      ...eventAt(0),
      starts_at: localIso('2026-11-28', '08:00:00'),
      ends_at: localIso('2026-11-28', '09:00:00'),
    }
    store.upsertMany([event])
    vi.setSystemTime(new Date(localIso('2026-11-28', '12:00:00')))
    expect(store.today.map((item) => item.id)).toEqual([event.id])
    expect(localDayKey(new Date())).toBe('2026-11-28')
  })

  it('未加载范围时 inRange 回退可见集合，悬空 ID 被忽略', () => {
    const store = useEventsStore()
    store.upsertMany([eventAt(0)])
    expect(store.inRange.map((event) => event.id)).toEqual([eventAt(0).id])

    store.ids = ['1', '999']
    expect(store.ordered.map((event) => event.id)).toEqual([eventAt(0).id])
  })

  it('更新 patch 携带 tag_ids 时立即汇总标签摘要', async () => {
    const tagsStore = useTagsStore()
    tagsStore.itemsById = {
      '1': {
        id: 1,
        name: '家庭',
        color: '#C2410C',
        created_at: '2026-11-01T08:00:00Z',
        updated_at: '2026-11-01T08:00:00Z',
      },
    }
    tagsStore.ids = ['1']
    const original = eventAt(0)
    const store = useEventsStore()
    store.upsertMany([{ ...original, tags: [] }])
    const request = deferred<Event>()
    mocks.update.mockReturnValue(request.promise)

    const updating = store.update(original.id, { tag_ids: [1] })
    expect(store.byId(original.id)?.tags).toEqual([{ id: 1, name: '家庭', color: '#C2410C' }])
    request.resolve({ ...original, tags: [{ id: 1, name: '家庭', color: '#C2410C' }] })
    await updating
  })
})
