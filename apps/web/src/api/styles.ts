import { toApiError } from '@/api/errors'
import http from '@/api/http'
import type { components } from '@/api/schema'

// 类型直接取自 OpenAPI 生成结果，避免手写 DTO 与后端契约漂移。
export type NoteStyle = components['schemas']['NoteStyle']
export type NoteStyleCreateInput = Pick<NoteStyle, 'name'> & Partial<Pick<NoteStyle, 'css'>>
export type NoteStylePatch = Partial<NoteStyleCreateInput>

/** 获取当前用户的全部样式模板；该端点返回非分页数组。 */
export async function listStyles(): Promise<NoteStyle[]> {
  try {
    const { data } = await http.get<NoteStyle[]>('/note-styles/')
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 新建样式模板。 */
export async function createStyle(input: NoteStyleCreateInput): Promise<NoteStyle> {
  try {
    const { data } = await http.post<NoteStyle>('/note-styles/', input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 局部更新样式模板的名称或 CSS。 */
export async function updateStyle(id: NoteStyle['id'], input: NoteStylePatch): Promise<NoteStyle> {
  try {
    const { data } = await http.patch<NoteStyle>(`/note-styles/${String(id)}/`, input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 删除样式模板，其三级作用域绑定由服务端级联清理。 */
export async function deleteStyle(id: NoteStyle['id']): Promise<void> {
  try {
    await http.delete(`/note-styles/${String(id)}/`)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 切换某份样式模板的全局绑定，幂等且不影响其它样式的全局绑定。 */
export async function setStyleGlobal(id: NoteStyle['id'], bound: boolean): Promise<NoteStyle> {
  try {
    const { data } = await http.post<NoteStyle>(`/note-styles/${String(id)}/global-bind/`, {
      bound,
    })
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
