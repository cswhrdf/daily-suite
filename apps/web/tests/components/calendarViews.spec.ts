import { mount } from '@vue/test-utils'
import type { CalendarOptions } from '@fullcalendar/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CalendarDayView from '@/components/calendar/CalendarDayView.vue'
import CalendarMonthView from '@/components/calendar/CalendarMonthView.vue'
import CalendarSidebar from '@/components/calendar/CalendarSidebar.vue'
import CalendarWeekView from '@/components/calendar/CalendarWeekView.vue'
import { toCalendarItems } from '@/utils/calendar'

import { eventAt } from '../fixtures/events'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('日程')
  void allure.feature('components/CalendarViews')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))
const fullCalendar = vi.hoisted(() => ({ gotoDate: vi.fn() }))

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

vi.mock('@fullcalendar/vue3', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'FullCalendar',
      props: { options: { type: Object, required: true } },
      setup(props, { expose, slots }) {
        expose({ getApi: () => ({ gotoDate: fullCalendar.gotoDate }) })
        return () => {
          const options = props.options as CalendarOptions
          const events = Array.isArray(options.events) ? options.events : []
          const first = events[0] as { extendedProps?: unknown } | undefined
          const content = slots['event-content']
          return h('div', { 'data-test': 'full-calendar' }, [
            content?.({ event: { extendedProps: first?.extendedProps ?? {} }, timeText: '09:00' }),
            content?.({ event: { extendedProps: {} }, timeText: '' }),
          ])
        }
      },
    }),
  }
})

function calendarOptions(wrapper: ReturnType<typeof mount>): CalendarOptions {
  return wrapper.findComponent({ name: 'FullCalendar' }).props('options') as CalendarOptions
}

beforeEach(() => {
  display.smAndDown = false
})

describe('FullCalendar 视图接入', () => {
  it('月视图桌面允许点击创建和拖拽日程，待办保持只读，移动端压缩为列表标记且禁用单元格创建', () => {
    const items = toCalendarItems([eventAt(0)], [at(copyTodoFixtures(), 0)], null)
    const wrapper = mount(CalendarMonthView, {
      props: { date: '2026-11-28', items },
    })
    const desktop = calendarOptions(wrapper)
    expect(desktop).toMatchObject({
      initialView: 'dayGridMonth',
      editable: true,
      eventStartEditable: true,
      eventDurationEditable: false,
      eventDisplay: 'block',
      firstDay: 1,
    })
    expect(desktop.events).toMatchObject([
      { editable: true, startEditable: true, durationEditable: false },
      { editable: false, startEditable: false, durationEditable: false },
    ])
    if (typeof desktop.dateClick !== 'function') {
      throw new Error('缺少月视图日期点击处理器')
    }
    desktop.dateClick({ dateStr: '2026-11-28' } as never)
    expect(wrapper.emitted('create')).toEqual([['2026-11-28']])
    wrapper.unmount()

    display.smAndDown = true
    const mobile = mount(CalendarMonthView, {
      props: { date: '2026-11-28', items },
    })
    const mobileOptions = calendarOptions(mobile)
    expect(mobileOptions.eventDisplay).toBe('list-item')
    if (typeof mobileOptions.dateClick !== 'function') {
      throw new Error('缺少移动月视图日期点击处理器')
    }
    mobileOptions.dateClick({ dateStr: '2026-11-29' } as never)
    expect(mobile.emitted('create')).toBeUndefined()
    mobile.unmount()
  })

  it('月视图拖拽先恢复原位，再发送 UTC 时间供确认', () => {
    const item = toCalendarItems([eventAt(0)], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    const callOrder: string[] = []
    const wrapper = mount(CalendarMonthView, {
      props: {
        date: '2026-11-28',
        items: [item],
        onDrop: () => callOrder.push('drop'),
      },
    })
    const options = calendarOptions(wrapper)
    const revert = vi.fn(() => callOrder.push('revert'))
    const start = new Date('2026-11-30T01:15:00.000Z')
    if (typeof options.eventDrop !== 'function') {
      throw new Error('缺少月视图拖拽处理器')
    }
    options.eventDrop({
      event: {
        extendedProps: { calendarItem: item },
        start,
        allDay: false,
      },
      revert,
    } as never)

    expect(callOrder).toEqual(['revert', 'drop'])
    expect(wrapper.emitted('drop')).toEqual([
      [{ item, startsAt: '2026-11-30T01:15:00.000Z', allDay: false }],
    ])
    wrapper.unmount()
  })

  it('月视图全天日程按目标本地日零点提交，避免时间部分造成跨日偏移', () => {
    const item = toCalendarItems([eventAt(2)], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少全天日程投影')
    }
    const wrapper = mount(CalendarMonthView, {
      props: { date: '2026-11-28', items: [item] },
    })
    const options = calendarOptions(wrapper)
    const revert = vi.fn()
    if (typeof options.eventDrop !== 'function') {
      throw new Error('缺少月视图拖拽处理器')
    }
    options.eventDrop({
      event: {
        extendedProps: { calendarItem: item },
        start: new Date(2026, 10, 30, 9, 15),
        allDay: true,
      },
      revert,
    } as never)

    const localMidnight = new Date(2026, 10, 30)
    expect(revert).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('drop')).toEqual([
      [{ item, startsAt: localMidnight.toISOString(), allDay: true }],
    ])
    wrapper.unmount()
  })

  it.each([
    ['week', CalendarWeekView, 'timeGridWeek'],
    ['day', CalendarDayView, 'timeGridDay'],
  ] as const)('%s 视图拖拽先恢复原位，再发送精确新时间供确认', (_name, component, initialView) => {
    const item = toCalendarItems([eventAt(0)], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    const wrapper = mount(component, {
      props: { date: '2026-11-28', items: [item] },
    })
    const options = calendarOptions(wrapper)
    expect(options.initialView).toBe(initialView)
    expect(options).toMatchObject({
      editable: true,
      eventDurationEditable: false,
      expandRows: false,
      eventMinHeight: 24,
      scrollTime: '08:00:00',
      slotMinTime: '00:00:00',
      slotMaxTime: '24:00:00',
    })
    expect(options.events).toMatchObject([{ editable: true, startEditable: true }])
    const revert = vi.fn()
    const start = new Date('2026-11-30T09:15:00.000Z')
    if (typeof options.eventDrop !== 'function') {
      throw new Error('缺少拖拽处理器')
    }
    options.eventDrop({
      event: {
        extendedProps: { calendarItem: item },
        start,
        allDay: true,
      },
      revert,
    } as never)

    expect(revert).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('drop')).toEqual([
      [{ item, startsAt: start.toISOString(), allDay: true }],
    ])
    wrapper.unmount()
  })

  it('待办即使在周日时间轴也不会发出日程改期事件', () => {
    const item = toCalendarItems([], [at(copyTodoFixtures(), 0)], null)[0]
    if (item === undefined) {
      throw new Error('缺少待办投影')
    }
    const wrapper = mount(CalendarWeekView, {
      props: { date: '2026-11-28', items: [item] },
    })
    const options = calendarOptions(wrapper)
    const revert = vi.fn()
    if (typeof options.eventDrop !== 'function') {
      throw new Error('缺少拖拽处理器')
    }
    options.eventDrop({
      event: {
        extendedProps: { calendarItem: item },
        start: new Date('2026-11-30T09:15:00.000Z'),
        allDay: false,
      },
      revert,
    } as never)
    expect(revert).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('drop')).toBeUndefined()
    wrapper.unmount()
  })

  it.each([
    ['month', CalendarMonthView],
    ['week', CalendarWeekView],
    ['day', CalendarDayView],
  ] as const)('%s 视图打开事项、点击日期并忽略无效改期载荷', (_name, component) => {
    const item = toCalendarItems([eventAt(0)], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    const wrapper = mount(component, { props: { date: '2026-11-28', items: [item] } })
    const options = calendarOptions(wrapper)
    const preventDefault = vi.fn()
    if (typeof options.eventClick !== 'function' || typeof options.dateClick !== 'function') {
      throw new Error('缺少点击处理器')
    }
    options.eventClick({
      event: { extendedProps: { calendarItem: item } },
      jsEvent: { preventDefault },
    } as never)
    options.eventClick({
      event: { extendedProps: {} },
      jsEvent: { preventDefault },
    } as never)
    options.dateClick({ dateStr: '2026-11-28T10:00' } as never)
    expect(preventDefault).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('open')).toEqual([[item]])
    expect(wrapper.emitted('create')).toEqual([['2026-11-28T10:00']])
    expect(wrapper.text()).toContain(item.title)

    if (typeof options.eventDrop !== 'function') {
      throw new Error('缺少拖拽处理器')
    }
    const missingStartRevert = vi.fn()
    options.eventDrop({
      event: { extendedProps: { calendarItem: item }, start: null, allDay: false },
      revert: missingStartRevert,
    } as never)
    const invalidItemRevert = vi.fn()
    options.eventDrop({
      event: { extendedProps: {}, start: new Date(), allDay: false },
      revert: invalidItemRevert,
    } as never)
    expect(missingStartRevert).toHaveBeenCalledTimes(1)
    expect(invalidItemRevert).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('drop')).toBeUndefined()
    wrapper.unmount()
  })

  it('月视图更多链接使用实际数量，日期变化同步 FullCalendar', async () => {
    const wrapper = mount(CalendarMonthView, {
      props: { date: '2026-11-28', items: toCalendarItems([eventAt(0)], [], null) },
    })
    const moreLinkContent = calendarOptions(wrapper).moreLinkContent
    if (typeof moreLinkContent !== 'function') {
      throw new Error('缺少更多链接内容处理器')
    }
    // FullCalendar 的签名是 (renderProps, createElement)，桩实现只用第一个参数。
    expect(moreLinkContent({ num: 2 } as never, undefined)).toContain('2')

    await wrapper.setProps({ date: '2026-12-01' })
    expect(fullCalendar.gotoDate).toHaveBeenCalledWith('2026-12-01')
    wrapper.unmount()
  })

  it.each([
    ['week', CalendarWeekView],
    ['day', CalendarDayView],
  ] as const)('%s 视图移动端降低时间轴高度并同步日期', async (_name, component) => {
    display.smAndDown = true
    const wrapper = mount(component, {
      props: { date: '2026-11-28', items: toCalendarItems([eventAt(0)], [], null) },
    })
    expect(calendarOptions(wrapper).height).toBe(640)
    await wrapper.setProps({ date: '2026-11-29' })
    expect(fullCalendar.gotoDate).toHaveBeenCalledWith('2026-11-29')
    wrapper.unmount()
  })

  it('日视图侧栏只投影当天待办并向上转发打开事件', () => {
    const todo = at(copyTodoFixtures(), 0)
    const otherDay = { ...at(copyTodoFixtures(), 1), id: 20, due_at: '2026-12-01T10:00:00Z' }
    const items = toCalendarItems([], [todo, otherDay], null)
    const wrapper = mount(CalendarDayView, { props: { date: '2026-11-28', items } })
    const sidebar = wrapper.findComponent(CalendarSidebar)
    expect(sidebar.props('items')).toEqual(items.filter((item) => item.sourceId === todo.id))
    expect(sidebar.props('showLegend')).toBe(false)

    const item = items[0]
    sidebar.vm.$emit('open', item)
    expect(wrapper.emitted('open')).toEqual([[item]])
    wrapper.unmount()
  })
})
