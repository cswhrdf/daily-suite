import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { VSkeletonLoader, VAlert, VSnackbar } from 'vuetify/components'

import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import AppSkeleton from '@/components/shared/AppSkeleton.vue'
import GlobalSnackbar from '@/components/shared/GlobalSnackbar.vue'
import { useSnackbar, useSnackbarState } from '@/composables/useSnackbar'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('components/shared')
  void allure.layer('unit')
  void allure.severity('normal')
})

const { dismiss } = useSnackbarState()

afterEach(() => {
  dismiss()
  document.body.innerHTML = ''
})

describe('共享状态组件', () => {
  it('AppEmptyState 渲染说明与主操作插槽', () => {
    const wrapper = mount(AppEmptyState, {
      props: { title: '暂无便签', description: '创建第一条便签。' },
      slots: { action: '<button class="create-action">新建</button>' },
    })

    expect(wrapper.text()).toContain('暂无便签')
    expect(wrapper.text()).toContain('创建第一条便签。')
    expect(wrapper.find('.create-action').text()).toBe('新建')
  })

  it('AppErrorState 使用双语默认文案并发出 retry', async () => {
    const wrapper = mount(AppErrorState, {
      props: { message: '请求失败，请重试。' },
    })

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).toContain('请求失败，请重试。')
    await wrapper.find('.v-btn').trigger('click')
    expect(wrapper.emitted('retry')).toEqual([[]])
  })

  it('AppSkeleton 把高度与类型传给 Vuetify 骨架', () => {
    const wrapper = mount(AppSkeleton, {
      props: { height: 120, type: 'article' },
    })
    const skeleton = wrapper.findComponent(VSkeletonLoader)

    expect(skeleton.props('height')).toBe(120)
    expect(skeleton.props('type')).toBe('article')
    expect(skeleton.attributes('role')).toBe('progressbar')
    expect(skeleton.attributes('aria-label')).toBe('正在加载…')
  })

  it('AppInlineError 展示错误文案并发出重试与关闭事件', async () => {
    const wrapper = mount(AppInlineError, {
      props: { closable: true, message: '刷新失败，请稍后重试。' },
    })

    expect(wrapper.text()).toContain('刷新失败，请稍后重试。')
    expect(wrapper.text()).toContain('重试')
    await wrapper.find('.v-btn').trigger('click')
    expect(wrapper.emitted('retry')).toEqual([[]])

    wrapper.findComponent(VAlert).vm.$emit('click:close')
    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('AppInlineError 关闭重试入口时只保留错误文案', () => {
    const wrapper = mount(AppInlineError, {
      props: { message: '仅提示错误', retry: false },
    })

    expect(wrapper.text()).toContain('仅提示错误')
    expect(wrapper.find('.v-btn').exists()).toBe(false)
  })
})

describe('GlobalSnackbar', () => {
  it('成功与失败回滚提示使用各自语义色', () => {
    const snackbar = useSnackbar()
    const { state } = useSnackbarState()

    snackbar.success('保存成功')
    expect(state).toMatchObject({ visible: true, message: '保存成功', tone: 'success' })
    snackbar.rollback('操作失败，已回滚')
    expect(state).toMatchObject({
      visible: true,
      message: '操作失败，已回滚',
      tone: 'error',
    })
  })

  it('撤销操作只执行一次并关闭提示', () => {
    const snackbar = useSnackbar()
    const { state, runAction } = useSnackbarState()
    const onUndo = vi.fn()

    snackbar.undo('已删除便签', onUndo)
    expect(state.actionLabel).toBe('撤销')
    runAction()

    expect(onUndo).toHaveBeenCalledTimes(1)
    expect(state.visible).toBe(false)
  })

  it('全局组件展示无操作提示消息', async () => {
    const wrapper = mount(GlobalSnackbar, { attachTo: document.body })
    useSnackbar().success('已保存')
    await flushPromises()
    await nextTick()

    expect(document.body.textContent).toContain('已保存')
    expect(document.querySelectorAll('button')).toHaveLength(1)
    const content = document.querySelector('.v-snackbar__content')
    expect(content?.getAttribute('role')).toBe('status')
    expect(content?.getAttribute('aria-live')).toBe('polite')

    useSnackbar().rollback('保存失败，已回滚')
    await nextTick()
    expect(document.querySelector('.v-snackbar__content')?.getAttribute('role')).toBe('status')
    expect(document.querySelector('.v-snackbar__content')?.getAttribute('aria-live')).toBe('polite')
    wrapper.unmount()
  })

  it('全局组件同步可见性并处理撤销与关闭点击', async () => {
    const wrapper = mount(GlobalSnackbar, { attachTo: document.body })
    const snackbar = useSnackbar()
    const { state } = useSnackbarState()
    const onUndo = vi.fn()
    snackbar.undo('已删除便签', onUndo)
    await flushPromises()

    wrapper.findComponent(VSnackbar).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(state.visible).toBe(false)

    snackbar.undo('已删除便签', onUndo)
    await flushPromises()
    const action = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent.trim() === '撤销',
    )
    expect(action).toBeInstanceOf(HTMLButtonElement)
    if (!(action instanceof HTMLButtonElement)) {
      throw new Error('找不到撤销按钮')
    }
    action.click()
    await nextTick()
    expect(onUndo).toHaveBeenCalledTimes(1)
    expect(state.visible).toBe(false)

    snackbar.success('再次保存')
    await flushPromises()
    const dismissButton = document.querySelector('[aria-label="关闭提示"]')
    expect(dismissButton).toBeInstanceOf(HTMLButtonElement)
    if (!(dismissButton instanceof HTMLButtonElement)) {
      throw new Error('找不到关闭按钮')
    }
    dismissButton.click()
    await nextTick()
    expect(state.visible).toBe(false)
    wrapper.unmount()
  })
})
