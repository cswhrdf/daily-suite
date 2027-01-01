import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DashboardResponse } from '@/api/dashboard'
import { ApiError } from '@/api/errors'
import { useDashboardStore } from '@/stores/dashboard'
import { useEventsStore } from '@/stores/events'
import { useStickyNotesStore } from '@/stores/stickyNotes'
import { useTodosStore } from '@/stores/todos'

import { dashboardFixture } from '../fixtures/dashboard'
beforeEach(() => {
  void allure.epic('聚合与搜索')
  void allure.feature('stores/dashboard')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({ fetchDashboard: vi.fn() }))

vi.mock('@/api/dashboard', () => ({ fetchDashboard: mocks.fetchDashboard }))

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T08:00:00Z'))
  setActivePinia(createPinia())
  mocks.fetchDashboard.mockReset().mockResolvedValue(dashboardFixture())
})

afterEach(() => {
  vi.useRealTimers()
})

describe('dashboard store', () => {
  it('聚合实体只进入领域 Store，首页自身只保存 ID 与月历标记', async () => {
    const response = dashboardFixture()
    mocks.fetchDashboard.mockResolvedValue(response)
    const todosStore = useTodosStore()
    const eventsStore = useEventsStore()
    const stickyNotesStore = useStickyNotesStore()
    const todoUpsert = vi.spyOn(todosStore, 'upsertMany')
    const eventUpsert = vi.spyOn(eventsStore, 'upsertMany')
    const noteUpsert = vi.spyOn(stickyNotesStore, 'upsertMany')
    const dashboard = useDashboardStore()

    await dashboard.fetchDashboard({ date: '2026-11-28', timezone: 'Asia/Shanghai' })

    expect(todoUpsert).toHaveBeenCalledWith(response.today_todos)
    expect(eventUpsert).toHaveBeenCalledWith(response.today_events)
    expect(noteUpsert).toHaveBeenCalledWith(response.recent_sticky_notes)
    expect(dashboard.todayTodoIds).toEqual(response.today_todos.map((todo) => todo.id))
    expect(dashboard.todayEventIds).toEqual(response.today_events.map((event) => event.id))
    expect(dashboard.recentStickyNoteIds).toEqual(
      response.recent_sticky_notes.map((note) => note.id),
    )
    expect(dashboard).not.toHaveProperty('today_todos')
    expect(dashboard).not.toHaveProperty('recent_sticky_notes')
    expect(dashboard.todayTodos[0]).toBe(todosStore.byId(response.today_todos[0]?.id ?? 0))
    expect(dashboard.miniCalendarDays).toEqual(response.mini_calendar)
    expect(dashboard.miniCalendarMonth).toBe('2026-11')
    expect(dashboard.request.status).toBe('success')
  })

  it('迷你月历翻页只更新显示月份与标记，不改变首页聚焦数据', async () => {
    const dashboard = useDashboardStore()
    await dashboard.fetchDashboard()
    const todoUpsert = vi.spyOn(useTodosStore(), 'upsertMany')
    const eventUpsert = vi.spyOn(useEventsStore(), 'upsertMany')
    const noteUpsert = vi.spyOn(useStickyNotesStore(), 'upsertMany')
    const focusedDate = dashboard.date
    const todoIds = [...dashboard.todayTodoIds]
    const eventIds = [...dashboard.todayEventIds]
    const noteIds = [...dashboard.recentStickyNoteIds]
    const dashboardRequest = { ...dashboard.request }
    const response = {
      ...dashboardFixture(),
      date: '2026-12-01',
      today_todos: [],
      today_events: [],
      recent_sticky_notes: [],
      mini_calendar: [
        { date: '2026-12-01', has_events: true, has_due_todos: false, has_completed_todos: false },
      ],
    }
    mocks.fetchDashboard.mockResolvedValue(response)

    await dashboard.fetchMiniCalendar('2026-12')

    expect(mocks.fetchDashboard).toHaveBeenNthCalledWith(2, {
      date: '2026-12-01',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    expect(dashboard.miniCalendarMonth).toBe('2026-12')
    expect(dashboard.miniCalendarDays).toEqual(response.mini_calendar)
    expect(dashboard.date).toBe(focusedDate)
    expect(dashboard.todayTodoIds).toEqual(todoIds)
    expect(dashboard.todayEventIds).toEqual(eventIds)
    expect(dashboard.recentStickyNoteIds).toEqual(noteIds)
    expect(dashboard.request).toEqual(dashboardRequest)
    expect(todoUpsert).not.toHaveBeenCalled()
    expect(eventUpsert).not.toHaveBeenCalled()
    expect(noteUpsert).not.toHaveBeenCalled()
    expect(dashboard.miniCalendarRequest.status).toBe('success')
    expect(dashboard.miniCalendarRequest.lastLoadedAt).not.toBeNull()
  })

  it('迷你月历加载失败时抛出错误并保留旧月份与标记', async () => {
    const dashboard = useDashboardStore()
    await dashboard.fetchDashboard()
    const previousMonth = dashboard.miniCalendarMonth
    const previousDays = dashboard.miniCalendarDays
    const focusedDate = dashboard.date
    const apiError = new ApiError('network', 'apiErrors.network', '月历加载失败', null)
    mocks.fetchDashboard.mockRejectedValue(apiError)

    await expect(dashboard.fetchMiniCalendar('2026-12')).rejects.toBe(apiError)

    expect(dashboard.miniCalendarRequest.status).toBe('error')
    expect(dashboard.miniCalendarRequest.error).toBe(apiError)
    expect(dashboard.miniCalendarMonth).toBe(previousMonth)
    expect(dashboard.miniCalendarDays).toBe(previousDays)
    expect(dashboard.date).toBe(focusedDate)
  })

  it('静默刷新当前月份标记时不切换加载态与月份，失败保留旧标记并抛出', async () => {
    const dashboard = useDashboardStore()
    await dashboard.fetchDashboard()
    const request = { ...dashboard.miniCalendarRequest }
    const focusedDate = dashboard.date
    const refreshed = {
      ...dashboardFixture(),
      mini_calendar: [
        { date: '2026-11-28', has_events: true, has_due_todos: false, has_completed_todos: true },
      ],
    }
    mocks.fetchDashboard.mockResolvedValue(refreshed)

    await dashboard.refreshMiniCalendar()

    expect(mocks.fetchDashboard).toHaveBeenLastCalledWith({
      date: '2026-11-01',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    expect(dashboard.miniCalendarDays).toEqual(refreshed.mini_calendar)
    expect(dashboard.miniCalendarMonth).toBe('2026-11')
    expect(dashboard.miniCalendarRequest).toEqual(request)
    expect(dashboard.date).toBe(focusedDate)

    const previousDays = dashboard.miniCalendarDays
    mocks.fetchDashboard.mockRejectedValue(
      new ApiError('network', 'apiErrors.network', '月历刷新失败', null),
    )
    await expect(dashboard.refreshMiniCalendar()).rejects.toMatchObject({ message: '月历刷新失败' })
    expect(dashboard.miniCalendarDays).toBe(previousDays)
    expect(dashboard.miniCalendarRequest).toEqual(request)
  })

  it('静默刷新的过期成功与过期失败都被丢弃', async () => {
    const dashboard = useDashboardStore()
    await dashboard.fetchDashboard()

    const staleSuccess = deferred<DashboardResponse>()
    const latestSuccess = deferred<DashboardResponse>()
    mocks.fetchDashboard
      .mockReturnValueOnce(staleSuccess.promise)
      .mockReturnValueOnce(latestSuccess.promise)
    const oldRefresh = dashboard.refreshMiniCalendar()
    const newRefresh = dashboard.refreshMiniCalendar()
    const latestDays = [
      { date: '2026-11-29', has_events: true, has_due_todos: false, has_completed_todos: false },
    ]
    latestSuccess.resolve({ ...dashboardFixture(), mini_calendar: latestDays })
    await newRefresh
    staleSuccess.resolve(dashboardFixture())
    await expect(oldRefresh).resolves.toBeUndefined()
    expect(dashboard.miniCalendarDays).toEqual(latestDays)

    const staleFailure = deferred<DashboardResponse>()
    const newestSuccess = deferred<DashboardResponse>()
    mocks.fetchDashboard
      .mockReturnValueOnce(staleFailure.promise)
      .mockReturnValueOnce(newestSuccess.promise)
    const failedRefresh = dashboard.refreshMiniCalendar()
    const refreshed = dashboard.refreshMiniCalendar()
    const newestDays = [
      { date: '2026-11-30', has_events: false, has_due_todos: true, has_completed_todos: false },
    ]
    newestSuccess.resolve({ ...dashboardFixture(), mini_calendar: newestDays })
    await refreshed
    staleFailure.reject(new ApiError('network', 'apiErrors.network', '过期刷新失败', null))
    await expect(failedRefresh).resolves.toBeUndefined()
    expect(dashboard.miniCalendarDays).toEqual(newestDays)
  })

  it('失效只标记待刷新，失败保留已缓存成员关系', async () => {
    const dashboard = useDashboardStore()
    await dashboard.fetchDashboard()
    const ids = dashboard.todayTodoIds
    dashboard.invalidate()
    expect(dashboard.needsRefresh).toBe(true)
    expect(dashboard.request.status).toBe('idle')
    expect(dashboard.todayTodoIds).toEqual(ids)
    expect(mocks.fetchDashboard).toHaveBeenCalledTimes(1)

    mocks.fetchDashboard.mockRejectedValue(
      new ApiError('network', 'apiErrors.network', '网络失败', null),
    )
    await expect(dashboard.fetchDashboard()).rejects.toMatchObject({ message: '网络失败' })
    expect(dashboard.todayTodoIds).toEqual(ids)
    expect(dashboard.request.status).toBe('error')
  })

  it('过期的聚合响应与月历成功/失败都不覆盖最新状态', async () => {
    const dashboard = useDashboardStore()

    const staleSuccess = deferred<DashboardResponse>()
    const latestSuccess = deferred<DashboardResponse>()
    mocks.fetchDashboard
      .mockReturnValueOnce(staleSuccess.promise)
      .mockReturnValueOnce(latestSuccess.promise)
    const oldFetch = dashboard.fetchDashboard()
    const newFetch = dashboard.fetchDashboard()
    latestSuccess.resolve({ ...dashboardFixture(), date: '2026-12-02' })
    await newFetch
    staleSuccess.resolve({ ...dashboardFixture(), date: '2026-01-01' })
    await expect(oldFetch).resolves.toBeUndefined()
    expect(dashboard.date).toBe('2026-12-02')

    const staleFailure = deferred<DashboardResponse>()
    const newestSuccess = deferred<DashboardResponse>()
    mocks.fetchDashboard
      .mockReturnValueOnce(staleFailure.promise)
      .mockReturnValueOnce(newestSuccess.promise)
    const failedFetch = dashboard.fetchDashboard()
    const refreshedFetch = dashboard.fetchDashboard()
    newestSuccess.resolve({ ...dashboardFixture(), date: '2026-12-03' })
    await refreshedFetch
    staleFailure.reject(new ApiError('network', 'apiErrors.network', '过期失败', null))
    await expect(failedFetch).resolves.toBeUndefined()
    expect(dashboard.request.status).toBe('success')

    const staleMini = deferred<DashboardResponse>()
    const latestMini = deferred<DashboardResponse>()
    mocks.fetchDashboard
      .mockReturnValueOnce(staleMini.promise)
      .mockReturnValueOnce(latestMini.promise)
    const oldMini = dashboard.fetchMiniCalendar('2026-12')
    const newMini = dashboard.fetchMiniCalendar('2027-01')
    latestMini.resolve({
      ...dashboardFixture(),
      mini_calendar: [
        { date: '2027-01-05', has_events: false, has_due_todos: true, has_completed_todos: false },
      ],
    })
    await newMini
    staleMini.resolve(dashboardFixture())
    await expect(oldMini).resolves.toBeUndefined()
    expect(dashboard.miniCalendarMonth).toBe('2027-01')

    const staleMiniError = deferred<DashboardResponse>()
    const newestMini = deferred<DashboardResponse>()
    mocks.fetchDashboard
      .mockReturnValueOnce(staleMiniError.promise)
      .mockReturnValueOnce(newestMini.promise)
    const failedMini = dashboard.fetchMiniCalendar('2027-02')
    const refreshedMini = dashboard.fetchMiniCalendar('2027-03')
    newestMini.resolve({ ...dashboardFixture(), mini_calendar: [] })
    await refreshedMini
    staleMiniError.reject(new ApiError('network', 'apiErrors.network', '过期月历失败', null))
    await expect(failedMini).resolves.toBeUndefined()
    expect(dashboard.miniCalendarMonth).toBe('2027-03')
    expect(dashboard.miniCalendarRequest.status).toBe('success')
  })

  it('成员 ID 对应实体缺失时按空集合处理', () => {
    const dashboard = useDashboardStore()
    dashboard.todayTodoIds = [999]
    dashboard.todayEventIds = [999]
    dashboard.recentStickyNoteIds = [999]

    expect(dashboard.todayTodos).toEqual([])
    expect(dashboard.todayEvents).toEqual([])
    expect(dashboard.recentStickyNotes).toEqual([])
    expect(dashboard.hasCachedContent).toBe(true)
  })
})
