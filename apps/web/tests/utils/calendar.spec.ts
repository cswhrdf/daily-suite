import { describe, expect, it } from 'vitest'

import {
  calendarRange,
  eventOccursOnDay,
  eventReschedulePatch,
  fromDateInputPlusDays,
  resolveCalendarQuery,
  shiftCalendarDate,
  toCalendarItems,
  toFullCalendarEvent,
} from '@/utils/calendar'

import { eventAt } from '../fixtures/events'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'

describe('calendar utils', () => {
  it.each([
    [{ view: 'invalid', date: 'not-a-date' }, 'month', '2026-11-28'],
    [{ view: 'year', date: '2026-02-31' }, 'week', '2026-11-28'],
    [{ view: ['day', 'month'], date: ['bad', '2026-11-01'] }, 'month', '2026-11-28'],
  ])('非法 query 回退默认视图和今天：%j', (query, fallbackView, expectedDate) => {
    const resolved = resolveCalendarQuery(
      query,
      fallbackView as 'month' | 'week' | 'day',
      new Date('2026-11-28T12:00:00'),
    )
    expect(resolved).toEqual({ view: fallbackView, date: expectedDate })
  })

  it('date 为数组时整体视为非法并回退到今天，合法 view 保留', () => {
    expect(
      resolveCalendarQuery(
        { view: 'day', date: ['2026-11-01', '2026-11-02'] },
        'month',
        new Date('2026-11-28T12:00:00'),
      ),
    ).toEqual({ view: 'day', date: '2026-11-28' })
  })

  it('合法 query 原样使用，默认日视图只作为非法值回退', () => {
    expect(
      resolveCalendarQuery(
        { view: 'week', date: '2026-12-03' },
        'day',
        new Date('2026-11-28T12:00:00'),
      ),
    ).toEqual({ view: 'week', date: '2026-12-03' })
  })

  it('周范围从周一开始，月范围覆盖完整周网格，导航按视图步进', () => {
    const week = calendarRange('2026-11-28', 'week')
    expect(new Date(week.start).getDay()).toBe(1)
    expect((new Date(week.end).getTime() - new Date(week.start).getTime()) / 86_400_000).toBe(7)
    const month = calendarRange('2026-11-28', 'month')
    expect(new Date(month.start).getDay()).toBe(1)
    expect(new Date(month.end).getDay()).toBe(1)
    const monthDays = Math.round(
      (new Date(month.end).getTime() - new Date(month.start).getTime()) / 86_400_000,
    )
    expect(monthDays).toBe(42)
    expect(new Date(month.end).getDate()).toBe(7)
    expect(shiftCalendarDate('2026-11-28', 'month', 1)).toBe('2026-12-01')
    expect(shiftCalendarDate('2026-11-28', 'week', -1)).toBe('2026-11-21')
    expect(shiftCalendarDate('2026-11-28', 'day', 1)).toBe('2026-11-29')
  })

  it('全天日期按本地自然日平移并转换为零点 ISO', () => {
    expect(fromDateInputPlusDays('2026-11-30', 1)).toBe(
      new Date('2026-12-01T00:00:00').toISOString(),
    )
    expect(fromDateInputPlusDays('2026-12-01', -1)).toBe(
      new Date('2026-11-30T00:00:00').toISOString(),
    )
  })

  it('跨日事件结束于零点时不归属结束日', () => {
    const event = {
      ...eventAt(0),
      starts_at: new Date('2026-11-28T23:00:00').toISOString(),
      ends_at: new Date('2026-11-29T00:00:00').toISOString(),
    }
    expect(eventOccursOnDay(event, '2026-11-28')).toBe(true)
    expect(eventOccursOnDay(event, '2026-11-29')).toBe(false)
  })

  it('改期工具保留毫秒时长并只修改时间与全天标记', () => {
    const event = eventAt(0)
    const nextStart = '2026-12-01T01:02:03.456Z'
    const expectedEnd = new Date(
      new Date(nextStart).getTime() +
        new Date(event.ends_at).getTime() -
        new Date(event.starts_at).getTime(),
    ).toISOString()
    const patch = eventReschedulePatch(event, nextStart, true)

    expect(patch).toEqual({ starts_at: nextStart, ends_at: expectedEnd, all_day: true })
  })

  it('待办投影映射为不可拖拽事件，日程则只允许移动不允许调整时长', () => {
    const todo = at(copyTodoFixtures(), 0)
    const items = toCalendarItems([eventAt(0)], [todo], null, new Date('2026-11-01T00:00:00Z'))
    const eventItem = items.find((item) => item.kind === 'event')
    const todoItem = items.find((item) => item.kind === 'todo')
    if (eventItem === undefined || todoItem === undefined) {
      throw new Error('缺少日历投影夹具')
    }
    const eventInput = toFullCalendarEvent(eventItem)
    const todoInput = toFullCalendarEvent(todoItem)

    expect(eventInput).toMatchObject({
      editable: true,
      startEditable: true,
      durationEditable: false,
    })
    expect(todoInput).toMatchObject({
      editable: false,
      startEditable: false,
      durationEditable: false,
    })
    expect(todoInput.classNames).toContain('calendar-item-todo')
  })
})
