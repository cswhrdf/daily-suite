import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type {
  SharedAuthorNote,
  SharedAuthorSummary,
  SharedFolderNode,
  SharedFolderNodePage,
  SharedNote,
  SharedNotePage,
  SharedAuthorNotePage,
} from '@/api/notes'
import SharedNotesBrowser from '@/components/notes/SharedNotesBrowser.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import { sharedNodeKey, useSharedNotesStore } from '@/stores/sharedNotes'
import { parseSharedSearch } from '@/utils/sharedSearch'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/SharedNotesBrowser')
  void allure.layer('unit')
  void allure.severity('critical')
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

const selfAuthor: SharedAuthorSummary = { id: 1, username: 'alice', note_count: 2 }
const otherAuthor: SharedAuthorSummary = { id: 2, username: 'bob', note_count: 1 }
const workFolder: SharedFolderNode = { path: ['工作'], note_count: 2 }
const ungrouped: SharedFolderNode = { path: null, note_count: 1 }
const aliceNote: SharedAuthorNote = {
  id: 21,
  title: '周报',
  content_text: '正文',
  author: { id: 1, username: 'alice' },
  updated_at: '2026-12-01T08:00:00Z',
  folder_path: ['工作'],
}
const aliceSecond: SharedAuthorNote = {
  id: 22,
  title: '月报',
  content_text: '',
  author: { id: 1, username: 'alice' },
  updated_at: '2026-12-02T08:00:00Z',
  folder_path: ['工作'],
}
const bobNote: SharedAuthorNote = {
  id: 23,
  title: 'Bob 的公开',
  content_text: '',
  author: { id: 2, username: 'bob' },
  updated_at: '2026-12-03T08:00:00Z',
  folder_path: null,
}

const sharedNote = (id: number, title: string, author: SharedNote['author']): SharedNote => ({
  id,
  title,
  content_text: '摘要',
  author,
  updated_at: '2026-12-01T08:00:00Z',
  is_public: true,
})

function folderPage(results: SharedFolderNode[], next: string | null = null): SharedFolderNodePage {
  return { count: results.length, next, previous: null, results }
}

function notePage(results: SharedAuthorNote[], next: string | null = null): SharedAuthorNotePage {
  return { count: results.length, next, previous: null, results }
}

function sharedPage(results: SharedNote[], next: string | null = null): SharedNotePage {
  return { count: results.length, next, previous: null, results }
}

async function makeRouter(): Promise<Router> {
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
  await router.push('/notes/shared')
  await router.isReady()
  return router
}

interface Mounted {
  wrapper: VueWrapper
  router: Router
  treeStore: ReturnType<typeof useSharedNotesStore>
  notesStore: ReturnType<typeof useNotesStore>
}

async function mountBrowser(
  options: { query?: string; selectedId?: number | null } = {},
): Promise<Mounted> {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { id: 1, username: 'alice' }
  const treeStore = useSharedNotesStore()
  const notesStore = useNotesStore()
  const router = await makeRouter()
  const wrapper = mount(SharedNotesBrowser, {
    attachTo: document.body,
    props: {
      parsed: parseSharedSearch(options.query ?? ''),
      selectedId: options.selectedId ?? null,
    },
    global: { plugins: [pinia, router] },
  })
  await flushPromises()
  return { wrapper, router, treeStore, notesStore }
}

function buttonByText(wrapper: Mounted['wrapper'], text: string): DOMWrapper<Element> {
  const button = wrapper.findAll('button').find((item) => item.text().includes(text))
  if (button === undefined) {
    throw new Error(`找不到按钮：${text}`)
  }
  return button
}

function testById(wrapper: Mounted['wrapper'], testId: string): DOMWrapper<Element> {
  const match = wrapper
    .findAll('[data-test]')
    .find((item) => item.attributes('data-test') === testId)
  if (match === undefined) {
    throw new Error(`找不到元素：${testId}`)
  }
  return match
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SharedNotesBrowser', () => {
  it('作者层覆盖加载、失败、空与刷新内联错误状态', async () => {
    const { wrapper, treeStore } = await mountBrowser()
    const hint = wrapper.get('.shared-notes-syntax-hint')
    expect(hint.text()).toContain('其余词 标题与正文')
    expect(hint.attributes('title')).toContain('精确匹配作者')
    treeStore.authorsRequest.status = 'loading'
    await flushPromises()
    expect(wrapper.find('[data-test="shared-authors-loading"]').exists()).toBe(true)

    treeStore.authorsRequest.status = 'error'
    treeStore.authorsRequest.error = apiError('作者失败')
    await flushPromises()
    expect(wrapper.get('[data-test="shared-authors-error"]').text()).toContain('作者失败')
    mocks.listSharedAuthors.mockResolvedValueOnce([])
    await wrapper.get('[data-test="shared-authors-error"] .v-btn').trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthors).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="shared-authors-empty"]').exists()).toBe(true)

    mocks.listSharedAuthors.mockResolvedValueOnce([selfAuthor])
    await wrapper.get('[data-test="shared-authors-empty"] .v-btn').trigger('click')
    await flushPromises()
    expect(buttonByText(wrapper, 'alice').exists()).toBe(true)

    treeStore.authorsRequest.status = 'refreshing'
    treeStore.authorsRequest.error = apiError('刷新失败')
    await flushPromises()
    expect(wrapper.find('.v-progress-linear').exists()).toBe(true)
    expect(wrapper.get('[data-test="shared-authors-inline-error"]').text()).toContain('刷新失败')
    wrapper.unmount()
  })

  it('展开作者懒加载文件夹并缓存，支持分页与全部收起', async () => {
    const { wrapper, treeStore } = await mountBrowser()
    treeStore.authors = [selfAuthor, otherAuthor]
    await flushPromises()
    const authorButton = wrapper.get('[data-test="shared-author-alice"]')
    expect(authorButton.text()).toContain('我的')
    expect(authorButton.attributes('aria-label')).toContain('我的')
    expect(wrapper.get('[data-test="shared-author-bob"]').text()).toContain('1')

    const firstPage = deferred<SharedFolderNodePage>()
    mocks.listSharedAuthorFolders.mockReturnValueOnce(firstPage.promise)
    await authorButton.trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorFolders).toHaveBeenCalledWith('alice')
    expect(authorButton.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('.shared-notes-node-spin').exists()).toBe(true)

    firstPage.resolve(folderPage([workFolder, ungrouped], '/folders?page=2'))
    await flushPromises()
    expect(buttonByText(wrapper, '工作').exists()).toBe(true)
    expect(buttonByText(wrapper, '未分组').exists()).toBe(true)
    expect(wrapper.find('[data-test="shared-folders-more-alice"]').exists()).toBe(true)

    await authorButton.trigger('click')
    expect(wrapper.find('[data-test="shared-folders-more-alice"]').exists()).toBe(false)
    await authorButton.trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorFolders).toHaveBeenCalledTimes(1)

    const foldersNext = deferred<SharedFolderNodePage>()
    mocks.listSharedAuthorFoldersNext.mockReturnValueOnce(foldersNext.promise)
    await wrapper.get('[data-test="shared-folders-more-alice"]').trigger('click')
    await flushPromises()
    expect(
      wrapper.get('[data-test="shared-folders-more-alice"]').attributes('disabled'),
    ).toBeDefined()
    foldersNext.resolve(folderPage([{ path: ['学习'], note_count: 4 }]))
    await flushPromises()
    expect(mocks.listSharedAuthorFoldersNext).toHaveBeenCalledWith('/folders?page=2')
    expect(buttonByText(wrapper, '学习').exists()).toBe(true)
    expect(wrapper.get('[data-test="shared-folders-all-alice"]').text()).toContain('已展示全部')

    await wrapper.get('[data-test="shared-collapse-all"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="shared-folders-all-alice"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('展开文件夹懒加载笔记层、支持加载更多、缓存与选中状态', async () => {
    const { wrapper, treeStore, router } = await mountBrowser({ selectedId: aliceNote.id })
    treeStore.authors = [selfAuthor]
    treeStore.authorFolders['alice'] = {
      items: [workFolder],
      next: null,
      status: 'success',
      error: null,
      loadingMore: false,
      loadedMore: false,
    }
    await flushPromises()
    await wrapper.get('[data-test="shared-author-alice"]').trigger('click')
    await flushPromises()

    const folderButton = buttonByText(wrapper, '工作')
    const notesPending = deferred<SharedAuthorNotePage>()
    mocks.listSharedAuthorNotes.mockReturnValueOnce(notesPending.promise)
    await folderButton.trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorNotes).toHaveBeenCalledWith('alice', '["工作"]')
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(true)
    const folderRow = testById(wrapper, 'shared-folder-alice-["工作"]')
    expect(folderRow.find('.shared-notes-node-spin').exists()).toBe(true)
    expect(folderRow.find('.shared-notes-count').exists()).toBe(false)

    notesPending.resolve(notePage([aliceNote], '/notes?page=2'))
    await flushPromises()
    expect(folderRow.find('.shared-notes-node-spin').exists()).toBe(false)
    expect(folderRow.get('.shared-notes-count').text()).toBe('2')
    const selected = wrapper.get('[data-test="shared-note-21"]')
    expect(selected.classes()).toContain('shared-notes-row-selected')
    expect(selected.attributes('aria-current')).toBe('true')
    expect(selected.attributes('aria-selected')).toBe('true')
    expect(wrapper.find('[data-test="shared-note-22"]').exists()).toBe(false)

    const noteMore = testById(wrapper, 'shared-notes-more-alice-["工作"]')
    mocks.listSharedAuthorNotesNext.mockResolvedValueOnce(notePage([aliceSecond]))
    await noteMore.trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorNotesNext).toHaveBeenCalledWith('/notes?page=2')
    expect(wrapper.find('[data-test="shared-note-22"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('已展示全部')

    await folderButton.trigger('click')
    expect(wrapper.find('[data-test="shared-note-21"]').exists()).toBe(false)
    await folderButton.trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorNotes).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-test="shared-note-22"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('notes-shared-detail')
    })
    expect(router.currentRoute.value.params['id']).toBe('22')
    wrapper.unmount()
  })

  it('节点空态、失败与分页失败重试按子项是否为空分别处理', async () => {
    const { wrapper, treeStore } = await mountBrowser()
    treeStore.authors = [selfAuthor]
    treeStore.authorFolders['alice'] = {
      items: [],
      next: null,
      status: 'success',
      error: null,
      loadingMore: false,
      loadedMore: false,
    }
    await flushPromises()
    await wrapper.get('[data-test="shared-author-alice"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="shared-folders-empty-alice"]').text()).toContain(
      '没有公开的文件夹',
    )

    treeStore.authorFolders['alice'] = {
      items: [],
      next: null,
      status: 'error',
      error: apiError('文件夹失败'),
      loadingMore: false,
      loadedMore: false,
    }
    await flushPromises()
    expect(wrapper.get('[data-test="shared-folders-error-alice"]').text()).toContain(
      '加载失败：文件夹失败',
    )
    mocks.listSharedAuthorFolders.mockResolvedValueOnce(folderPage([workFolder]))
    await wrapper.get('[data-test="shared-folders-error-alice"] .v-btn').trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorFolders).toHaveBeenCalledWith('alice')

    treeStore.authorFolders['alice'] = {
      items: [workFolder],
      next: '/folders?page=2',
      status: 'error',
      error: apiError('分页失败'),
      loadingMore: false,
      loadedMore: false,
    }
    await flushPromises()
    expect(wrapper.find('[data-test="shared-folders-error-alice"]').exists()).toBe(true)
    expect(buttonByText(wrapper, '工作').exists()).toBe(true)
    mocks.listSharedAuthorFoldersNext.mockResolvedValueOnce(folderPage([ungrouped]))
    await wrapper.get('[data-test="shared-folders-error-alice"] .v-btn').trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorFoldersNext).toHaveBeenCalledWith('/folders?page=2')
    expect(buttonByText(wrapper, '未分组').exists()).toBe(true)

    const key = sharedNodeKey('alice', '["工作"]')
    treeStore.folderNotes[key] = {
      items: [],
      next: null,
      status: 'success',
      error: null,
      loadingMore: false,
      loadedMore: false,
    }
    await flushPromises()
    await buttonByText(wrapper, '工作').trigger('click')
    await flushPromises()
    expect(testById(wrapper, 'shared-notes-empty-alice-["工作"]').text()).toContain(
      '这个文件夹没有公开笔记',
    )

    treeStore.folderNotes[key] = {
      items: [],
      next: null,
      status: 'error',
      error: apiError('笔记失败'),
      loadingMore: false,
      loadedMore: false,
    }
    await flushPromises()
    expect(testById(wrapper, 'shared-notes-error-alice-["工作"]').text()).toContain(
      '加载失败：笔记失败',
    )
    mocks.listSharedAuthorNotes.mockResolvedValueOnce(notePage([aliceNote]))
    await testById(wrapper, 'shared-notes-error-alice-["工作"]').get('.v-btn').trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorNotes).toHaveBeenCalledWith('alice', '["工作"]')

    treeStore.folderNotes[key] = {
      items: [aliceNote],
      next: '/notes?page=2',
      status: 'error',
      error: apiError('笔记分页失败'),
      loadingMore: true,
      loadedMore: false,
    }
    await flushPromises()
    expect(testById(wrapper, 'shared-notes-error-alice-["工作"]').exists()).toBe(true)
    expect(
      testById(wrapper, 'shared-notes-more-alice-["工作"]').attributes('disabled'),
    ).toBeDefined()
    mocks.listSharedAuthorNotesNext.mockResolvedValueOnce(notePage([aliceSecond]))
    treeStore.folderNotes[key] = {
      items: [aliceNote],
      next: '/notes?page=2',
      status: 'error',
      error: apiError('笔记分页失败'),
      loadingMore: false,
      loadedMore: false,
    }
    await flushPromises()
    await testById(wrapper, 'shared-notes-error-alice-["工作"]').get('.v-btn').trigger('click')
    await flushPromises()
    expect(mocks.listSharedAuthorNotesNext).toHaveBeenCalledWith('/notes?page=2')
    wrapper.unmount()
  })

  it('加载更多失败时记录错误并可重新加载已展开节点', async () => {
    const { wrapper, treeStore } = await mountBrowser()
    treeStore.authors = [selfAuthor]
    treeStore.authorFolders['alice'] = {
      items: [workFolder],
      next: '/folders?page=2',
      status: 'success',
      error: null,
      loadingMore: false,
      loadedMore: false,
    }
    await flushPromises()
    await wrapper.get('[data-test="shared-author-alice"]').trigger('click')
    await flushPromises()
    mocks.listSharedAuthorNotes.mockResolvedValueOnce(notePage([aliceNote]))
    await buttonByText(wrapper, '工作').trigger('click')
    await flushPromises()

    mocks.listSharedAuthorFoldersNext.mockRejectedValueOnce(apiError('分页失败'))
    await wrapper.get('[data-test="shared-folders-more-alice"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="shared-folders-error-alice"]').text()).toContain('分页失败')
    expect(buttonByText(wrapper, '工作').exists()).toBe(true)

    mocks.listSharedAuthorFolders.mockResolvedValueOnce(folderPage([ungrouped]))
    mocks.listSharedAuthorNotes.mockResolvedValueOnce(notePage([bobNote]))
    ;(wrapper.vm as unknown as { reloadExpanded: () => void }).reloadExpanded()
    await flushPromises()
    expect(mocks.listSharedAuthorFolders).toHaveBeenCalledWith('alice')
    expect(mocks.listSharedAuthorNotes).toHaveBeenCalledWith('alice', '["工作"]')
    wrapper.unmount()
  })

  it('搜索模式展示条件、提示、分组结果与选中态', async () => {
    const { wrapper, notesStore, router } = await mountBrowser({
      query: '@alice #周报 分布式 @bob #日报',
      selectedId: 32,
    })
    notesStore.sharedNotes = [
      sharedNote(31, '周报一', { id: 1, username: 'alice' }),
      sharedNote(32, '周报二', { id: 1, username: 'alice' }),
      sharedNote(33, 'Bob 的周报', { id: 2, username: 'bob' }),
    ]
    notesStore.sharedRequest = { status: 'success', error: null, lastLoadedAt: 1 }
    notesStore.sharedNext = null
    await flushPromises()

    expect(wrapper.get('[data-test="shared-mode-title"]').text()).toBe('搜索结果')
    expect(wrapper.get('[data-test="shared-mode-count"]').text()).toContain('3 条结果')
    expect(wrapper.get('[data-test="shared-condition-author"]').text()).toContain('alice')
    expect(wrapper.get('[data-test="shared-condition-title"]').text()).toContain('周报')
    expect(wrapper.get('[data-test="shared-condition-search"]').text()).toContain('分布式')
    const warning = wrapper.get('[data-test="shared-search-warning"]')
    expect(warning.text()).toBe('仅使用第一个作者条件')
    expect(warning.attributes('title')).toContain('仅使用第一个标题条件')

    const groups = wrapper.findAll('[data-test="shared-search-group"]')
    expect(groups).toHaveLength(2)
    expect(groups[0]?.text()).toContain('2 条')
    expect(groups[0]?.text()).toContain('我的')
    expect(groups[1]?.text()).toContain('1 条')
    const selected = wrapper.get('[data-test="shared-result-32"]')
    expect(selected.classes()).toContain('shared-notes-row-selected')
    expect(selected.attributes('aria-current')).toBe('true')
    expect(wrapper.get('[data-test="shared-result-31"]').attributes('aria-current')).toBeUndefined()
    expect(wrapper.find('[data-test="shared-search-all"]').exists()).toBe(true)

    await wrapper.get('[data-test="shared-result-33"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('notes-shared-detail')
    })
    expect(router.currentRoute.value.params['id']).toBe('33')
    wrapper.unmount()
  })

  it('搜索模式覆盖加载、空态、失败重试、刷新错误与加载更多', async () => {
    const { wrapper, notesStore } = await mountBrowser({ query: '#周报' })
    notesStore.sharedRequest = { status: 'loading', error: null, lastLoadedAt: null }
    await flushPromises()
    expect(wrapper.find('[data-test="shared-search-loading"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="shared-search-warning"]').exists()).toBe(false)

    notesStore.sharedRequest = { status: 'error', error: apiError('搜索失败'), lastLoadedAt: null }
    await flushPromises()
    expect(wrapper.get('[data-test="shared-search-error"]').text()).toContain('搜索失败')
    mocks.listShared.mockRejectedValueOnce(apiError('重试失败'))
    await wrapper.get('[data-test="shared-search-error"] .v-btn').trigger('click')
    await flushPromises()
    expect(mocks.listShared).toHaveBeenCalledWith({ author: '', title: '周报', search: '' })
    expect(wrapper.get('[data-test="shared-search-error"]').text()).toContain('重试失败')

    notesStore.sharedRequest = { status: 'success', error: null, lastLoadedAt: 1 }
    notesStore.sharedNotes = []
    await flushPromises()
    expect(wrapper.get('[data-test="shared-search-empty"]').text()).toContain('没有匹配的共享笔记')
    await wrapper.get('[data-test="shared-search-empty"] .v-btn').trigger('click')
    expect(wrapper.emitted('clear-filters')).toBeTruthy()

    notesStore.sharedNotes = [sharedNote(41, '周报一', { id: 2, username: 'bob' })]
    notesStore.sharedNext = '/notes/shared/?page=2'
    notesStore.sharedRequest = {
      status: 'refreshing',
      error: apiError('刷新失败'),
      lastLoadedAt: 1,
    }
    await flushPromises()
    expect(wrapper.find('.v-progress-linear').exists()).toBe(true)
    expect(wrapper.get('[data-test="shared-search-inline-error"]').text()).toContain('刷新失败')
    mocks.listShared.mockResolvedValueOnce(
      sharedPage([sharedNote(41, '周报一', { id: 2, username: 'bob' })]),
    )
    await wrapper.get('[data-test="shared-search-inline-error"] .v-btn').trigger('click')
    await flushPromises()
    expect(mocks.listShared).toHaveBeenCalledTimes(2)
    notesStore.sharedNext = '/notes/shared/?page=2'
    await flushPromises()

    mocks.listSharedNext.mockResolvedValueOnce(
      sharedPage([sharedNote(42, '周报二', { id: 3, username: 'carol' })]),
    )
    await wrapper.get('[data-test="shared-search-more"]').trigger('click')
    await flushPromises()
    expect(mocks.listSharedNext).toHaveBeenCalledWith('/notes/shared/?page=2')
    expect(wrapper.find('[data-test="shared-result-42"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="shared-search-all"]').exists()).toBe(true)

    notesStore.sharedNext = '/notes/shared/?page=3'
    await flushPromises()
    mocks.listSharedNext.mockRejectedValueOnce(apiError('加载更多失败'))
    await wrapper.get('[data-test="shared-search-more"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('加载更多失败')
    wrapper.unmount()
  })

  it('搜索态已有结果时不会误显示首批骨架，空结果刷新也不显示刷新进度条', async () => {
    const { wrapper, notesStore } = await mountBrowser({ query: '关键词' })
    notesStore.sharedNotes = [sharedNote(51, '笔记', { id: 2, username: 'bob' })]
    notesStore.sharedRequest = { status: 'loading', error: null, lastLoadedAt: 1 }
    await flushPromises()
    expect(wrapper.find('[data-test="shared-search-loading"]').exists()).toBe(false)

    notesStore.sharedNotes = []
    notesStore.sharedRequest = { status: 'refreshing', error: null, lastLoadedAt: 1 }
    await flushPromises()
    expect(wrapper.find('.shared-notes-tree-scroll .v-progress-linear').exists()).toBe(false)
    wrapper.unmount()
  })

  it('搜索模式清空筛选按钮与标题栏清除按钮都向上发出事件', async () => {
    const { wrapper } = await mountBrowser({ query: '关键词' })
    await wrapper.get('[data-test="shared-clear-filters"]').trigger('click')
    expect(wrapper.emitted('clear-filters')).toHaveLength(1)
    wrapper.unmount()
  })

  it('切换到搜索再回到树时保留树的滚动位置', async () => {
    const { wrapper } = await mountBrowser()
    const scroller = wrapper.get('.shared-notes-tree-scroll').element as HTMLElement
    scroller.scrollTop = 180
    await wrapper.setProps({ parsed: parseSharedSearch('@alice') })
    await flushPromises()
    expect(wrapper.get('.shared-notes-tree-scroll').attributes('role')).toBe('list')

    scroller.scrollTop = 0
    await wrapper.setProps({ parsed: parseSharedSearch('') })
    await flushPromises()
    expect(wrapper.get('.shared-notes-tree-scroll').attributes('role')).toBe('tree')
    expect(scroller.scrollTop).toBe(180)
    wrapper.unmount()
  })
})
