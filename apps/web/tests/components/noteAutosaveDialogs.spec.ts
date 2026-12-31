import { flushPromises, mount } from '@vue/test-utils'
import { VCard, VDialog } from 'vuetify/components'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import NoteConflictDialog from '@/components/notes/NoteConflictDialog.vue'
import NoteDraftRecoveryBanner from '@/components/notes/NoteDraftRecoveryBanner.vue'
import NoteLeaveDialog from '@/components/notes/NoteLeaveDialog.vue'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/noteAutosaveDialogs')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const display = vi.hoisted(() => ({ smAndDown: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

async function clickDocument(testId: string): Promise<void> {
  const element = document.querySelector(`[data-test="${testId}"]`)
  if (!(element instanceof HTMLElement)) {
    throw new Error(`找不到按钮：${testId}`)
  }
  element.click()
  await flushPromises()
}

describe('笔记自动保存对话框与提示条', () => {
  beforeEach(() => {
    display.smAndDown = false
  })

  it('冲突对话框展示说明与错误，保留/加载/稍后处理分别触发事件', async () => {
    const wrapper = mount(NoteConflictDialog, {
      attachTo: document.body,
      props: { errorMessage: '操作失败', modelValue: true },
    })
    await flushPromises()
    expect(wrapper.findComponent(VCard).props('rounded')).toBe('lg')
    expect(wrapper.findComponent(VDialog).props('fullscreen')).toBe(false)
    expect(wrapper.findComponent(VDialog).props('scrollable')).toBe(false)
    wrapper.findComponent(VDialog).vm.$emit('after-enter')
    await flushPromises()
    expect(document.activeElement).toBe(
      document.querySelector('[data-test="note-conflict-dismiss"]'),
    )
    expect(
      document
        .querySelector('.note-conflict-actions')
        ?.classList.contains('note-conflict-actions-stacked'),
    ).toBe(false)
    expect(document.body.textContent).toContain('检测到版本冲突')
    expect(document.body.textContent).toContain('操作失败')

    await clickDocument('note-conflict-dismiss')
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])

    await clickDocument('note-conflict-load-server')
    expect(wrapper.emitted('load-server')).toHaveLength(1)

    await clickDocument('note-conflict-keep-mine')
    expect(wrapper.emitted('keep-mine')).toHaveLength(1)

    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false], [false]])
    wrapper.unmount()
  })

  it('冲突对话框忙碌时禁用操作并按当前动作显示加载态，移动端全屏且无圆角', async () => {
    display.smAndDown = true
    const wrapper = mount(NoteConflictDialog, {
      attachTo: document.body,
      props: { busy: true, modelValue: true, pendingAction: 'keep' },
    })
    await flushPromises()
    expect(wrapper.findComponent(VCard).props('rounded')).toBe('0')
    expect(wrapper.findComponent(VDialog).props('fullscreen')).toBe(true)
    expect(wrapper.findComponent(VDialog).props('scrollable')).toBe(true)
    expect(wrapper.findComponent(VDialog).props('persistent')).toBe(true)
    expect(
      document
        .querySelector('.note-conflict-actions')
        ?.classList.contains('note-conflict-actions-stacked'),
    ).toBe(true)
    expect(
      document.querySelector('[data-test="note-conflict-dismiss"]')?.hasAttribute('disabled'),
    ).toBe(true)
    expect(
      document
        .querySelector('[data-test="note-conflict-keep-mine"]')
        ?.classList.contains('v-btn--loading'),
    ).toBe(true)
    expect(
      document
        .querySelector('[data-test="note-conflict-load-server"]')
        ?.classList.contains('v-btn--loading'),
    ).toBe(false)

    await wrapper.setProps({ pendingAction: 'load' })
    await flushPromises()
    expect(
      document
        .querySelector('[data-test="note-conflict-load-server"]')
        ?.classList.contains('v-btn--loading'),
    ).toBe(true)
    expect(
      document
        .querySelector('[data-test="note-conflict-keep-mine"]')
        ?.classList.contains('v-btn--loading'),
    ).toBe(false)
    wrapper.unmount()

    const mobile = mount(NoteConflictDialog, {
      attachTo: document.body,
      props: { modelValue: true },
    })
    await flushPromises()
    mobile.findComponent(VDialog).vm.$emit('after-enter')
    await flushPromises()
    expect(document.activeElement).toBe(
      document.querySelector('[data-test="note-conflict-keep-mine"]'),
    )
    mobile.unmount()
  })

  it('离开确认对话框支持三按钮、错误提示、默认焦点、忙碌禁用与关闭取消', async () => {
    const wrapper = mount(NoteLeaveDialog, {
      attachTo: document.body,
      props: { errorMessage: '保存失败', modelValue: true },
    })
    await flushPromises()
    expect(wrapper.findComponent(VCard).props('rounded')).toBe('lg')
    expect(wrapper.findComponent(VDialog).props('scrollable')).toBe(false)
    expect(document.body.textContent).toContain('离开前要保存修改吗？')
    expect(document.body.textContent).toContain('保存失败')
    wrapper.findComponent(VDialog).vm.$emit('after-enter')
    await flushPromises()
    expect(document.activeElement).toBe(document.querySelector('[data-test="note-leave-cancel"]'))

    await clickDocument('note-leave-cancel')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    await clickDocument('note-leave-discard')
    expect(wrapper.emitted('discard')).toHaveLength(1)
    await clickDocument('note-leave-save')
    expect(wrapper.emitted('save')).toHaveLength(1)

    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(wrapper.emitted('cancel')).toHaveLength(2)
    wrapper.unmount()

    display.smAndDown = true
    const busy = mount(NoteLeaveDialog, {
      attachTo: document.body,
      props: { busy: true, errorMessage: '保存失败', modelValue: true },
    })
    await flushPromises()
    expect(busy.findComponent(VCard).props('rounded')).toBe('0')
    expect(busy.findComponent(VDialog).props('fullscreen')).toBe(true)
    expect(busy.findComponent(VDialog).props('scrollable')).toBe(true)
    expect(busy.findComponent(VDialog).props('persistent')).toBe(true)
    expect(document.querySelector('[data-test="note-leave-busy"]')?.textContent).toContain(
      '正在保存…',
    )
    expect(document.querySelector('[data-test="note-leave-error"]')).toBeNull()
    expect(
      document
        .querySelector('.editor-leave-actions')
        ?.classList.contains('editor-leave-actions-stacked'),
    ).toBe(true)
    expect(
      document.querySelector('[data-test="note-leave-cancel"]')?.hasAttribute('disabled'),
    ).toBe(true)
    expect(
      document.querySelector('[data-test="note-leave-save"]')?.classList.contains('v-btn--loading'),
    ).toBe(true)
    busy.unmount()
  })

  it('恢复提示条展示保存时间与过期提示，并提供恢复与丢弃动作', async () => {
    const wrapper = mount(NoteDraftRecoveryBanner, {
      attachTo: document.body,
      props: { savedAt: 100, stale: true },
    })
    const banner = wrapper.get('[data-test="note-draft-recovery-banner"]')
    expect(banner.attributes('role')).toBe('status')
    expect(banner.attributes('aria-live')).toBe('polite')
    expect(banner.text()).toContain('检测到上次未保存的正文')
    expect(banner.find('.note-draft-recovery-saved-at').text()).toContain('本地草稿保存于')
    expect(banner.find('.note-draft-recovery-stale').text()).toContain('草稿基于旧版本')
    const restore = wrapper.get('[data-test="note-draft-recovery-restore"]')
    expect(restore.text()).toContain('恢复并查看冲突')
    expect(wrapper.find('[data-test="note-draft-recovery-close"]').exists()).toBe(false)

    await restore.trigger('click')
    await wrapper.get('[data-test="note-draft-recovery-discard"]').trigger('click')
    expect(wrapper.emitted('restore')).toHaveLength(1)
    expect(wrapper.emitted('discard')).toHaveLength(1)
    wrapper.unmount()

    const plain = mount(NoteDraftRecoveryBanner, { attachTo: document.body })
    expect(plain.find('.note-draft-recovery-saved-at').exists()).toBe(false)
    expect(plain.find('.note-draft-recovery-stale').exists()).toBe(false)
    expect(plain.get('[data-test="note-draft-recovery-restore"]').text()).toContain('恢复正文')
    plain.unmount()

    const invalid = mount(NoteDraftRecoveryBanner, {
      attachTo: document.body,
      props: { savedAt: Number.NaN },
    })
    expect(invalid.find('.note-draft-recovery-saved-at').exists()).toBe(false)
    invalid.unmount()
  })
})
