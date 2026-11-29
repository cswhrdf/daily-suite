import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import CalendarItemBlock from '@/components/calendar/CalendarItemBlock.vue'
import CalendarSidebar from '@/components/calendar/CalendarSidebar.vue'
import type { TodoCalendarItem } from '@/types/calendar'
import { toCalendarItems } from '@/utils/calendar'

import { eventAt } from '../fixtures/events'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('日程')
  void allure.feature('components/CalendarItemBlock')
  void allure.layer('unit')
  void allure.severity('normal')
})

function todoItem(): TodoCalendarItem {
  const item = toCalendarItems(
    [],
    [at(copyTodoFixtures(), 0)],
    null,
    new Date('2026-11-01T00:00:00Z'),
  )[0]
  if (item?.kind !== 'todo') {
    throw new Error('缺少待办投影夹具')
  }
  return item
}

describe('CalendarItemBlock', () => {
  it('待办在日历中只读，只有文字与图标语义，不渲染编辑或改期入口', () => {
    const item = todoItem()
    const wrapper = mount(CalendarItemBlock, { props: { item } })

    expect(wrapper.attributes('data-readonly')).toBe('true')
    expect(wrapper.get('.calendar-item-block-inline-time').text()).toBe('待办')
    expect(wrapper.text()).toContain(item.title)
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('[data-test*="edit"], [data-test*="reschedule"]').exists()).toBe(false)
    expect(wrapper.find('.mdi-checkbox-marked-outline').exists()).toBe(true)
  })

  it('日程不渲染行内持续时间，但保留无障碍时间语义', () => {
    const item = toCalendarItems([eventAt(0)], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影夹具')
    }
    const wrapper = mount(CalendarItemBlock, {
      props: { item, timeText: '9:00 - 10:00' },
    })

    expect(wrapper.find('.calendar-item-block-inline-time').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('9:00 - 10:00')
    expect(wrapper.text()).toContain(item.title)
    expect(wrapper.attributes('aria-label')).toContain('9:00 - 10:00')
  })

  it('逾期和已完成同时使用独立图标、文字和样式，不只靠颜色', () => {
    const overdue = { ...todoItem(), overdue: true }
    const overdueWrapper = mount(CalendarItemBlock, { props: { item: overdue } })
    expect(overdueWrapper.get('.calendar-item-block-inline-time').text()).toBe('已逾期')
    expect(overdueWrapper.classes()).toContain('calendar-item-block-overdue')
    expect(overdueWrapper.find('.mdi-alert-circle-outline').exists()).toBe(true)

    const completed = { ...todoItem(), status: 'done' as const, overdue: false }
    const completedWrapper = mount(CalendarItemBlock, { props: { item: completed } })
    expect(completedWrapper.get('.calendar-item-block-inline-time').text()).toBe('已完成')
    expect(completedWrapper.classes()).toContain('calendar-item-block-completed')
    expect(completedWrapper.find('.mdi-check-circle-outline').exists()).toBe(true)
  })

  it('近期事项侧栏只向上抛出原待办投影供页面跳转', async () => {
    const item = todoItem()
    const wrapper = mount(CalendarSidebar, {
      props: { title: '近期事项', items: [item], date: '2026-11-28' },
    })
    const button = wrapper.get(`[data-test="calendar-sidebar-${item.key}"]`)
    expect(button.text()).not.toContain('改期')
    await button.trigger('click')
    expect(wrapper.emitted('open')).toEqual([[item]])
  })

  it('侧栏格式化定时日程与待办，空态和六项截断均可读', () => {
    const event = toCalendarItems([eventAt(0)], [], null)[0]
    const todo = todoItem()
    if (event === undefined) {
      throw new Error('缺少日程投影')
    }
    const wrapper = mount(CalendarSidebar, {
      props: {
        title: '近期事项',
        items: [event, todo],
        date: '2026-11-28',
        showLegend: false,
      },
    })
    expect(wrapper.find(`[data-test="calendar-sidebar-${event.key}"]`).text()).toContain('日程')
    expect(wrapper.find(`[data-test="calendar-sidebar-${todo.key}"]`).text()).toContain('待办')
    expect(wrapper.find('.calendar-legend').exists()).toBe(false)
    wrapper.unmount()

    const many = Array.from({ length: 7 }, (_, index) => ({
      ...todo,
      key: `todo-${String(index)}`,
      sourceId: index,
    }))
    const truncated = mount(CalendarSidebar, {
      props: { title: '近期事项', items: many, date: '2026-11-28' },
    })
    expect(truncated.findAll('.calendar-sidebar-item')).toHaveLength(6)
    truncated.unmount()

    const empty = mount(CalendarSidebar, {
      props: { title: '近期事项', items: [], date: '2026-11-28' },
    })
    expect(empty.text()).toContain('当前时间范围暂无事项')
    empty.unmount()
  })

  it('元信息模式为全天与待办提供回退时间，紧凑模式保留可访问名称', () => {
    const allDay = toCalendarItems([eventAt(2)], [], null)[0]
    if (allDay === undefined) {
      throw new Error('缺少全天日程投影')
    }
    const eventWrapper = mount(CalendarItemBlock, {
      props: { item: allDay, compact: true, showMeta: true },
    })
    expect(eventWrapper.classes()).toContain('calendar-item-block-compact')
    expect(eventWrapper.classes()).toContain('calendar-item-block-meta')
    expect(eventWrapper.get('.calendar-item-block-time').text()).toBe('全天')
    expect(eventWrapper.attributes('aria-label')).toContain('全天')
    eventWrapper.unmount()

    const todoWrapper = mount(CalendarItemBlock, {
      props: { item: todoItem(), showMeta: true },
    })
    expect(todoWrapper.get('.calendar-item-block-time').text()).toBe('到期')
    expect(todoWrapper.find('.calendar-item-block-inline-time').exists()).toBe(false)
    todoWrapper.unmount()
  })
})
