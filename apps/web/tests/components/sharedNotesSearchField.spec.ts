import { flushPromises, mount } from '@vue/test-utils'
import { VTextField } from 'vuetify/components'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import SharedNotesSearchField from '@/components/notes/SharedNotesSearchField.vue'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/SharedNotesSearchField')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  document.body.innerHTML = ''
})

function mountField(modelValue = ''): ReturnType<typeof mount<typeof SharedNotesSearchField>> {
  return mount(SharedNotesSearchField, {
    attachTo: document.body,
    props: { modelValue },
  })
}

describe('SharedNotesSearchField', () => {
  it('展示占位文案并在输入时向上同步值', async () => {
    const wrapper = mountField()
    const input = wrapper.get('input')
    expect(input.attributes('placeholder')).toContain('@用户名')

    await input.setValue('@alice')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['@alice'])

    wrapper.findComponent(VTextField).vm.$emit('update:modelValue', null)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([''])
    wrapper.unmount()
  })

  it('Esc 清空输入并保持焦点，expose 的 focus 可聚焦输入框', async () => {
    const wrapper = mountField('关键词')
    const input = wrapper.get('input').element

    await wrapper.get('input').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([''])
    expect(document.activeElement).toBe(input)

    ;(wrapper.vm as unknown as { focus: () => void }).focus()
    await flushPromises()
    expect(document.activeElement).toBe(input)
    wrapper.unmount()
  })

  it('帮助按钮打开语法说明菜单', async () => {
    const wrapper = mountField()
    await wrapper.get('[data-test="shared-search-help"]').trigger('click')
    await flushPromises()

    const text = document.body.textContent
    expect(text).toContain('搜索语法')
    expect(text).toContain('按作者精确筛选')
    expect(text).toContain('条件按“且”同时满足')
    wrapper.unmount()
  })
})
