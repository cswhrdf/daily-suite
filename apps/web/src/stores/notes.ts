import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ApiError } from '@/api/errors'
import {
  create as createFolder,
  list as listFolders,
  remove as removeFolder,
  update as updateFolder,
  type Folder,
  type FolderInput,
  type FolderPatch,
} from '@/api/folders'
import {
  create as createNote,
  get as getNote,
  listNext as listNextNotes,
  listPage as listNotePage,
  remove as removeNote,
  update as updateNote,
  type Note,
  type NoteDetail,
  type NoteInput,
  type NotePage,
  type NotePatch,
} from '@/api/notes'
import { createRequestState, type RequestState } from '@/types/request'
import {
  ids as entityIds,
  itemsById as indexById,
  mutationPendingIds as createMutationPendingIds,
  removeKeysFrom,
  upsertInto,
} from '@/utils/normalize'
import { buildFolderTree, flattenFolderTree } from '@/utils/notes'

const CREATE_NOTE_KEY = 'note:create'
const CREATE_FOLDER_KEY = 'folder:create'

export interface NoteFilters {
  folder: number | null
  search: string
}

interface NotePagination {
  count: number
  next: string | null
  previous: string | null
}

function emptyPagination(): NotePagination {
  return { count: 0, next: null, previous: null }
}

function entityKey(id: number): string {
  return String(id)
}

function byUpdatedAt(left: Note, right: Note): number {
  return right.updated_at.localeCompare(left.updated_at) || right.id - left.id
}

/** 笔记、文件夹与当前详情共享的请求状态。 */
export const useNotesStore = defineStore('notes', () => {
  const itemsById = ref<Record<string, Note>>({})
  const ids = ref<string[]>([])
  const folders = ref<Folder[]>([])
  const filters = ref<NoteFilters>({ folder: null, search: '' })
  const pagination = ref<NotePagination>(emptyPagination())
  const listRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const foldersRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const detailRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const activeNoteId = ref<number | null>(null)
  const activeDetail = ref<NoteDetail | null>(null)
  const loadingMore = ref(false)
  const mutationPendingIds = ref(createMutationPendingIds())
  let listSequence = 0
  let detailSequence = 0

  const ordered = computed<Note[]>(() =>
    ids.value
      .flatMap((id) => {
        const note = itemsById.value[id]
        return note === undefined ? [] : [note]
      })
      .sort(byUpdatedAt),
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
    loadingMore.value = false
    filters.value = { ...nextFilters }
    listRequest.value.status = listRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    listRequest.value.error = null
    try {
      const page = await listNotePage({
        ordering: '-updated_at',
        ...(nextFilters.folder === null ? {} : { folder: nextFilters.folder }),
        ...(nextFilters.search.trim() === '' ? {} : { search: nextFilters.search.trim() }),
      })
      if (sequence !== listSequence) {
        return
      }
      itemsById.value = indexById(page.results, (note) => entityKey(note.id))
      ids.value = entityIds(page.results, (note) => entityKey(note.id))
      pagination.value = {
        count: page.count,
        next: page.next ?? null,
        previous: page.previous ?? null,
      }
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

  async function loadMore(): Promise<void> {
    const next = pagination.value.next
    const sequence = listSequence
    if (next === null || loadingMore.value) {
      return
    }
    loadingMore.value = true
    try {
      const page: NotePage = await listNextNotes(next)
      if (sequence !== listSequence) {
        return
      }
      upsertMany(page.results)
      pagination.value = {
        count: page.count,
        next: page.next ?? null,
        previous: page.previous ?? null,
      }
    } catch (error: unknown) {
      if (sequence === listSequence) {
        listRequest.value.status = 'error'
        listRequest.value.error = error as ApiError
      }
      throw error
    } finally {
      if (sequence === listSequence) {
        loadingMore.value = false
      }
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
      upsertMany([detail])
      if (activeNoteId.value === id) {
        activeDetail.value = detail
        detailRequest.value.status = 'success'
        detailRequest.value.error = null
        detailRequest.value.lastLoadedAt = Date.now()
      }
      return detail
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
    pagination,
    listRequest,
    foldersRequest,
    detailRequest,
    activeNoteId,
    activeDetail,
    loadingMore,
    mutationPendingIds,
    ordered,
    visible,
    byId,
    orderedFolders,
    folderTree,
    flatFolders,
    fetchFolders,
    fetchNotes,
    loadMore,
    fetchDetail,
    clearDetail,
    create,
    update,
    remove,
    createFolder: createFolderEntry,
    updateFolder: updateFolderEntry,
    removeFolder: removeFolderEntry,
  }
})
