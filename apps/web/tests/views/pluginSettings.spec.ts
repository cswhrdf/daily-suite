import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { VSelect } from 'vuetify/components'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import { useSnackbarState } from '@/composables/useSnackbar'
import PluginSettingsView from '@/views/PluginSettingsView.vue'

import {
  copyPluginDefinitionFixtures,
  pluginConfigFixture,
  pluginDefinitionFixtures,
} from '../fixtures/entities'
import { at, required } from '../utils/data'

beforeEach(() => {
  void allure.epic('便签')
  void allure.feature('views/PluginSettingsView')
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

function pluginSelect(wrapper: VueWrapper, pluginKey: string): VueWrapper<VSelect> {
  return required(
    wrapper
      .findAllComponents(VSelect)
      .find((item) => item.attributes('data-test') === `plugin-state-user-${pluginKey}`),
    `插件选择框：${pluginKey}`,
  )
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listDefinitions.mockImplementation(() => Promise.resolve(copyPluginDefinitionFixtures()))
  mocks.listConfigs.mockResolvedValue([pluginConfigFixture('math_katex', 'user', null, 'disabled')])
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('用户插件设置页', () => {
  it('加载定义与用户配置，三态切换后提交完整作用域快照', async () => {
    const wrapper = mount(PluginSettingsView, { attachTo: document.body })
    await flushPromises()

    expect(mocks.listDefinitions).toHaveBeenCalledTimes(1)
    expect(mocks.listConfigs).toHaveBeenCalledWith({ scope_type: 'user' })
    expect(wrapper.text()).toContain('插件设置')
    expect(wrapper.text()).toContain('沿用上层')
    expect(pluginSelect(wrapper, 'math_katex').props('modelValue')).toBe('disabled')
    expect(pluginSelect(wrapper, 'mermaid').props('modelValue')).toBe('inherit')

    pluginSelect(wrapper, 'math_katex').vm.$emit('update:modelValue', 'enabled')
    pluginSelect(wrapper, 'mermaid').vm.$emit('update:modelValue', 'disabled')
    pluginSelect(wrapper, 'html_style').vm.$emit('update:modelValue', 'enabled')
    await flushPromises()
    const updated = [
      pluginConfigFixture('math_katex', 'user', null, 'enabled'),
      pluginConfigFixture('mermaid', 'user', null, 'disabled'),
      pluginConfigFixture('html_style', 'user', null, 'enabled'),
    ]
    mocks.updateConfigs.mockResolvedValueOnce(updated)
    await wrapper.get('[data-test="plugin-config-save-user"]').trigger('click')
    await flushPromises()

    expect(mocks.updateConfigs).toHaveBeenCalledWith({
      scope_type: 'user',
      scope_id: null,
      configs: pluginDefinitionFixtures.map((definition) => ({
        plugin_key: definition.key,
        state: definition.key === 'mermaid' ? 'disabled' : 'enabled',
      })),
    })
    expect(pluginSelect(wrapper, at(pluginDefinitionFixtures, 0).key).props('modelValue')).toBe(
      'enabled',
    )
    expect(useSnackbarState().state.message).toBe('插件设置已保存。')
    wrapper.unmount()
  })

  it('首次加载失败可重试，保存失败保留当前三态选择', async () => {
    mocks.listDefinitions.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '定义失败', null),
    )
    const wrapper = mount(PluginSettingsView)
    await flushPromises()
    expect(wrapper.text()).toContain('定义失败')

    await wrapper
      .findAll('button')
      .find((button) => button.text() === '重试')
      ?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('定义失败')
    pluginSelect(wrapper, 'mermaid').vm.$emit('update:modelValue', 'disabled')
    mocks.updateConfigs.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '保存插件失败', null),
    )
    await wrapper.get('[data-test="plugin-config-save-user"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('保存插件失败')
    expect(pluginSelect(wrapper, 'mermaid').props('modelValue')).toBe('disabled')
    expect(useSnackbarState().state.visible).toBe(false)
    wrapper.unmount()
  })
})
