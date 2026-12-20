import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VSwitch, VTooltip } from 'vuetify/components'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Note, NoteDetail } from '@/api/notes'
import NoteShareToggle from '@/components/notes/NoteShareToggle.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'

import { copyMarkdownNoteFixtures, toNoteDetail } from '../fixtures/entities'
import { at } from '../utils/data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NoteShareToggle')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  list: mocks.list,
  update: mocks.update,
  get: vi.fn(),
  create: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
  getShared: vi.fn(),
  getSharedIndex: vi.fn(),
  copyShared: vi.fn(),
}))
vi.mock('@/api/folders', () => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
}))

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function apiError(message: string): ApiError {
  return new ApiError('network', 'apiErrors.network', message, null)
}

async function mountToggle(
  props: Partial<{
    disabled: boolean
    inheritedFolderName: string | null
    inheritedPublic: boolean
    isPublic: boolean
  }> = {},
): Promise<{
  wrapper: ReturnType<typeof mount<typeof NoteShareToggle>>
  note: Note
}> {
  setActivePinia(createPinia())
  const store = useNotesStore()
  mocks.list.mockResolvedValueOnce(copyMarkdownNoteFixtures())
  await store.fetchNotes()
  const note = at(copyMarkdownNoteFixtures(), 0)
  const wrapper = mount(NoteShareToggle, {
    attachTo: document.body,
    props: {
      noteId: note.id,
      noteTitle: note.title,
      isPublic: false,
      ...props,
    },
  })
  await flushPromises()
  return { wrapper, note }
}

beforeEach(() => {
  display.smAndDown = false
  Object.values(mocks).forEach((mock) => mock.mockReset())
  useSnackbarState().dismiss()
})

describe('NoteShareToggle', () => {
  it('私有态不渲染徽标，切换为公开时 PATCH is_public 并显示加载态', async () => {
    const { wrapper, note } = await mountToggle()
    expect(wrapper.find('[data-test="note-share-badge"]').exists()).toBe(false)
    const switchWrapper = wrapper.findComponent(VSwitch)

    const request = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(request.promise)
    switchWrapper.vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(note.id, { is_public: true })
    expect(wrapper.findComponent(VSwitch).props('disabled')).toBe(true)

    request.resolve({ ...toNoteDetail(note), is_public: true })
    await flushPromises()
    expect(wrapper.findComponent(VSwitch).props('disabled')).toBe(false)
    wrapper.unmount()
  })

  it('公开态渲染徽标与标签，重复切换在请求完成前被忽略', async () => {
    const { wrapper, note } = await mountToggle({ isPublic: true })
    expect(wrapper.get('[data-test="note-share-badge"]').text()).toContain('已公开')
    await wrapper.get('[data-test="note-share-badge"]').trigger('click')
    expect(useSnackbarState().state.visible).toBe(false)
    const switchWrapper = wrapper.findComponent(VSwitch)

    const request = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(request.promise)
    switchWrapper.vm.$emit('update:modelValue', false)
    await flushPromises()
    switchWrapper.vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledWith(note.id, { is_public: false })

    request.resolve({ ...toNoteDetail(note), is_public: false })
    await flushPromises()
    wrapper.unmount()
  })

  it('继承公开态显示继承徽标并禁用开关，不触发 PATCH', async () => {
    const { wrapper } = await mountToggle({
      inheritedFolderName: '工作',
      inheritedPublic: true,
      isPublic: true,
    })
    expect(wrapper.get('[data-test="note-share-badge"]').text()).toContain('已公开（继承）')
    expect(wrapper.get('[data-test="note-share-toggle"]').attributes('tabindex')).toBe('0')
    const switchWrapper = wrapper.findComponent(VSwitch)
    expect(switchWrapper.props('disabled')).toBe(true)
    expect(switchWrapper.props('modelValue')).toBe(true)
    expect(wrapper.findComponent(VTooltip).props('text')).toContain(
      '由文件夹“工作”公开。如需取消，请在笔记列表右键该文件夹并选择“设为仅自己”。',
    )
    switchWrapper.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(mocks.update).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('移动端继承态只保留可点击徽标，点击或键盘激活弹出继承说明', async () => {
    display.smAndDown = true
    const { wrapper } = await mountToggle({
      inheritedFolderName: null,
      inheritedPublic: true,
      isPublic: true,
    })
    expect(wrapper.findComponent(VSwitch).exists()).toBe(false)
    expect(wrapper.findComponent(VTooltip).props('text')).toBe(
      '由所在文件夹公开。如需取消，请在文件夹上取消公开。',
    )
    const chip = wrapper.get('[data-test="note-share-badge"]')
    expect(chip.attributes('role')).toBe('button')
    expect(chip.attributes('tabindex')).toBe('0')
    await chip.trigger('click')
    expect(useSnackbarState().state.message).toBe(
      '由所在文件夹公开。如需取消，请在文件夹上取消公开。',
    )
    await chip.trigger('keydown', { key: 'Enter' })
    await chip.trigger('keydown', { key: ' ' })
    expect(useSnackbarState().state.visible).toBe(true)
    wrapper.unmount()
  })

  it('禁用态不接受切换，失败时回滚提示且恢复可操作', async () => {
    const disabled = await mountToggle({ disabled: true })
    expect(disabled.wrapper.findComponent(VSwitch).props('disabled')).toBe(true)
    disabled.wrapper.findComponent(VSwitch).vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(mocks.update).not.toHaveBeenCalled()
    disabled.wrapper.unmount()

    const { wrapper } = await mountToggle()
    mocks.update.mockRejectedValueOnce(apiError('切换失败'))
    const switchWrapper = wrapper.findComponent(VSwitch)
    switchWrapper.vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(useSnackbarState().state.visible).toBe(true)
    expect(useSnackbarState().state.message).toContain('切换失败')
    expect(wrapper.findComponent(VSwitch).props('disabled')).toBe(false)
    wrapper.unmount()
  })

  it('继承公开但文件夹名称为空字符串时回退通用继承提示', async () => {
    const { wrapper } = await mountToggle({
      inheritedFolderName: '',
      inheritedPublic: true,
      isPublic: true,
    })
    expect(wrapper.findComponent(VTooltip).props('text')).toBe(
      '由所在文件夹公开。如需取消，请在文件夹上取消公开。',
    )
    expect(wrapper.findComponent(VSwitch).props('modelValue')).toBe(true)
    wrapper.unmount()
  })
})
