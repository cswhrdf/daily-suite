import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import CalendarDayView from '@/components/calendar/CalendarDayView.vue'
import CalendarMonthView from '@/components/calendar/CalendarMonthView.vue'
import CalendarWeekView from '@/components/calendar/CalendarWeekView.vue'
import RescheduleConfirmDialog from '@/components/calendar/RescheduleConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useEventsStore } from '@/stores/events'
import type { EventReschedulePayload } from '@/types/calendar'
import CalendarView from '@/views/CalendarView.vue'
import { toCalendarItems } from '@/utils/calendar'

import { eventAt } from '../fixtures/events'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'

const mocks = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  fetchTodos: vi.fn(),
  updateEvent: vi.fn(),
  listTags: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  route: { query: {} },
}))
const display = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => mocks.route,
    useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
  }
})

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  const { computed } = await import('vue')
  return {
    ...actual,
    useDisplay: () => ({
      smAndDown: computed(() => display.smAndDown),
      mdAndUp: computed(() => !display.smAndDown),
    }),
  }
})

vi.mock('@/api/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/events')>()
  return { ...actual, fetchRange: mocks.fetchEvents, update: mocks.updateEvent }
})

vi.mock('@/api/todos', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/todos')>()
  return { ...actual, fetchRange: mocks.fetchTodos }
})

vi.mock('@/api/tags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/tags')>()
  return { ...actual, list: mocks.listTags }
})

const stubs = {
  CalendarToolbar: { template: '<div data-test="calendar-toolbar" />' },
  CalendarMonthView: {
    props: ['date', 'items'],
    emits: ['create', 'drop', 'open'],
    template: '<div data-test="month-view" />',
  },
  CalendarWeekView: {
    props: ['date', 'items'],
    emits: ['create', 'drop', 'open'],
    template: '<div data-test="week-view" />',
  },
  CalendarDayView: {
    props: ['date', 'items'],
    emits: ['create', 'drop', 'open'],
    template: '<div data-test="day-view" />',
  },
  CalendarSidebar: { template: '<div />' },
  EventEditDialog: {
    props: ['event'],
    template: '<div data-test="event-editor" />',
  },
  RescheduleConfirmDialog: {
    props: ['modelValue', 'payload', 'pending'],
    emits: ['cancel', 'confirm', 'update:modelValue'],
    template: '<div data-test="reschedule-dialog" />',
  },
}

async function mountCalendar(): Promise<ReturnType<typeof mount>> {
  const wrapper = mount(CalendarView, { global: { stubs } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T12:00:00'))
  setActivePinia(createPinia())
  display.smAndDown = false
  mocks.route.query = { view: 'invalid', date: '2026-02-31' }
  mocks.fetchEvents.mockReset().mockResolvedValue([])
  mocks.fetchTodos.mockReset().mockResolvedValue([])
  mocks.updateEvent.mockReset()
  mocks.listTags.mockReset().mockResolvedValue([])
  useSnackbarState().dismiss()
  mocks.replace.mockReset()
  mocks.push.mockReset()
  localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('日历视图', () => {
  it('非法 query 在桌面回退月视图和今天，并并行请求日程与待办范围', async () => {
    const wrapper = await mountCalendar()
    expect(wrapper.findComponent(CalendarMonthView).props('date')).toBe('2026-11-28')
    expect(wrapper.findComponent(CalendarWeekView).exists()).toBe(false)
    expect(mocks.fetchEvents).toHaveBeenCalledTimes(1)
    expect(mocks.fetchTodos).toHaveBeenCalledTimes(2)
    expect(mocks.fetchTodos).toHaveBeenCalledWith(
      expect.objectContaining({ overdue: true, ordering: 'due_at' }),
    )
    expect(wrapper.text()).not.toContain('日历功能将在后续阶段提供')
    wrapper.unmount()
  })

  it('小屏没有手动偏好时非法 query 回退日视图', async () => {
    display.smAndDown = true
    const wrapper = await mountCalendar()
    expect(wrapper.findComponent(CalendarDayView).exists()).toBe(true)
    expect(wrapper.findComponent(CalendarMonthView).exists()).toBe(false)
    wrapper.unmount()
  })

  it('真空态可新建，筛选空态可清除标签且保留原事项', async () => {
    const empty = await mountCalendar()
    expect(empty.findComponent(AppEmptyState).props('title')).toBe('当前时间范围暂无事项')
    await empty.findComponent(AppEmptyState).find('.v-btn').trigger('click')
    await flushPromises()
    expect(empty.find('[data-test="event-editor"]').exists()).toBe(true)
    empty.unmount()

    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const filtered = await mountCalendar()
    const store = useEventsStore()
    store.filters.tag = 999
    await nextTick()
    expect(filtered.findComponent(AppEmptyState).props('title')).toBe('没有匹配标签的事项')
    await filtered.findComponent(AppEmptyState).find('.v-btn').trigger('click')
    await nextTick()
    expect(store.filters.tag).toBeNull()
    expect(filtered.findComponent(AppEmptyState).exists()).toBe(false)
    expect(filtered.findComponent(CalendarMonthView).props('items')).toHaveLength(1)
    filtered.unmount()
  })

  it('后台日程刷新失败保留范围内事项并可重试', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const wrapper = await mountCalendar()
    const store = useEventsStore()
    const query = mocks.fetchEvents.mock.calls[0]?.[0] as { start: string; end: string }
    mocks.fetchEvents.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '日历刷新失败', null),
    )

    await store.fetchRange(query.start, query.end).catch(() => undefined)
    await flushPromises()
    expect(wrapper.text()).toContain('日历刷新失败')
    expect(wrapper.findComponent(CalendarMonthView).props('items')).toHaveLength(1)

    const retry = wrapper
      .findAll('.v-alert button')
      .find((button) => button.text().includes('重试'))
    await retry?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('日历刷新失败')
    expect(wrapper.findComponent(CalendarMonthView).props('items')).toHaveLength(1)
    wrapper.unmount()
  })

  it('改期确认后乐观更新并提供撤销，撤销提交完整原始快照', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    mocks.updateEvent.mockImplementation((id: number, patch: object) =>
      Promise.resolve({ ...event, ...patch, id }),
    )
    const wrapper = await mountCalendar()
    const item = toCalendarItems([event], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('drop', {
      item,
      startsAt: '2026-11-29T09:00:00.000Z',
      allDay: false,
    })
    await nextTick()
    const dialog = wrapper.findComponent(RescheduleConfirmDialog)
    const payload = dialog.props('payload') as EventReschedulePayload
    dialog.vm.$emit('confirm', payload)
    await flushPromises()

    expect(mocks.updateEvent).toHaveBeenCalledWith(event.id, {
      starts_at: payload.startsAt,
      ends_at: payload.endsAt,
      all_day: payload.allDay,
    })
    expect(useSnackbarState().state.actionLabel).toBe('撤销')
    expect(useEventsStore().byId(event.id)?.starts_at).toBe(payload.startsAt)

    useSnackbarState().runAction()
    await flushPromises()
    expect(mocks.updateEvent).toHaveBeenLastCalledWith(event.id, {
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      all_day: event.all_day,
    })
    expect(useEventsStore().byId(event.id)?.starts_at).toBe(event.starts_at)
    expect(useSnackbarState().state.message).toBe('已撤销日程改期。')
    wrapper.unmount()
  })

  it('改期与撤销失败均回滚实体并提示，确认对话框在改期失败时保留', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const wrapper = await mountCalendar()
    const item = toCalendarItems([event], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('drop', {
      item,
      startsAt: '2026-11-29T09:00:00.000Z',
      allDay: false,
    })
    await nextTick()
    const dialog = wrapper.findComponent(RescheduleConfirmDialog)
    const payload = dialog.props('payload') as EventReschedulePayload
    mocks.updateEvent.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '改期失败', null),
    )
    dialog.vm.$emit('confirm', payload)
    await flushPromises()

    expect(useEventsStore().byId(event.id)).toEqual(event)
    expect(dialog.props('modelValue')).toBe(true)
    expect(useSnackbarState().state.message).toContain('改期失败')

    mocks.updateEvent.mockResolvedValueOnce({ ...event, starts_at: payload.startsAt })
    dialog.vm.$emit('confirm', payload)
    await flushPromises()
    mocks.updateEvent.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '撤销失败', null),
    )
    useSnackbarState().runAction()
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('撤销失败')
    wrapper.unmount()
  })

  it('待办点击只跳转待办页定位，不出现日程编辑或改期待办入口', async () => {
    const wrapper = await mountCalendar()
    const todo = at(copyTodoFixtures(), 0)
    const item = toCalendarItems([], [todo], null)[0]
    if (item === undefined) {
      throw new Error('缺少待办投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await flushPromises()
    expect(mocks.push).toHaveBeenCalledWith({
      path: '/todos',
      query: { todo: String(todo.id) },
    })
    expect(wrapper.find('[data-test="event-editor"]').exists()).toBe(false)
    expect(wrapper.find('[data-test*="reschedule-todo"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('日程点击才打开日程编辑器', async () => {
    const wrapper = await mountCalendar()
    const item = toCalendarItems([eventAt(0)], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await flushPromises()
    expect(mocks.push).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="event-editor"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
