import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'

import NotesTreeInlineTitle from '@/components/notes/NotesTreeInlineTitle.vue'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NotesTreeInlineTitle')
  void allure.layer('unit')
  void allure.severity('normal')
})

function mountTitle(
  props: Partial<{
    initialValue: string
    invalid: boolean
    saving: boolean
  }> = {},
): ReturnType<typeof mount<typeof NotesTreeInlineTitle>> {
  return mount(NotesTreeInlineTitle, {
    attachTo: document.body,
    props: {
      initialValue: '会议纪要',
      label: '重命名笔记：会议纪要',
      placeholder: '无标题笔记',
      requiredMessage: '请输入笔记标题。',
      testId: 'note-title-1',
      ...props,
    },
  })
}

describe('NotesTreeInlineTitle', () => {
  it('进入编辑态时聚焦输入框并带无障碍名称', async () => {
    const wrapper = mountTitle()
    await nextTick()
    const input = wrapper.get('input')
    expect(document.activeElement).toBe(input.element)
    expect(input.attributes('aria-label')).toBe('重命名笔记：会议纪要')
    expect(input.attributes('placeholder')).toBe('无标题笔记')
    expect(input.attributes('aria-invalid')).toBe('false')
    expect(wrapper.find('[data-test="note-title-1-error"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('Enter 与失焦都提交 trim 后的值', async () => {
    const wrapper = mountTitle()
    await nextTick()
    await wrapper.get('input').setValue('  新标题  ')
    await wrapper.get('input').trigger('keydown.enter')
    expect(wrapper.emitted('commit')).toEqual([['新标题']])

    await wrapper.get('input').setValue('失焦标题')
    await wrapper.get('input').trigger('blur')
    expect(wrapper.emitted('commit')).toEqual([['新标题'], ['失焦标题']])
    wrapper.unmount()
  })

  it('空标题不提交、保持编辑态并提示', async () => {
    const wrapper = mountTitle()
    await nextTick()
    await wrapper.get('input').setValue('   ')
    await wrapper.get('input').trigger('keydown.enter')

    expect(wrapper.emitted('commit')).toBeUndefined()
    const input = wrapper.get('input')
    expect(input.attributes('aria-invalid')).toBe('true')
    const error = wrapper.get('[data-test="note-title-1-error"]')
    expect(error.attributes('role')).toBe('alert')
    expect(error.text()).toBe('请输入笔记标题。')
    expect(input.attributes('aria-describedby')).toBe(error.attributes('id'))

    // 重新输入后错误消失，并向上抛出输入事件供父组件清掉强制错误。
    await input.setValue('恢复标题')
    expect(wrapper.find('[data-test="note-title-1-error"]').exists()).toBe(false)
    expect(wrapper.emitted('input')).toEqual([['   '], ['恢复标题']])
    await input.trigger('keydown.enter')
    expect(wrapper.emitted('commit')).toEqual([['恢复标题']])
    wrapper.unmount()
  })

  it('Esc 取消、✕ 取消，✓ 等价 Enter', async () => {
    const wrapper = mountTitle()
    await nextTick()
    await wrapper.get('input').setValue('改动')
    await wrapper.get('input').trigger('keydown.esc')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('commit')).toBeUndefined()

    await wrapper.get(`[data-test="note-title-1-cancel"]`).trigger('mousedown')
    await wrapper.get(`[data-test="note-title-1-cancel"]`).trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(2)

    await wrapper.get(`[data-test="note-title-1-confirm"]`).trigger('mousedown')
    await wrapper.get('[data-test="note-title-1-confirm"]').trigger('click')
    expect(wrapper.emitted('commit')).toEqual([['改动']])
    wrapper.unmount()
  })

  it('保存中禁用输入与确认按钮，并显示进度环', async () => {
    const wrapper = mountTitle({ saving: true })
    await nextTick()
    expect(wrapper.get('input').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="note-title-1-confirm"]').exists()).toBe(false)
    expect(wrapper.find('.v-progress-circular').exists()).toBe(true)
    expect(wrapper.get('[data-test="note-title-1-cancel"]').attributes('disabled')).toBeDefined()

    await wrapper.get('input').setValue('保存中改动')
    await wrapper.get('input').trigger('keydown.enter')
    await wrapper.get('input').trigger('keydown.esc')
    await wrapper.get('[data-test="note-title-1-cancel"]').trigger('click')
    expect(wrapper.emitted('commit')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()
    wrapper.unmount()
  })

  it('父组件强制错误时直接提示，保存失败后可重新聚焦', async () => {
    const wrapper = mountTitle({ invalid: true })
    await flushPromises()
    expect(wrapper.get('[data-test="note-title-1-error"]').text()).toBe('请输入笔记标题。')

    await wrapper.setProps({ invalid: false, saving: false })
    await wrapper.get('input').setValue('失败后保留')
    const exposed = wrapper.vm as unknown as { focus: () => void }
    exposed.focus()
    expect(document.activeElement).toBe(wrapper.get('input').element)
    wrapper.unmount()
  })

  it('卸载后不再响应残留的提交与取消事件', async () => {
    const wrapper = mountTitle()
    await nextTick()
    const input = wrapper.get('input').element
    const cancel = wrapper.get('[data-test="note-title-1-cancel"]').element
    wrapper.unmount()

    input.dispatchEvent(new Event('blur'))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    cancel.dispatchEvent(new Event('click'))
    expect(wrapper.emitted('commit')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()
  })
})
