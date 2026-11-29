import { toApiError } from '@/api/errors'
import type { Event } from '@/api/events'
import http from '@/api/http'
import type { components, operations } from '@/api/schema'
import type { StickyNote } from '@/api/stickyNotes'
import type { Todo } from '@/api/todos'

/** 月历单日标记直接取自 OpenAPI 生成结果。 */
export type MiniCalendarDay = components['schemas']['MiniCalendarDay']

type DashboardSchema = components['schemas']['Dashboard']

/** 首页聚合响应：三类实体数组沿用各领域模块的收窄类型。 */
export type DashboardResponse = Omit<
  DashboardSchema,
  'today_todos' | 'today_events' | 'recent_sticky_notes'
> & {
  today_todos: Todo[]
  today_events: Event[]
  recent_sticky_notes: StickyNote[]
}

export type DashboardQuery = NonNullable<operations['dashboard_retrieve']['parameters']['query']>

/** 一次读取首页所需的今日事项、最近便签与月历标记。 */
export async function fetchDashboard(query: DashboardQuery = {}): Promise<DashboardResponse> {
  try {
    const { data } = await http.get<DashboardResponse>('/dashboard/', {
      params: {
        ...(query.date === undefined ? {} : { date: query.date }),
        ...(query.timezone === undefined ? {} : { timezone: query.timezone }),
      },
    })
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
