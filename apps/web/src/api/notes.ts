import { toApiError } from '@/api/errors'
import http from '@/api/http'
import { fetchAllPages } from '@/api/pagination'
import { compactParams } from '@/api/params'
import type { components, operations } from '@/api/schema'

// 类型直接取自 OpenAPI 生成结果，避免手写 DTO 与后端契约漂移。
type NoteSchema = components['schemas']['Note']
type NoteDetailSchema = components['schemas']['NoteDetail']

/** 读接口始终返回所属文件夹；生成类型因序列化器允许缺省而标为可选，故在此收窄。 */
type NoteReadFields = 'folder_id'

export type Note = Omit<NoteSchema, NoteReadFields> & Required<Pick<NoteSchema, NoteReadFields>>

export type NoteDetail = Omit<NoteDetailSchema, NoteReadFields | 'resolved_plugins'> &
  Required<Pick<NoteDetailSchema, NoteReadFields>> & {
    readonly resolved_plugins: Record<string, boolean>
  }

// 写请求只开放标题、Markdown 源与所属文件夹，纯文本索引由服务端生成。
export type NoteInput = Required<Pick<NoteSchema, 'title' | 'content_md'>> &
  Partial<Pick<NoteSchema, 'folder_id'>>

export type NotePatch = Partial<NoteInput>

export type NoteMoveInput = components['schemas']['NoteMove']

export type NoteOrdering =
  | 'position'
  | '-position'
  | 'title'
  | '-title'
  | 'created_at'
  | '-created_at'
  | 'updated_at'
  | '-updated_at'

type NoteListParams = NonNullable<operations['notes_list']['parameters']['query']>

export type NoteQuery = Omit<NoteListParams, 'folder' | 'ordering'> & {
  folder?: number | null
  ordering?: NoteOrdering
}

export type NotePage = Omit<components['schemas']['PaginatedNoteList'], 'results'> & {
  results: Note[]
}

function queryParams(query: NoteQuery): Record<string, string | number | boolean> {
  return compactParams({
    folder: query.folder,
    search:
      query.search === undefined || query.search.trim() === '' ? undefined : query.search.trim(),
    ordering: query.ordering,
    page: query.page,
  })
}

async function requestPage(url: string, query?: NoteQuery): Promise<NotePage> {
  const response =
    query === undefined
      ? await http.get<NotePage>(url)
      : await http.get<NotePage>(url, { params: queryParams(query) })
  return response.data
}

/** 只读取首页或指定页，供笔记列表增量加载使用。 */
export async function listPage(query: NoteQuery = {}): Promise<NotePage> {
  try {
    return await requestPage('/notes/', query)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 跟随服务端返回的游标读取下一页，不重新拼接或覆盖查询参数。 */
export async function listNext(url: string): Promise<NotePage> {
  try {
    return await requestPage(url)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

function fetchAll(query: NoteQuery): Promise<Note[]> {
  return fetchAllPages<Note>('/notes/', (url, first) =>
    first ? requestPage(url, query) : requestPage(url),
  )
}

/** 获取筛选后的全部笔记，并自动跟随分页游标。 */
export async function list(query: NoteQuery = {}): Promise<Note[]> {
  try {
    return await fetchAll(query)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取单条笔记及其逐层解析后的插件开关。 */
export async function get(id: Note['id']): Promise<NoteDetail> {
  try {
    const { data } = await http.get<NoteDetail>(`/notes/${String(id)}/`)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 新建笔记。 */
export async function create(input: NoteInput): Promise<Note> {
  try {
    const { data } = await http.post<Note>('/notes/', input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 局部更新笔记，并接收服务端重新提取的索引与插件解析结果。 */
export async function update(id: Note['id'], input: NotePatch): Promise<NoteDetail> {
  try {
    const { data } = await http.patch<NoteDetail>(`/notes/${String(id)}/`, input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 移动笔记并提交目标文件夹的完整顺序，返回服务端重排后的目标组。 */
export async function move(id: Note['id'], input: NoteMoveInput): Promise<Note[]> {
  try {
    const { data } = await http.post<Note[]>(`/notes/${String(id)}/move/`, input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 删除笔记。 */
export async function remove(id: Note['id']): Promise<void> {
  try {
    await http.delete(`/notes/${String(id)}/`)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
