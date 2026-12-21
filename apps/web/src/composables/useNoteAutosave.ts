/**
 * 笔记正文自动保存调度器。
 *
 * 只负责已存在笔记的正文 `content_md`：用户编辑后防抖 1000ms 触发 PATCH，
 * IME 组合输入期间暂停，失败进入指数退避重试队列，409 版本冲突时停止自动保存
 * 并等待用户决策；成功只通过回调推进视图的保存基线，不直接回写编辑器内容。
 */
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  readonly,
  ref,
  type ComputedRef,
  type Ref,
} from 'vue'

import type { ApiError } from '@/api/errors'
import type { NoteDetail, NotePatch } from '@/api/notes'

export type NoteAutosaveStatus = 'saved' | 'saving' | 'unsaved' | 'offline' | 'conflict'

/** 正文自动保存防抖时长（毫秒）。 */
export const AUTOSAVE_DEBOUNCE_MS = 1000

/** 保存成功后顶栏短暂展示成功反馈的时长（毫秒）。 */
export const AUTOSAVE_JUST_SAVED_MS = 1500

/** 失败退避序列（毫秒）：1s → 2s → 5s → 10s → 30s 封顶。 */
export const AUTOSAVE_RETRY_DELAYS_MS = [1000, 2000, 5000, 10000, 30000] as const

export interface UseNoteAutosaveOptions {
  /** 当前可自动保存的笔记主键；新建态或无打开笔记时返回 null。 */
  readonly noteId: () => number | null
  readonly getContent: () => string
  readonly getSavedContent: () => string
  readonly getBaseVersion: () => number | null
  readonly saveContent: (noteId: number, input: NotePatch) => Promise<NoteDetail | undefined>
  readonly onSaved: (detail: NoteDetail, savedContent: string) => void
  readonly onConflict?: (currentVersion: number | null) => void
}

export interface NoteAutosaveController {
  readonly status: Readonly<Ref<NoteAutosaveStatus>>
  readonly justSaved: Readonly<Ref<boolean>>
  readonly saving: ComputedRef<boolean>
  readonly conflictVersion: Readonly<Ref<number | null>>
  readonly lastError: Readonly<Ref<ApiError | null>>
  /** 正文变化或撤销后同步调度状态。 */
  readonly markChanged: () => void
  /** 手动保存成功后告知调度器进入已保存态并展示反馈。 */
  readonly markSaved: () => void
  /** 外部保存链路遇到版本冲突时，让调度器同步进入冲突暂停态。 */
  readonly reportConflict: (currentVersion: number | null) => void
  /** 暂停防抖与重试计时器，离开确认等弹窗打开期间不再自动发起新的保存。 */
  readonly suspend: () => void
  /** 恢复被暂停的防抖与重试计时器，按当前状态重新排期。 */
  readonly resume: () => void
  /** 失焦、切视图或离开前立即保存当前正文；有在途请求时复用同一个 Promise。 */
  readonly flush: () => Promise<NoteDetail | undefined>
  /** 切换/加载笔记时清理待执行任务与临时状态。 */
  readonly reset: () => void
  /** 卸载时清理定时器与全局 IME 监听。 */
  readonly dispose: () => void
}

function retryDelay(attempt: number): number {
  if (attempt <= 0) {
    return AUTOSAVE_RETRY_DELAYS_MS[0]
  }
  if (attempt === 1) {
    return AUTOSAVE_RETRY_DELAYS_MS[1]
  }
  if (attempt === 2) {
    return AUTOSAVE_RETRY_DELAYS_MS[2]
  }
  if (attempt === 3) {
    return AUTOSAVE_RETRY_DELAYS_MS[3]
  }
  return AUTOSAVE_RETRY_DELAYS_MS[4]
}

function isRetryable(error: ApiError): boolean {
  return error.kind === 'network' || error.kind === 'server'
}

export function useNoteAutosave(options: UseNoteAutosaveOptions): NoteAutosaveController {
  const status = ref<NoteAutosaveStatus>('saved')
  const justSaved = ref(false)
  const conflictVersion = ref<number | null>(null)
  const lastError = ref<ApiError | null>(null)
  const saving = computed(() => status.value === 'saving')
  let composing = false
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let justSavedTimer: ReturnType<typeof setTimeout> | null = null
  let savingPromise: Promise<NoteDetail | undefined> | null = null
  let retryAttempt = 0
  let generation = 0
  let suspended = false

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  function clearRetry(): void {
    if (retryTimer !== null) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  function clearJustSaved(): void {
    if (justSavedTimer !== null) {
      clearTimeout(justSavedTimer)
      justSavedTimer = null
    }
    justSaved.value = false
  }

  function contentDirty(): boolean {
    return options.getContent() !== options.getSavedContent()
  }

  function scheduleDebounce(): void {
    clearDebounce()
    if (suspended) {
      return
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void attemptSave()
    }, AUTOSAVE_DEBOUNCE_MS)
  }

  function scheduleRetry(): void {
    clearRetry()
    if (suspended) {
      return
    }
    const delay = retryDelay(retryAttempt)
    retryAttempt += 1
    retryTimer = setTimeout(() => {
      retryTimer = null
      void attemptSave()
    }, delay)
  }

  function scheduleJustSavedClear(): void {
    clearJustSaved()
    justSaved.value = true
    justSavedTimer = setTimeout(() => {
      justSavedTimer = null
      justSaved.value = false
    }, AUTOSAVE_JUST_SAVED_MS)
  }

  async function attemptSave(): Promise<NoteDetail | undefined> {
    clearDebounce()
    clearRetry()
    const noteId = options.noteId()
    if (noteId === null) {
      return undefined
    }
    if (composing) {
      status.value = 'unsaved'
      return undefined
    }
    if (!contentDirty()) {
      status.value = 'saved'
      return undefined
    }
    if (savingPromise !== null) {
      return savingPromise
    }
    const baseVersion = options.getBaseVersion()
    if (baseVersion === null) {
      return undefined
    }
    const content = options.getContent()
    status.value = 'saving'
    clearJustSaved()
    const currentGeneration = generation
    const request = (async (): Promise<NoteDetail | undefined> => {
      try {
        const detail = await options.saveContent(noteId, {
          content_md: content,
          expected_version: baseVersion,
        })
        if (currentGeneration !== generation) {
          return undefined
        }
        if (detail === undefined) {
          if (contentDirty()) {
            status.value = 'unsaved'
            scheduleDebounce()
          } else {
            status.value = 'saved'
          }
          return undefined
        }
        lastError.value = null
        conflictVersion.value = null
        retryAttempt = 0
        options.onSaved(detail, content)
        if (contentDirty()) {
          status.value = 'unsaved'
          scheduleDebounce()
        } else {
          status.value = 'saved'
          scheduleJustSavedClear()
        }
        return detail
      } catch (error: unknown) {
        if (currentGeneration !== generation) {
          return undefined
        }
        const apiError = error as ApiError
        lastError.value = apiError
        if (apiError.kind === 'conflict') {
          status.value = 'conflict'
          conflictVersion.value = apiError.currentVersion
          clearDebounce()
          clearRetry()
          options.onConflict?.(apiError.currentVersion)
          return undefined
        }
        if (isRetryable(apiError)) {
          status.value = 'offline'
          scheduleRetry()
          return undefined
        }
        status.value = 'unsaved'
        return undefined
      } finally {
        if (currentGeneration === generation) {
          savingPromise = null
        }
      }
    })()
    savingPromise = request
    return request
  }

  function handleCompositionStart(): void {
    composing = true
    clearDebounce()
  }

  function handleCompositionEnd(): void {
    composing = false
    markChanged()
  }

  function markChanged(): void {
    if (!contentDirty()) {
      if (status.value === 'saving') {
        return
      }
      clearDebounce()
      clearRetry()
      if (status.value !== 'conflict') {
        status.value = 'saved'
      }
      return
    }
    if (
      options.noteId() === null ||
      composing ||
      status.value === 'conflict' ||
      savingPromise !== null ||
      status.value === 'offline'
    ) {
      return
    }
    status.value = 'unsaved'
    scheduleDebounce()
  }

  function markSaved(): void {
    clearDebounce()
    clearRetry()
    retryAttempt = 0
    lastError.value = null
    conflictVersion.value = null
    status.value = 'saved'
    scheduleJustSavedClear()
  }

  function reportConflict(currentVersion: number | null): void {
    clearDebounce()
    clearRetry()
    clearJustSaved()
    status.value = 'conflict'
    conflictVersion.value = currentVersion
  }

  async function flush(): Promise<NoteDetail | undefined> {
    if (options.noteId() === null || composing || status.value === 'conflict') {
      return undefined
    }
    if (!contentDirty()) {
      clearDebounce()
      return undefined
    }
    return attemptSave()
  }

  function suspend(): void {
    suspended = true
    clearDebounce()
    clearRetry()
  }

  function resume(): void {
    if (!suspended) {
      return
    }
    suspended = false
    if (status.value === 'offline') {
      scheduleRetry()
      return
    }
    if (status.value === 'unsaved') {
      scheduleDebounce()
    }
  }

  function reset(): void {
    generation += 1
    clearDebounce()
    clearRetry()
    clearJustSaved()
    savingPromise = null
    retryAttempt = 0
    conflictVersion.value = null
    lastError.value = null
    composing = false
    suspended = false
    status.value = 'saved'
  }

  function dispose(): void {
    generation += 1
    clearDebounce()
    clearRetry()
    clearJustSaved()
    savingPromise = null
    document.removeEventListener('compositionstart', handleCompositionStart)
    document.removeEventListener('compositionend', handleCompositionEnd)
  }

  document.addEventListener('compositionstart', handleCompositionStart)
  document.addEventListener('compositionend', handleCompositionEnd)
  if (getCurrentScope() !== undefined) {
    onScopeDispose(dispose)
  }

  return {
    status: readonly(status),
    justSaved: readonly(justSaved),
    saving,
    conflictVersion: readonly(conflictVersion),
    lastError: readonly(lastError),
    markChanged,
    markSaved,
    reportConflict,
    suspend,
    resume,
    flush,
    reset,
    dispose,
  }
}
