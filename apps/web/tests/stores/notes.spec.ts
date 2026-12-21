import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Folder, FolderInput } from '@/api/folders'
import type { Note, NoteDetail, NoteInput } from '@/api/notes'
import { useNotesStore } from '@/stores/notes'
import { ownPathIndexKey } from '@/utils/noteResolution'

import { copyMarkdownNoteFixtures, folderFixtures, toNoteDetail } from '../fixtures/entities'
import { at, required } from '../utils/data'
beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('stores/notes')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  moveNote: vi.fn(),
  remove: vi.fn(),
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
  getShared: vi.fn(),
  getSharedIndex: vi.fn(),
  getSharedFolders: vi.fn(),
  copyShared: vi.fn(),
  listFolders: vi.fn(),
  createFolder: vi.fn(),
  updateFolder: vi.fn(),
  moveFolder: vi.fn(),
  removeFolder: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  list: mocks.list,
  get: mocks.get,
  create: mocks.create,
  update: mocks.update,
  move: mocks.moveNote,
  remove: mocks.remove,
  listShared: mocks.listShared,
  listSharedNext: mocks.listSharedNext,
  getShared: mocks.getShared,
  getSharedIndex: mocks.getSharedIndex,
  getSharedFolders: mocks.getSharedFolders,
  copyShared: mocks.copyShared,
}))
vi.mock('@/api/folders', () => ({
  list: mocks.listFolders,
  create: mocks.createFolder,
  update: mocks.updateFolder,
  move: mocks.moveFolder,
  remove: mocks.removeFolder,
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

function foldersCopy(): Folder[] {
  return folderFixtures.map((folder) => ({ ...folder }))
}

beforeEach(() => {
  setActivePinia(createPinia())
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.list.mockResolvedValue(copyMarkdownNoteFixtures())
  mocks.listFolders.mockResolvedValue(foldersCopy())
  mocks.get.mockImplementation((id: number) => {
    const note = copyMarkdownNoteFixtures().find((item) => item.id === id)
    return Promise.resolve(toNoteDetail(required(note, `笔记 ${String(id)}`)))
  })
})

describe('notes store', () => {
  it('全量加载列表与文件夹，按 position 和 id 派生排序、筛选、树和本地搜索', async () => {
    const tiedNotes = copyMarkdownNoteFixtures()
    tiedNotes[0] = { ...at(tiedNotes, 0), position: 4 }
    tiedNotes[1] = { ...at(tiedNotes, 1), position: 2 }
    tiedNotes[2] = { ...at(tiedNotes, 2), position: 2 }
    mocks.list.mockResolvedValueOnce(tiedNotes)
    const store = useNotesStore()
    await Promise.all([store.fetchNotes(), store.fetchFolders()])

    expect(mocks.list).toHaveBeenCalledWith({ ordering: 'position' })
    expect(store.ids).toEqual(['1', '2', '3'])
    expect(store.ordered.map((note) => note.id)).toEqual([2, 3, 1])
    expect(store.byId(2)?.title).toBe('会议清单')
    expect(store.flatFolders.map(({ folder, depth }) => [folder.id, depth])).toEqual([
      [1, 0],
      [2, 1],
      [3, 0],
    ])
    expect(store.listRequest.status).toBe('success')
    expect(store.foldersRequest.status).toBe('success')

    store.filters = { folder: 2, search: '' }
    expect(store.visible.map((note) => note.id)).toEqual([1])
    store.filters = { folder: null, search: '项目决策' }
    expect(store.visible.map((note) => note.id)).toEqual([1])
    store.filters.search = '采用'
    expect(store.visible.map((note) => note.id)).toEqual([1])
    store.filters.search = '**Markdown**'
    expect(store.visible.map((note) => note.id)).toEqual([1])
    store.filters.search = '不匹配'
    expect(store.visible).toEqual([])
    store.filters = { folder: 1, search: '决策' }
    expect(store.visible).toEqual([])

    const first = required(store.byId(1), '笔记 1')
    store.itemsById = { '1': first }
    expect(store.ordered).toEqual([first])
  })

  it('筛选状态不裁剪全量树，已有内容刷新失败后可重试', async () => {
    const store = useNotesStore()
    await store.fetchNotes({ folder: 2, search: ' 决策 ' })
    expect(mocks.list).toHaveBeenCalledWith({ ordering: 'position' })
    expect(store.visible.map((note) => note.id)).toEqual([1])
    store.filters = { folder: 1, search: '决策' }
    expect(store.visible).toEqual([])
    const request = deferred<Note[]>()
    mocks.list.mockReturnValueOnce(request.promise)
    const refreshing = store.fetchNotes()
    expect(store.listRequest.status).toBe('refreshing')
    request.resolve(copyMarkdownNoteFixtures())
    await refreshing

    mocks.list.mockRejectedValueOnce(apiError('列表失败'))
    await expect(store.fetchNotes()).rejects.toMatchObject({ message: '列表失败' })
    expect(store.listRequest.error?.message).toBe('列表失败')
    await store.fetchNotes()
    expect(store.listRequest.status).toBe('success')
    expect(store.listRequest.error).toBeNull()
  })

  it('旧列表响应和错误都不能覆盖新筛选', async () => {
    const store = useNotesStore()
    const oldRequest = deferred<Note[]>()
    const newRequest = deferred<Note[]>()
    mocks.list.mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(newRequest.promise)
    const oldFetch = store.fetchNotes({ folder: null, search: '旧' })
    const newFetch = store.fetchNotes({ folder: null, search: '新' })
    newRequest.resolve([at(copyMarkdownNoteFixtures(), 1)])
    await newFetch
    oldRequest.resolve(copyMarkdownNoteFixtures())
    await oldFetch
    expect(store.filters.search).toBe('新')
    expect(store.ids).toEqual(['2'])

    const rejected = deferred<Note[]>()
    const latest = deferred<Note[]>()
    mocks.list.mockReturnValueOnce(rejected.promise).mockReturnValueOnce(latest.promise)
    const rejectedFetch = store.fetchNotes({ folder: null, search: '旧错误' })
    const latestFetch = store.fetchNotes({ folder: null, search: '最新' })
    latest.resolve(copyMarkdownNoteFixtures())
    await latestFetch
    rejected.reject(apiError('过期错误'))
    await expect(rejectedFetch).resolves.toBeUndefined()
    expect(store.listRequest.error).toBeNull()
  })

  it('详情保留插件解析结果，失败可重试，清空使旧响应失效', async () => {
    const store = useNotesStore()
    await store.fetchNotes()
    const detail = await store.fetchDetail(1)
    expect(detail?.resolved_plugins).toEqual({
      math_katex: false,
      mermaid: false,
      html_style: false,
    })
    expect(store.activeDetail).toEqual(detail)
    expect(store.detailRequest.lastLoadedAt).not.toBeNull()

    mocks.get.mockRejectedValueOnce(apiError('详情失败'))
    await expect(store.fetchDetail(2)).rejects.toMatchObject({ message: '详情失败' })
    expect(store.detailRequest.error?.message).toBe('详情失败')
    await store.fetchDetail(2)
    expect(store.activeDetail?.id).toBe(2)

    const stale = deferred<NoteDetail>()
    mocks.get.mockReturnValueOnce(stale.promise)
    const staleFetch = store.fetchDetail(1)
    store.clearDetail()
    stale.resolve(toNoteDetail(at(copyMarkdownNoteFixtures(), 0)))
    await expect(staleFetch).resolves.toBeUndefined()
    expect(store.activeNoteId).toBeNull()
    expect(store.activeDetail).toBeNull()
  })

  it('过期详情错误不覆盖当前详情', async () => {
    const store = useNotesStore()
    const stale = deferred<NoteDetail>()
    mocks.get.mockReturnValueOnce(stale.promise)
    const staleFetch = store.fetchDetail(1)
    await store.fetchDetail(2)
    stale.reject(apiError('过期详情错误'))
    await expect(staleFetch).resolves.toBeUndefined()
    expect(store.activeDetail?.id).toBe(2)
    expect(store.detailRequest.error).toBeNull()
  })

  it('新建拦截重复提交，成功后入列表，失败也释放提交锁', async () => {
    const store = useNotesStore()
    await store.fetchNotes()
    const input: NoteInput = { title: '新笔记', content_md: '正文', folder_id: 1 }
    const response: Note = {
      ...at(copyMarkdownNoteFixtures(), 0),
      ...input,
      id: 4,
    }
    const request = deferred<Note>()
    mocks.create.mockReturnValueOnce(request.promise)
    const first = store.create(input)
    await expect(store.create(input)).resolves.toBeUndefined()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    request.resolve(response)
    await expect(first).resolves.toEqual(response)
    expect(store.byId(4)).toEqual(response)

    mocks.create.mockRejectedValueOnce(apiError('新建失败'))
    await expect(store.create(input)).rejects.toMatchObject({ message: '新建失败' })
    expect(store.mutationPendingIds.has('note:create')).toBe(false)
  })

  it('更新处理未知项、重复提交、当前详情、非当前详情与保存状态', async () => {
    const store = useNotesStore()
    await store.fetchNotes()
    await expect(store.update(99, { title: '未知' })).resolves.toBeUndefined()
    const request = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(request.promise)
    const first = store.update(1, { content_md: '本地修改', expected_version: 0 })
    await expect(store.update(1, { title: '重复' })).resolves.toBeUndefined()
    const detail = {
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      title: '更新',
      version: 1,
    }
    request.resolve(detail)
    await expect(first).resolves.toEqual(detail)
    expect(mocks.update).toHaveBeenCalledWith(1, { content_md: '本地修改', expected_version: 0 })
    expect(store.byId(1)?.title).toBe('更新')
    expect(store.lastSaveError).toBeNull()
    expect(store.saveConflict).toBeNull()

    await store.fetchDetail(1)
    const active = { ...detail, title: '当前详情' }
    mocks.update.mockResolvedValueOnce(active)
    await store.update(1, { title: '当前详情' })
    expect(store.activeDetail).toEqual(active)
    expect(store.detailRequest.status).toBe('success')

    mocks.update.mockResolvedValueOnce({ ...detail, id: 2 })
    await store.update(2, { title: '非当前' })
    expect(store.activeDetail?.id).toBe(1)
    mocks.update.mockRejectedValueOnce(apiError('更新失败'))
    await expect(store.update(2, { title: '失败' })).rejects.toMatchObject({ message: '更新失败' })
    expect(store.lastSaveError?.message).toBe('更新失败')
    expect(store.saveConflict).toBeNull()
    expect(store.mutationPendingIds.has('2')).toBe(false)

    mocks.update.mockRejectedValueOnce(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 5),
    )
    await expect(
      store.update(2, { content_md: '冲突正文', expected_version: 0 }),
    ).rejects.toMatchObject({ kind: 'conflict', currentVersion: 5 })
    expect(store.saveConflict).toEqual({ noteId: 2, currentVersion: 5 })
    expect(store.lastSaveError?.kind).toBe('conflict')

    mocks.update.mockResolvedValueOnce({ ...detail, id: 2, version: 6 })
    await store.update(2, { content_md: '冲突正文', expected_version: 5 })
    expect(store.saveConflict).toBeNull()
    expect(store.lastSaveError).toBeNull()
  })

  it('删除处理未知项、重复提交、当前详情清理与失败锁释放', async () => {
    const store = useNotesStore()
    await store.fetchNotes()
    await expect(store.remove(99)).resolves.toBe(false)
    const request = deferred<undefined>()
    mocks.remove.mockReturnValueOnce(request.promise)
    const first = store.remove(1)
    await expect(store.remove(1)).resolves.toBe(false)
    request.resolve(undefined)
    await expect(first).resolves.toBe(true)
    expect(store.byId(1)).toBeUndefined()

    await store.fetchDetail(2)
    mocks.remove.mockResolvedValueOnce(undefined)
    await store.remove(2)
    expect(store.activeNoteId).toBeNull()
    mocks.remove.mockRejectedValueOnce(apiError('删除失败'))
    await expect(store.remove(3)).rejects.toMatchObject({ message: '删除失败' })
    expect(store.mutationPendingIds.has('3')).toBe(false)
  })

  it('移动笔记提交目标组完整顺序，更新实体与当前详情并拦截重复操作', async () => {
    const store = useNotesStore()
    await store.fetchNotes()
    await store.fetchDetail(1)
    const moved = [
      { ...at(copyMarkdownNoteFixtures(), 1), position: 0 },
      { ...at(copyMarkdownNoteFixtures(), 0), folder_id: 1, position: 1 },
    ]
    const request = deferred<Note[]>()
    mocks.moveNote.mockReturnValueOnce(request.promise)
    const input = { folder_id: 1, ordered_ids: [2, 1] }
    const first = store.moveNote(1, input)
    await expect(store.moveNote(1, input)).resolves.toBeUndefined()
    request.resolve(moved)
    await expect(first).resolves.toEqual(moved)
    expect(mocks.moveNote).toHaveBeenCalledWith(1, input)
    expect(store.byId(1)).toMatchObject({ folder_id: 1, position: 1 })
    expect(store.activeDetail).toMatchObject({ folder_id: 1, position: 1 })
    expect(store.mutationPendingIds.has('note:move:1')).toBe(false)

    store.activeDetail = null
    mocks.moveNote.mockResolvedValueOnce([
      { ...at(copyMarkdownNoteFixtures(), 0), folder_id: null, position: 0 },
    ])
    await store.moveNote(1, { folder_id: null, ordered_ids: [1, 3] })
    expect(store.byId(1)?.folder_id).toBeNull()
    expect(store.activeDetail).toBeNull()
    mocks.moveNote.mockRejectedValueOnce(apiError('移动失败'))
    await expect(store.moveNote(1, { ordered_ids: [1] })).rejects.toMatchObject({
      message: '移动失败',
    })
    expect(store.mutationPendingIds.has('note:move:1')).toBe(false)
  })

  it('移动文件夹更新同级实体、防重并在失败后释放锁', async () => {
    const store = useNotesStore()
    await store.fetchFolders()
    const moved = [{ ...at(folderFixtures, 2), parent_id: 1, position: 1 }]
    const request = deferred<Folder[]>()
    mocks.moveFolder.mockReturnValueOnce(request.promise)
    const input = { parent_id: 1, ordered_ids: [2, 3] }
    const first = store.moveFolder(3, input)
    await expect(store.moveFolder(3, input)).resolves.toBeUndefined()
    request.resolve(moved)
    await expect(first).resolves.toEqual(moved)
    expect(mocks.moveFolder).toHaveBeenCalledWith(3, input)
    expect(store.folders.find((folder) => folder.id === 3)).toMatchObject({
      parent_id: 1,
      position: 1,
    })
    expect(store.mutationPendingIds.has('folder:move:3')).toBe(false)
    mocks.moveFolder.mockRejectedValueOnce(apiError('移动文件夹失败'))
    await expect(store.moveFolder(3, input)).rejects.toMatchObject({
      message: '移动文件夹失败',
    })
    expect(store.mutationPendingIds.has('folder:move:3')).toBe(false)
  })

  it('文件夹增改删均接入接口、更新顺序并释放重复提交锁', async () => {
    const store = useNotesStore()
    await store.fetchFolders()
    const input: FolderInput = { name: '归档', parent_id: null }
    const created: Folder = { ...at(folderFixtures, 0), ...input, id: 4, position: 2 }
    const request = deferred<Folder>()
    mocks.createFolder.mockReturnValueOnce(request.promise)
    const creating = store.createFolder(input)
    await expect(store.createFolder(input)).resolves.toBeUndefined()
    request.resolve(created)
    await expect(creating).resolves.toEqual(created)
    expect(store.orderedFolders.map((folder) => folder.id)).toEqual([1, 2, 3, 4])
    mocks.createFolder.mockRejectedValueOnce(apiError('文件夹新建失败'))
    await expect(store.createFolder(input)).rejects.toMatchObject({ message: '文件夹新建失败' })

    const updating = deferred<Folder>()
    mocks.updateFolder.mockReturnValueOnce(updating.promise)
    const firstUpdate = store.updateFolder(1, { name: '工作归档' })
    await expect(store.updateFolder(1, { name: '重复' })).resolves.toBeUndefined()
    const updated = { ...at(folderFixtures, 0), name: '工作归档' }
    updating.resolve(updated)
    await expect(firstUpdate).resolves.toEqual(updated)
    expect(store.folders.find((folder) => folder.id === 1)?.name).toBe('工作归档')
    mocks.updateFolder.mockRejectedValueOnce(apiError('文件夹更新失败'))
    await expect(store.updateFolder(1, { name: '失败' })).rejects.toMatchObject({
      message: '文件夹更新失败',
    })

    const removing = deferred<undefined>()
    mocks.removeFolder.mockReturnValueOnce(removing.promise)
    const firstRemove = store.removeFolder(1)
    await expect(store.removeFolder(1)).resolves.toBe(false)
    removing.resolve(undefined)
    await expect(firstRemove).resolves.toBe(true)
    expect(store.folders.some((folder) => folder.id === 1)).toBe(false)
    mocks.removeFolder.mockRejectedValueOnce(apiError('文件夹删除失败'))
    await expect(store.removeFolder(2)).rejects.toMatchObject({ message: '文件夹删除失败' })
    expect(store.mutationPendingIds.has('folder:2')).toBe(false)
  })

  it('标题索引与反向链接随列表构建，无关筛选保持引用相等，正文变更后失效', async () => {
    const store = useNotesStore()
    await store.fetchNotes()

    const firstIndex = store.titleIndex
    const firstBacklinks = store.backlinksById
    expect(firstIndex.get('项目决策记录')).toEqual([1])
    expect(firstIndex.get('会议清单')).toEqual([2])
    expect(firstIndex.get('阅读摘记')).toEqual([3])
    // 夹具正文没有互链，反向链接索引为空。
    expect(firstBacklinks.size).toBe(0)

    // 无关状态（筛选）变化时，缓存引用保持相等，即不重算。
    store.filters = { folder: 2, search: '决策' }
    expect(store.titleIndex).toBe(firstIndex)
    expect(store.backlinksById).toBe(firstBacklinks)

    // 正文变更后缓存失效：笔记 2 引用笔记 1，笔记 1 出现一条反向链接。
    store.itemsById = {
      '1': at(copyMarkdownNoteFixtures(), 0),
      '2': {
        ...at(copyMarkdownNoteFixtures(), 1),
        content_md: '参考 [[项目决策记录]] 与 [[会议清单]]。',
      },
      '3': at(copyMarkdownNoteFixtures(), 2),
    }
    expect(store.titleIndex).not.toBe(firstIndex)
    expect(store.backlinksById).not.toBe(firstBacklinks)
    expect(store.backlinksById.get(1)?.map((note) => note.id)).toEqual([2])
    // 自引用不形成反向链接；笔记 2 引用自身标题，键缺失。
    expect(store.backlinksById.get(2)).toBeUndefined()
  })

  it('重名标题只映射到多个主键且不建立反向链接', async () => {
    const store = useNotesStore()
    const notes = copyMarkdownNoteFixtures()
    notes[1] = { ...at(notes, 1), content_md: '参考 [[项目决策记录]]。' }
    const duplicated = { ...at(notes, 2), id: 4, title: '项目决策记录' }
    mocks.list.mockResolvedValueOnce([...notes, duplicated])
    await store.fetchNotes()
    expect(store.titleIndex.get('项目决策记录')).toEqual([1, 4])
    // 标题重名时按约定不建立反向链接，避免指向歧义。
    expect(store.backlinksById.get(1)).toBeUndefined()
    expect(store.backlinksById.get(4)).toBeUndefined()
  })

  it('共享列表处理首次加载、刷新、过期响应与失败重试', async () => {
    const store = useNotesStore()
    const sharedFirst = {
      id: 11,
      title: '第一篇共享',
      content_text: '摘要一',
      author: { id: 2, username: 'bob' },
      updated_at: '2026-12-01T08:00:00Z',
      is_public: true,
    }
    const sharedSecond = { ...sharedFirst, id: 12, title: '第二篇共享' }
    mocks.listShared.mockResolvedValueOnce({
      count: 2,
      next: '/notes/shared/?page=2',
      previous: null,
      results: [sharedFirst],
    })
    const filters = { search: ' 关键词 ', author: 'bob', title: '' }
    await store.fetchSharedNotes(filters)
    expect(mocks.listShared).toHaveBeenCalledWith(filters)
    expect(store.sharedNotes).toEqual([sharedFirst])
    expect(store.sharedNext).toBe('/notes/shared/?page=2')
    expect(store.sharedRequest.status).toBe('success')

    const refreshing = deferred<{
      count: number
      next: string | null
      previous: string | null
      results: (typeof sharedFirst)[]
    }>()
    mocks.listShared.mockReturnValueOnce(refreshing.promise)
    const refreshPromise = store.fetchSharedNotes(filters)
    expect(store.sharedRequest.status).toBe('refreshing')
    refreshing.resolve({ count: 1, next: null, previous: null, results: [sharedSecond] })
    await refreshPromise
    expect(store.sharedNotes).toEqual([sharedSecond])
    expect(store.sharedNext).toBeNull()

    const stale = deferred<{
      count: number
      next: null
      previous: null
      results: (typeof sharedFirst)[]
    }>()
    const latest = deferred<{
      count: number
      next: null
      previous: null
      results: (typeof sharedFirst)[]
    }>()
    mocks.listShared.mockReturnValueOnce(stale.promise).mockReturnValueOnce(latest.promise)
    const staleFetch = store.fetchSharedNotes(filters)
    const latestFetch = store.fetchSharedNotes(filters)
    latest.resolve({ count: 1, next: null, previous: null, results: [sharedSecond] })
    await latestFetch
    stale.resolve({ count: 1, next: null, previous: null, results: [sharedFirst] })
    await staleFetch
    expect(store.sharedNotes).toEqual([sharedSecond])

    const staleError = deferred<never>()
    const latestError = deferred<never>()
    mocks.listShared
      .mockReturnValueOnce(staleError.promise)
      .mockReturnValueOnce(latestError.promise)
    const staleErrorFetch = store.fetchSharedNotes(filters)
    const latestErrorFetch = store.fetchSharedNotes(filters)
    staleError.reject(apiError('过期错误'))
    await expect(staleErrorFetch).resolves.toBeUndefined()
    expect(store.sharedRequest.error).toBeNull()
    latestError.reject(apiError('最新错误'))
    await expect(latestErrorFetch).rejects.toMatchObject({ message: '最新错误' })
    expect(store.sharedRequest.status).toBe('error')
    expect(store.sharedRequest.error?.message).toBe('最新错误')

    mocks.listShared.mockResolvedValueOnce({ count: 0, next: null, previous: null, results: [] })
    await store.fetchSharedNotes({ search: '', author: '', title: '' })
    expect(store.sharedRequest.status).toBe('success')
    expect(store.sharedRequest.error).toBeNull()
  })

  it('共享列表加载更多追加下一页、拦截重复提交并在失败时释放状态', async () => {
    const store = useNotesStore()
    const first = {
      id: 11,
      title: '第一篇共享',
      content_text: '',
      author: { id: 2, username: 'bob' },
      updated_at: '2026-12-01T08:00:00Z',
      is_public: true,
    }
    const second = { ...first, id: 12 }
    await expect(store.loadMoreShared()).resolves.toBeUndefined()
    mocks.listShared.mockResolvedValueOnce({
      count: 2,
      next: '/notes/shared/?page=2',
      previous: null,
      results: [first],
    })
    await store.fetchSharedNotes({ search: '', author: '', title: '' })

    const request = deferred<{
      count: number
      next: string | null
      previous: string | null
      results: (typeof first)[]
    }>()
    mocks.listSharedNext.mockReturnValueOnce(request.promise)
    const loading = store.loadMoreShared()
    expect(store.sharedLoadingMore).toBe(true)
    await expect(store.loadMoreShared()).resolves.toBeUndefined()
    request.resolve({ count: 2, next: null, previous: null, results: [second] })
    await loading
    expect(mocks.listSharedNext).toHaveBeenCalledWith('/notes/shared/?page=2')
    expect(store.sharedNotes).toEqual([first, second])
    expect(store.sharedNext).toBeNull()
    expect(store.sharedLoadingMore).toBe(false)

    mocks.listShared.mockResolvedValueOnce({
      count: 1,
      next: '/notes/shared/?page=3',
      previous: null,
      results: [first],
    })
    await store.fetchSharedNotes({ search: '', author: '', title: '' })
    mocks.listSharedNext.mockRejectedValueOnce(apiError('加载失败'))
    await expect(store.loadMoreShared()).rejects.toMatchObject({ message: '加载失败' })
    expect(store.sharedLoadingMore).toBe(false)
  })

  it('共享详情处理成功、失败、过期响应与清空', async () => {
    const store = useNotesStore()
    const detail = {
      id: 11,
      title: '共享详情',
      content_text: '摘要',
      author: { id: 2, username: 'bob' },
      updated_at: '2026-12-01T08:00:00Z',
      is_public: true,
      content_md: '# 正文',
      resolved_plugins: { mermaid: true },
    }
    mocks.getShared.mockResolvedValueOnce(detail)
    await expect(store.fetchSharedDetail(11)).resolves.toEqual(detail)
    expect(store.sharedDetail).toEqual(detail)
    expect(store.sharedDetailRequest.status).toBe('success')

    mocks.getShared.mockRejectedValueOnce(apiError('详情失败'))
    await expect(store.fetchSharedDetail(12)).rejects.toMatchObject({ message: '详情失败' })
    expect(store.sharedDetailRequest.error?.message).toBe('详情失败')

    const stale = deferred<typeof detail>()
    mocks.getShared.mockReturnValueOnce(stale.promise)
    const staleFetch = store.fetchSharedDetail(11)
    store.clearSharedDetail()
    stale.resolve(detail)
    await expect(staleFetch).resolves.toBeUndefined()
    expect(store.sharedDetail).toBeNull()
    expect(store.sharedDetailRequest.status).toBe('idle')

    const staleError = deferred<typeof detail>()
    mocks.getShared.mockReturnValueOnce(staleError.promise)
    const staleErrorFetch = store.fetchSharedDetail(11)
    store.clearSharedDetail()
    staleError.reject(apiError('过期详情错误'))
    await expect(staleErrorFetch).resolves.toBeUndefined()
    expect(store.sharedDetailRequest.error).toBeNull()
  })

  it('复制共享笔记写入自己的列表索引并透传失败', async () => {
    const store = useNotesStore()
    const copied = { ...at(copyMarkdownNoteFixtures(), 0), id: 15, title: '共享副本' }
    mocks.copyShared.mockResolvedValueOnce(copied)

    await expect(store.copySharedNote(11)).resolves.toEqual(copied)
    expect(mocks.copyShared).toHaveBeenCalledWith(11)
    expect(store.byId(15)).toEqual(copied)

    mocks.copyShared.mockRejectedValueOnce(apiError('复制失败'))
    await expect(store.copySharedNote(11)).rejects.toMatchObject({ message: '复制失败' })
  })

  it('跨用户共享索引按作者标题聚合，失败时保留已有索引', async () => {
    const store = useNotesStore()
    expect(store.sharedIndex.size).toBe(0)

    mocks.getSharedIndex.mockResolvedValueOnce([
      { id: 7, username: 'alice', title: ' 公开 ' },
      { id: 8, username: 'alice', title: '公开' },
      { id: 9, username: 'bob', title: '公开' },
    ])
    await expect(store.fetchSharedIndex()).resolves.toBeUndefined()
    expect(store.sharedIndex.get('alice\u0000公开')).toEqual([7, 8])
    expect(store.sharedIndex.get('bob\u0000公开')).toEqual([9])

    mocks.getSharedIndex.mockRejectedValueOnce(apiError('索引失败'))
    await expect(store.fetchSharedIndex()).resolves.toBeUndefined()
    expect(store.sharedIndex.get('alice\u0000公开')).toEqual([7, 8])
  })

  it('共享路径索引按用户名/文件夹/标题聚合并在失败时保留旧值', async () => {
    const store = useNotesStore()
    mocks.getSharedFolders.mockResolvedValueOnce([
      { id: 7, username: 'alice', title: '公开', folder_path: ['目录', '子'] },
      { id: 8, username: 'alice', title: '根笔记', folder_path: [] },
      { id: 9, username: 'alice', title: '私有目录公开', folder_path: null },
    ])
    await expect(store.fetchSharedFolders()).resolves.toBeUndefined()
    expect(store.sharedPathIndex.get('alice\u0000目录\u0000子\u0001公开')).toEqual([7])
    expect(store.sharedPathIndex.size).toBe(1)
    expect(store.sharedFolderPaths.get(7)).toBe('目录/子')
    expect(store.sharedFoldersRequest.status).toBe('success')

    mocks.getSharedFolders.mockRejectedValueOnce(apiError('路径索引失败'))
    await expect(store.fetchSharedFolders()).resolves.toBeUndefined()
    expect(store.sharedPathIndex.size).toBe(1)
    expect(store.sharedFoldersRequest.status).toBe('error')
  })

  it('自己的路径索引随笔记与文件夹构建', async () => {
    const store = useNotesStore()
    mocks.list.mockResolvedValueOnce([
      { ...at(copyMarkdownNoteFixtures(), 0), id: 21, title: '目标', folder_id: 1 },
      { ...at(copyMarkdownNoteFixtures(), 0), id: 22, title: '深层', folder_id: 2 },
    ])
    mocks.listFolders.mockResolvedValueOnce(foldersCopy())
    await store.fetchNotes()
    await store.fetchFolders()
    expect(store.ownPathIndex.get(ownPathIndexKey(['工作'], '目标'))).toEqual([21])
    expect(store.ownPathIndex.get(ownPathIndexKey(['工作', '项目'], '深层'))).toEqual([22])
  })

  it('共享正文按主键缓存、并发去重并暴露缓存块计数', async () => {
    const store = useNotesStore()
    const detail = {
      id: 11,
      title: '共享详情',
      content_text: '摘要',
      author: { id: 2, username: 'bob' },
      updated_at: '2026-12-01T08:00:00Z',
      is_public: true,
      content_md: '段落 ^blk\n\n另一段 ^blk',
      resolved_plugins: { mermaid: true },
    }
    expect(store.cachedSharedBlockCount(11, 'blk')).toBeUndefined()
    const request = deferred<typeof detail>()
    mocks.getShared.mockReturnValueOnce(request.promise)
    const first = store.loadSharedContent(11)
    const second = store.loadSharedContent(11)
    expect(mocks.getShared).toHaveBeenCalledTimes(1)
    request.resolve(detail)
    await expect(first).resolves.toEqual(detail)
    await expect(second).resolves.toEqual(detail)
    expect(store.cachedSharedBlockCount(11, 'blk')).toBe(2)
    expect(store.cachedSharedBlockCount(11, 'missing')).toBe(0)
    await expect(store.loadSharedContent(11)).resolves.toEqual(detail)
    expect(mocks.getShared).toHaveBeenCalledTimes(1)
  })
})
