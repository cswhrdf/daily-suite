import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'

import StylePreviewPanel from '@/components/notes/StylePreviewPanel.vue'

const NotePreviewStub = defineComponent({
  name: 'NotePreview',
  props: {
    content: { type: String, default: '' },
    pluginKeys: { type: Array as () => readonly string[], default: () => [] },
    resolvedStyleCssList: { type: Array as () => readonly string[], default: () => [] },
  },
  template: '<div data-test="note-preview-stub" />',
})

function mountPanel(css = ''): ReturnType<typeof mount> {
  return mount(StylePreviewPanel, {
    attachTo: document.body,
    global: { stubs: { NotePreview: NotePreviewStub } },
    props: { css },
  })
}

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/StylePreviewPanel')
  void allure.layer('unit')
  void allure.severity('normal')
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('StylePreviewPanel', () => {
  it('渲染标题与示例徽标，空 CSS 展示无样式基准与示例宿主属性', () => {
    const wrapper = mountPanel('')
    expect(wrapper.get('[data-test="style-preview"]').attributes('aria-label')).toBe('样式实时预览')
    expect(wrapper.text()).toContain('实时预览')
    expect(wrapper.get('[data-test="style-preview-sample-badge"]').text()).toContain('示例文档')

    const status = wrapper.get('[data-test="style-preview-status"]')
    expect(status.text()).toContain('当前 CSS 为空，以下为无样式基准。')
    expect(status.attributes('role')).toBe('status')
    expect(wrapper.find('.mdi-alert-circle-outline').exists()).toBe(false)

    const preview = wrapper.findComponent(NotePreviewStub)
    expect(preview.props('pluginKeys')).toEqual(['html_style'])
    expect(preview.props('resolvedStyleCssList')).toEqual([''])
    expect(preview.props('content')).toContain('# 一级标题 H1')
    expect(preview.props('content')).toContain('| 表头一 | 表头二 |')
    expect(preview.props('content')).toContain('<section class="note-info">')
    expect(preview.props('content')).toContain('class="note-highlight"')
    wrapper.unmount()
  })

  it('编辑去抖 300ms 后更新预览样式与正常态文案', async () => {
    const wrapper = mountPanel('')
    await wrapper.setProps({ css: '.note-info { color: red; }' })
    await vi.advanceTimersByTimeAsync(299)
    await nextTick()
    expect(wrapper.findComponent(NotePreviewStub).props('resolvedStyleCssList')).toEqual([''])
    expect(wrapper.get('[data-test="style-preview-status"]').text()).toContain(
      '当前 CSS 为空，以下为无样式基准。',
    )

    await vi.advanceTimersByTimeAsync(1)
    await nextTick()
    expect(wrapper.findComponent(NotePreviewStub).props('resolvedStyleCssList')).toEqual([
      '.note-info { color: red; }',
    ])
    expect(wrapper.get('[data-test="style-preview-status"]').text()).toContain('以下为内置示例文档')
    wrapper.unmount()
  })

  it('净化后为空时给出警告状态并保留原始草稿交由预览净化', async () => {
    const wrapper = mountPanel('')
    await wrapper.setProps({ css: '@import "x.css";' })
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()
    const status = wrapper.get('[data-test="style-preview-status"]')
    expect(status.text()).toContain('当前 CSS 未通过净化或语法有误，预览未应用任何样式。')
    expect(status.classes()).toContain('style-preview-status-warning')
    expect(wrapper.find('.mdi-alert-circle-outline').exists()).toBe(true)
    expect(wrapper.findComponent(NotePreviewStub).props('resolvedStyleCssList')).toEqual([
      '@import "x.css";',
    ])
    wrapper.unmount()
  })

  it('连续输入重新计时并在卸载时清理未触发的定时器', async () => {
    const wrapper = mountPanel('')
    await wrapper.setProps({ css: '.a { color: red; }' })
    await vi.advanceTimersByTimeAsync(100)
    await wrapper.setProps({ css: '.b { color: blue; }' })
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()
    expect(wrapper.findComponent(NotePreviewStub).props('resolvedStyleCssList')).toEqual([
      '.b { color: blue; }',
    ])

    await wrapper.setProps({ css: '.c { color: green; }' })
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(300)
    expect(vi.getTimerCount()).toBe(0)
  })
})
