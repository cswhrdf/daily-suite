import { beforeEach, describe, expect, it } from 'vitest'

import {
  buildTodoRecurrence,
  createDefaultRecurrence,
  nextRecurrenceDate,
  parseTodoRecurrence,
} from '@/utils/todoRecurrence'
beforeEach(() => {
  void allure.epic('待办')
  void allure.feature('utils/todoRecurrence')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('todo recurrence utils', () => {
  it('默认生成每天规则，空值不属于重复任务', () => {
    const recurrence = createDefaultRecurrence()
    expect(recurrence).toEqual({
      frequency: 'DAILY',
      interval: 1,
      monthDays: [1],
      weekdays: ['MO'],
    })
    expect(buildTodoRecurrence(recurrence)).toBe('FREQ=DAILY;INTERVAL=1')
    expect(parseTodoRecurrence(null)).toBeNull()
    expect(parseTodoRecurrence('  ')).toBeNull()
  })

  it('每周规则规范化顺序与去重，不输出或读取间隔', () => {
    const rrule = buildTodoRecurrence({
      frequency: 'WEEKLY',
      interval: 2,
      monthDays: [31],
      weekdays: ['FR', 'MO', 'WE', 'FR'],
    })
    expect(rrule).toBe('FREQ=WEEKLY;BYDAY=MO,WE,FR')
    expect(parseTodoRecurrence(rrule)).toEqual({
      frequency: 'WEEKLY',
      interval: 1,
      monthDays: [],
      weekdays: ['MO', 'WE', 'FR'],
    })
    expect(parseTodoRecurrence('FREQ=WEEKLY;INTERVAL=0;BYDAY=MO')).toEqual({
      frequency: 'WEEKLY',
      interval: 1,
      monthDays: [],
      weekdays: ['MO'],
    })
  })

  it('每月规则只输出日期选项，兼容小写输入并忽略间隔', () => {
    const rrule = buildTodoRecurrence({
      frequency: 'MONTHLY',
      interval: 3,
      monthDays: [15, 1, 15],
      weekdays: ['SU'],
    })
    expect(rrule).toBe('FREQ=MONTHLY;BYMONTHDAY=1,15')
    expect(parseTodoRecurrence('freq=monthly;interval=1000;bymonthday=15,1')).toEqual({
      frequency: 'MONTHLY',
      interval: 1,
      monthDays: [1, 15],
      weekdays: [],
    })
  })

  it('解析时过滤无效选项、忽略无等号片段并省略缺省间隔', () => {
    expect(
      parseTodoRecurrence('IGNORED;FREQ=WEEKLY;BYDAY=XX,SU,MO,SU;BYMONTHDAY=0,1,32,1.5'),
    ).toEqual({
      frequency: 'WEEKLY',
      interval: 1,
      monthDays: [],
      weekdays: ['MO', 'SU'],
    })
    expect(parseTodoRecurrence('FREQ=MONTHLY;BYMONTHDAY=0,1,32,1.5,1')).toEqual({
      frequency: 'MONTHLY',
      interval: 1,
      monthDays: [1],
      weekdays: [],
    })
    expect(parseTodoRecurrence('FREQ=DAILY')).toEqual({
      frequency: 'DAILY',
      interval: 1,
      monthDays: [],
      weekdays: [],
    })
    expect(parseTodoRecurrence('FREQ=WEEKLY')).toEqual({
      frequency: 'WEEKLY',
      interval: 1,
      monthDays: [],
      weekdays: [],
    })
    expect(parseTodoRecurrence('FREQ=MONTHLY')).toEqual({
      frequency: 'MONTHLY',
      interval: 1,
      monthDays: [],
      weekdays: [],
    })
  })

  it.each([
    'DTSTART=20261201T080000Z',
    'FREQ=YEARLY',
    'FREQ=DAILY;INTERVAL=0',
    'FREQ=DAILY;INTERVAL=1.5',
    'FREQ=DAILY;INTERVAL=1000',
  ])('拒绝不支持的规则：%s', (rrule) => {
    expect(parseTodoRecurrence(rrule)).toBeNull()
  })

  it('构造时仅为每天修正非法间隔，并为空多选省略对应片段', () => {
    expect(
      buildTodoRecurrence({
        frequency: 'WEEKLY',
        interval: 0,
        monthDays: [],
        weekdays: [],
      }),
    ).toBe('FREQ=WEEKLY')
    expect(
      buildTodoRecurrence({
        frequency: 'MONTHLY',
        interval: 2000,
        monthDays: [],
        weekdays: [],
      }),
    ).toBe('FREQ=MONTHLY')
    expect(
      buildTodoRecurrence({
        frequency: 'DAILY',
        interval: 1.5,
        monthDays: [],
        weekdays: [],
      }),
    ).toBe('FREQ=DAILY;INTERVAL=1')
    expect(
      buildTodoRecurrence({
        frequency: 'DAILY',
        interval: 2000,
        monthDays: [],
        weekdays: [],
      }),
    ).toBe('FREQ=DAILY;INTERVAL=999')
  })

  it('每天规则返回当天的日期副本并保留时分秒', () => {
    const from = new Date(2026, 10, 29, 8, 9, 10, 456)
    const next = nextRecurrenceDate(createDefaultRecurrence(), from)
    expect(next).toEqual(from)
    expect(next).not.toBe(from)
  })

  it('每周规则包含当天，并在一周窗口内找到下个匹配日', () => {
    const weeklyMonday = {
      frequency: 'WEEKLY' as const,
      interval: 1,
      monthDays: [],
      weekdays: ['MO' as const],
    }
    const monday = new Date(2026, 10, 30, 8, 0, 0)
    expect(nextRecurrenceDate(weeklyMonday, monday)).toEqual(monday)
    expect(nextRecurrenceDate(weeklyMonday, new Date(2026, 11, 1, 8, 0, 0))).toEqual(
      new Date(2026, 11, 7, 8, 0, 0),
    )
    expect(
      nextRecurrenceDate(
        { ...weeklyMonday, weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'] },
        new Date(2026, 10, 29, 8, 0, 0),
      ),
    ).toEqual(new Date(2026, 10, 30, 8, 0, 0))
  })

  it('每月规则包含当天，跨月跳过大小月与非闰年不存在的日期', () => {
    const monthly = {
      frequency: 'MONTHLY' as const,
      interval: 1,
      monthDays: [31],
      weekdays: [],
    }
    expect(nextRecurrenceDate(monthly, new Date(2026, 10, 29, 8, 0, 0))).toEqual(
      new Date(2026, 11, 31, 8, 0, 0),
    )
    expect(nextRecurrenceDate(monthly, new Date(2026, 3, 10, 8, 0, 0))).toEqual(
      new Date(2026, 4, 31, 8, 0, 0),
    )
    expect(
      nextRecurrenceDate({ ...monthly, monthDays: [15] }, new Date(2026, 10, 15, 8, 0, 0)),
    ).toEqual(new Date(2026, 10, 15, 8, 0, 0))
    expect(
      nextRecurrenceDate({ ...monthly, monthDays: [1, 15] }, new Date(2026, 10, 29, 8, 0, 0)),
    ).toEqual(new Date(2026, 11, 1, 8, 0, 0))
    expect(
      nextRecurrenceDate({ ...monthly, monthDays: [29] }, new Date(2027, 1, 10, 8, 0, 0)),
    ).toEqual(new Date(2027, 2, 29, 8, 0, 0))
    expect(
      nextRecurrenceDate({ ...monthly, monthDays: [29] }, new Date(2028, 1, 10, 8, 0, 0)),
    ).toEqual(new Date(2028, 1, 29, 8, 0, 0))
  })

  it('每周或每月没有选项时回退到原日期', () => {
    const from = new Date(2026, 10, 29, 8, 0, 0)
    expect(
      nextRecurrenceDate({ frequency: 'WEEKLY', interval: 1, monthDays: [], weekdays: [] }, from),
    ).toEqual(from)
    expect(
      nextRecurrenceDate({ frequency: 'MONTHLY', interval: 1, monthDays: [], weekdays: [] }, from),
    ).toEqual(from)
  })
})
