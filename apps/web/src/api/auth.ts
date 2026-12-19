import { toApiError } from '@/api/errors'
import http from '@/api/http'
import type { components } from '@/api/schema'

/** 当前登录用户的最小身份信息，直接取自 OpenAPI 生成类型。 */
export type Me = components['schemas']['Me']

/** 读取当前登录用户的主键与用户名。 */
export async function getMe(): Promise<Me> {
  try {
    const { data } = await http.get<Me>('/auth/me/')
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
