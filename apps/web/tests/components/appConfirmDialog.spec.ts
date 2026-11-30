import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { VBtn, VDialog } from 'vuetify/components'

import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('components/shared')
  void allure.layer('unit')
  void allure.severity('normal')
  document.body.innerHTML = ''
})

describe('AppConfirmDialog', () => {
  it('渲染标题、正文与按钮文案，并发出确认或取消', async () => {
    const wrapper = mount(AppConfirmDialog, {
      props: {
        cancelText: '取消',
        confirmText: '删除',
        message: '删除后无法恢复。',
        modelValue: true,
        title: '确认删除待办？',
      },
      attachTo: document.body,
    })
    await flushPromises()

    expect(document.body.textContent).toContain('确认删除待办？')
    expect(document.body.textContent).toContain('删除后无法恢复。')
    const buttons = wrapper.findAllComponents(VBtn)
    expect(buttons[0]?.text()).toBe('取消')
    expect(buttons[1]?.text()).toBe('删除')
    expect(buttons[1]?.props('color')).toBe('error')
    expect(buttons[1]?.props('loading')).toBe(false)

    await buttons[0]?.trigger('click')
    expect(wrapper.emitted('cancel')).toEqual([[]])
    await buttons[1]?.trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[]])
    wrapper.unmount()
  })

  it('把测试标记转发到按钮，加载中禁用取消', async () => {
    const wrapper = mount(AppConfirmDialog, {
      props: {
        cancelDataTest: 'confirm-cancel',
        cancelText: '取消',
        confirmDataTest: 'confirm-submit',
        confirmText: '删除',
        loading: true,
        message: '删除后无法恢复。',
        modelValue: true,
        title: '确认删除待办？',
      },
      attachTo: document.body,
    })
    await flushPromises()

    expect(document.querySelector('[data-test="confirm-cancel"]')?.hasAttribute('disabled')).toBe(
      true,
    )
    expect(document.querySelector('[data-test="confirm-submit"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('支持自定义确认色，未提供测试标记时不渲染属性', async () => {
    const wrapper = mount(AppConfirmDialog, {
      props: {
        cancelText: '取消',
        confirmColor: 'primary',
        confirmText: '确定',
        message: '正文。',
        modelValue: true,
        title: '标题',
      },
      attachTo: document.body,
    })
    await flushPromises()

    expect(wrapper.findAllComponents(VBtn)[1]?.props('color')).toBe('primary')
    expect(document.querySelector('[data-test]')).toBeNull()
    wrapper.unmount()
  })

  it('内部对话框关闭时向上同步可见性', () => {
    const wrapper = mount(AppConfirmDialog, {
      props: {
        cancelText: '取消',
        confirmText: '确定',
        message: '正文。',
        modelValue: false,
        title: '标题',
      },
    })

    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })
})
