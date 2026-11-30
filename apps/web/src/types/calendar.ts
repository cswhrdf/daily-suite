import type { Event } from '@/api/events'
import type { Todo, TodoStatus } from '@/api/todos'

export type CalendarView = 'month' | 'week' | 'day'

export interface CalendarRange {
  start: string
  end: string
}

interface CalendarItemBase {
  key: string
  sourceId: number
  title: string
  start: string
  end: string | null
  allDay: boolean
}

export interface EventCalendarItem extends CalendarItemBase {
  kind: 'event'
  end: string
  event: Event
}

export interface TodoCalendarItem extends CalendarItemBase {
  kind: 'todo'
  end: null
  status: TodoStatus
  overdue: boolean
  todo: Todo
}

export type CalendarItem = EventCalendarItem | TodoCalendarItem

export interface CalendarDrop {
  item: CalendarItem
  startsAt: string
  allDay: boolean
}

export interface EventReschedulePayload {
  id: number
  startsAt: string
  endsAt: string
  allDay: boolean
  previousStartsAt: string
  previousEndsAt: string
  previousAllDay: boolean
}
