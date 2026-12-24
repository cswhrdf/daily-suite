import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type {
  SharedAuthorNote,
  SharedAuthorSummary,
  SharedFolderNode,
  SharedFolderNodePage,
  SharedAuthorNotePage,
} from '@/api/notes'
import { sharedFolderParam, sharedNodeKey, useSharedNotesStore } from '@/stores/sharedNotes'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('stores/sharedNotes')
  void allure.layer('unit')
  void allure.severity('critical')
})

const mocks = vi.hoisted(() => ({
  listSharedAuthors: vi.fn(),
  listSharedAuthorFolders: vi.fn(),
  listSharedAuthorFoldersNext: vi.fn(),
  listSharedAuthorNotes: vi.fn(),
  listSharedAuthorNotesNext: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  listSharedAuthors: mocks.listSharedAuthors,
  listSharedAuthorFolders: mocks.listSharedAuthorFolders,
  listSharedAuthorFoldersNext: mocks.listSharedAuthorFoldersNext,
  listSharedAuthorNotes: mocks.listSharedAuthorNotes,
  listSharedAuthorNotesNext: mocks.listSharedAuthorNotesNext,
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

const author: SharedAuthorSummary = { id: 2, username: 'alice', note_count: 3 }
const folderNode: SharedFolderNode = { path: ['工作'], note_count: 2 }
const ungroupedNode: SharedFolderNode = { path: null, note_count: 1 }
const note: SharedAuthorNote = {
  id: 11,
  title: '文档',
  content_text: '正文',
  author: { id: 2, username: 'alice' },
  updated_at: '2026-12-01T08:00:00Z',
  folder_path: ['工作'],
}

function folderPage(results: SharedFolderNode[], next: string | null = null): SharedFolderNodePage {
  return { count: results.length, next, previous: null, results }
}

function notePage(results: SharedAuthorNote[], next: string | null = null): SharedAuthorNotePage {
  return { count: results.length, next, previous: null, results }
}

function createStore(): ReturnType<typeof useSharedNotesStore> {
  setActivePinia(createPinia())
  return useSharedNotesStore()
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
})

describe('sharedNotes store', () => {
  it('文件夹参数与节点键按公开路径编码', () => {
    expect(sharedFolderParam(null)).toBe('ungrouped')
    expect(sharedFolderParam(['工作', '周报'])).toBe('["工作","周报"]')
    expect(sharedNodeKey('alice', 'ungrouped')).toBe('alice\u0000ungrouped')
  })

  it('读取作者层：首次 loading、刷新 refreshing、失败记录错误', async () => {
    const first = deferred<SharedAuthorSummary[]>()
    mocks.listSharedAuthors.mockReturnValueOnce(first.promise)
    const store = createStore()

    const pending = store.fetchAuthors()
    expect(store.authorsRequest.status).toBe('loading')
    first.resolve([author])
    await pending
    expect(store.authorsRequest.status).toBe('success')
    expect(store.authors).toEqual([author])

    const refresh = deferred<SharedAuthorSummary[]>()
    mocks.listSharedAuthors.mockReturnValueOnce(refresh.promise)
    const refreshing = store.fetchAuthors()
    expect(store.authorsRequest.status).toBe('refreshing')
    refresh.reject(apiError('加载失败'))
    await refreshing
    expect(store.authorsRequest.status).toBe('error')
    expect(store.authorsRequest.error?.message).toBe('加载失败')
    expect(store.authors).toEqual([author])
  })

  it('加载作者文件夹首页与分页追加，失败保留旧子项', async () => {
    mocks.listSharedAuthorFolders.mockResolvedValueOnce(folderPage([folderNode], '/next?page=2'))
    const store = createStore()

    await store.loadAuthorFolders('alice')
    expect(mocks.listSharedAuthorFolders).toHaveBeenCalledWith('alice')
    expect(store.authorFolders['alice']).toMatchObject({
      items: [folderNode],
      next: '/next?page=2',
      status: 'success',
      loadedMore: false,
    })

    mocks.listSharedAuthorFoldersNext.mockResolvedValueOnce(folderPage([ungroupedNode]))
    await store.loadMoreAuthorFolders('alice')
    expect(mocks.listSharedAuthorFoldersNext).toHaveBeenCalledWith('/next?page=2')
    expect(store.authorFolders['alice']).toMatchObject({
      items: [folderNode, ungroupedNode],
      next: null,
      status: 'success',
      loadedMore: true,
      loadingMore: false,
    })

    mocks.listSharedAuthorFolders.mockResolvedValueOnce(folderPage([folderNode], '/again'))
    await store.loadAuthorFolders('alice')
    mocks.listSharedAuthorFoldersNext.mockRejectedValueOnce(apiError('分页失败'))
    await store.loadMoreAuthorFolders('alice')
    expect(store.authorFolders['alice']).toMatchObject({
      items: [folderNode],
      status: 'error',
      loadingMore: false,
    })
    expect(store.authorFolders['alice']?.error?.message).toBe('分页失败')
  })

  it('文件夹首页失败记录错误状态', async () => {
    mocks.listSharedAuthorFolders.mockRejectedValueOnce(apiError('首页失败'))
    const store = createStore()

    await store.loadAuthorFolders('alice')

    expect(store.authorFolders['alice']?.status).toBe('error')
    expect(store.authorFolders['alice']?.items).toEqual([])
    expect(store.authorFolders['alice']?.error?.message).toBe('首页失败')
  })

  it('分页加载守卫：未加载、无下一页、加载中均直接返回', async () => {
    const store = createStore()
    await store.loadMoreAuthorFolders('alice')
    expect(mocks.listSharedAuthorFoldersNext).not.toHaveBeenCalled()

    mocks.listSharedAuthorFolders.mockResolvedValueOnce(folderPage([folderNode]))
    await store.loadAuthorFolders('alice')
    await store.loadMoreAuthorFolders('alice')
    expect(mocks.listSharedAuthorFoldersNext).not.toHaveBeenCalled()

    mocks.listSharedAuthorFolders.mockResolvedValueOnce(folderPage([folderNode], '/next'))
    await store.loadAuthorFolders('alice')
    const page = deferred<SharedFolderNodePage>()
    mocks.listSharedAuthorFoldersNext.mockReturnValueOnce(page.promise)
    const loading = store.loadMoreAuthorFolders('alice')
    await store.loadMoreAuthorFolders('alice')
    expect(mocks.listSharedAuthorFoldersNext).toHaveBeenCalledTimes(1)
    page.resolve(folderPage([]))
    await loading
  })

  it('加载文件夹节点下的笔记与分页追加，失败保留旧子项并支持清空与重置', async () => {
    mocks.listSharedAuthors.mockResolvedValueOnce([author])
    mocks.listSharedAuthorFolders.mockResolvedValueOnce(folderPage([folderNode]))
    mocks.listSharedAuthorNotes.mockResolvedValueOnce(notePage([note], '/n2'))
    const store = createStore()
    await store.fetchAuthors()
    await store.loadAuthorFolders('alice')

    await store.loadFolderNotes('alice', '["工作"]')
    expect(mocks.listSharedAuthorNotes).toHaveBeenCalledWith('alice', '["工作"]')
    const key = sharedNodeKey('alice', '["工作"]')
    expect(store.folderNotes[key]).toMatchObject({ items: [note], status: 'success' })

    mocks.listSharedAuthorNotesNext.mockResolvedValueOnce(notePage([]))
    await store.loadMoreFolderNotes('alice', '["工作"]')
    expect(store.folderNotes[key]?.loadedMore).toBe(true)

    mocks.listSharedAuthorNotes.mockRejectedValueOnce(apiError('笔记失败'))
    await store.loadFolderNotes('alice', 'ungrouped')
    expect(store.folderNotes[sharedNodeKey('alice', 'ungrouped')]?.status).toBe('error')

    mocks.listSharedAuthorNotes.mockResolvedValueOnce(notePage([note], '/next'))
    await store.loadFolderNotes('alice', '["工作"]')
    mocks.listSharedAuthorNotesNext.mockRejectedValueOnce(apiError('笔记分页失败'))
    await store.loadMoreFolderNotes('alice', '["工作"]')
    expect(store.folderNotes[key]?.items).toEqual([note])
    expect(store.folderNotes[key]?.status).toBe('error')

    store.clearTreeNodes()
    expect(store.authorFolders).toEqual({})
    expect(store.folderNotes).toEqual({})

    store.reset()
    expect(store.authors).toEqual([])
    expect(store.authorsRequest.status).toBe('idle')
  })
})
