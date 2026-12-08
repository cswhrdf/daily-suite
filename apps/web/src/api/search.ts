import { toApiError } from '@/api/errors'
import type { Event } from '@/api/events'
import http from '@/api/http'
import type { Note } from '@/api/notes'
import { compactParams } from '@/api/params'
import type { components, operations } from '@/api/schema'
import type { StickyNote } from '@/api/stickyNotes'
import type { Todo } from '@/api/todos'

// 取值与后端 `types` 白名单（`SEARCH_TYPES`）逐字一致，共四个取值，勿用响应分组键：
// 分组键是复数 `sticky_notes`／`todos`／`events`／`notes`，
// 直接拿来当 `types` 会拼出后端不认的取值而返回 400。
export type SearchEntityType = 'sticky_note' | 'todo' | 'event' | 'note'

/** 便签搜索分组：分组结构与总数取自生成结果，条目用领域收窄类型。 */
export type StickyNoteSearchGroup = Omit<
  components['schemas']['StickyNoteSearchGroup'],
  'items'
> & {
  items: StickyNote[]
}

/** 待办搜索分组：分组结构与总数取自生成结果，条目用领域收窄类型。 */
export type TodoSearchGroup = Omit<components['schemas']['TodoSearchGroup'], 'items'> & {
  items: Todo[]
}

/** 日程搜索分组：分组结构与总数取自生成结果，条目用领域收窄类型。 */
export type EventSearchGroup = Omit<components['schemas']['EventSearchGroup'], 'items'> & {
  items: Event[]
}

/** 笔记搜索分组：分组结构与总数取自生成结果，条目用领域收窄类型。 */
export type NoteSearchGroup = Omit<components['schemas']['NoteSearchGroup'], 'items'> & {
  items: Note[]
}

/** 全局搜索响应：四个分组始终存在，结构直接沿用生成结果。 */
export type SearchResponse = Omit<
  components['schemas']['SearchResponse'],
  'sticky_notes' | 'todos' | 'events' | 'notes'
> & {
  sticky_notes: StickyNoteSearchGroup
  todos: TodoSearchGroup
  events: EventSearchGroup
  notes: NoteSearchGroup
}

type SearchParams = NonNullable<operations['search_retrieve']['parameters']['query']>

/** 搜索查询：关键字沿用生成参数，类型在前端以数组组织，发送时拼接为逗号分隔。 */
export type SearchQuery = Omit<SearchParams, 'types'> & {
  types?: readonly SearchEntityType[]
}

function emptyResponse(): SearchResponse {
  return {
    sticky_notes: { items: [], total: 0 },
    todos: { items: [], total: 0 },
    events: { items: [], total: 0 },
    notes: { items: [], total: 0 },
  }
}

/** 搜索四类实体；过短关键词直接返回空结果，不消耗网络请求。 */
export async function search(query: SearchQuery, signal?: AbortSignal): Promise<SearchResponse> {
  const keyword = query.q.trim()
  if (Array.from(keyword).length < 2) {
    return emptyResponse()
  }
  try {
    const { data } = await http.get<SearchResponse>('/search/', {
      params: compactParams({
        q: keyword,
        types:
          query.types === undefined || query.types.length === 0 ? undefined : query.types.join(','),
      }),
      ...(signal === undefined ? {} : { signal }),
    })
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
