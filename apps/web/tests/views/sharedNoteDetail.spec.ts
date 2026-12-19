import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Note, SharedNoteDetail } from '@/api/notes'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import SharedNoteDetailView from '@/views/SharedNoteDetailView.vue'

import { copyMarkdownNoteFixtures } from '../fixtures/entities'
import { NotePreviewStub } from '../fixtures/notePreviewStub'
import { at } from '../utils/data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('views/SharedNoteDetailView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
  noteId: '11',
}))
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => ({ params: { id: navigation.noteId } }),
    useRouter: () => ({ push: navigation.push }),
  }
})

const mocks = vi.hoisted(() => ({
  getShared: vi.fn(),
  copyShared: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  getShared: mocks.getShared,
  copyShared: mocks.copyShared,
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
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

function apiError(kind: ApiError['kind'], message: string, status: number | null = null): ApiError {
  return new ApiError(kind, 'apiErrors.network', message, status)
}

const sharedDetail: SharedNoteDetail = {
  id: 11,
  title: '共享详情',
  content_text: '摘要',
  author: { id: 2, username: 'bob' },
  updated_at: '2026-12-01T08:00:00Z',
  is_public: true,
  content_md: '# 正文\n\n[[其他]]',
  resolved_plugins: { mermaid: false, math_katex: true, html_style: true },
}

interface Mounted {
  wrapper: VueWrapper
}

async function mountView(meId = 1): Promise<Mounted> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.me = { id: meId, username: meId === 1 ? 'alice' : 'bob' }
  const wrapper = mount(SharedNoteDetailView, {
    attachTo: document.body,
    global: {
      plugins: [pinia],
      stubs: { NotePreview: NotePreviewStub },
    },
  })
  await flushPromises()
  return { wrapper }
}

beforeEach(() => {
  display.smAndDown = false
  navigation.noteId = '11'
  navigation.push.mockReset()
  Object.values(mocks).forEach((mock) => mock.mockReset())
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SharedNoteDetailView', () => {
  it('加载后展示只读详情、按作者插件解析预览，并完成返回与复制动作', async () => {
    const loading = deferred<SharedNoteDetail>()
    mocks.getShared.mockReturnValueOnce(loading.promise)
    const { wrapper } = await mountView()
    expect(wrapper.find('.v-progress-circular').exists()).toBe(true)

    loading.resolve(sharedDetail)
    await flushPromises()
    expect(mocks.getShared).toHaveBeenCalledWith(11)
    expect(wrapper.get('[data-test="shared-detail-title"]').text()).toBe('共享详情')
    expect(wrapper.get('[data-test="shared-detail-readonly"]').text()).toContain('只读')
    expect(wrapper.get('[data-test="shared-detail-author"]').text()).toContain('bob')
    expect(wrapper.find('[data-test="shared-detail-open-mine"]').exists()).toBe(false)
    expect(wrapper.get('.shared-note-panel').classes()).toContain('rounded-lg')
    const preview = wrapper.findComponent(NotePreviewStub)
    expect(preview.props('pluginKeys')).toEqual(['html_style', 'math_katex'])
    expect((preview.props('noteIndex') as Map<string, readonly number[]>).size).toBe(0)

    await wrapper.get('[data-test="shared-detail-back"]').trigger('click')
    expect(navigation.push).toHaveBeenCalledWith({ name: 'notes-shared' })

    const copyRequest = deferred<Note>()
    mocks.copyShared.mockReturnValueOnce(copyRequest.promise)
    await wrapper.get('[data-test="shared-detail-copy"]').trigger('click')
    expect(mocks.copyShared).toHaveBeenCalledWith(11)
    const copied: Note = { ...at(copyMarkdownNoteFixtures(), 0), id: 99, title: '共享详情 副本' }
    copyRequest.resolve(copied)
    await flushPromises()
    const snackbar = useSnackbarState()
    expect(snackbar.state.message).toContain('共享详情 副本')
    expect(snackbar.state.actionLabel).toBe('打开')
    snackbar.runAction()
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith({ path: '/notes', query: { note: '99' } })

    mocks.copyShared.mockRejectedValueOnce(apiError('network', '复制失败'))
    await wrapper.get('[data-test="shared-detail-copy"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('复制失败')
    wrapper.unmount()
  })

  it('本人笔记显示打开入口、使用自己的标题索引并支持移动端圆角', async () => {
    display.smAndDown = true
    const ownDetail: SharedNoteDetail = {
      ...sharedDetail,
      author: { id: 1, username: 'alice' },
    }
    mocks.getShared.mockResolvedValueOnce(ownDetail)
    const { wrapper } = await mountView(1)
    await flushPromises()
    expect(wrapper.get('.shared-note-panel').classes()).toContain('rounded-0')
    expect(wrapper.find('[data-test="shared-detail-open-mine"]').exists()).toBe(true)

    await wrapper.get('[data-test="shared-detail-open-mine"]').trigger('click')
    expect(navigation.push).toHaveBeenCalledWith({ path: '/notes', query: { note: '11' } })

    const preview = wrapper.findComponent(NotePreviewStub)
    preview.vm.$emit('open-note', 5)
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith({ path: '/notes', query: { note: '5' } })
    wrapper.unmount()
  })

  it('已不再公开时展示空态并可返回列表', async () => {
    mocks.getShared.mockRejectedValueOnce(apiError('not_found', '不再公开', 404))
    const { wrapper } = await mountView()
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-unavailable"]').text()).toContain('已不再公开')

    await wrapper.get('[data-test="shared-detail-unavailable"] .v-btn').trigger('click')
    expect(navigation.push).toHaveBeenCalledWith({ name: 'notes-shared' })
    wrapper.unmount()
  })

  it('其他加载失败展示错误态，重试成功后渲染详情', async () => {
    mocks.getShared.mockRejectedValueOnce(apiError('network', '详情失败'))
    const { wrapper } = await mountView()
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-error"]').text()).toContain('详情失败')

    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    await wrapper.get('[data-test="shared-detail-error"] .v-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-title"]').text()).toBe('共享详情')
    wrapper.unmount()
  })
})
