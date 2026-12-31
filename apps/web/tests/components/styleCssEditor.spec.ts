import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import StyleCssEditor from '@/components/notes/StyleCssEditor.vue'

import {
  resetStyleCssCodeMirrorMock,
  styleCssCodeMirrorMockState,
} from '../fixtures/styleCssCodeMirrorMock'

vi.mock('@/components/notes/cssCodeMirror', async () => {
  const mocks = await import('../fixtures/styleCssCodeMirrorMock')
  return { createStyleCssCodeMirror: mocks.createMockStyleCssCodeMirror }
})

interface EditorVm {
  focus: () => void
  runHistory: (command: 'undo' | 'redo') => void
}

async function mountEditor(
  css = '.paper { color: red; }',
  label = '样式 A 的 CSS',
  disabled = false,
): Promise<{ vm: EditorVm; wrapper: ReturnType<typeof mount> }> {
  const wrapper = mount(StyleCssEditor, {
    props: { css, label, disabled, placeholder: '在此编写 CSS' },
    attachTo: document.body,
  })
  await flushPromises()
  return { vm: wrapper.vm as unknown as EditorVm, wrapper }
}

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/StyleCssEditor')
  void allure.layer('unit')
  void allure.severity('normal')
  resetStyleCssCodeMirrorMock()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('StyleCssEditor', () => {
  it('挂载 CSS 编辑器并转发正文、历史与保存事件，外部内容变化走重置且不回环', async () => {
    const { wrapper } = await mountEditor()
    const options = styleCssCodeMirrorMockState.options
    const view = styleCssCodeMirrorMockState.view
    expect(options?.content).toBe('.paper { color: red; }')
    expect(options?.ariaLabel).toBe('样式 A 的 CSS')
    expect(options?.placeholder).toBe('在此编写 CSS')
    expect(options?.disabled).toBe(false)
    expect(view?.resetContent).not.toHaveBeenCalled()

    options?.onChange('用户输入')
    expect(wrapper.emitted('update:css')).toEqual([['用户输入']])

    options?.onHistoryChange?.(true, false)
    expect(wrapper.emitted('history-change')).toEqual([[true, false]])

    options?.onSave()
    expect(wrapper.emitted('save')).toHaveLength(1)

    // 父层把用户输入写回 props 时与编辑器内容一致，不再重置，避免光标跳动。
    styleCssCodeMirrorMockState.content = '用户输入'
    await wrapper.setProps({ css: '用户输入' })
    await flushPromises()
    expect(view?.resetContent).not.toHaveBeenCalled()

    // 外部内容变化时重置编辑器内容；重置触发的 onChange 被防回环拦截。
    await wrapper.setProps({ css: '.next { color: blue; }' })
    await flushPromises()
    expect(view?.resetContent).toHaveBeenCalledWith('.next { color: blue; }')
    expect(wrapper.emitted('update:css')).toHaveLength(1)
    wrapper.unmount()
  })

  it('转发聚焦、撤销重做与标签/禁用更新，并在卸载时销毁编辑器', async () => {
    const { vm, wrapper } = await mountEditor('正文', '样式 A 的 CSS', false)
    const view = styleCssCodeMirrorMockState.view
    vm.focus()
    expect(view?.focus).toHaveBeenCalledOnce()

    vm.runHistory('undo')
    vm.runHistory('redo')
    expect(view?.runHistory).toHaveBeenNthCalledWith(1, 'undo')
    expect(view?.runHistory).toHaveBeenNthCalledWith(2, 'redo')

    await wrapper.setProps({ label: '样式 B 的 CSS', disabled: true })
    await flushPromises()
    expect(view?.setAriaLabel).toHaveBeenCalledWith('样式 B 的 CSS')
    expect(view?.setDisabled).toHaveBeenCalledWith(true)

    wrapper.unmount()
    expect(view?.destroy).toHaveBeenCalledOnce()
  })
})
