import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import NoteEditor from '@/components/notes/NoteEditor.vue'
beforeEach(() => {
  void allure.epic('便签')
  void allure.feature('components/NoteEditor')
  void allure.layer('unit')
  void allure.severity('normal')
})

vi.mock('@tiptap/vue-3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tiptap/vue-3')>()
  return {
    ...actual,
    EditorContent: { template: '<div data-test="unmounted-editor" />' },
    useEditor: () => ref(undefined),
  }
})

describe('NoteEditor 生命周期边界', () => {
  it('编辑器实例尚未建立时安全退化并禁用工具栏', async () => {
    const wrapper = mount(NoteEditor, { props: { content: '# 初始源文本' } })
    const vm = wrapper.vm as unknown as {
      focus: () => void
      getMarkdown: () => string
      runCommand: (command: 'bold') => void
      setContent: (content: string) => void
    }

    expect(vm.getMarkdown()).toBe('# 初始源文本')
    vm.setContent('# 尚不能写入')
    vm.focus()
    vm.runCommand('bold')
    expect(wrapper.find('[data-test="unmounted-editor"]').exists()).toBe(false)
    expect(
      wrapper.findAll('button').every((button) => button.attributes('disabled') !== undefined),
    ).toBe(true)

    await wrapper.setProps({ content: '# 新源文本', disabled: true })
    await flushPromises()
    expect(vm.getMarkdown()).toBe('# 新源文本')
    wrapper.unmount()
  })
})
