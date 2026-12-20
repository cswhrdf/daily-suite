import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { VSelect } from 'vuetify/components'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { PluginConfig, PluginConfigState, PluginDefinition } from '@/api/plugins'
import PluginConfigPanel from '@/components/plugins/PluginConfigPanel.vue'

import {
  copyPluginDefinitionFixtures,
  pluginConfigFixture,
  pluginDefinitionFixtures,
} from '../fixtures/entities'
import { at, required } from '../utils/data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/PluginConfigPanel')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  listDefinitions: vi.fn(),
  listConfigs: vi.fn(),
  updateConfigs: vi.fn(),
}))

vi.mock('@/api/plugins', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/plugins')>()
  return {
    ...actual,
    listDefinitions: mocks.listDefinitions,
    listConfigs: mocks.listConfigs,
    updateConfigs: mocks.updateConfigs,
  }
})

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function mountPanel(
  scopeId: number | null = null,
): ReturnType<typeof mount<typeof PluginConfigPanel>> {
  return mount(PluginConfigPanel, {
    attachTo: document.body,
    props: { scopeId, scopeType: 'folder' },
  })
}

function selectFor(
  wrapper: ReturnType<typeof mount<typeof PluginConfigPanel>>,
  pluginKey: string,
): VueWrapper<VSelect> {
  return required(
    wrapper
      .findAllComponents(VSelect)
      .find((item) => item.attributes('data-test') === `plugin-state-folder-${pluginKey}`),
    `插件选择框：${pluginKey}`,
  )
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listDefinitions.mockResolvedValue(copyPluginDefinitionFixtures())
  mocks.listConfigs.mockResolvedValue([])
})

describe('PluginConfigPanel', () => {
  it('作用域内没有插件定义时展示空态', async () => {
    mocks.listDefinitions.mockResolvedValueOnce([])
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.text()).toContain('暂无可配置的插件。')
    wrapper.unmount()
  })

  it('状态表缺失某个插件时按沿用上层渲染，并在保存时按沿用提交', async () => {
    const wrapper = mountPanel(7)
    await flushPromises()
    expect(mocks.listConfigs).toHaveBeenCalledWith({ scope_type: 'folder', scope_id: 7 })
    const vm = wrapper.vm as unknown as {
      states: Record<string, PluginConfigState>
      save: () => Promise<void>
    }
    const key = at(pluginDefinitionFixtures, 1).key
    Reflect.deleteProperty(vm.states, key)
    await nextTick()
    expect(selectFor(wrapper, key).props('modelValue')).toBe('inherit')

    mocks.updateConfigs.mockResolvedValueOnce([])
    await vm.save()
    await flushPromises()
    expect(mocks.updateConfigs).toHaveBeenCalledWith({
      scope_type: 'folder',
      scope_id: 7,
      configs: pluginDefinitionFixtures.map((definition) => ({
        plugin_key: definition.key,
        state: 'inherit',
      })),
    })
    expect(selectFor(wrapper, key).props('modelValue')).toBe('inherit')
    wrapper.unmount()
  })

  it('较早发起的加载晚返回时丢弃过期结果', async () => {
    const firstDefinitions = deferred<PluginDefinition[]>()
    const firstConfigs = deferred<PluginConfig[]>()
    mocks.listDefinitions.mockReturnValueOnce(firstDefinitions.promise)
    mocks.listConfigs.mockReturnValueOnce(firstConfigs.promise)
    mocks.listDefinitions.mockResolvedValueOnce([])
    mocks.listConfigs.mockResolvedValueOnce([])

    const wrapper = mountPanel(7)
    await wrapper.setProps({ scopeId: 8 })
    await flushPromises()
    expect(wrapper.text()).toContain('暂无可配置的插件。')

    firstDefinitions.resolve(copyPluginDefinitionFixtures())
    firstConfigs.resolve([])
    await flushPromises()
    expect(wrapper.text()).toContain('暂无可配置的插件。')
    expect(mocks.listConfigs).toHaveBeenLastCalledWith({ scope_type: 'folder', scope_id: 8 })
    wrapper.unmount()
  })

  it('过期加载失败时不覆盖当前错误态与加载态', async () => {
    const firstDefinitions = deferred<PluginDefinition[]>()
    mocks.listDefinitions.mockReturnValueOnce(firstDefinitions.promise)
    mocks.listDefinitions.mockResolvedValueOnce([])
    mocks.listConfigs.mockResolvedValue([])

    const wrapper = mountPanel(7)
    await wrapper.setProps({ scopeId: 8 })
    await flushPromises()
    expect(wrapper.text()).toContain('暂无可配置的插件。')

    firstDefinitions.reject(new Error('旧加载失败'))
    await flushPromises()
    expect(wrapper.text()).toContain('暂无可配置的插件。')
    expect(wrapper.text()).not.toContain('旧加载失败')
    expect(wrapper.find('.v-progress-linear').exists()).toBe(false)
    wrapper.unmount()
  })

  it('加载中或加载失败时直接保存不会提交请求', async () => {
    const pendingDefinitions = deferred<PluginDefinition[]>()
    mocks.listDefinitions.mockReturnValueOnce(pendingDefinitions.promise)
    const wrapper = mountPanel()
    const vm = wrapper.vm as unknown as { save: () => Promise<void> }

    await vm.save()
    expect(mocks.updateConfigs).not.toHaveBeenCalled()

    pendingDefinitions.reject(new Error('加载失败'))
    await flushPromises()
    expect(wrapper.text()).toContain('加载失败')
    await vm.save()
    expect(mocks.updateConfigs).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('保存进行中再次调用保存被忽略，只提交一次', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    const vm = wrapper.vm as unknown as { save: () => Promise<void> }
    const request = deferred<PluginConfig[]>()
    mocks.updateConfigs.mockReturnValueOnce(request.promise)

    const first = vm.save()
    const second = vm.save()
    await flushPromises()
    expect(mocks.updateConfigs).toHaveBeenCalledTimes(1)

    request.resolve([pluginConfigFixture('math_katex', 'folder', 7, 'enabled')])
    await Promise.all([first, second])
    await flushPromises()
    expect(selectFor(wrapper, 'math_katex').props('modelValue')).toBe('enabled')
    wrapper.unmount()
  })
})
