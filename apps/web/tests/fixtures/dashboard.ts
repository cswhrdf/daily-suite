import type { DashboardResponse } from '@/api/dashboard'
import type { SearchResponse } from '@/api/search'
import type { StickyNote } from '@/api/stickyNotes'

import { copyStickyNoteFixtures } from './entities'
import { copyEventFixtures } from './events'
import { copyTodoFixtures } from './todos'

/** 首页聚合响应夹具，每次返回独立实体副本。 */
export function dashboardFixture(): DashboardResponse {
  return {
    date: '2026-11-28',
    today_todos: copyTodoFixtures().filter((todo) => todo.parent_id === null),
    today_events: copyEventFixtures(),
    recent_sticky_notes: copyStickyNoteFixtures().filter((note) => !note.is_archived),
    mini_calendar: [
      { date: '2026-11-27', has_events: false, has_due_todos: true, has_completed_todos: false },
      { date: '2026-11-28', has_events: true, has_due_todos: true, has_completed_todos: true },
      { date: '2026-11-29', has_events: true, has_due_todos: false, has_completed_todos: false },
    ],
  }
}

/** 全局搜索响应夹具，四组结构始终完整。 */
export function searchResponseFixture(note?: StickyNote): SearchResponse {
  return {
    sticky_notes: { items: note === undefined ? [] : [note], total: note === undefined ? 0 : 1 },
    todos: { items: copyTodoFixtures().slice(0, 1), total: 1 },
    events: { items: copyEventFixtures().slice(0, 1), total: 1 },
    notes: { items: [], total: 0 },
  }
}

export function searchNoteFixture(id: number, title: string): StickyNote {
  const note = copyStickyNoteFixtures()[0]
  if (note === undefined) {
    throw new Error('缺少便签夹具')
  }
  return { ...note, id, title }
}
