import { toApiError } from '@/api/errors'
import http from '@/api/http'
import { fetchAllPages } from '@/api/pagination'
import { compactParams } from '@/api/params'
import type { components, operations } from '@/api/schema'
import type { NoteStyle } from '@/api/styles'
import { getAccessToken } from '@/api/token'

// 类型直接取自 OpenAPI 生成结果，避免手写 DTO 与后端契约漂移。
type NoteSchema = components['schemas']['Note']
type NoteDetailSchema = components['schemas']['NoteDetail']
type SharedNoteListSchema = components['schemas']['SharedNoteList']
type SharedNoteDetailSchema = components['schemas']['SharedNoteDetail']
type SharedNoteIndexSchema = components['schemas']['SharedNoteIndex']
type SharedNoteFolderIndexSchema = components['schemas']['SharedNoteFolderIndex']
type SharedAuthorSummarySchema = components['schemas']['SharedAuthorSummary']
type SharedFolderNodeSchema = components['schemas']['SharedFolderNode']
type SharedAuthorNoteSchema = components['schemas']['SharedAuthorNote']

/** 读接口始终返回所属文件夹与正文源；生成类型因序列化器允许缺省而标为可选，故在此收窄。 */
type NoteReadFields = 'folder_id' | 'content_md'

export type SharedNote = SharedNoteListSchema

export type SharedNoteDetail = SharedNoteDetailSchema

export type SharedNoteIndexEntry = SharedNoteIndexSchema

export type SharedNoteFolderIndexEntry = SharedNoteFolderIndexSchema

export type SharedAuthorSummary = SharedAuthorSummarySchema

export type SharedFolderNode = SharedFolderNodeSchema

export type SharedAuthorNote = SharedAuthorNoteSchema

export type SharedFolderNodePage = Omit<
  components['schemas']['PaginatedSharedFolderNodeList'],
  'results'
> & {
  results: SharedFolderNode[]
}

export type SharedAuthorNotePage = Omit<
  components['schemas']['PaginatedSharedAuthorNoteList'],
  'results'
> & {
  results: SharedAuthorNote[]
}

export type SharedNoteCopyInput = components['schemas']['SharedNoteCopy']

export interface SharedNoteQuery {
  search?: string
  author?: string
  title?: string
  page?: number
}

export type SharedNotePage = Omit<
  components['schemas']['PaginatedSharedNoteListList'],
  'results'
> & {
  results: SharedNote[]
}

export type Note = Omit<NoteSchema, NoteReadFields> & Required<Pick<NoteSchema, NoteReadFields>>

export type NoteDetail = Omit<
  NoteDetailSchema,
  NoteReadFields | 'resolved_plugins' | 'resolved_styles'
> &
  Required<Pick<NoteDetailSchema, NoteReadFields>> & {
    readonly resolved_plugins: Record<string, boolean>
    readonly resolved_styles: readonly NoteStyle[]
  }

// 写请求只开放标题、Markdown 源、所属文件夹、公开状态与样式绑定快照，
// 纯文本索引由服务端生成；新建时正文可为空或省略。
export type NoteInput = Required<Pick<NoteSchema, 'title'>> &
  Partial<Pick<NoteSchema, 'content_md' | 'folder_id' | 'is_public' | 'style_ids'>>

// 局部更新额外支持 expected_version 乐观锁前置条件；省略时保持旧调用语义。
export type NotePatch = Partial<NoteInput> & Pick<NoteSchema, 'expected_version'>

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

/**
 * 页面隐藏/卸载时的尽力保存请求。
 *
 * 使用 `fetch(..., { keepalive: true })` 让浏览器在卸载后继续发送 PATCH，
 * 不返回结果也不抛异常；调用方仍需同步写 localStorage 作为最终兜底。
 */
export function updateKeepalive(id: Note['id'], input: NotePatch): void {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = getAccessToken()
  if (token !== null) {
    headers['Authorization'] = `Bearer ${token}`
  }
  void fetch(`/api/notes/${String(id)}/`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(input),
    credentials: 'include',
    keepalive: true,
  }).catch(() => undefined)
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

function sharedQueryParams(query: SharedNoteQuery): Record<string, string | number | boolean> {
  return compactParams({
    search: normalizedText(query.search),
    author: normalizedText(query.author),
    title: normalizedText(query.title),
    page: query.page,
  })
}

function normalizedText(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

/** 读取一页共享笔记，支持按作者、标题与关键字筛选。 */
export async function listShared(
  query: SharedNoteQuery = {},
  options: { signal?: AbortSignal } = {},
): Promise<SharedNotePage> {
  try {
    const config: { params: Record<string, string | number | boolean>; signal?: AbortSignal } = {
      params: sharedQueryParams(query),
    }
    if (options.signal !== undefined) {
      config.signal = options.signal
    }
    const { data } = await http.get<SharedNotePage>('/notes/shared/', config)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 跟随服务端返回的 next 游标读取下一页共享笔记。 */
export async function listSharedNext(url: string): Promise<SharedNotePage> {
  try {
    const { data } = await http.get<SharedNotePage>(url)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取对当前用户可见的公开笔记标题索引，供跨用户引用解析。 */
export async function getSharedIndex(): Promise<SharedNoteIndexEntry[]> {
  try {
    const { data } = await http.get<SharedNoteIndexEntry[]>('/notes/shared/index/')
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取对当前用户可见的公开笔记路径索引，供跨用户路径引用解析。 */
export async function getSharedFolders(): Promise<SharedNoteFolderIndexEntry[]> {
  try {
    const { data } = await http.get<SharedNoteFolderIndexEntry[]>('/notes/shared/folders/')
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取共享目录用户层（含自己公开的笔记）。 */
export async function listSharedAuthors(): Promise<SharedAuthorSummary[]> {
  try {
    const { data } = await http.get<SharedAuthorSummary[]>('/notes/shared/authors/')
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

function sharedAuthorPath(username: string, suffix: 'folders' | 'notes'): string {
  return `/notes/shared/authors/${encodeURIComponent(username)}/${suffix}/`
}

/** 读取某作者的共享文件夹节点首页。 */
export async function listSharedAuthorFolders(username: string): Promise<SharedFolderNodePage> {
  try {
    const { data } = await http.get<SharedFolderNodePage>(sharedAuthorPath(username, 'folders'))
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 跟随服务端返回的 next 游标读取下一页共享文件夹节点。 */
export async function listSharedAuthorFoldersNext(url: string): Promise<SharedFolderNodePage> {
  try {
    const { data } = await http.get<SharedFolderNodePage>(url)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取某作者某文件夹节点下的共享笔记首页。 */
export async function listSharedAuthorNotes(
  username: string,
  folderParam: string,
): Promise<SharedAuthorNotePage> {
  try {
    const { data } = await http.get<SharedAuthorNotePage>(sharedAuthorPath(username, 'notes'), {
      params: { folder: folderParam },
    })
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 跟随服务端返回的 next 游标读取下一页节点内笔记。 */
export async function listSharedAuthorNotesNext(url: string): Promise<SharedAuthorNotePage> {
  try {
    const { data } = await http.get<SharedAuthorNotePage>(url)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取共享笔记的只读详情。 */
export async function getShared(id: SharedNote['id']): Promise<SharedNoteDetail> {
  try {
    const { data } = await http.get<SharedNoteDetail>(`/notes/shared/${String(id)}/`)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 把公开笔记复制为当前用户自己的笔记。 */
export async function copyShared(
  id: SharedNote['id'],
  input: SharedNoteCopyInput = {},
): Promise<Note> {
  try {
    const { data } = await http.post<Note>(`/notes/shared/${String(id)}/copy/`, input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
