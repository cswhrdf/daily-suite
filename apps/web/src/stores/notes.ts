import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ApiError } from '@/api/errors'
import {
  create as createFolder,
  list as listFolders,
  move as moveFolder,
  remove as removeFolder,
  update as updateFolder,
  type Folder,
  type FolderInput,
  type FolderMoveInput,
  type FolderPatch,
} from '@/api/folders'
import {
  copyShared as copySharedNoteApi,
  create as createNote,
  get as getNote,
  getShared as getSharedNote,
  getSharedFolders as getSharedFoldersApi,
  getSharedIndex as getSharedIndexApi,
  list as listNotes,
  listShared as listSharedNotes,
  listSharedNext as listSharedNotesNext,
  move as moveNote,
  remove as removeNote,
  update as updateNote,
  type Note,
  type NoteDetail,
  type NoteInput,
  type NoteMoveInput,
  type NotePatch,
  type SharedNote,
  type SharedNoteDetail,
} from '@/api/notes'
import { createRequestState, type RequestState } from '@/types/request'
import { countBlockId } from '@/utils/noteBlocks'
import {
  ids as entityIds,
  itemsById as indexById,
  mutationPendingIds as createMutationPendingIds,
  removeKeysFrom,
  upsertInto,
} from '@/utils/normalize'
import { backlinksOf, buildSharedIndex, buildTitleIndex } from '@/utils/noteGraph'
import {
  buildOwnPathIndex,
  buildSharedFolderPathIndex,
  buildSharedFolderPathMap,
} from '@/utils/noteResolution'
import { buildFolderTree, flattenFolderTree } from '@/utils/notes'

const CREATE_NOTE_KEY = 'note:create'
const CREATE_FOLDER_KEY = 'folder:create'

export interface NoteFilters {
  folder: number | null
  search: string
}

export interface SharedNoteFilters {
  search: string
  author: string
  title: string
}

/** 最近一次笔记保存冲突：记录冲突笔记与服务端当前版本，供视图恢复/覆盖使用。 */
export interface NoteSaveConflict {
  noteId: number
  currentVersion: number | null
}

function entityKey(id: number): string {
  return String(id)
}

function byPosition(left: Note, right: Note): number {
  return left.position - right.position || left.id - right.id
}

/** 笔记、文件夹与当前详情共享的请求状态。 */
export const useNotesStore = defineStore('notes', () => {
  const itemsById = ref<Record<string, Note>>({})
  const ids = ref<string[]>([])
  const folders = ref<Folder[]>([])
  const filters = ref<NoteFilters>({ folder: null, search: '' })
  const listRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const foldersRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const detailRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const activeNoteId = ref<number | null>(null)
  const activeDetail = ref<NoteDetail | null>(null)
  const lastSaveError = ref<ApiError | null>(null)
  const saveConflict = ref<NoteSaveConflict | null>(null)
  const mutationPendingIds = ref(createMutationPendingIds())
  const sharedNotes = ref<SharedNote[]>([])
  const sharedNext = ref<string | null>(null)
  const sharedRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const sharedDetail = ref<SharedNoteDetail | null>(null)
  const sharedDetailRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const sharedLoadingMore = ref(false)
  const sharedIndex = ref<ReadonlyMap<string, readonly number[]>>(new Map())
  const sharedPathIndex = ref<ReadonlyMap<string, readonly number[]>>(new Map())
  const sharedFolderPaths = ref<ReadonlyMap<number, string>>(new Map())
  const sharedFoldersRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const sharedContentCache = new Map<number, SharedNoteDetail>()
  const sharedContentPending = new Map<number, Promise<SharedNoteDetail>>()
  let listSequence = 0
  let detailSequence = 0
  let sharedListSequence = 0
  let sharedDetailSequence = 0

  const ordered = computed<Note[]>(() =>
    ids.value
      .flatMap((id) => {
        const note = itemsById.value[id]
        return note === undefined ? [] : [note]
      })
      .sort(byPosition),
  )
  const visible = computed<Note[]>(() => {
    const search = filters.value.search.trim().toLocaleLowerCase()
    return ordered.value.filter((note) => {
      const matchesFolder = filters.value.folder === null || note.folder_id === filters.value.folder
      const matchesSearch =
        search === '' ||
        note.title.toLocaleLowerCase().includes(search) ||
        note.content_text.toLocaleLowerCase().includes(search) ||
        note.content_md.toLocaleLowerCase().includes(search)
      return matchesFolder && matchesSearch
    })
  })
  const byId = computed(() => (id: Note['id']) => itemsById.value[entityKey(id)])
  const orderedFolders = computed<Folder[]>(() =>
    [...folders.value].sort((left, right) => left.position - right.position || left.id - right.id),
  )
  const folderTree = computed(() => buildFolderTree(orderedFolders.value))
  const flatFolders = computed(() => flattenFolderTree(folderTree.value))
  /** 标题 → 主键列表的索引，互链渲染解析标题用；仅依赖 ordered，筛选变化不触发重算。 */
  const titleIndex = computed(() => buildTitleIndex(ordered.value))
  /** 自己的「文件夹路径 + 标题」索引，供 L4 路径引用消歧同名标题。 */
  const ownPathIndex = computed(() => buildOwnPathIndex(ordered.value, folders.value))
  /**
   * 每篇笔记的反向链接列表（正文唯一引用该笔记标题、且标题唯一的笔记）；
   * 只收录有反向链接的笔记，无反链时键缺失，读取方用 `get(id) ?? []` 兜底。
   */
  const backlinksById = computed(() => {
    const index = new Map<number, Note[]>()
    for (const note of ordered.value) {
      const links = backlinksOf(ordered.value, note.id)
      if (links.length > 0) {
        index.set(note.id, links)
      }
    }
    return index
  })

  function upsertMany(notes: readonly Note[]): void {
    const next = upsertInto({ items: itemsById.value, ids: ids.value }, notes, (note) =>
      entityKey(note.id),
    )
    itemsById.value = next.items
    ids.value = next.ids
  }

  async function fetchFolders(): Promise<void> {
    foldersRequest.value.status =
      foldersRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    foldersRequest.value.error = null
    try {
      folders.value = await listFolders()
      foldersRequest.value.status = 'success'
      foldersRequest.value.lastLoadedAt = Date.now()
    } catch (error: unknown) {
      const apiError = error as ApiError
      foldersRequest.value.status = 'error'
      foldersRequest.value.error = apiError
      throw apiError
    }
  }

  async function fetchNotes(nextFilters: NoteFilters = filters.value): Promise<void> {
    const sequence = ++listSequence
    filters.value = { ...nextFilters }
    listRequest.value.status = listRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    listRequest.value.error = null
    try {
      // 树的每个拖拽落点都需要目标组全量主键，自动续页后再一次性替换本地索引。
      const notes = await listNotes({ ordering: 'position' })
      if (sequence !== listSequence) {
        return
      }
      itemsById.value = indexById(notes, (note) => entityKey(note.id))
      ids.value = entityIds(notes, (note) => entityKey(note.id))
      listRequest.value.status = 'success'
      listRequest.value.lastLoadedAt = Date.now()
    } catch (error: unknown) {
      if (sequence !== listSequence) {
        return
      }
      const apiError = error as ApiError
      listRequest.value.status = 'error'
      listRequest.value.error = apiError
      throw apiError
    }
  }

  async function fetchDetail(id: Note['id']): Promise<NoteDetail | undefined> {
    const sequence = ++detailSequence
    activeNoteId.value = id
    activeDetail.value = null
    detailRequest.value.status = 'loading'
    detailRequest.value.error = null
    try {
      const detail = await getNote(id)
      if (sequence !== detailSequence) {
        return undefined
      }
      activeDetail.value = detail
      upsertMany([detail])
      detailRequest.value.status = 'success'
      detailRequest.value.lastLoadedAt = Date.now()
      return detail
    } catch (error: unknown) {
      if (sequence !== detailSequence) {
        return undefined
      }
      const apiError = error as ApiError
      detailRequest.value.status = 'error'
      detailRequest.value.error = apiError
      throw apiError
    }
  }

  function clearDetail(): void {
    detailSequence += 1
    activeNoteId.value = null
    activeDetail.value = null
    detailRequest.value = createRequestState<ApiError>()
  }

  async function fetchSharedNotes(filters: SharedNoteFilters): Promise<void> {
    const sequence = ++sharedListSequence
    sharedRequest.value.status =
      sharedRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    sharedRequest.value.error = null
    try {
      const page = await listSharedNotes({
        search: filters.search,
        author: filters.author,
        title: filters.title,
      })
      if (sequence !== sharedListSequence) {
        return
      }
      sharedNotes.value = [...page.results]
      sharedNext.value = page.next ?? null
      sharedRequest.value.status = 'success'
      sharedRequest.value.lastLoadedAt = Date.now()
    } catch (error: unknown) {
      if (sequence !== sharedListSequence) {
        return
      }
      const apiError = error as ApiError
      sharedRequest.value.status = 'error'
      sharedRequest.value.error = apiError
      throw apiError
    }
  }

  async function loadMoreShared(): Promise<void> {
    const next = sharedNext.value
    if (next === null || sharedLoadingMore.value) {
      return
    }
    sharedLoadingMore.value = true
    try {
      const page = await listSharedNotesNext(next)
      sharedNotes.value = [...sharedNotes.value, ...page.results]
      sharedNext.value = page.next ?? null
    } finally {
      sharedLoadingMore.value = false
    }
  }

  async function fetchSharedDetail(id: SharedNote['id']): Promise<SharedNoteDetail | undefined> {
    const sequence = ++sharedDetailSequence
    sharedDetail.value = null
    sharedDetailRequest.value.status = 'loading'
    sharedDetailRequest.value.error = null
    try {
      const detail = await getSharedNote(id)
      if (sequence !== sharedDetailSequence) {
        return undefined
      }
      sharedDetail.value = detail
      sharedDetailRequest.value.status = 'success'
      sharedDetailRequest.value.lastLoadedAt = Date.now()
      return detail
    } catch (error: unknown) {
      if (sequence !== sharedDetailSequence) {
        return undefined
      }
      const apiError = error as ApiError
      sharedDetailRequest.value.status = 'error'
      sharedDetailRequest.value.error = apiError
      throw apiError
    }
  }

  function clearSharedDetail(): void {
    sharedDetailSequence += 1
    sharedDetail.value = null
    sharedDetailRequest.value = createRequestState<ApiError>()
  }

  async function copySharedNote(id: SharedNote['id']): Promise<Note> {
    const note = await copySharedNoteApi(id)
    upsertMany([note])
    return note
  }

  async function fetchSharedIndex(): Promise<void> {
    try {
      sharedIndex.value = buildSharedIndex(await getSharedIndexApi())
    } catch {
      // 跨用户索引只是增强信息：失败时保留已有索引，未解析的链接按失效样式降级。
    }
  }

  /** 读取公开笔记路径索引；失败时保留已有索引，路径引用按失效样式降级。 */
  async function fetchSharedFolders(): Promise<void> {
    sharedFoldersRequest.value.status =
      sharedFoldersRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    sharedFoldersRequest.value.error = null
    try {
      const entries = await getSharedFoldersApi()
      sharedPathIndex.value = buildSharedFolderPathIndex(entries)
      sharedFolderPaths.value = buildSharedFolderPathMap(entries)
      sharedFoldersRequest.value.status = 'success'
      sharedFoldersRequest.value.lastLoadedAt = Date.now()
    } catch (error: unknown) {
      // 跨用户路径索引同样只是增强信息，失败不阻断页面加载。
      sharedFoldersRequest.value.status = 'error'
      sharedFoldersRequest.value.error = error as ApiError
    }
  }

  /** 读取并缓存共享笔记详情，供嵌入块异步渲染与块 ID 校验复用（并发去重）。 */
  function loadSharedContent(id: number): Promise<SharedNoteDetail> {
    const cached = sharedContentCache.get(id)
    if (cached !== undefined) {
      return Promise.resolve(cached)
    }
    const pending = sharedContentPending.get(id)
    if (pending !== undefined) {
      return pending
    }
    const request = getSharedNote(id)
      .then((detail) => {
        sharedContentCache.set(id, detail)
        return detail
      })
      .finally(() => {
        sharedContentPending.delete(id)
      })
    sharedContentPending.set(id, request)
    return request
  }

  /** 读取已缓存共享笔记的块 ID 出现次数；未缓存时返回 undefined 表示乐观放行。 */
  function cachedSharedBlockCount(id: number, blockId: string): number | undefined {
    const detail = sharedContentCache.get(id)
    return detail === undefined ? undefined : countBlockId(detail.content_md, blockId)
  }

  async function create(input: NoteInput): Promise<Note | undefined> {
    if (mutationPendingIds.value.has(CREATE_NOTE_KEY)) {
      return undefined
    }
    mutationPendingIds.value.add(CREATE_NOTE_KEY)
    try {
      const note = await createNote(input)
      upsertMany([note])
      return note
    } finally {
      mutationPendingIds.value.delete(CREATE_NOTE_KEY)
    }
  }

  async function update(id: Note['id'], input: NotePatch): Promise<NoteDetail | undefined> {
    const key = entityKey(id)
    if (itemsById.value[key] === undefined || mutationPendingIds.value.has(key)) {
      return undefined
    }
    mutationPendingIds.value.add(key)
    try {
      const detail = await updateNote(id, input)
      lastSaveError.value = null
      saveConflict.value = null
      upsertMany([detail])
      if (activeNoteId.value === id) {
        activeDetail.value = detail
        detailRequest.value.status = 'success'
        detailRequest.value.error = null
        detailRequest.value.lastLoadedAt = Date.now()
      }
      return detail
    } catch (error: unknown) {
      const apiError = error as ApiError
      lastSaveError.value = apiError
      saveConflict.value =
        apiError.kind === 'conflict'
          ? { noteId: id, currentVersion: apiError.currentVersion }
          : null
      throw apiError
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  async function moveNoteEntry(id: Note['id'], input: NoteMoveInput): Promise<Note[] | undefined> {
    const key = `note:move:${entityKey(id)}`
    if (mutationPendingIds.value.has(key)) {
      return undefined
    }
    mutationPendingIds.value.add(key)
    try {
      const notes = await moveNote(id, input)
      upsertMany(notes)
      const moved = notes.find((note) => note.id === id)
      if (activeNoteId.value === id && activeDetail.value !== null && moved !== undefined) {
        activeDetail.value = {
          ...activeDetail.value,
          folder_id: moved.folder_id,
          position: moved.position,
        }
      }
      return notes
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  async function remove(id: Note['id']): Promise<boolean> {
    const key = entityKey(id)
    if (itemsById.value[key] === undefined || mutationPendingIds.value.has(key)) {
      return false
    }
    mutationPendingIds.value.add(key)
    try {
      await removeNote(id)
      const next = removeKeysFrom({ items: itemsById.value, ids: ids.value }, [key])
      itemsById.value = next.items
      ids.value = next.ids
      if (activeNoteId.value === id) {
        clearDetail()
      }
      return true
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  async function createFolderEntry(input: FolderInput): Promise<Folder | undefined> {
    if (mutationPendingIds.value.has(CREATE_FOLDER_KEY)) {
      return undefined
    }
    mutationPendingIds.value.add(CREATE_FOLDER_KEY)
    try {
      const folder = await createFolder(input)
      folders.value = [...folders.value, folder]
      return folder
    } finally {
      mutationPendingIds.value.delete(CREATE_FOLDER_KEY)
    }
  }

  async function updateFolderEntry(
    id: Folder['id'],
    input: FolderPatch,
  ): Promise<Folder | undefined> {
    const key = `folder:${entityKey(id)}`
    if (mutationPendingIds.value.has(key)) {
      return undefined
    }
    mutationPendingIds.value.add(key)
    try {
      const folder = await updateFolder(id, input)
      folders.value = folders.value.map((item) => (item.id === id ? folder : item))
      return folder
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  async function moveFolderEntry(
    id: Folder['id'],
    input: FolderMoveInput,
  ): Promise<Folder[] | undefined> {
    const key = `folder:move:${entityKey(id)}`
    if (mutationPendingIds.value.has(key)) {
      return undefined
    }
    mutationPendingIds.value.add(key)
    try {
      const moved = await moveFolder(id, input)
      const movedById = new Map(moved.map((folder) => [folder.id, folder]))
      folders.value = folders.value.map((folder) => movedById.get(folder.id) ?? folder)
      return moved
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  async function removeFolderEntry(id: Folder['id']): Promise<boolean> {
    const key = `folder:${entityKey(id)}`
    if (mutationPendingIds.value.has(key)) {
      return false
    }
    mutationPendingIds.value.add(key)
    try {
      await removeFolder(id)
      folders.value = folders.value.filter((folder) => folder.id !== id)
      return true
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  return {
    itemsById,
    ids,
    folders,
    filters,
    listRequest,
    foldersRequest,
    detailRequest,
    activeNoteId,
    activeDetail,
    lastSaveError,
    saveConflict,
    sharedFolderPaths,
    sharedFoldersRequest,
    mutationPendingIds,
    sharedNotes,
    sharedNext,
    sharedRequest,
    sharedDetail,
    sharedDetailRequest,
    sharedLoadingMore,
    sharedIndex,
    sharedPathIndex,
    ordered,
    visible,
    byId,
    orderedFolders,
    folderTree,
    flatFolders,
    titleIndex,
    ownPathIndex,
    backlinksById,
    fetchFolders,
    fetchNotes,
    fetchDetail,
    clearDetail,
    fetchSharedNotes,
    loadMoreShared,
    fetchSharedDetail,
    clearSharedDetail,
    copySharedNote,
    fetchSharedIndex,
    fetchSharedFolders,
    loadSharedContent,
    cachedSharedBlockCount,
    create,
    update,
    moveNote: moveNoteEntry,
    remove,
    createFolder: createFolderEntry,
    updateFolder: updateFolderEntry,
    moveFolder: moveFolderEntry,
    removeFolder: removeFolderEntry,
  }
})
