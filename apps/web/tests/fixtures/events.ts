import type { Event } from '@/api/events'

export const eventFixtures: readonly Event[] = [
  {
    id: 1,
    title: '线上家长会',
    description: '准备本学期反馈',
    location: '线上',
    starts_at: '2026-11-28T06:30:00.000Z',
    ends_at: '2026-11-28T07:15:00.000Z',
    all_day: false,
    color: '#C2410C',
    tags: [{ id: 1, name: '家庭', color: '#C2410C' }],
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 2,
    title: '周边短途旅行',
    description: '',
    location: '郊区',
    starts_at: '2026-11-28T16:00:00.000Z',
    ends_at: '2026-11-30T02:00:00.000Z',
    all_day: false,
    color: '#C2410C',
    tags: [],
    created_at: '2026-11-02T00:00:00.000Z',
    updated_at: '2026-11-02T00:00:00.000Z',
  },
  {
    id: 3,
    title: '家庭日',
    description: '全天活动',
    location: '',
    starts_at: '2026-11-29T00:00:00.000Z',
    ends_at: '2026-11-30T00:00:00.000Z',
    all_day: true,
    color: '#1867C0',
    tags: [],
    created_at: '2026-11-03T00:00:00.000Z',
    updated_at: '2026-11-03T00:00:00.000Z',
  },
]

export function copyEventFixtures(): Event[] {
  return eventFixtures.map((event) => ({
    ...event,
    tags: event.tags.map((tag) => ({ ...tag })),
  }))
}

export function eventAt(index: number): Event {
  const event = copyEventFixtures()[index]
  if (event === undefined) {
    throw new Error(`日程夹具索引越界：${String(index)}`)
  }
  return event
}
