import { toApiError } from '@/api/errors'
import http from '@/api/http'
import { fetchAllPages } from '@/api/pagination'
import type { components } from '@/api/schema'

// 类型直接取自 OpenAPI 生成结果，避免手写 DTO 与后端契约漂移。
type FolderSchema = components['schemas']['Folder']

/** 读接口始终返回父级主键；生成类型因序列化器允许缺省而标为可选，故在此收窄。 */
type FolderReadFields = 'parent_id'

export type Folder = Omit<FolderSchema, FolderReadFields> &
  Required<Pick<FolderSchema, FolderReadFields>>

// 写请求只开放名称、父级、公开状态与样式绑定快照，位置和时间戳均由服务端维护。
export type FolderInput = Pick<FolderSchema, 'name'> &
  Partial<Pick<FolderSchema, 'parent_id' | 'is_public' | 'style_ids'>>

export type FolderPatch = Partial<FolderInput>

export type FolderMoveInput = components['schemas']['FolderMove']

type FolderPage = Omit<components['schemas']['PaginatedFolderList'], 'results'> & {
  results: Folder[]
}

async function requestPage(url: string): Promise<FolderPage> {
  const { data } = await http.get<FolderPage>(url)
  return data
}

function fetchAll(): Promise<Folder[]> {
  return fetchAllPages<Folder>('/folders/', (url) => requestPage(url))
}

/** 获取当前用户的全部扁平文件夹，并自动跟随分页游标。 */
export async function list(): Promise<Folder[]> {
  try {
    return await fetchAll()
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取单个文件夹。 */
export async function get(id: Folder['id']): Promise<Folder> {
  try {
    const { data } = await http.get<Folder>(`/folders/${String(id)}/`)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 新建根级或子级文件夹。 */
export async function create(input: FolderInput): Promise<Folder> {
  try {
    const { data } = await http.post<Folder>('/folders/', input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 局部更新文件夹名称或父级。 */
export async function update(id: Folder['id'], input: FolderPatch): Promise<Folder> {
  try {
    const { data } = await http.patch<Folder>(`/folders/${String(id)}/`, input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 移动文件夹并提交目标父级的完整同级顺序。 */
export async function move(id: Folder['id'], input: FolderMoveInput): Promise<Folder[]> {
  try {
    const { data } = await http.post<Folder[]>(`/folders/${String(id)}/move/`, input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 删除文件夹，子文件夹与原属笔记由服务端移至相应上级。 */
export async function remove(id: Folder['id']): Promise<void> {
  try {
    await http.delete(`/folders/${String(id)}/`)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
