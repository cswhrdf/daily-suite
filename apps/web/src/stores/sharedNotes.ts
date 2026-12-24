import { defineStore } from 'pinia'
import { ref, type Ref } from 'vue'

import type { ApiError } from '@/api/errors'
import {
  listSharedAuthorFolders,
  listSharedAuthorFoldersNext,
  listSharedAuthorNotes,
  listSharedAuthorNotesNext,
  listSharedAuthors,
  type SharedAuthorNote,
  type SharedAuthorSummary,
  type SharedFolderNode,
} from '@/api/notes'
import type { PaginatedPage } from '@/api/pagination'
import { createRequestState, type RequestState, type RequestStatus } from '@/types/request'

/** 共享目录单个节点子项的加载状态。 */
export interface SharedNodeState<T> {
  items: T[]
  next: string | null
  status: RequestStatus
  error: ApiError | null
  loadingMore: boolean
  loadedMore: boolean
}

/** 把文件夹节点路径转为查询参数：未分组桶用固定字面量，其余用路径 JSON。 */
export function sharedFolderParam(path: string[] | null): string {
  return path === null ? 'ungrouped' : JSON.stringify(path)
}

/** 笔记节点在 store 中的缓存键：作者名与文件夹参数以空字符分隔避免冲突。 */
export function sharedNodeKey(username: string, folderParam: string): string {
  return `${username}\u0000${folderParam}`
}

function emptyNodeState<T>(status: RequestStatus): SharedNodeState<T> {
  return {
    items: [],
    next: null,
    status,
    error: null,
    loadingMore: false,
    loadedMore: false,
  }
}

/** 加载节点首页：成功写入子项与下一页游标，失败记录错误并清空子项。 */
async function loadNode<T>(
  states: Ref<Record<string, SharedNodeState<T>>>,
  key: string,
  fetcher: () => Promise<PaginatedPage<T>>,
): Promise<void> {
  states.value = { ...states.value, [key]: emptyNodeState<T>('loading') }
  try {
    const page = await fetcher()
    states.value = {
      ...states.value,
      [key]: {
        items: [...page.results],
        next: page.next ?? null,
        status: 'success',
        error: null,
        loadingMore: false,
        loadedMore: false,
      },
    }
  } catch (error: unknown) {
    states.value = {
      ...states.value,
      [key]: { ...emptyNodeState<T>('error'), error: error as ApiError },
    }
  }
}

/** 跟随节点游标加载下一页并追加子项；失败保留旧子项并记录错误便于重试。 */
async function loadMoreNode<T>(
  states: Ref<Record<string, SharedNodeState<T>>>,
  key: string,
  fetcher: (url: string) => Promise<PaginatedPage<T>>,
): Promise<void> {
  const current = states.value[key]
  if (current === undefined || current.next === null || current.loadingMore) {
    return
  }
  const next = current.next
  states.value = { ...states.value, [key]: { ...current, loadingMore: true, error: null } }
  try {
    const page = await fetcher(next)
    states.value = {
      ...states.value,
      [key]: {
        ...current,
        items: [...current.items, ...page.results],
        next: page.next ?? null,
        status: 'success',
        error: null,
        loadingMore: false,
        loadedMore: true,
      },
    }
  } catch (error: unknown) {
    states.value = {
      ...states.value,
      [key]: { ...current, status: 'error', error: error as ApiError, loadingMore: false },
    }
  }
}

/** 共享笔记目录树状态：用户层 + 按节点缓存的文件夹层与笔记层。 */
export const useSharedNotesStore = defineStore('sharedNotes', () => {
  const authors = ref<SharedAuthorSummary[]>([])
  const authorsRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const authorFolders = ref<Record<string, SharedNodeState<SharedFolderNode>>>({})
  const folderNotes = ref<Record<string, SharedNodeState<SharedAuthorNote>>>({})

  /** 读取共享目录用户层（含自己的公开笔记）。 */
  async function fetchAuthors(): Promise<void> {
    authorsRequest.value.status =
      authorsRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    authorsRequest.value.error = null
    try {
      authors.value = await listSharedAuthors()
      authorsRequest.value.status = 'success'
      authorsRequest.value.lastLoadedAt = Date.now()
    } catch (error: unknown) {
      authorsRequest.value.status = 'error'
      authorsRequest.value.error = error as ApiError
    }
  }

  /** 读取某作者的文件夹节点首页（覆盖该用户已有缓存）。 */
  function loadAuthorFolders(username: string): Promise<void> {
    return loadNode(authorFolders, username, () => listSharedAuthorFolders(username))
  }

  /** 追加某作者文件夹节点的下一页。 */
  function loadMoreAuthorFolders(username: string): Promise<void> {
    return loadMoreNode(authorFolders, username, listSharedAuthorFoldersNext)
  }

  /** 读取某作者某文件夹节点下的笔记首页。 */
  function loadFolderNotes(username: string, folderParam: string): Promise<void> {
    return loadNode(folderNotes, sharedNodeKey(username, folderParam), () =>
      listSharedAuthorNotes(username, folderParam),
    )
  }

  /** 追加某文件夹节点下笔记的下一页。 */
  function loadMoreFolderNotes(username: string, folderParam: string): Promise<void> {
    return loadMoreNode(
      folderNotes,
      sharedNodeKey(username, folderParam),
      listSharedAuthorNotesNext,
    )
  }

  /** 清空文件夹层与笔记层缓存，用于顶栏刷新后按展开态重取。 */
  function clearTreeNodes(): void {
    authorFolders.value = {}
    folderNotes.value = {}
  }

  /** 清空全部共享目录状态。 */
  function reset(): void {
    authors.value = []
    authorsRequest.value = createRequestState<ApiError>()
    clearTreeNodes()
  }

  return {
    authors,
    authorsRequest,
    authorFolders,
    folderNotes,
    fetchAuthors,
    loadAuthorFolders,
    loadMoreAuthorFolders,
    loadFolderNotes,
    loadMoreFolderNotes,
    clearTreeNodes,
    reset,
  }
})
