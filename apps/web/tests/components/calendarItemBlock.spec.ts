import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VTooltip } from 'vuetify/components'

import CalendarItemBlock from '@/components/calendar/CalendarItemBlock.vue'
import CalendarSidebar from '@/components/calendar/CalendarSidebar.vue'
import type { TodoCalendarItem } from '@/types/calendar'
import { toCalendarItems } from '@/utils/calendar'

import { eventAt } from '../fixtures/events'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'

const display = vi.hoisted(() => ({ smAndDown: false }))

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

beforeEach(() => {
  display.smAndDown = false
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

  it('侧栏仅对逾期待办与全天/跨天日程展示描述摘要', () => {
    const todos = copyTodoFixtures().map((todo) => ({
      ...todo,
      description: `${todo.title} 的说明`,
    }))
    const overdueTodo = { ...at(todos, 0), id: 4, due_at: '2026-11-28T10:00:00Z' }
    const pendingTodo = { ...at(todos, 1), id: 5, due_at: '2027-01-02T10:00:00Z' }
    const completedTodo = {
      ...at(todos, 2),
      id: 6,
      status: 'done' as const,
      due_at: '2026-11-20T10:00:00Z',
    }
    const timedEvent = { ...eventAt(0), id: 7, description: '定时日程说明' }
    const timedAcrossMidnight = {
      ...eventAt(0),
      id: 9,
      description: '跨夜值班说明',
      starts_at: new Date(2026, 10, 28, 23, 0).toISOString(),
      ends_at: new Date(2026, 10, 29, 1, 0).toISOString(),
    }
    const allDayAcrossDays = {
      ...eventAt(2),
      id: 10,
      description: '跨年动画清单',
      starts_at: new Date(2026, 10, 28).toISOString(),
      ends_at: new Date(2026, 11, 1).toISOString(),
    }
    const items = toCalendarItems(
      [timedEvent, timedAcrossMidnight, allDayAcrossDays],
      [overdueTodo, pendingTodo, completedTodo],
      null,
      new Date('2026-11-29T12:00:00'),
    )
    const wrapper = mount(CalendarSidebar, {
      props: { title: '近期事项', items, date: '2026-11-29', showLegend: false },
    })
    function descriptionOf(key: string): string | null {
      const node = wrapper.find(
        `[data-test="calendar-sidebar-${key}"] .calendar-item-block-description`,
      )
      return node.exists() ? node.text() : null
    }

    expect(descriptionOf('todo-4')).toBe(`${overdueTodo.title} 的说明`)
    expect(descriptionOf('todo-5')).toBeNull()
    expect(descriptionOf('todo-6')).toBeNull()
    expect(descriptionOf('event-7')).toBeNull()
    expect(descriptionOf('event-9')).toBe('跨夜值班说明')
    expect(descriptionOf('event-10')).toBe('跨年动画清单')
    wrapper.unmount()
  })

  it('描述摘要仅在传入非空文本时渲染并去除首尾空白', () => {
    const item = todoItem()
    const empty = mount(CalendarItemBlock, { props: { item, description: '   ' } })
    expect(empty.find('.calendar-item-block-description-row').exists()).toBe(false)
    empty.unmount()

    const withDescription = mount(CalendarItemBlock, {
      props: { item, description: '  需要携带的材料清单  ', showMeta: true },
    })
    expect(withDescription.get('.calendar-item-block-description').text()).toBe(
      '需要携带的材料清单',
    )
    expect(withDescription.find('.calendar-item-block-description-icon').exists()).toBe(false)
    withDescription.unmount()
  })

  it('多行描述只显示首个非空行并附带多行标记图标，完整文本仍留在 DOM', () => {
    const item = todoItem()
    const description = '\r\n  \n  重复任务测试2\r\n重复任务测试2\n重复任务测试2\n'
    const wrapper = mount(CalendarItemBlock, {
      props: { item, description, showMeta: true },
    })

    expect(wrapper.get('.calendar-item-block-description-icon').classes()).toContain(
      'mdi-text-box-outline',
    )
    expect(wrapper.find('.calendar-item-block-description').text()).toBe(
      '重复任务测试2\n重复任务测试2\n重复任务测试2',
    )
    wrapper.unmount()

    const blankLines = mount(CalendarItemBlock, {
      props: { item, description: '\n \n\r\n' },
    })
    expect(blankLines.find('.calendar-item-block-description-row').exists()).toBe(false)
    expect(blankLines.find('.calendar-item-block-description-icon').exists()).toBe(false)
    blankLines.unmount()
  })

  it('悬停提示仅对带摘要条目启用，超长描述截断并省略，移动端禁用', () => {
    const todos = copyTodoFixtures()
    const overdueTodo = {
      ...at(todos, 0),
      id: 4,
      due_at: '2026-11-28T10:00:00Z',
      description: '长'.repeat(310),
    }
    const pendingTodo = { ...at(todos, 1), id: 5, due_at: '2027-01-02T10:00:00Z' }
    const items = toCalendarItems(
      [],
      [overdueTodo, pendingTodo],
      null,
      new Date('2026-11-29T12:00:00'),
    )
    const wrapper = mount(CalendarSidebar, {
      props: { title: '近期事项', items, date: '2026-11-29', showLegend: false },
    })
    const tooltips = wrapper.findAllComponents(VTooltip)
    expect(tooltips).toHaveLength(2)
    expect(tooltips[0]?.props('disabled')).toBe(false)
    expect(tooltips[0]?.props('text')).toBe(`${'长'.repeat(300)}…`)
    expect(tooltips[0]?.props('location')).toBe('top')
    expect(tooltips[0]?.props('contentClass')).toBe('calendar-sidebar-tooltip')
    expect(tooltips[0]?.props('maxWidth')).toBe(320)
    expect(tooltips[0]?.props('openDelay')).toBe(300)
    expect(tooltips[0]?.props('closeDelay')).toBe(100)
    expect(tooltips[1]?.props('disabled')).toBe(true)
    expect(
      wrapper.get('[data-test="calendar-sidebar-todo-4"]').attributes('aria-describedby'),
    ).toBeTruthy()
    wrapper.unmount()

    display.smAndDown = true
    const mobile = mount(CalendarSidebar, {
      props: { title: '近期事项', items, date: '2026-11-29', showLegend: false },
    })
    expect(mobile.findAllComponents(VTooltip).map((tooltip) => tooltip.props('disabled'))).toEqual([
      true,
      true,
    ])
    mobile.unmount()
  })

  it('悬停提示保留真实换行，压缩连续空行并按字符与行数上限截断', () => {
    const baseTodo = at(copyTodoFixtures(), 0)
    function tooltipText(description: string): string {
      const items = toCalendarItems(
        [],
        [{ ...baseTodo, id: 4, due_at: '2026-11-28T10:00:00Z', description }],
        null,
        new Date('2026-11-29T12:00:00'),
      )
      const wrapper = mount(CalendarSidebar, {
        props: { title: '近期事项', items, date: '2026-11-29', showLegend: false },
      })
      // 直接转字符串：props 类型为可选字符串，避免类型断言并让缺省值显式暴露。
      const text = String(wrapper.findComponent(VTooltip).props('text'))
      wrapper.unmount()
      return text
    }

    expect(tooltipText('甲\r\n乙')).toBe('甲\n乙')
    expect(tooltipText('甲\n\n\n\n乙')).toBe('甲\n\n乙')
    expect(tooltipText('甲   \n   \n乙')).toBe('甲\n\n乙')
    const eightLines = Array.from({ length: 8 }, (_, index) => `第${String(index + 1)}行`)
    expect(tooltipText(eightLines.join('\n'))).toBe(eightLines.join('\n'))
    const twelveLines = Array.from({ length: 12 }, (_, index) => `第${String(index + 1)}行`)
    expect(tooltipText(twelveLines.join('\n'))).toBe(`${eightLines.join('\n')}…`)
    expect(tooltipText(['一', '二', '三', '四', '五', '六', '七', '', '九'].join('\n'))).toBe(
      '一\n二\n三\n四\n五\n六\n七…',
    )
    const longLines = Array.from({ length: 5 }, () => '长'.repeat(200))
    expect(tooltipText(longLines.join('\n'))).toBe(`${'长'.repeat(200)}\n${'长'.repeat(99)}…`)
    expect(tooltipText('   \n \n')).toBe('')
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
