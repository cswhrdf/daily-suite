import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VTextField } from 'vuetify/components'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { SharedNote, SharedNotePage } from '@/api/notes'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import SharedNotesView from '@/views/SharedNotesView.vue'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('views/SharedNotesView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  listShared: mocks.listShared,
  listSharedNext: mocks.listSharedNext,
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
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

const sharedFirst: SharedNote = {
  id: 11,
  title: '项目共享',
  content_text: '共享摘要',
  author: { id: 2, username: 'bob' },
  updated_at: '2026-12-01T08:00:00Z',
  is_public: true,
}

const sharedMine: SharedNote = {
  id: 12,
  title: '我的共享',
  content_text: '',
  author: { id: 1, username: 'alice' },
  updated_at: '2026-12-02T08:00:00Z',
  is_public: true,
}

function pageOf(results: SharedNote[], next: string | null = null): SharedNotePage {
  return { count: results.length, next, previous: null, results }
}

async function makeRouter(path = '/notes/shared'): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes', component: { template: '<div />' } },
      { path: '/notes/shared', name: 'notes-shared', component: { template: '<div />' } },
      {
        path: '/notes/shared/:id',
        name: 'notes-shared-detail',
        component: { template: '<div />' },
      },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

interface Mounted {
  wrapper: VueWrapper
  router: Router
}

async function mountView(path?: string): Promise<Mounted> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.me = { id: 1, username: 'alice' }
  const router = await makeRouter(path)
  const wrapper = mount(SharedNotesView, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  await flushPromises()
  return { wrapper, router }
}

function field(wrapper: VueWrapper, testId: string): VueWrapper<VTextField> {
  const component = wrapper
    .findAllComponents(VTextField)
    .find((item) => item.attributes('data-test') === testId)
  if (component === undefined) {
    throw new Error(`找不到输入框：${testId}`)
  }
  return component
}

async function setField(wrapper: VueWrapper, testId: string, value: string): Promise<void> {
  await field(wrapper, testId).find('input').setValue(value)
}

async function waitDebounce(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 320))
  await flushPromises()
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SharedNotesView', () => {
  it('首次加载显示进度，加载后渲染卡片、我的徽标与全部加载提示', async () => {
    const firstLoad = deferred<SharedNotePage>()
    mocks.listShared.mockReturnValueOnce(firstLoad.promise)
    const { wrapper } = await mountView()
    expect(wrapper.find('.v-progress-circular').exists()).toBe(true)
    expect(wrapper.find('[data-test="shared-note-11"]').exists()).toBe(false)

    firstLoad.resolve(pageOf([sharedFirst, sharedMine]))
    await flushPromises()
    expect(mocks.listShared).toHaveBeenCalledWith({ search: '', author: '', title: '' })
    expect(wrapper.get('[data-test="shared-notes-count"]').text()).toContain('2')
    expect(wrapper.get('[data-test="shared-note-11"]').text()).toContain('项目共享')
    expect(wrapper.get('[data-test="shared-note-11"]').text()).toContain('共享摘要')
    expect(wrapper.get('[data-test="shared-note-11"]').text()).toContain('bob')
    expect(wrapper.get('[data-test="shared-note-11"]').text()).not.toContain('我的')
    expect(wrapper.get('[data-test="shared-note-12"]').text()).toContain('我的')
    expect(wrapper.get('[data-test="shared-note-12"]').text()).toContain('（无正文）')
    expect(wrapper.find('[data-test="shared-all-loaded"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="shared-load-more"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('从路由 query 预填作者、标题与关键字筛选', async () => {
    mocks.listShared.mockResolvedValue(pageOf([sharedFirst]))
    const { wrapper } = await mountView(
      '/notes/shared?author=bob&title=%E9%A1%B9%E7%9B%AE&search=%E5%85%B3%E9%94%AE',
    )
    expect(mocks.listShared).toHaveBeenCalledWith({
      search: '关键',
      author: 'bob',
      title: '项目',
    })
    expect(field(wrapper, 'shared-filter-search').props('modelValue')).toBe('关键')
    expect(field(wrapper, 'shared-filter-author').props('modelValue')).toBe('bob')
    expect(field(wrapper, 'shared-filter-title').props('modelValue')).toBe('项目')
    wrapper.unmount()
  })

  it('筛选防抖调用接口、支持清除筛选与空态操作', async () => {
    mocks.listShared.mockResolvedValue(pageOf([]))
    const { wrapper } = await mountView()
    expect(wrapper.get('[data-test="shared-empty-state"]').text()).toContain('还没有共享笔记')
    await wrapper.get('.app-empty-state button').trigger('click')
    await flushPromises()
    expect(mocks.listShared).toHaveBeenCalledTimes(2)

    await setField(wrapper, 'shared-filter-search', '关键词')
    await setField(wrapper, 'shared-filter-author', 'bob')
    await waitDebounce()
    expect(mocks.listShared).toHaveBeenLastCalledWith({
      search: '关键词',
      author: 'bob',
      title: '',
    })
    expect(wrapper.get('[data-test="shared-empty-state"]').text()).toContain('没有匹配的共享笔记')
    expect(wrapper.find('[data-test="shared-filter-clear"]').exists()).toBe(true)

    await wrapper.get('.app-empty-state button').trigger('click')
    await waitDebounce()
    expect(mocks.listShared).toHaveBeenLastCalledWith({ search: '', author: '', title: '' })
    expect(wrapper.get('[data-test="shared-empty-state"]').text()).toContain('还没有共享笔记')

    await setField(wrapper, 'shared-filter-title', '标题')
    await waitDebounce()
    expect(wrapper.find('[data-test="shared-filter-clear"]').exists()).toBe(true)
    await wrapper.get('[data-test="shared-filter-clear"]').trigger('click')
    await waitDebounce()
    expect(wrapper.find('[data-test="shared-filter-clear"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('刷新已有内容时显示进度条与内联错误，重试后可恢复', async () => {
    mocks.listShared.mockResolvedValueOnce(pageOf([sharedFirst]))
    const { wrapper } = await mountView()
    expect(wrapper.find('[data-test="shared-note-11"]').exists()).toBe(true)

    const refreshing = deferred<SharedNotePage>()
    mocks.listShared.mockReturnValueOnce(refreshing.promise)
    await wrapper.get('[data-test="shared-notes-refresh"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.v-progress-linear').exists()).toBe(true)
    refreshing.reject(apiError('刷新失败'))
    await flushPromises()
    expect(wrapper.get('[data-test="shared-inline-error"]').text()).toContain('刷新失败')
    expect(wrapper.find('[data-test="shared-note-11"]').exists()).toBe(true)

    mocks.listShared.mockResolvedValueOnce(pageOf([sharedFirst, sharedMine]))
    await wrapper.get('[data-test="shared-inline-error"] .v-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="shared-inline-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="shared-note-12"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('加载更多追加下一页并在失败时提示回滚', async () => {
    mocks.listShared.mockResolvedValueOnce(pageOf([sharedFirst], '/notes/shared/?page=2'))
    const { wrapper } = await mountView()
    const more = deferred<SharedNotePage>()
    mocks.listSharedNext.mockReturnValueOnce(more.promise)
    await wrapper.get('[data-test="shared-load-more"]').trigger('click')
    await flushPromises()
    expect(mocks.listSharedNext).toHaveBeenCalledWith('/notes/shared/?page=2')
    more.resolve(pageOf([sharedMine]))
    await flushPromises()
    expect(wrapper.find('[data-test="shared-note-12"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="shared-all-loaded"]').exists()).toBe(true)

    mocks.listShared.mockResolvedValueOnce(pageOf([sharedFirst], '/notes/shared/?page=3'))
    await wrapper.get('[data-test="shared-notes-refresh"]').trigger('click')
    await flushPromises()
    mocks.listSharedNext.mockRejectedValueOnce(apiError('加载更多失败'))
    await wrapper.get('[data-test="shared-load-more"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('加载更多失败')
    expect(wrapper.find('[data-test="shared-load-more"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('顶部提供返回我的笔记入口', async () => {
    mocks.listShared.mockResolvedValueOnce(pageOf([sharedFirst]))
    const { wrapper, router } = await mountView()
    await wrapper.get('[data-test="shared-back-mine"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })
    wrapper.unmount()
  })

  it('首次加载失败展示整页错误并可重试', async () => {
    mocks.listShared.mockRejectedValueOnce(apiError('列表失败'))
    const { wrapper } = await mountView()
    expect(wrapper.get('[data-test="shared-error-state"]').text()).toContain('列表失败')

    mocks.listShared.mockResolvedValueOnce(pageOf([sharedFirst]))
    await wrapper.get('[data-test="shared-error-state"] .v-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="shared-note-11"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
