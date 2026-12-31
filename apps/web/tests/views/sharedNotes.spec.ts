import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type {
  SharedAuthorNotePage,
  SharedAuthorSummary,
  SharedFolderNodePage,
  SharedNotePage,
} from '@/api/notes'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import { sharedNodeKey, useSharedNotesStore } from '@/stores/sharedNotes'
import SharedNotesView from '@/views/SharedNotesView.vue'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('views/SharedNotesView')
  void allure.layer('unit')
  void allure.severity('critical')
})

const display = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

const mocks = vi.hoisted(() => ({
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
  listSharedAuthors: vi.fn(),
  listSharedAuthorFolders: vi.fn(),
  listSharedAuthorFoldersNext: vi.fn(),
  listSharedAuthorNotes: vi.fn(),
  listSharedAuthorNotesNext: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  listShared: mocks.listShared,
  listSharedNext: mocks.listSharedNext,
  listSharedAuthors: mocks.listSharedAuthors,
  listSharedAuthorFolders: mocks.listSharedAuthorFolders,
  listSharedAuthorFoldersNext: mocks.listSharedAuthorFoldersNext,
  listSharedAuthorNotes: mocks.listSharedAuthorNotes,
  listSharedAuthorNotesNext: mocks.listSharedAuthorNotesNext,
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  getShared: vi.fn(),
  getSharedIndex: vi.fn(),
  getSharedFolders: vi.fn(),
  copyShared: vi.fn(),
}))
vi.mock('@/api/folders', () => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
}))

function apiError(message: string): ApiError {
  return new ApiError('network', 'apiErrors.network', message, null)
}

const authors: SharedAuthorSummary[] = [
  { id: 1, username: 'alice', note_count: 2 },
  { id: 2, username: 'bob', note_count: 1 },
]

function sharedPage(next: string | null = null): SharedNotePage {
  return { count: 0, next, previous: null, results: [] }
}

function folderPage(next: string | null = null): SharedFolderNodePage {
  return { count: 1, next, previous: null, results: [{ path: ['工作'], note_count: 1 }] }
}

function notePage(): SharedAuthorNotePage {
  return { count: 0, next: null, previous: null, results: [] }
}

const detailStub = { template: '<div data-test="detail-stub" />' }

async function makeRouter(path = '/notes/shared'): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes', component: { template: '<div />' } },
      { path: '/notes/shared', name: 'notes-shared', component: { template: '<div />' } },
      { path: '/notes/shared/:id', name: 'notes-shared-detail', component: detailStub },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

interface Mounted {
  wrapper: VueWrapper
  router: Router
  notesStore: ReturnType<typeof useNotesStore>
  treeStore: ReturnType<typeof useSharedNotesStore>
}

async function mountView(path?: string): Promise<Mounted> {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { id: 1, username: 'alice' }
  const notesStore = useNotesStore()
  const treeStore = useSharedNotesStore()
  const router = await makeRouter(path)
  const wrapper = mount(SharedNotesView, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  await flushPromises()
  return { wrapper, router, notesStore, treeStore }
}

async function waitDebounce(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 320))
  await flushPromises()
}

function inputValue(wrapper: VueWrapper): string {
  const input = wrapper.get('[data-test="shared-search-input"] input').element
  return input instanceof HTMLInputElement ? input.value : ''
}

beforeEach(() => {
  display.smAndDown = false
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listSharedAuthors.mockResolvedValue(authors)
  mocks.listShared.mockResolvedValue(sharedPage())
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SharedNotesView', () => {
  it('挂载时读取作者层显示计数，并展示右侧未选中空态', async () => {
    const { wrapper } = await mountView()

    expect(mocks.listSharedAuthors).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="shared-author-count"]').text()).toContain('2 位作者')
    expect(wrapper.get('[data-test="shared-detail-empty"]').text()).toContain(
      '从左侧选择一篇共享笔记',
    )
    const topbar = wrapper.get('.shared-notes-topbar').element
    expect(topbar.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('笔记视图切换')
    expect(wrapper.get('.shared-notes-topbar h1').text()).toBe('共享笔记')
    expect(wrapper.get('[data-test="shared-view-shared"]').text()).toBe('共享笔记')
    expect(wrapper.get('[data-test="shared-view-shared"]').attributes('aria-current')).toBe('page')
    expect(wrapper.get('[data-test="shared-view-mine"]').text()).toBe('我的笔记')
    expect(wrapper.get('[data-test="shared-view-mine"]').attributes('aria-current')).toBeUndefined()
    wrapper.unmount()
  })

  it('从旧版路由 query 还原单搜索框并立即搜索，含空格标题使用引号', async () => {
    const first = await mountView(
      '/notes/shared?author=bob&title=%E9%A1%B9%E7%9B%AE&search=%E5%85%B3%E9%94%AE',
    )
    expect(inputValue(first.wrapper)).toBe('@bob #项目 关键')
    expect(mocks.listShared).toHaveBeenCalledWith({
      author: 'bob',
      title: '项目',
      search: '关键',
    })
    first.wrapper.unmount()

    const second = await mountView('/notes/shared?title=2024%20%E5%B9%B4%E5%BA%A6')
    expect(inputValue(second.wrapper)).toBe('#"2024 年度"')
    expect(mocks.listShared).toHaveBeenLastCalledWith({
      author: '',
      title: '2024 年度',
      search: '',
    })
    second.wrapper.unmount()
  })

  it('输入搜索词防抖后按条件请求，清空后回到树模式且不再请求', async () => {
    const { wrapper } = await mountView()
    const input = wrapper.get('[data-test="shared-search-input"] input')

    await input.setValue('@')
    await input.setValue('@bob #周报')
    await waitDebounce()
    expect(mocks.listShared).toHaveBeenCalledTimes(1)
    expect(mocks.listShared).toHaveBeenCalledWith({
      author: 'bob',
      title: '周报',
      search: '',
    })

    await input.setValue('')
    await waitDebounce()
    expect(mocks.listShared).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="shared-mode-title"]').text()).toBe('共享目录')

    await input.setValue('关键词')
    await waitDebounce()
    expect(mocks.listShared).toHaveBeenCalledTimes(2)
    await wrapper.get('[data-test="shared-clear-filters"]').trigger('click')
    expect(inputValue(wrapper)).toBe('')
    await waitDebounce()
    expect(mocks.listShared).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('搜索失败时由列表区展示错误态并可重试', async () => {
    mocks.listShared.mockRejectedValueOnce(apiError('搜索失败'))
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="shared-search-input"] input').setValue('关键词')
    await waitDebounce()

    expect(wrapper.get('[data-test="shared-search-error"]').text()).toContain('搜索失败')
    mocks.listShared.mockResolvedValueOnce(sharedPage())
    await wrapper.get('[data-test="shared-search-error"] .v-btn').trigger('click')
    await flushPromises()
    expect(mocks.listShared).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('刷新清空节点缓存并按展开态重取，同时刷新搜索', async () => {
    mocks.listShared.mockResolvedValue(sharedPage())
    mocks.listSharedAuthorFolders.mockResolvedValue(folderPage())
    mocks.listSharedAuthorNotes.mockResolvedValue(notePage())
    const { wrapper, treeStore, notesStore } = await mountView()
    await wrapper.get('[data-test="shared-author-alice"]').trigger('click')
    await flushPromises()
    const folderButton = wrapper.findAll('button').find((item) => item.text().includes('工作'))
    if (folderButton === undefined) {
      throw new Error('找不到工作文件夹')
    }
    await folderButton.trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="shared-search-input"] input').setValue('关键词')
    await waitDebounce()
    expect(mocks.listSharedAuthorFolders).toHaveBeenCalledTimes(1)
    expect(mocks.listSharedAuthorNotes).toHaveBeenCalledTimes(1)
    expect(mocks.listShared).toHaveBeenCalledTimes(1)

    treeStore.folderNotes[sharedNodeKey('alice', '["工作"]')] = {
      items: [],
      next: null,
      status: 'success',
      error: null,
      loadingMore: false,
      loadedMore: false,
    }
    await wrapper.get('[data-test="shared-refresh"]').trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthors).toHaveBeenCalledTimes(2)
    expect(mocks.listSharedAuthorFolders).toHaveBeenCalledTimes(2)
    expect(mocks.listSharedAuthorNotes).toHaveBeenCalledTimes(2)
    expect(mocks.listShared).toHaveBeenCalledTimes(2)

    treeStore.authorsRequest = { status: 'refreshing', error: null, lastLoadedAt: 1 }
    await flushPromises()
    expect(wrapper.get('[data-test="shared-refresh"]').classes()).toContain('v-btn--loading')
    treeStore.authorsRequest = { status: 'success', error: null, lastLoadedAt: 1 }
    notesStore.sharedRequest = { status: 'refreshing', error: null, lastLoadedAt: 1 }
    await flushPromises()
    expect(wrapper.get('[data-test="shared-refresh"]').classes()).toContain('v-btn--loading')
    wrapper.unmount()
  })

  it('选中笔记时右侧渲染详情路由并保留搜索框内容，浏览器隐藏选中的行由路由参数决定', async () => {
    const { wrapper, router } = await mountView()
    await wrapper.get('[data-test="shared-search-input"] input').setValue('关键词')
    await router.push('/notes/shared/5')
    await flushPromises()
    expect(wrapper.find('[data-test="detail-stub"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="shared-detail-empty"]').exists()).toBe(false)
    expect(inputValue(wrapper)).toBe('关键词')

    await router.push({ name: 'notes-shared', query: { author: 'bob' } })
    await flushPromises()
    expect(inputValue(wrapper)).toBe('@bob')
    expect(wrapper.find('[data-test="shared-detail-empty"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('移动端保留统一分段切换并切换目录与详情面板', async () => {
    display.smAndDown = true
    const { wrapper, router } = await mountView()
    expect(wrapper.get('[data-test="shared-view-shared"]').text()).toBe('共享笔记')
    expect(wrapper.get('[data-test="shared-view-shared"]').attributes('aria-current')).toBe('page')
    expect(
      wrapper.get('.shared-notes-topbar').element.firstElementChild?.getAttribute('class'),
    ).toContain('shared-notes-sr-only')
    expect(wrapper.get('.shared-notes-detail').attributes('style')).toContain('display: none')

    await router.push('/notes/shared/9')
    await flushPromises()
    expect(wrapper.get('.shared-notes-browser').attributes('style')).toContain('display: none')
    expect(wrapper.find('[data-test="detail-stub"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('分段切换回我的笔记跳转笔记页，激活段点击不重复导航，卸载时取消防抖', async () => {
    const { wrapper, router } = await mountView()
    await wrapper.get('[data-test="shared-view-shared"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/notes/shared')

    await wrapper.get('[data-test="shared-view-mine"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })

    await wrapper.get('[data-test="shared-search-input"] input').setValue('关键词')
    wrapper.unmount()
    await waitDebounce()
    expect(mocks.listShared).not.toHaveBeenCalled()
  })

  it('Ctrl/Cmd+Shift+F 聚焦共享搜索框', async () => {
    const { wrapper } = await mountView()
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'F',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
      }),
    )
    await flushPromises()
    expect(document.activeElement).toBe(
      wrapper.get('[data-test="shared-search-input"] input').element,
    )
    wrapper.unmount()
  })
})
