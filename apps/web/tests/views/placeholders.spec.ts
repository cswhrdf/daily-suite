import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import CalendarDayView from '@/components/calendar/CalendarDayView.vue'
import CalendarMonthView from '@/components/calendar/CalendarMonthView.vue'
import CalendarWeekView from '@/components/calendar/CalendarWeekView.vue'
import CalendarView from '@/views/CalendarView.vue'
import { toCalendarItems } from '@/utils/calendar'

import { eventAt } from '../fixtures/events'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'

const mocks = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  fetchTodos: vi.fn(),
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
  return { ...actual, fetchRange: mocks.fetchEvents }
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
    emits: ['create', 'open'],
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
  RescheduleConfirmDialog: { template: '<div />' },
  AppErrorState: { template: '<div />' },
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
  mocks.listTags.mockReset().mockResolvedValue([])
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
