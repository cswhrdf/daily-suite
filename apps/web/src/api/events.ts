import { toApiError } from '@/api/errors'
import http from '@/api/http'
import type { components, operations } from '@/api/schema'

// 类型直接取自 OpenAPI 生成结果，读接口仅收窄序列化器允许缺省的业务必填字段。
type EventSchema = components['schemas']['Event']

export type EventTagSummary = Omit<components['schemas']['TagSummary'], 'color'> & {
  readonly color: components['schemas']['Tag']['color']
}

type EventReadFields = 'description' | 'location' | 'starts_at' | 'ends_at' | 'all_day' | 'color'

export type Event = Omit<EventSchema, EventReadFields | 'tags'> &
  Required<Pick<EventSchema, EventReadFields>> & {
    readonly tags: EventTagSummary[]
  }

type EventWritableFields = 'description' | 'location' | 'all_day' | 'color' | 'tag_ids'

/** 新建必须提供标题与起止时间，其余可写字段沿用生成类型。 */
export type EventInput = Required<Pick<EventSchema, 'title' | 'starts_at' | 'ends_at'>> &
  Partial<Pick<EventSchema, EventWritableFields>>

export type EventPatch = Partial<EventInput>

type EventListParams = NonNullable<operations['events_list']['parameters']['query']>

export type EventRangeQuery = Pick<EventListParams, 'start' | 'end'>

export type EventPage = Omit<components['schemas']['PaginatedEventList'], 'results'> & {
  results: Event[]
}

function queryParams(query: EventRangeQuery): Record<string, string> {
  const params: Record<string, string> = {}
  if (query.start !== undefined) {
    params['start'] = query.start
  }
  if (query.end !== undefined) {
    params['end'] = query.end
  }
  return params
}

async function requestPage(url: string, query?: EventRangeQuery): Promise<EventPage> {
  const response =
    query === undefined
      ? await http.get<EventPage>(url)
      : await http.get<EventPage>(url, { params: queryParams(query) })
  return response.data
}

async function fetchAll(query: EventRangeQuery): Promise<Event[]> {
  const events: Event[] = []
  let nextPage: string | null = '/events/'
  let firstPage = true
  while (nextPage !== null) {
    // 显式标注可避免分页游标参与类型推断时形成循环推断。
    const page: EventPage = firstPage
      ? await requestPage(nextPage, query)
      : await requestPage(nextPage)
    events.push(...page.results)
    nextPage = page.next ?? null
    firstPage = false
  }
  return events
}

/** 获取全部日程并自动跟随分页游标。 */
export async function list(query: EventRangeQuery = {}): Promise<Event[]> {
  try {
    return await fetchAll(query)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 获取指定范围内全部日程，不能因分页截断月、周、日视图。 */
export async function fetchRange(query: EventRangeQuery): Promise<Event[]> {
  try {
    return await fetchAll(query)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取单条日程。 */
export async function get(id: Event['id']): Promise<Event> {
  try {
    const { data } = await http.get<Event>(`/events/${String(id)}/`)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 新建日程。 */
export async function create(input: EventInput): Promise<Event> {
  try {
    const { data } = await http.post<Event>('/events/', input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 局部更新日程。 */
export async function update(id: Event['id'], input: EventPatch): Promise<Event> {
  try {
    const { data } = await http.patch<Event>(`/events/${String(id)}/`, input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 删除日程。 */
export async function remove(id: Event['id']): Promise<void> {
  try {
    await http.delete(`/events/${String(id)}/`)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
