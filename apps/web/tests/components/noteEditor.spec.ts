import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import NoteSourceEditor from '@/components/notes/NoteSourceEditor.vue'
import type { ToolbarCommand } from '@/components/notes/editorToolbar'
import {
  createInsertEdit,
  type MarkdownEdit,
  type MarkdownSelection,
} from '@/components/notes/markdownCommands'

import { noteCodeMirrorMockState, resetNoteCodeMirrorMock } from '../fixtures/noteCodeMirrorMock'

vi.mock('@/components/notes/noteCodeMirror', async () => {
  const mocks = await import('../fixtures/noteCodeMirrorMock')
  return { createNoteCodeMirror: mocks.createMockNoteCodeMirror }
})

interface EditorVm {
  applyEdit: (edit: MarkdownEdit) => void
  focus: () => void
  getMarkdown: () => string
  getSelection: () => MarkdownSelection
  isReady: boolean
  runCommand: (command: ToolbarCommand) => void
  scrollToLine: (line: number) => void
  setContent: (markdown: string) => void
}

async function mountEditor(
  content = '# 标题\n\n**加粗** 与 *斜体*。',
  disabled = false,
): Promise<{ vm: EditorVm; wrapper: ReturnType<typeof mount> }> {
  const wrapper = mount(NoteSourceEditor, {
    props: { content, disabled },
    attachTo: document.body,
  })
  await flushPromises()
  return { vm: wrapper.vm as unknown as EditorVm, wrapper }
}

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NoteSourceEditor')
  void allure.layer('unit')
  void allure.severity('normal')
  resetNoteCodeMirrorMock()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('NoteSourceEditor', () => {
  it('直接同步 Markdown 源文本，外部写入与相同内容更新不会回环', async () => {
    const { vm, wrapper } = await mountEditor()
    const options = noteCodeMirrorMockState.options
    const view = noteCodeMirrorMockState.view
    expect(vm.isReady).toBe(true)
    expect(vm.getMarkdown()).toBe('# 标题\n\n**加粗** 与 *斜体*。')
    expect(options?.content).toBe(vm.getMarkdown())
    expect(options?.ariaLabel).toBe('Markdown 正文编辑区')

    options?.onChange('用户输入')
    expect(wrapper.emitted('update:content')).toEqual([['用户输入']])

    vm.setContent('用户输入')
    vm.setContent('# 程序写入')
    expect(vm.getMarkdown()).toBe('# 程序写入')
    expect(wrapper.emitted('update:content')).toHaveLength(1)

    await wrapper.setProps({ content: '## 外部标题\n\n外部正文' })
    await flushPromises()
    expect(view?.setContent).toHaveBeenCalledWith('## 外部标题\n\n外部正文')
    expect(vm.getMarkdown()).toBe('## 外部标题\n\n外部正文')
    expect(wrapper.emitted('update:content')).toHaveLength(1)

    // 外部传入内容与当前编辑器内容一致时不再重复写入，避免光标跳动。
    const currentView = noteCodeMirrorMockState.view
    if (currentView === null) {
      throw new Error('缺少模拟视图')
    }
    const setContentSpy = vi.spyOn(currentView, 'setContent')
    vm.setContent('## 编辑器内写入')
    setContentSpy.mockClear()
    await wrapper.setProps({ content: '## 编辑器内写入' })
    await flushPromises()
    expect(setContentSpy).not.toHaveBeenCalled()

    vm.focus()
    expect(view?.focus).toHaveBeenCalledOnce()
    vm.scrollToLine(5)
    expect(view?.scrollToLine).toHaveBeenCalledWith(5)
    wrapper.unmount()
    expect(view?.destroy).toHaveBeenCalledOnce()
  })

  it('把笔记标题候选与标题正文通过 getter 传给补全源，缺省时为空', async () => {
    const { wrapper } = await mountEditor()
    expect(noteCodeMirrorMockState.options?.getNoteTitles?.()).toEqual([])
    expect(noteCodeMirrorMockState.options?.getNoteContent?.('甲')).toBeUndefined()
    const noteContents = new Map([['项目决策记录', '# 小节']])
    await wrapper.setProps({ noteContents, noteTitles: ['项目决策记录', '会议清单'] })
    expect(noteCodeMirrorMockState.options?.getNoteTitles?.()).toEqual(['项目决策记录', '会议清单'])
    expect(noteCodeMirrorMockState.options?.getNoteContent?.('项目决策记录')).toBe('# 小节')
    expect(noteCodeMirrorMockState.options?.getNoteContent?.('会议清单')).toBeUndefined()
    wrapper.unmount()
  })

  it('格式命令使用当前选区，历史命令交给 CodeMirror history', async () => {
    const { vm, wrapper } = await mountEditor('正文')
    const view = noteCodeMirrorMockState.view
    noteCodeMirrorMockState.selection = { from: 0, to: 2 }

    vm.runCommand('bold')
    expect(view?.applyEdit).toHaveBeenCalledWith({
      from: 0,
      to: 2,
      insert: '**正文**',
      selection: { anchor: 2, head: 4 },
    })
    expect(vm.getMarkdown()).toBe('**正文**')
    expect(wrapper.emitted('update:content')).toEqual([['**正文**']])

    vm.runCommand('undo')
    vm.runCommand('redo')
    expect(view?.runHistory).toHaveBeenNthCalledWith(1, 'undo')
    expect(view?.runHistory).toHaveBeenNthCalledWith(2, 'redo')
    expect(view?.focus).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('格式命令返回空操作时不触发编辑', async () => {
    const { vm, wrapper } = await mountEditor('```\n正文')
    const view = noteCodeMirrorMockState.view
    noteCodeMirrorMockState.selection = { from: 0, to: 3 }

    vm.runCommand('codeBlock')
    expect(view?.focus).toHaveBeenCalledOnce()
    expect(view?.applyEdit).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('暴露选区读取与通用编辑入口，插入链接替换选区并更新内容', async () => {
    const { vm, wrapper } = await mountEditor('前文后文')
    noteCodeMirrorMockState.selection = { from: 1, to: 2 }
    expect(vm.getSelection()).toEqual({ from: 1, to: 2 })

    vm.applyEdit(createInsertEdit({ from: 1, to: 2 }, '[[标题]]'))
    expect(noteCodeMirrorMockState.view?.applyEdit).toHaveBeenCalledWith({
      from: 1,
      to: 2,
      insert: '[[标题]]',
      selection: { anchor: 7, head: 7 },
    })
    expect(wrapper.emitted('update:content')?.at(-1)).toEqual(['前[[标题]]后文'])
    wrapper.unmount()
  })

  it('卡片底部状态条显示语言、行列与保存快捷键，并随光标上报更新', async () => {
    const { wrapper } = await mountEditor()
    const status = wrapper.get('[data-test="note-editor-status"]')
    expect(status.text()).toContain('Markdown')
    expect(status.text()).toContain('Ctrl + S')
    expect(wrapper.get('[data-test="note-editor-position"]').text()).toBe('1:1')

    noteCodeMirrorMockState.options?.onCursor?.(3, 7)
    await nextTick()
    expect(wrapper.get('[data-test="note-editor-position"]').text()).toBe('3:7')
    await wrapper.setProps({ meta: '3 行 · 12 字' })
    expect(wrapper.get('[data-test="note-editor-status-meta"]').text()).toBe('3 行 · 12 字')
    wrapper.unmount()
  })

  it('保存回调支持 Ctrl／Cmd+S 适配层，禁用后快捷键与工具均不执行', async () => {
    const { vm, wrapper } = await mountEditor()
    const options = noteCodeMirrorMockState.options
    const view = noteCodeMirrorMockState.view
    options?.onSave()
    options?.onSave()
    expect(wrapper.emitted('save')).toEqual([[], []])

    await wrapper.setProps({ disabled: true })
    await flushPromises()
    expect(view?.setDisabled).toHaveBeenCalledWith(true)
    expect(vm.isReady).toBe(false)
    options?.onSave()
    expect(wrapper.emitted('save')).toHaveLength(2)
    const before = vm.getMarkdown()
    vm.runCommand('bold')
    vm.runCommand('undo')
    expect(vm.getMarkdown()).toBe(before)
    expect(view?.applyEdit).not.toHaveBeenCalled()
    expect(view?.runHistory).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
