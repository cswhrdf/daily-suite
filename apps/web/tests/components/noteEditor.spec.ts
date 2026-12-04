import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import NoteEditor from '@/components/notes/NoteEditor.vue'
beforeEach(() => {
  void allure.epic('便签')
  void allure.feature('components/NoteEditor')
  void allure.layer('unit')
  void allure.severity('normal')
})

interface EditorVm {
  focus: () => void
  getMarkdown: () => string
  runCommand: (
    command:
      | 'bold'
      | 'italic'
      | 'heading'
      | 'bulletList'
      | 'orderedList'
      | 'blockquote'
      | 'codeBlock'
      | 'undo'
      | 'redo',
  ) => void
  setContent: (markdown: string) => void
}

async function mountEditor(
  content = '# 标题\n\n**加粗** 与 *斜体*。',
): Promise<{ vm: EditorVm; wrapper: ReturnType<typeof mount> }> {
  const wrapper = mount(NoteEditor, {
    props: { content },
    attachTo: document.body,
  })
  await flushPromises()
  return { vm: wrapper.vm as unknown as EditorVm, wrapper }
}

async function clickCommand(wrapper: ReturnType<typeof mount>, label: string): Promise<void> {
  const button = wrapper.findAll('button').find((item) => item.attributes('aria-label') === label)
  if (button === undefined) {
    throw new Error(`找不到编辑器命令：${label}`)
  }
  await button.trigger('click')
  await flushPromises()
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('NoteEditor', () => {
  it('以 Markdown 初始化、序列化并稳定往返，外部更新不形成输入回环', async () => {
    const { vm, wrapper } = await mountEditor(
      '# 标题\n\n**加粗**\n\n- 第一项\n- 第二项\n\n> 引用\n\n```\nconst value = 1\n```',
    )
    const initial = vm.getMarkdown()
    expect(initial).toContain('# 标题')
    expect(initial).toContain('**加粗**')
    expect(initial).toContain('- 第一项')
    expect(initial).toContain('> 引用')
    expect(initial).toContain('const value = 1')

    vm.setContent(initial)
    expect(vm.getMarkdown()).toBe(initial)
    expect(wrapper.emitted('update:content')).toBeUndefined()

    await wrapper.setProps({ content: '## 外部标题\n\n外部正文' })
    await flushPromises()
    expect(vm.getMarkdown()).toBe('## 外部标题\n\n外部正文')
    expect(wrapper.emitted('update:content')).toBeUndefined()

    await wrapper.setProps({ content: '## 外部标题\n\n外部正文' })
    await nextTick()
    expect(vm.getMarkdown()).toBe('## 外部标题\n\n外部正文')
    vm.focus()
    wrapper.unmount()
  })

  it('基础工具栏命令进入真实文档，编辑事件输出 Markdown', async () => {
    const { vm, wrapper } = await mountEditor('正文')
    for (const label of [
      '加粗',
      '斜体',
      '二级标题',
      '无序列表',
      '有序列表',
      '引用',
      '代码块',
      '撤销',
      '重做',
    ]) {
      await clickCommand(wrapper, label)
    }
    expect(vm.getMarkdown()).toContain('正文')
    expect(wrapper.emitted('update:content')).not.toBeUndefined()
    wrapper.unmount()
  })

  it('Ctrl／Cmd+S 只发出保存事件，禁用后工具与快捷键均不执行', async () => {
    const { vm, wrapper } = await mountEditor()
    const content = wrapper.get('[data-test="note-markdown-editor"]')
    await content.trigger('keydown', { key: 'a' })
    await content.trigger('keydown', { key: 's', ctrlKey: true })
    await content.trigger('keydown', { key: 's', metaKey: true })
    expect(wrapper.emitted('save')).toEqual([[], []])

    await wrapper.setProps({ disabled: true })
    await flushPromises()
    expect(wrapper.find('[contenteditable="true"]').exists()).toBe(false)
    await clickCommand(wrapper, '加粗')
    await content.trigger('keydown', { key: 's', ctrlKey: true })
    expect(wrapper.emitted('save')).toHaveLength(2)
    const before = vm.getMarkdown()
    vm.runCommand('bold')
    expect(vm.getMarkdown()).toBe(before)
    wrapper.unmount()
  })
})
