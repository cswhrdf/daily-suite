import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import {
  fetchDashboard as fetchDashboardRequest,
  type DashboardQuery,
  type MiniCalendarDay,
} from '@/api/dashboard'
import type { ApiError } from '@/api/errors'
import type { Event } from '@/api/events'
import type { StickyNote } from '@/api/stickyNotes'
import type { Todo } from '@/api/todos'
import { useEventsStore } from '@/stores/events'
import { useStickyNotesStore } from '@/stores/stickyNotes'
import { useTodosStore } from '@/stores/todos'
import { createRequestState, type RequestState } from '@/types/request'
import { localDayKey } from '@/utils/calendar'

/** 首页只保存聚合成员关系，实体始终归各自领域 Store 所有。 */
export const useDashboardStore = defineStore('dashboard', () => {
  const todosStore = useTodosStore()
  const eventsStore = useEventsStore()
  const stickyNotesStore = useStickyNotesStore()
  const date = ref(localDayKey(new Date()))
  const todayTodoIds = ref<number[]>([])
  const todayEventIds = ref<number[]>([])
  const recentStickyNoteIds = ref<number[]>([])
  const miniCalendarMonth = ref(localDayKey(new Date()).slice(0, 7))
  const miniCalendarDays = ref<MiniCalendarDay[]>([])
  const request = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const miniCalendarRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const needsRefresh = ref(false)
  let requestSequence = 0
  let miniCalendarSequence = 0

  const todayTodos = computed<Todo[]>(() =>
    todayTodoIds.value.flatMap((id) => {
      const todo = todosStore.byId(id)
      return todo === undefined ? [] : [todo]
    }),
  )
  const todayEvents = computed<Event[]>(() =>
    todayEventIds.value.flatMap((id) => {
      const event = eventsStore.byId(id)
      return event === undefined ? [] : [event]
    }),
  )
  const recentStickyNotes = computed<StickyNote[]>(() =>
    recentStickyNoteIds.value.flatMap((id) => {
      const note = stickyNotesStore.byId(id)
      return note === undefined ? [] : [note]
    }),
  )
  const hasCachedContent = computed(
    () =>
      todayTodoIds.value.length > 0 ||
      todayEventIds.value.length > 0 ||
      recentStickyNoteIds.value.length > 0 ||
      miniCalendarDays.value.length > 0,
  )

  async function fetchDashboard(query: DashboardQuery = {}): Promise<void> {
    const sequence = ++requestSequence
    request.value.status = request.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    request.value.error = null
    try {
      const dashboard = await fetchDashboardRequest({
        date: query.date ?? date.value,
        timezone: query.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
      if (sequence !== requestSequence) {
        return
      }
      // 跨 Store 仅调用公开 action，首页自身绝不持有实体副本。
      todosStore.upsertMany(dashboard.today_todos)
      eventsStore.upsertMany(dashboard.today_events)
      stickyNotesStore.upsertMany(dashboard.recent_sticky_notes)
      date.value = dashboard.date
      todayTodoIds.value = dashboard.today_todos.map((todo) => todo.id)
      todayEventIds.value = dashboard.today_events.map((event) => event.id)
      recentStickyNoteIds.value = dashboard.recent_sticky_notes.map((note) => note.id)
      miniCalendarDays.value = dashboard.mini_calendar
      miniCalendarMonth.value = dashboard.date.slice(0, 7)
      needsRefresh.value = false
      request.value.status = 'success'
      request.value.lastLoadedAt = Date.now()
    } catch (error: unknown) {
      if (sequence !== requestSequence) {
        return
      }
      const apiError = error as ApiError
      request.value.status = 'error'
      request.value.error = apiError
      throw apiError
    }
  }

  /** 按月份读取月历标记：首页只关心 ``mini_calendar``，其余聚合字段一律丢弃。 */
  async function requestMiniCalendar(month: string): Promise<MiniCalendarDay[]> {
    const dashboard = await fetchDashboardRequest({
      date: `${month}-01`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    return dashboard.mini_calendar
  }

  /** 迷你月历仅读取目标月份的标记，不修改首页聚焦日期与成员关系。 */
  async function fetchMiniCalendar(month: string): Promise<void> {
    const sequence = ++miniCalendarSequence
    miniCalendarRequest.value.status = 'loading'
    miniCalendarRequest.value.error = null
    try {
      const days = await requestMiniCalendar(month)
      if (sequence !== miniCalendarSequence) {
        return
      }
      miniCalendarDays.value = days
      miniCalendarMonth.value = month
      miniCalendarRequest.value.status = 'success'
      miniCalendarRequest.value.lastLoadedAt = Date.now()
    } catch (error: unknown) {
      if (sequence !== miniCalendarSequence) {
        return
      }
      const apiError = error as ApiError
      miniCalendarRequest.value.status = 'error'
      miniCalendarRequest.value.error = apiError
      throw apiError
    }
  }

  /**
   * 静默刷新当前显示月份的月历标记：不切换加载态、不改月份，供首页勾选待办后
   * 同步标记使用；过期响应与过期失败一律丢弃，真正的失败交给调用方提示。
   */
  async function refreshMiniCalendar(): Promise<void> {
    const sequence = ++miniCalendarSequence
    try {
      const days = await requestMiniCalendar(miniCalendarMonth.value)
      if (sequence !== miniCalendarSequence) {
        return
      }
      miniCalendarDays.value = days
    } catch (error: unknown) {
      if (sequence !== miniCalendarSequence) {
        return
      }
      throw error
    }
  }

  /** 标记今日成员关系已过期，保留缓存供展示，由页面决定何时刷新。 */
  function invalidate(): void {
    needsRefresh.value = true
    request.value.status = 'idle'
    request.value.error = null
  }

  return {
    date,
    todayTodoIds,
    todayEventIds,
    recentStickyNoteIds,
    miniCalendarMonth,
    miniCalendarDays,
    request,
    miniCalendarRequest,
    needsRefresh,
    todayTodos,
    todayEvents,
    recentStickyNotes,
    hasCachedContent,
    fetchDashboard,
    fetchMiniCalendar,
    refreshMiniCalendar,
    invalidate,
  }
})
