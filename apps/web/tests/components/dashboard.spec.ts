import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VCheckboxBtn } from 'vuetify/components'

import DashboardHeader from '@/components/dashboard/DashboardHeader.vue'
import FutureDock from '@/components/dashboard/FutureDock.vue'
import MiniCalendar from '@/components/dashboard/MiniCalendar.vue'
import TodayEventTimeline from '@/components/dashboard/TodayEventTimeline.vue'
import TodayTodoPanel from '@/components/dashboard/TodayTodoPanel.vue'

import { eventAt } from '../fixtures/events'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('聚合与搜索')
  void allure.feature('components/Dashboard')
  void allure.layer('unit')
  void allure.severity('normal')
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T12:00:00'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MiniCalendar', () => {
  it('自绘六周七列日期，显示日程、未完成与已完成待办标记并发出日期和月份事件', async () => {
    const wrapper = mount(MiniCalendar, {
      props: {
        month: '2026-11',
        selectedDate: '2026-11-28',
        days: [
          { date: '2026-11-28', has_events: true, has_due_todos: true, has_completed_todos: true },
        ],
      },
    })

    expect(wrapper.findAll('.mini-calendar-day')).toHaveLength(42)
    expect(wrapper.findAll('.mini-calendar-weekdays > span')).toHaveLength(7)
    expect(
      wrapper
        .find('[data-test="mini-calendar-date-2026-11-28"] .mini-calendar-markers')
        .findAll('span')
        .map((marker) => marker.attributes('data-test')),
    ).toEqual([
      'mini-calendar-event-2026-11-28',
      'mini-calendar-todo-2026-11-28',
      'mini-calendar-completed-2026-11-28',
    ])
    expect(
      wrapper.find('[data-test="mini-calendar-date-2026-11-28"]').attributes('aria-label'),
    ).toContain('有日程，有未完成待办，有已完成待办')
    expect(
      wrapper
        .findAll('.mini-calendar-legend .mini-calendar-marker')
        .map((marker) => marker.classes()),
    ).toEqual([
      ['mini-calendar-marker', 'mini-calendar-marker-event'],
      ['mini-calendar-marker', 'mini-calendar-marker-todo'],
      ['mini-calendar-marker', 'mini-calendar-marker-completed'],
    ])
    expect(wrapper.find('.mini-calendar-legend').text()).toContain('已完成待办')
    expect(
      wrapper.find('[data-test="mini-calendar-date-2026-11-28"]').attributes('aria-pressed'),
    ).toBe('true')
    expect(wrapper.find('[data-test="mini-calendar-loading"]').exists()).toBe(false)

    await wrapper.find('[data-test="mini-calendar-date-2026-11-28"]').trigger('click')
    await wrapper.find('[aria-label="上一个月"]').trigger('click')
    await wrapper.find('[aria-label="下一个月"]').trigger('click')
    await wrapper.find('.mini-calendar-controls .v-btn:nth-child(2)').trigger('click')
    expect(wrapper.emitted('selectDate')).toEqual([['2026-11-28']])
    expect(wrapper.emitted('changeMonth')).toEqual([['2026-10'], ['2026-12'], ['2026-11']])
    wrapper.unmount()
  })

  it('加载月份时显示进度条并保留现有日期网格与标记', () => {
    const wrapper = mount(MiniCalendar, {
      props: {
        month: '2026-11',
        selectedDate: '2026-11-28',
        days: [
          { date: '2026-11-28', has_events: true, has_due_todos: true, has_completed_todos: true },
        ],
        loading: true,
      },
    })

    const progress = wrapper.find('[data-test="mini-calendar-loading"]')
    expect(progress.exists()).toBe(true)
    expect(progress.attributes('aria-label')).toBe('正在加载月历…')
    expect(wrapper.findAll('.mini-calendar-day')).toHaveLength(42)
    expect(wrapper.find('[data-test="mini-calendar-event-2026-11-28"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="mini-calendar-todo-2026-11-28"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="mini-calendar-completed-2026-11-28"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('TodayEventTimeline', () => {
  it('定时日程按开始时间排序，重叠双方均有文字冲突标记，全天单独展示', () => {
    const first = eventAt(0)
    const second = {
      ...eventAt(1),
      id: 20,
      title: '重叠日程',
      starts_at: '2026-11-28T07:00:00.000Z',
      ends_at: '2026-11-28T08:00:00.000Z',
    }
    const allDay = { ...eventAt(2), id: 30 }
    const wrapper = mount(TodayEventTimeline, { props: { events: [second, allDay, first] } })

    expect(
      wrapper.findAll('.today-event-entry').map((entry) => entry.attributes('data-test')),
    ).toEqual(['dashboard-event-1', 'dashboard-event-20'])
    expect(wrapper.find('[data-test="dashboard-event-conflict-1"]').text()).toContain('时间冲突')
    expect(wrapper.find('[data-test="dashboard-event-conflict-20"]').text()).toContain('时间冲突')
    expect(wrapper.find('[data-test="dashboard-all-day-30"]').text()).toContain('全天')
    wrapper.unmount()
  })

  it('查看全部按钮向上转发打开日历事件', async () => {
    const wrapper = mount(TodayEventTimeline, { props: { events: [eventAt(0)] } })
    const viewAll = wrapper.findAll('button').find((button) => button.text().includes('打开日历'))
    await viewAll?.trigger('click')
    expect(wrapper.emitted('viewAll')).toEqual([[]])
    wrapper.unmount()
  })

  it('相同开始时间按 ID 排序，空地点只显示时间范围', () => {
    const startsAt = '2026-11-28T09:00:00.000Z'
    const endsAt = '2026-11-28T10:00:00.000Z'
    const later = { ...eventAt(0), id: 20, starts_at: startsAt, ends_at: endsAt, location: '' }
    const earlier = {
      ...eventAt(1),
      id: 10,
      starts_at: startsAt,
      ends_at: endsAt,
      location: '家里',
    }
    const wrapper = mount(TodayEventTimeline, { props: { events: [later, earlier] } })

    expect(
      wrapper.findAll('.today-event-entry').map((entry) => entry.attributes('data-test')),
    ).toEqual(['dashboard-event-10', 'dashboard-event-20'])
    expect(wrapper.find('[data-test="dashboard-event-20"] p').text()).not.toContain('·')
    expect(wrapper.find('[data-test="dashboard-event-10"] p').text()).toContain('家里')
    wrapper.unmount()
  })
})

describe('TodayTodoPanel', () => {
  it('无截止时间与查看全部、勾选均正确展示与转发', async () => {
    const todo = { ...at(copyTodoFixtures(), 0), due_at: null }
    const wrapper = mount(TodayTodoPanel, {
      props: { date: '2026-11-28', pendingIds: new Set<string>(), todos: [todo] },
    })
    expect(wrapper.text()).toContain('未设截止时间')

    const checkbox = wrapper.findComponent(VCheckboxBtn)
    checkbox.vm.$emit('update:modelValue', true)
    expect(wrapper.emitted('toggle')).toEqual([[todo, true]])

    const viewAll = wrapper.findAll('button').find((button) => button.text().includes('查看全部'))
    await viewAll?.trigger('click')
    expect(wrapper.emitted('viewAll')).toEqual([[]])
    wrapper.unmount()
  })

  it('超过 5 条只渲染前 5 条并提示另有几项，逾期计数仍按全量统计', () => {
    const base = at(copyTodoFixtures(), 0)
    const todos = Array.from({ length: 7 }, (_, index) => ({
      ...base,
      id: 100 + index,
      due_at: '2026-11-27T10:00:00Z',
      priority: 'low' as const,
      tags: [],
    }))
    const wrapper = mount(TodayTodoPanel, {
      props: { date: '2026-11-28', pendingIds: new Set<string>(), todos },
    })

    expect(wrapper.findAll('.today-todo-item')).toHaveLength(5)
    expect(wrapper.find('[data-test="dashboard-todo-100"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="dashboard-todo-104"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="dashboard-todo-105"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="dashboard-todo-more"]').text()).toBe('另有 2 项')
    // 头部逾期 chip 不因截断而少算被隐藏的逾期项。
    expect(wrapper.text()).toContain('逾期 7')
    wrapper.unmount()
  })

  it('恰好 5 条不显示截断提示，meta 只在有高优先级或标签时渲染且随 props 更新', async () => {
    const base = at(copyTodoFixtures(), 0)
    const todos = [
      base,
      at(copyTodoFixtures(), 1),
      { ...base, id: 300, priority: 'low' as const, tags: [] },
      { ...base, id: 301, priority: 'low' as const, tags: [] },
      { ...base, id: 302, priority: 'low' as const, tags: [] },
    ]
    const wrapper = mount(TodayTodoPanel, {
      props: { date: '2026-11-28', pendingIds: new Set<string>(), todos },
    })

    expect(wrapper.findAll('.today-todo-item')).toHaveLength(5)
    expect(wrapper.find('[data-test="dashboard-todo-more"]').exists()).toBe(false)
    // 高优先级与标签两个分支各命中一次，第三个行两个条件都不命中。
    expect(wrapper.findAll('.today-todo-meta')).toHaveLength(2)

    await wrapper.setProps({ todos: [...todos, { ...base, id: 400, tags: [] }] })
    expect(wrapper.findAll('.today-todo-item')).toHaveLength(5)
    expect(wrapper.find('[data-test="dashboard-todo-more"]').text()).toBe('另有 1 项')
    wrapper.unmount()
  })
})

describe('DashboardHeader', () => {
  it('早上时段展示问候语，搜索按钮向上转发', async () => {
    vi.setSystemTime(new Date(2026, 10, 28, 9, 0, 0))
    const wrapper = mount(DashboardHeader, {
      props: { date: '2026-11-28', eventCount: 1, todoCount: 2 },
      global: { stubs: { GlobalQuickAdd: true } },
    })
    expect(wrapper.text()).toContain('早上好')
    await wrapper.find('button[aria-label="全局搜索：便签 / 待办 / 日程"]').trigger('click')
    expect(wrapper.emitted('search')).toEqual([[]])
    wrapper.unmount()
  })

  it('下午时段展示午后问候语', () => {
    vi.setSystemTime(new Date(2026, 10, 28, 14, 0, 0))
    const wrapper = mount(DashboardHeader, {
      props: { date: '2026-11-28', eventCount: 0, todoCount: 0 },
      global: { stubs: { GlobalQuickAdd: true } },
    })
    expect(wrapper.text()).toContain('下午好')
    wrapper.unmount()
  })

  it('晚间时段展示夜间问候语', () => {
    vi.setSystemTime(new Date(2026, 10, 28, 20, 30, 0))
    const wrapper = mount(DashboardHeader, {
      props: { date: '2026-11-28', eventCount: 0, todoCount: 0 },
      global: { stubs: { GlobalQuickAdd: true } },
    })
    expect(wrapper.text()).toContain('晚上好')
    wrapper.unmount()
  })
})

describe('FutureDock', () => {
  it('只有视觉占位，不渲染业务入口也不发出任何事件', () => {
    const wrapper = mount(FutureDock)
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('a').exists()).toBe(false)
    expect(wrapper.emitted()).toEqual({})
    expect(wrapper.text()).toContain('后续工具')
    wrapper.unmount()
  })
})
