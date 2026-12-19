import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VSwitch } from 'vuetify/components'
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

async function mountToggle(props: Partial<{ disabled: boolean; isPublic: boolean }> = {}): Promise<{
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

  it('禁用态不接受切换，失败时回滚提示且恢复可操作', async () => {
    const disabled = await mountToggle({ disabled: true })
    expect(disabled.wrapper.findComponent(VSwitch).props('disabled')).toBe(true)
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
})
