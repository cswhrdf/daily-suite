import { toApiError } from '@/api/errors'
import http from '@/api/http'
import { compactParams } from '@/api/params'
import type { components, operations } from '@/api/schema'

// 类型直接取自 OpenAPI 生成结果，避免手写 DTO 与后端契约漂移。
export type PluginDefinition = components['schemas']['PluginDefinition']
export type PluginConfig = components['schemas']['PluginConfig']
export type PluginConfigState = components['schemas']['PluginConfigStateEnum']
export type PluginConfigScope = components['schemas']['PluginConfigScopeEnum']
export type PluginConfigBulkUpdate = components['schemas']['PluginConfigBulkUpdate']

// 运行时列表与生成的状态、作用域枚举保持一致，编译期由 satisfies 校验。
export const PLUGIN_CONFIG_STATES = [
  'inherit',
  'enabled',
  'disabled',
] as const satisfies readonly PluginConfigState[]
export const PLUGIN_CONFIG_SCOPES = [
  'user',
  'folder',
  'note',
] as const satisfies readonly PluginConfigScope[]

export type PluginConfigQuery = NonNullable<
  operations['plugin_configs_list']['parameters']['query']
>

/** 获取全局插件定义；该端点返回非分页数组。 */
export async function listDefinitions(): Promise<PluginDefinition[]> {
  try {
    const { data } = await http.get<PluginDefinition[]>('/plugin-definitions/')
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 按插件键或作用域筛选当前用户的插件配置。 */
export async function listConfigs(query: PluginConfigQuery = {}): Promise<PluginConfig[]> {
  try {
    const { data } = await http.get<PluginConfig[]>('/plugin-configs/', {
      params: compactParams({
        plugin_key: query.plugin_key,
        scope_id: query.scope_id,
        scope_type: query.scope_type,
      }),
    })
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 以完整快照覆盖单个作用域的插件配置，并返回更新后的配置数组。 */
export async function updateConfigs(payload: PluginConfigBulkUpdate): Promise<PluginConfig[]> {
  try {
    const { data } = await http.put<PluginConfig[]>('/plugin-configs/', payload)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
