import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import { useDashboardStore } from '@/stores/dashboard'
import { useEventsStore } from '@/stores/events'
import { useStickyNotesStore } from '@/stores/stickyNotes'
import { useTodosStore } from '@/stores/todos'

import { dashboardFixture } from '../fixtures/dashboard'

const mocks = vi.hoisted(() => ({ fetchDashboard: vi.fn() }))

vi.mock('@/api/dashboard', () => ({ fetchDashboard: mocks.fetchDashboard }))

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
      mini_calendar: [{ date: '2026-12-01', has_events: true, has_due_todos: false }],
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
})
