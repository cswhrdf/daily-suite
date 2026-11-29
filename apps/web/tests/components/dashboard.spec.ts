import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import FutureDock from '@/components/dashboard/FutureDock.vue'
import MiniCalendar from '@/components/dashboard/MiniCalendar.vue'
import TodayEventTimeline from '@/components/dashboard/TodayEventTimeline.vue'

import { eventAt } from '../fixtures/events'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T12:00:00'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MiniCalendar', () => {
  it('自绘六周七列日期，显示事件与待办标记并发出日期和月份事件', async () => {
    const wrapper = mount(MiniCalendar, {
      props: {
        month: '2026-11',
        selectedDate: '2026-11-28',
        days: [{ date: '2026-11-28', has_events: true, has_due_todos: true }],
      },
    })

    expect(wrapper.findAll('.mini-calendar-day')).toHaveLength(42)
    expect(wrapper.findAll('.mini-calendar-weekdays > span')).toHaveLength(7)
    expect(wrapper.find('[data-test="mini-calendar-event-2026-11-28"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="mini-calendar-todo-2026-11-28"]').exists()).toBe(true)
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
        days: [{ date: '2026-11-28', has_events: true, has_due_todos: true }],
        loading: true,
      },
    })

    const progress = wrapper.find('[data-test="mini-calendar-loading"]')
    expect(progress.exists()).toBe(true)
    expect(progress.attributes('aria-label')).toBe('正在加载月历…')
    expect(wrapper.findAll('.mini-calendar-day')).toHaveLength(42)
    expect(wrapper.find('[data-test="mini-calendar-event-2026-11-28"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="mini-calendar-todo-2026-11-28"]').exists()).toBe(true)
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
