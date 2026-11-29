import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ApiError } from '@/api/errors'
import {
  create as createEvent,
  fetchRange as fetchEventRange,
  remove as removeEvent,
  update as updateEvent,
  type Event,
  type EventInput,
  type EventPatch,
} from '@/api/events'
import { useTagsStore } from '@/stores/tags'
import type { CalendarRange, CalendarView } from '@/types/calendar'
import { createRequestState, type RequestState } from '@/types/request'
import {
  eventIntersectsRange,
  eventOccursOnDay,
  eventReschedulePatch,
  isCalendarView,
  localDayKey,
} from '@/utils/calendar'
import { mutationPendingIds as createMutationPendingIds } from '@/utils/normalize'

const CREATE_PENDING_KEY = 'create'
const VIEW_MODE_STORAGE_KEY = 'daily-suite.calendar.view-mode'

export interface EventFilters {
  tag: number | null
}

function entityKey(id: Event['id']): string {
  return String(id)
}

export function rangeKey(range: CalendarRange): string {
  return `${range.start}~${range.end}`
}

function storedViewMode(): CalendarView | null {
  if (typeof localStorage === 'undefined') {
    return null
  }
  try {
    const stored = localStorage.getItem(VIEW_MODE_STORAGE_KEY)
    return isCalendarView(stored) ? stored : null
  } catch {
    return null
  }
}

function byStart(left: Event, right: Event): number {
  return left.starts_at.localeCompare(right.starts_at) || left.id - right.id
}

/** 日历日程实体与按可见范围隔离的请求状态。 */
export const useEventsStore = defineStore('events', () => {
  const tagsStore = useTagsStore()
  const initialViewMode = storedViewMode()
  const itemsById = ref<Record<string, Event>>({})
  const ids = ref<string[]>([])
  const visibleRange = ref<CalendarRange | null>(null)
  const viewMode = ref<CalendarView>(initialViewMode ?? 'month')
  const hasViewPreference = ref(initialViewMode !== null)
  const filters = ref<EventFilters>({ tag: null })
  const rangeRequests = ref<Record<string, RequestState<ApiError>>>({})
  const editingId = ref<number | null>(null)
  const mutationPendingIds = ref(createMutationPendingIds())
  const rangeSequences = new Map<string, number>()
  let nextTemporaryId = 0

  const ordered = computed<Event[]>(() =>
    ids.value
      .flatMap((id) => {
        const event = itemsById.value[id]
        return event === undefined ? [] : [event]
      })
      .sort(byStart),
  )
  const visible = computed<Event[]>(() =>
    ordered.value.filter(
      (event) =>
        filters.value.tag === null || event.tags.some((tag) => tag.id === filters.value.tag),
    ),
  )
  const inRange = computed<Event[]>(() => {
    const range = visibleRange.value
    return range === null
      ? visible.value
      : visible.value.filter((event) => eventIntersectsRange(event, range))
  })
  const byDay = computed(
    () => (day: string) => visible.value.filter((event) => eventOccursOnDay(event, day)),
  )
  const today = computed<Event[]>(() => byDay.value(localDayKey(new Date())))
  const byId = computed(() => (id: Event['id']) => itemsById.value[entityKey(id)])

  function summaries(tagIds: readonly number[]): Event['tags'] {
    return tagIds.flatMap((id) => {
      const tag = tagsStore.byId(id)
      return tag === undefined ? [] : [{ id: tag.id, name: tag.name, color: tag.color }]
    })
  }

  function optimisticPatch(event: Event, patch: EventPatch): Event {
    const { tag_ids: tagIds, ...fields } = patch
    return {
      ...event,
      ...fields,
      ...(tagIds === undefined ? {} : { tags: summaries(tagIds) }),
    }
  }

  function upsertMany(events: readonly Event[]): void {
    const nextItems = { ...itemsById.value }
    const nextIds = [...ids.value]
    for (const event of events) {
      const key = entityKey(event.id)
      if (nextItems[key] === undefined) {
        nextIds.push(key)
      }
      nextItems[key] = event
    }
    itemsById.value = nextItems
    ids.value = nextIds
  }

  function setViewMode(mode: CalendarView): void {
    viewMode.value = mode
    hasViewPreference.value = true
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode)
    } catch {
      // 存储不可用时仍保留当前会话中的手动选择。
    }
  }

  async function fetchRange(start: string, end: string): Promise<Event[]> {
    const range = { start, end }
    const key = rangeKey(range)
    const sequence = (rangeSequences.get(key) ?? 0) + 1
    rangeSequences.set(key, sequence)
    visibleRange.value = range
    // 先通过响应式对象写入，再从响应式对象取引用：赋值表达式的返回值是原始对象，
    // 直接写原始对象不会触发响应式更新（进度条与错误态会卡住）。
    const requests = rangeRequests.value
    requests[key] ??= createRequestState<ApiError>()
    const request = requests[key]
    request.status = request.lastLoadedAt === null ? 'loading' : 'refreshing'
    request.error = null
    let result: Event[] | null = null
    let requestError: ApiError | null = null
    try {
      const events = await fetchEventRange({ start, end })
      if (rangeSequences.get(key) !== sequence) {
        return []
      }
      upsertMany(events)
      result = events
      return events
    } catch (error: unknown) {
      if (rangeSequences.get(key) !== sequence) {
        return []
      }
      requestError = error as ApiError
      throw requestError
    } finally {
      // 仅最新请求统一写入终态，竞态返回不会覆盖新请求，也不会遗留加载状态。
      if (rangeSequences.get(key) === sequence) {
        request.status = result === null ? 'error' : 'success'
        request.error = requestError
        if (result !== null) {
          request.lastLoadedAt = Date.now()
        }
      }
    }
  }

  async function create(input: EventInput): Promise<Event | undefined> {
    if (mutationPendingIds.value.has(CREATE_PENDING_KEY)) {
      return undefined
    }
    mutationPendingIds.value.add(CREATE_PENDING_KEY)
    const temporaryId = --nextTemporaryId
    const temporaryKey = entityKey(temporaryId)
    const now = new Date().toISOString()
    const temporary: Event = {
      id: temporaryId,
      title: input.title,
      description: input.description ?? '',
      location: input.location ?? '',
      starts_at: input.starts_at,
      ends_at: input.ends_at,
      all_day: input.all_day ?? false,
      color: input.color ?? '#1867C0',
      tags: summaries(input.tag_ids ?? []),
      created_at: now,
      updated_at: now,
    }
    itemsById.value = { ...itemsById.value, [temporaryKey]: temporary }
    ids.value = [...ids.value, temporaryKey]
    try {
      const event = await createEvent(input)
      const nextItems = Object.fromEntries(
        Object.entries(itemsById.value).filter(([id]) => id !== temporaryKey),
      )
      nextItems[entityKey(event.id)] = event
      itemsById.value = nextItems
      ids.value = ids.value.map((id) => (id === temporaryKey ? entityKey(event.id) : id))
      return event
    } catch (error: unknown) {
      itemsById.value = Object.fromEntries(
        Object.entries(itemsById.value).filter(([id]) => id !== temporaryKey),
      )
      ids.value = ids.value.filter((id) => id !== temporaryKey)
      throw error
    } finally {
      mutationPendingIds.value.delete(CREATE_PENDING_KEY)
    }
  }

  async function update(id: Event['id'], input: EventPatch): Promise<Event | undefined> {
    const key = entityKey(id)
    const previous = itemsById.value[key]
    if (previous === undefined || mutationPendingIds.value.has(key)) {
      return undefined
    }
    mutationPendingIds.value.add(key)
    itemsById.value = { ...itemsById.value, [key]: optimisticPatch(previous, input) }
    try {
      const event = await updateEvent(id, input)
      itemsById.value = { ...itemsById.value, [key]: event }
      return event
    } catch (error: unknown) {
      itemsById.value = { ...itemsById.value, [key]: previous }
      throw error
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  async function reschedule(
    id: Event['id'],
    startsAt: string,
    allDay?: boolean,
  ): Promise<Event | undefined> {
    const event = byId.value(id)
    if (event === undefined) {
      return undefined
    }
    return await update(id, eventReschedulePatch(event, startsAt, allDay ?? event.all_day))
  }

  async function remove(id: Event['id']): Promise<boolean> {
    const key = entityKey(id)
    const previous = itemsById.value[key]
    if (previous === undefined || mutationPendingIds.value.has(key)) {
      return false
    }
    mutationPendingIds.value.add(key)
    const previousIndex = ids.value.indexOf(key)
    itemsById.value = Object.fromEntries(
      Object.entries(itemsById.value).filter(([itemId]) => itemId !== key),
    )
    ids.value = ids.value.filter((itemId) => itemId !== key)
    try {
      await removeEvent(id)
      return true
    } catch (error: unknown) {
      itemsById.value = { ...itemsById.value, [key]: previous }
      const nextIds = [...ids.value]
      nextIds.splice(previousIndex, 0, key)
      ids.value = nextIds
      throw error
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  return {
    itemsById,
    ids,
    visibleRange,
    viewMode,
    hasViewPreference,
    filters,
    rangeRequests,
    editingId,
    mutationPendingIds,
    ordered,
    visible,
    inRange,
    byDay,
    today,
    byId,
    fetchRange,
    create,
    update,
    reschedule,
    remove,
    upsertMany,
    setViewMode,
  }
})
