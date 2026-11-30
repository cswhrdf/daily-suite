export const RECURRENCE_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const
export const RECURRENCE_WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
export const RECURRENCE_MONTH_DAYS = Array.from({ length: 31 }, (_, index) => index + 1)

export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number]
export type RecurrenceWeekday = (typeof RECURRENCE_WEEKDAYS)[number]

const RECURRENCE_WEEKDAY_NUMBERS: Record<RecurrenceWeekday, number> = {
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
  SU: 0,
}

export interface TodoRecurrence {
  frequency: RecurrenceFrequency
  interval: number
  monthDays: number[]
  weekdays: RecurrenceWeekday[]
}

export function createDefaultRecurrence(): TodoRecurrence {
  return { frequency: 'DAILY', interval: 1, monthDays: [1], weekdays: ['MO'] }
}

/** 按本地日历找到包含当天在内的第一个匹配日期，并保留原有时分秒。 */
export function nextRecurrenceDate(recurrence: TodoRecurrence, from: Date): Date {
  const candidate = new Date(from)
  if (recurrence.frequency === 'DAILY') {
    return candidate
  }
  if (recurrence.frequency === 'WEEKLY') {
    const weekdays = new Set(
      recurrence.weekdays.map((weekday) => RECURRENCE_WEEKDAY_NUMBERS[weekday]),
    )
    for (let offset = 0; offset < 7; offset += 1) {
      if (weekdays.has(candidate.getDay())) {
        return candidate
      }
      candidate.setDate(candidate.getDate() + 1)
    }
    return new Date(from)
  }

  const monthDays = new Set(recurrence.monthDays)
  for (let monthOffset = 0; monthOffset < 13; monthOffset += 1) {
    const month = new Date(from.getFullYear(), from.getMonth() + monthOffset, 1)
    const firstDay = monthOffset === 0 ? from.getDate() : 1
    const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
    for (let day = firstDay; day <= lastDay; day += 1) {
      if (monthDays.has(day)) {
        candidate.setFullYear(month.getFullYear(), month.getMonth(), day)
        return candidate
      }
    }
  }
  return candidate
}

function isFrequency(value: string | undefined): value is RecurrenceFrequency {
  return RECURRENCE_FREQUENCIES.some((frequency) => frequency === value)
}

function parseWeekdays(value: string | undefined): RecurrenceWeekday[] {
  const selected = new Set(value?.split(',') ?? [])
  return RECURRENCE_WEEKDAYS.filter((weekday) => selected.has(weekday))
}

function parseMonthDays(value: string | undefined): number[] {
  const selected = new Set(
    (value?.split(',') ?? [])
      .map((day) => Number(day))
      .filter((day) => Number.isInteger(day) && day >= 1 && day <= 31),
  )
  return RECURRENCE_MONTH_DAYS.filter((day) => selected.has(day))
}

/** 解析本项目中由选择器产生的简单 RRULE；不支持或无效的规则返回空值。 */
export function parseTodoRecurrence(value: string | null): TodoRecurrence | null {
  if (value === null || value.trim() === '') {
    return null
  }
  const rules = new Map<string, string>()
  for (const part of value.split(';')) {
    const separator = part.indexOf('=')
    if (separator > 0) {
      rules.set(part.slice(0, separator).toUpperCase(), part.slice(separator + 1).toUpperCase())
    }
  }
  const frequency = rules.get('FREQ')
  if (!isFrequency(frequency)) {
    return null
  }
  let interval = 1
  if (frequency === 'DAILY') {
    interval = Number(rules.get('INTERVAL') ?? '1')
    if (!Number.isInteger(interval) || interval < 1 || interval > 999) {
      return null
    }
  }
  return {
    frequency,
    interval,
    monthDays: frequency === 'MONTHLY' ? parseMonthDays(rules.get('BYMONTHDAY')) : [],
    weekdays: frequency === 'WEEKLY' ? parseWeekdays(rules.get('BYDAY')) : [],
  }
}

/** 将选择器状态序列化为大写 RRULE，并按固定顺序去重排列选项。 */
export function buildTodoRecurrence(recurrence: TodoRecurrence): string {
  const parts = [`FREQ=${recurrence.frequency}`]
  if (recurrence.frequency === 'DAILY') {
    const interval =
      Number.isInteger(recurrence.interval) && recurrence.interval > 0
        ? Math.min(recurrence.interval, 999)
        : 1
    parts.push(`INTERVAL=${String(interval)}`)
  }
  if (recurrence.frequency === 'WEEKLY' && recurrence.weekdays.length > 0) {
    const selected = new Set(recurrence.weekdays)
    parts.push(`BYDAY=${RECURRENCE_WEEKDAYS.filter((day) => selected.has(day)).join(',')}`)
  }
  if (recurrence.frequency === 'MONTHLY' && recurrence.monthDays.length > 0) {
    const selected = new Set(recurrence.monthDays)
    parts.push(`BYMONTHDAY=${RECURRENCE_MONTH_DAYS.filter((day) => selected.has(day)).join(',')}`)
  }
  return parts.join(';')
}
