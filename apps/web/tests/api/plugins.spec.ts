import { AxiosError } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  listConfigs,
  listDefinitions,
  PLUGIN_CONFIG_SCOPES,
  PLUGIN_CONFIG_STATES,
  updateConfigs,
} from '@/api/plugins'
import type { PluginConfigBulkUpdate } from '@/api/plugins'

beforeEach(() => {
  void allure.epic('便签')
  void allure.feature('api/plugins')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
}))

vi.mock('@/api/http', () => ({
  default: {
    get: mocks.get,
    put: mocks.put,
  },
}))

const definition = {
  id: 1,
  key: 'mermaid',
  name: 'Mermaid 图表',
  description: '渲染 Mermaid 图表。',
  default_enabled: true,
  config_schema: null,
}
const config = {
  id: 1,
  plugin_key: 'mermaid',
  scope_type: 'folder',
  scope_id: 7,
  state: 'enabled',
  created_at: '2026-12-01T08:00:00Z',
  updated_at: '2026-12-03T08:00:00Z',
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.put.mockReset()
})

describe('plugins api', () => {
  it('读取非分页插件定义数组', async () => {
    mocks.get.mockResolvedValue({ data: [definition] })

    await expect(listDefinitions()).resolves.toEqual([definition])
    expect(mocks.get).toHaveBeenCalledWith('/plugin-definitions/')
  })

  it('映射插件配置过滤参数，并支持无过滤条件查询', async () => {
    mocks.get.mockResolvedValue({ data: [config] })

    await expect(
      listConfigs({ scope_type: 'folder', scope_id: 7, plugin_key: 'mermaid' }),
    ).resolves.toEqual([config])
    await listConfigs()
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/plugin-configs/', {
      params: { plugin_key: 'mermaid', scope_id: 7, scope_type: 'folder' },
    })
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/plugin-configs/', { params: {} })
  })

  it('以 PUT 提交单作用域完整配置快照', async () => {
    const payload = {
      scope_type: 'folder',
      scope_id: 7,
      configs: [
        { plugin_key: 'mermaid', state: 'enabled' },
        { plugin_key: 'katex', state: 'disabled' },
        { plugin_key: 'markdown', state: 'inherit' },
      ],
    } satisfies PluginConfigBulkUpdate
    mocks.put.mockResolvedValue({ data: [config] })

    await expect(updateConfigs(payload)).resolves.toEqual([config])
    expect(mocks.put).toHaveBeenCalledWith('/plugin-configs/', payload)
    expect(PLUGIN_CONFIG_STATES).toEqual(['inherit', 'enabled', 'disabled'])
    expect(PLUGIN_CONFIG_SCOPES).toEqual(['user', 'folder', 'note'])
  })

  it('所有端点错误都统一转换为 ApiError', async () => {
    const error = new AxiosError('Network Error')
    mocks.get.mockRejectedValue(error)
    mocks.put.mockRejectedValue(error)

    await expect(listDefinitions()).rejects.toMatchObject({ kind: 'network' })
    await expect(listConfigs()).rejects.toMatchObject({ kind: 'network' })
    await expect(updateConfigs({ scope_type: 'user', configs: [] })).rejects.toMatchObject({
      kind: 'network',
    })
  })
})
