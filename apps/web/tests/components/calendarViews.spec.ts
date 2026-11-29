import { mount } from '@vue/test-utils'
import type { CalendarOptions } from '@fullcalendar/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CalendarDayView from '@/components/calendar/CalendarDayView.vue'
import CalendarMonthView from '@/components/calendar/CalendarMonthView.vue'
import CalendarWeekView from '@/components/calendar/CalendarWeekView.vue'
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

vi.mock('@fullcalendar/vue3', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'FullCalendar',
      props: { options: { type: Object, required: true } },
      render() {
        return h('div', { 'data-test': 'full-calendar' })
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
    expect(options.editable).toBe(true)
    expect(options.eventDurationEditable).toBe(false)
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
})
