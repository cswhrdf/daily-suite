import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  formatTodoDate,
  isDueThisWeek,
  isDueToday,
  isOverdue,
  matchesTimeView,
  subtaskProgress,
  todoGroupsForView,
  todoRescheduleDate,
  todoTimeGroup,
} from '@/utils/todos'

import { copyTodoFixtures } from '../fixtures/todos'
import { at, required } from '../utils/data'
beforeEach(() => {
  void allure.epic('待办')
  void allure.feature('utils/todos')
  void allure.layer('unit')
  void allure.severity('normal')
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('todo time and progress utils', () => {
  it('时间视图只显示语义覆盖所需的服务端分组', () => {
    expect(todoGroupsForView('all')).toEqual(['today', 'week', 'inbox', 'later'])
    expect(todoGroupsForView('today')).toEqual(['today'])
    expect(todoGroupsForView('week')).toEqual(['today', 'week'])
    expect(todoGroupsForView('inbox')).toEqual(['inbox'])
  })

  it('今天包含未完成逾期，完成逾期不重复计入', () => {
    const todos = copyTodoFixtures()
    const overdue = required(
      todos.find((todo) => todo.id === 4),
      '逾期待办',
    )
    const completed = { ...overdue, id: 5, status: 'done' as const }

    expect(isOverdue(overdue)).toBe(true)
    expect(isOverdue(completed)).toBe(false)
    expect(matchesTimeView(overdue, 'today')).toBe(true)
    expect(matchesTimeView(completed, 'today')).toBe(false)
    expect(matchesTimeView(overdue, 'week')).toBe(true)
    expect(todoTimeGroup(overdue)).toBe('today')
  })

  it('覆盖今天、本周、收集箱、稍后和全部范围', () => {
    const todos = copyTodoFixtures()
    const today = at(todos, 0)
    const inbox = at(todos, 2)
    const later = { ...today, due_at: '2027-01-01T00:00:00Z' }
    const invalid = { ...today, due_at: 'invalid' }

    expect(isDueToday(today)).toBe(true)
    expect(isDueThisWeek(at(todos, 1))).toBe(true)
    expect(matchesTimeView(inbox, 'inbox')).toBe(true)
    expect(matchesTimeView(later, 'all')).toBe(true)
    expect(matchesTimeView(later, 'week')).toBe(false)
    expect(todoTimeGroup(inbox)).toBe('inbox')
    expect(todoTimeGroup(later)).toBe('later')
    expect(todoTimeGroup(invalid)).toBe('later')
    expect(matchesTimeView(invalid, 'today')).toBe(false)
  })

  it('计算子任务完成数与百分比，空列表不会产生除零', () => {
    const todos = copyTodoFixtures()
    const subtasks = todos.filter((todo) => todo.parent_id === 1)
    expect(subtaskProgress(subtasks)).toEqual({ completed: 1, total: 2, percentage: 50 })
    expect(subtaskProgress([])).toEqual({ completed: 0, total: 0, percentage: 0 })
  })

  it('格式化有效日期，非法输入保留原文', () => {
    expect(formatTodoDate('invalid', 'zh-CN')).toBe('invalid')
    expect(formatTodoDate('2026-11-28T10:00:00Z', 'zh-CN')).toContain('28')
  })

  it('快捷改期覆盖相对日期、下周一与月末跨月', () => {
    const now = new Date(2026, 10, 25, 9, 8, 7, 456)
    expect(todoRescheduleDate('today', now)).toEqual(now)
    expect(todoRescheduleDate('tomorrow', now)).toEqual(new Date(2026, 10, 26, 9, 8, 7, 456))
    expect(todoRescheduleDate('dayAfterTomorrow', now)).toEqual(
      new Date(2026, 10, 27, 9, 8, 7, 456),
    )
    expect(todoRescheduleDate('nextMonday', now)).toEqual(new Date(2026, 10, 30, 9, 8, 7, 456))
    expect(todoRescheduleDate('nextMonth', new Date(2026, 0, 31, 9, 8, 7, 456))).toEqual(
      new Date(2026, 1, 1, 9, 8, 7, 456),
    )
    expect(todoRescheduleDate('nextMonday', new Date(2026, 10, 30, 9, 8, 7, 456))).toEqual(
      new Date(2026, 11, 7, 9, 8, 7, 456),
    )
  })
})
