import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { VTextField } from 'vuetify/components'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'

import NoteEditorToc from '@/components/notes/NoteEditorToc.vue'
import type { TocHeading } from '@/utils/noteToc'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NoteEditorToc')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  document.body.innerHTML = ''
})

const headings: TocHeading[] = [
  { key: 'heading-1', level: 1, text: '总览', line: 1, anchor: '总览' },
  { key: 'heading-3', level: 2, text: '小节', line: 3, anchor: '小节' },
  { key: 'heading-5', level: 3, text: '子节', line: 5, anchor: '子节' },
]

function mountToc(
  props: Partial<{
    headings: readonly TocHeading[]
    activeKey: string | null
    dialog: boolean
  }> = {},
): VueWrapper {
  return mount(NoteEditorToc, {
    props: { headings, ...props },
    attachTo: document.body,
  })
}

function pointerDown(target: EventTarget): void {
  target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
}

describe('NoteEditorToc', () => {
  it('按标题层级缩进并标记当前项，点击标题与关闭按钮分别发出事件', async () => {
    const wrapper = mountToc({ activeKey: 'heading-3' })
    const items = wrapper.findAll('[data-test="note-toc-item"]')
    expect(items).toHaveLength(3)
    expect(items[0]?.text()).toBe('总览')
    expect(items[0]?.attributes('aria-current')).toBeUndefined()
    expect(items[0]?.attributes('style')).toContain('padding-inline-start: 12px')
    expect(items[1]?.attributes('aria-current')).toBe('true')
    expect(items[1]?.attributes('style')).toContain('padding-inline-start: 24px')
    expect(items[2]?.attributes('style')).toContain('padding-inline-start: 36px')

    await items[2]?.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[headings[2]]])

    await wrapper.get('[data-test="note-toc-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.get('[data-test="note-toc-item"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toHaveLength(2)
    await wrapper.get('[data-test="note-toc-close"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toHaveLength(3)
    wrapper.unmount()
  })

  it('筛选标题支持大小写忽略与无匹配提示，清空后恢复完整目录', async () => {
    const mixed: TocHeading[] = [
      { key: 'heading-1', level: 1, text: 'Overview', line: 1, anchor: 'Overview' },
      { key: 'heading-2', level: 2, text: '小节', line: 2, anchor: '小节' },
    ]
    const wrapper = mountToc({ headings: mixed })
    const field = wrapper.findComponent(VTextField)
    field.vm.$emit('update:modelValue', 'over')
    await nextTick()
    expect(wrapper.findAll('[data-test="note-toc-item"]').map((item) => item.text())).toEqual([
      'Overview',
    ])

    field.vm.$emit('update:modelValue', '不存在')
    await nextTick()
    expect(wrapper.find('[data-test="note-toc-no-match"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="note-toc-item"]')).toHaveLength(0)

    field.vm.$emit('update:modelValue', '  ')
    await nextTick()
    expect(wrapper.findAll('[data-test="note-toc-item"]')).toHaveLength(2)

    await wrapper.get('#notes-toc-filter').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('无标题时展示空态并保留筛选框', () => {
    const wrapper = mountToc({ headings: [] })
    expect(wrapper.find('[data-test="note-toc-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-toc-empty"]').text()).toContain('还没有标题')
    expect(wrapper.findComponent(VTextField).exists()).toBe(true)
    expect(wrapper.find('[data-test="note-toc-item"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('桌面模式下仅点击面板与触发按钮之外才关闭，非元素目标同样关闭', async () => {
    const wrapper = mountToc()
    const panel = wrapper.get('[data-test="note-toc-panel"]')
    pointerDown(panel.element)
    pointerDown(wrapper.get('[data-test="note-toc-close"]').element)
    const toggle = document.createElement('button')
    toggle.dataset['test'] = 'note-toc-toggle'
    document.body.append(toggle)
    pointerDown(toggle)
    await flushPromises()
    expect(wrapper.emitted('close')).toBeUndefined()

    const outside = document.createElement('div')
    document.body.append(outside)
    pointerDown(outside)
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)

    pointerDown(document)
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(2)
    wrapper.unmount()
  })

  it('对话框模式不挂桌面外部点击监听，聚焦筛选框可用', async () => {
    const wrapper = mountToc({ dialog: true })
    expect(wrapper.get('[data-test="note-toc-panel"]').classes()).toContain(
      'notes-editor-toc-dialog',
    )
    const outside = document.createElement('div')
    document.body.append(outside)
    pointerDown(outside)
    await flushPromises()
    expect(wrapper.emitted('close')).toBeUndefined()

    const vm = wrapper.vm as unknown as { focusFilter: () => void }
    vm.focusFilter()
    await nextTick()
    expect(document.activeElement?.tagName).toBe('INPUT')
    wrapper.unmount()
  })
})
