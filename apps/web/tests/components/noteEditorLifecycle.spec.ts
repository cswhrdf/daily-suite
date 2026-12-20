import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import NoteSourceEditor from '@/components/notes/NoteSourceEditor.vue'

import { noteCodeMirrorMockState, resetNoteCodeMirrorMock } from '../fixtures/noteCodeMirrorMock'

vi.mock('@/components/notes/noteCodeMirror', async () => {
  const mocks = await import('../fixtures/noteCodeMirrorMock')
  return { createNoteCodeMirror: mocks.createMockNoteCodeMirror }
})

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

describe('NoteSourceEditor 生命周期边界', () => {
  it('初始只读与卸载后的公开方法均安全退化', async () => {
    const wrapper = mount(NoteSourceEditor, {
      props: { content: '# 初始源文本', disabled: true },
    })
    const vm = wrapper.vm as unknown as {
      focus: () => void
      getMarkdown: () => string
      getSelection: () => { from: number; to: number }
      isReady: boolean
      runCommand: (command: 'bold') => void
      setContent: (content: string) => void
    }
    const view = noteCodeMirrorMockState.view

    expect(noteCodeMirrorMockState.options?.disabled).toBe(true)
    expect(vm.getMarkdown()).toBe('# 初始源文本')
    expect(vm.isReady).toBe(false)
    vm.runCommand('bold')
    expect(view?.applyEdit).not.toHaveBeenCalled()

    await wrapper.setProps({ content: '# 新源文本' })
    await flushPromises()
    expect(vm.getMarkdown()).toBe('# 新源文本')
    wrapper.unmount()
    expect(view?.destroy).toHaveBeenCalledOnce()
    vm.focus()
    vm.runCommand('bold')
    vm.setContent('# 已卸载')
    expect(view?.applyEdit).not.toHaveBeenCalled()
    expect(vm.getMarkdown()).toBe('# 新源文本')
    expect(vm.getSelection()).toEqual({ from: 0, to: 0 })
  })
})
