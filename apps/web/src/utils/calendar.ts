import type { EventInput as FullCalendarEventInput } from '@fullcalendar/core'
import type { LocationQuery, LocationQueryValue } from 'vue-router'

import type { Event } from '@/api/events'
import type { Todo } from '@/api/todos'
import type {
  CalendarDrop,
  CalendarItem,
  CalendarRange,
  CalendarView,
  EventReschedulePayload,
} from '@/types/calendar'

export const CALENDAR_VIEWS = ['month', 'week', 'day'] as const satisfies readonly CalendarView[]

/** 同一 query 键携带数组值时无法确定唯一意图，整体按非法值处理。 */
function singleQueryValue(
  value: LocationQueryValue | LocationQueryValue[] | undefined,
): LocationQueryValue {
  if (Array.isArray(value)) {
    return null
  }
  return value ?? null
}

export function isCalendarView(value: unknown): value is CalendarView {
  return CALENDAR_VIEWS.includes(value as CalendarView)
}

/** 严格校验路由日期，拒绝 2026-02-31 这类会被 Date 自动进位的值。 */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false
  }
  // 正则已保证固定长度，直接切片解析可避开索引可能为 undefined 的防御分支。
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const parsed = new Date(year, month - 1, day)
  return (
    parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
  )
}

export function localDayKey(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function resolveCalendarQuery(
  query: LocationQuery,
  fallbackView: CalendarView,
  now = new Date(),
): { view: CalendarView; date: string } {
  const rawView = singleQueryValue(query['view'])
  const rawDate = singleQueryValue(query['date'])
  return {
    view: isCalendarView(rawView) ? rawView : fallbackView,
    date: isCalendarDate(rawDate) ? rawDate : localDayKey(now),
  }
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function addLocalDays(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount)
}

/** 计算 FullCalendar 实际可见范围，结束时间为排他的本地次日零点。 */
export function calendarRange(dateInput: string, view: CalendarView): CalendarRange {
  const anchor = isCalendarDate(dateInput) ? new Date(`${dateInput}T00:00:00`) : new Date()
  let start = startOfLocalDay(anchor)
  let end = addLocalDays(start, 1)
  if (view === 'week') {
    start = addLocalDays(start, -((start.getDay() + 6) % 7))
    end = addLocalDays(start, 7)
  } else if (view === 'month') {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
    start = addLocalDays(first, -((first.getDay() + 6) % 7))
    // 月视图 fixedWeekCount 固定展示六周，查询范围必须覆盖第六周跨月日期。
    end = addLocalDays(start, 42)
  }
  return { start: start.toISOString(), end: end.toISOString() }
}

export function shiftCalendarDate(dateInput: string, view: CalendarView, amount: number): string {
  const date = new Date(`${dateInput}T00:00:00`)
  if (view === 'month') {
    return localDayKey(new Date(date.getFullYear(), date.getMonth() + amount, 1))
  }
  return localDayKey(addLocalDays(date, amount * (view === 'week' ? 7 : 1)))
}

export function eventIntersectsRange(event: Event, range: CalendarRange): boolean {
  const start = new Date(event.starts_at).getTime()
  const end = new Date(event.ends_at).getTime()
  return start < new Date(range.end).getTime() && end > new Date(range.start).getTime()
}

/** 判断日程是否跨过本地自然日：结束时刻按半开区间处理，恰好结束于零点不算次日。 */
export function eventSpansMultipleDays(event: Event): boolean {
  const startsAt = new Date(event.starts_at)
  const endsBefore = new Date(new Date(event.ends_at).getTime() - 1)
  return localDayKey(startsAt) !== localDayKey(endsBefore)
}

/** 跨日日程归属每个相交本地日；结束时间恰好为当日零点时不重复归属。 */
export function eventOccursOnDay(event: Event, dayInput: string): boolean {
  if (!isCalendarDate(dayInput)) {
    return false
  }
  const day = new Date(`${dayInput}T00:00:00`)
  return eventIntersectsRange(event, {
    start: day.toISOString(),
    end: addLocalDays(day, 1).toISOString(),
  })
}

export function toCalendarItems(
  events: readonly Event[],
  todos: readonly Todo[],
  selectedTag: number | null,
  now = new Date(),
): CalendarItem[] {
  const eventItems: CalendarItem[] = events.map((event) => ({
    key: `event-${String(event.id)}`,
    kind: 'event',
    sourceId: event.id,
    title: event.title,
    start: event.starts_at,
    end: event.ends_at,
    allDay: event.all_day,
    event,
  }))
  const todoItems: CalendarItem[] = todos
    .filter(
      (todo): todo is Todo & { due_at: string } =>
        todo.due_at !== null &&
        (selectedTag === null || todo.tags.some((tag) => tag.id === selectedTag)),
    )
    .map((todo) => ({
      key: `todo-${String(todo.id)}`,
      kind: 'todo',
      sourceId: todo.id,
      title: todo.title,
      start: todo.due_at,
      end: null,
      allDay: false,
      status: todo.status,
      overdue: todo.status !== 'done' && new Date(todo.due_at).getTime() < now.getTime(),
      todo,
    }))
  return [...eventItems, ...todoItems].sort(
    (left, right) =>
      new Date(left.start).getTime() - new Date(right.start).getTime() ||
      left.kind.localeCompare(right.kind) ||
      left.sourceId - right.sourceId,
  )
}

export function calendarItemsForDay(items: readonly CalendarItem[], day: string): CalendarItem[] {
  return items.filter((item) =>
    item.kind === 'event' ? eventOccursOnDay(item.event, day) : localDayKey(item.start) === day,
  )
}

export function toFullCalendarEvent(item: CalendarItem): FullCalendarEventInput {
  const status = item.kind === 'todo' ? item.status : null
  const overdue = item.kind === 'todo' && item.overdue
  return {
    id: item.key,
    title: item.title,
    start: item.start,
    ...(item.end === null ? {} : { end: item.end }),
    allDay: item.allDay,
    editable: item.kind === 'event',
    startEditable: item.kind === 'event',
    durationEditable: false,
    classNames: [
      `calendar-item-${item.kind}`,
      ...(status === 'done' ? ['calendar-item-completed'] : []),
      ...(overdue ? ['calendar-item-overdue'] : []),
    ],
    extendedProps: { calendarItem: item },
  }
}

export function calendarItemFromProps(value: unknown): CalendarItem | null {
  if (typeof value !== 'object' || value === null || !('calendarItem' in value)) {
    return null
  }
  return value.calendarItem as CalendarItem
}

/** 同时平移起止时间，毫秒级保留原时长；全天与定时互转不另造新时长。 */
export function eventReschedulePatch(
  event: Event,
  startsAt: string,
  allDay = event.all_day,
): Pick<Event, 'starts_at' | 'ends_at' | 'all_day'> {
  const duration = new Date(event.ends_at).getTime() - new Date(event.starts_at).getTime()
  const nextStart = new Date(startsAt)
  return {
    starts_at: nextStart.toISOString(),
    ends_at: new Date(nextStart.getTime() + duration).toISOString(),
    all_day: allDay,
  }
}

export function createReschedulePayload(event: Event, drop: CalendarDrop): EventReschedulePayload {
  const patch = eventReschedulePatch(event, drop.startsAt, drop.allDay)
  return {
    id: event.id,
    startsAt: patch.starts_at,
    endsAt: patch.ends_at,
    allDay: patch.all_day,
    previousStartsAt: event.starts_at,
    previousEndsAt: event.ends_at,
    previousAllDay: event.all_day,
  }
}

export function toDateTimeLocalInput(value: string): string {
  const date = new Date(value)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

export function fromDateTimeLocalInput(value: string): string {
  return new Date(value).toISOString()
}

export function fromDateInput(value: string): string {
  return new Date(`${value}T00:00:00`).toISOString()
}

/** 将本地日期平移指定天数，再转换为当地零点的带偏移 ISO 时刻。 */
export function fromDateInputPlusDays(value: string, days: number): string {
  return addLocalDays(new Date(`${value}T00:00:00`), days).toISOString()
}

export function formatCalendarDateTime(value: string, allDay: boolean, locale = 'zh-CN'): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    ...(allDay ? {} : { hour: '2-digit', minute: '2-digit', hour12: false }),
  }).format(new Date(value))
}

export function formatCalendarTitle(
  dateInput: string,
  view: CalendarView,
  locale = 'zh-CN',
): string {
  const date = new Date(`${dateInput}T00:00:00`)
  if (view === 'month') {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(date)
  }
  if (view === 'day') {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }).format(date)
  }
  const range = calendarRange(dateInput, view)
  const start = new Date(range.start)
  const end = addLocalDays(new Date(range.end), -1)
  const startText = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' }).format(
    start,
  )
  const endText = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).format(end)
  return `${startText} – ${endText}`
}
