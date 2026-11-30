import type { Todo } from '@/api/todos'
import type { TodoTimeGroup, TodoTimeView } from '@/types/todo'

export type TodoReschedulePreset =
  'today' | 'tomorrow' | 'dayAfterTomorrow' | 'nextMonday' | 'nextMonth'

export const TODO_TIME_GROUPS = [
  'today',
  'week',
  'inbox',
  'later',
] as const satisfies readonly TodoTimeGroup[]

/**
 * 列表只请求当前时间视图需要展示的服务端分组。
 * week 保留 today 桶，以覆盖 matchesTimeView 中属于今天桶的逾期事项。
 */
export function todoGroupsForView(view: TodoTimeView): readonly TodoTimeGroup[] {
  if (view === 'today') {
    return ['today']
  }
  if (view === 'week') {
    return ['today', 'week']
  }
  if (view === 'inbox') {
    return ['inbox']
  }
  return TODO_TIME_GROUPS
}

function startOfDay(value: Date): Date {
  const result = new Date(value)
  result.setHours(0, 0, 0, 0)
  return result
}

function startOfWeek(value: Date): Date {
  const result = startOfDay(value)
  const daysFromMonday = (result.getDay() + 6) % 7
  result.setDate(result.getDate() - daysFromMonday)
  return result
}

function addDays(value: Date, days: number): Date {
  const result = new Date(value)
  result.setDate(result.getDate() + days)
  return result
}

function validDueDate(todo: Todo): Date | null {
  if (todo.due_at === null) {
    return null
  }
  const due = new Date(todo.due_at)
  return Number.isNaN(due.getTime()) ? null : due
}

/** 快捷改期只调整本地日历日期，保留当前时分秒与毫秒。 */
export function todoRescheduleDate(preset: TodoReschedulePreset, now: Date = new Date()): Date {
  const result = new Date(now)
  if (preset === 'nextMonth') {
    result.setDate(1)
    result.setMonth(result.getMonth() + 1)
  } else if (preset === 'nextMonday') {
    const daysFromMonday = (result.getDay() + 6) % 7
    result.setDate(result.getDate() + 7 - daysFromMonday)
  } else {
    const offsets = { today: 0, tomorrow: 1, dayAfterTomorrow: 2 } as const
    result.setDate(result.getDate() + offsets[preset])
  }
  return result
}

export function isOverdue(todo: Todo, now: Date = new Date()): boolean {
  const due = validDueDate(todo)
  return todo.status !== 'done' && due !== null && due < startOfDay(now)
}

export function isDueToday(todo: Todo, now: Date = new Date()): boolean {
  const due = validDueDate(todo)
  return due !== null && due >= startOfDay(now) && due < addDays(startOfDay(now), 1)
}

export function isDueThisWeek(todo: Todo, now: Date = new Date()): boolean {
  const due = validDueDate(todo)
  const start = startOfWeek(now)
  return due !== null && due >= start && due < addDays(start, 7)
}

export function matchesTimeView(todo: Todo, view: TodoTimeView, now: Date = new Date()): boolean {
  if (view === 'today') {
    return isDueToday(todo, now) || isOverdue(todo, now)
  }
  if (view === 'week') {
    return isDueThisWeek(todo, now) || isOverdue(todo, now)
  }
  if (view === 'inbox') {
    return todo.due_at === null
  }
  return true
}

export function todoTimeGroup(todo: Todo, now: Date = new Date()): TodoTimeGroup {
  if (isOverdue(todo, now) || isDueToday(todo, now)) {
    return 'today'
  }
  if (isDueThisWeek(todo, now)) {
    return 'week'
  }
  return todo.due_at === null ? 'inbox' : 'later'
}

export interface SubtaskProgress {
  completed: number
  total: number
  percentage: number
}

export function subtaskProgress(subtasks: readonly Todo[]): SubtaskProgress {
  const completed = subtasks.filter((todo) => todo.status === 'done').length
  const total = subtasks.length
  return {
    completed,
    total,
    percentage: total === 0 ? 0 : Math.round((completed / total) * 100),
  }
}

export function formatTodoDate(value: string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}
