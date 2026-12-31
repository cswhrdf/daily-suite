/**
 * 样式模板自动保存调度器。
 *
 * 负责样式模板「名称 + CSS」草稿的自动落库：变化后防抖 1000ms 触发 create/update，
 * 输入法组合输入期间暂停，网络/服务端失败按退避序列重试，不可重试错误进入 `error`
 * 并停止自动保存等待显式重试；样式接口无版本语义，因此不设冲突态。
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
import type { NoteStyle } from '@/api/styles'

import {
  AUTOSAVE_DEBOUNCE_MS,
  AUTOSAVE_JUST_SAVED_MS,
  AUTOSAVE_RETRY_DELAYS_MS,
} from '@/composables/useNoteAutosave'

export type StyleAutosaveStatus = 'saved' | 'saving' | 'unsaved' | 'offline' | 'error'

/** 触发来源：手动（按钮/快捷键/重试）需要主动反馈，自动只在状态条呈现。 */
export type StyleAutosaveSource = 'auto' | 'manual'

export interface StyleAutosavePayload {
  readonly name: string
  readonly css: string
}

export interface StyleAutosaveSavedMeta {
  readonly source: StyleAutosaveSource
  readonly created: boolean
}

export interface UseStyleAutosaveOptions {
  /** 当前样式主键；新建态尚未创建时返回 null。 */
  readonly getStyleId: () => number | null
  /** 当前草稿载荷；名称为空等不可保存场景返回 null。 */
  readonly getPayload: () => StyleAutosavePayload | null
  /** 草稿是否偏离保存基线。 */
  readonly isDirty: () => boolean
  readonly saveCreate: (input: StyleAutosavePayload) => Promise<NoteStyle | undefined>
  readonly saveUpdate: (id: number, input: StyleAutosavePayload) => Promise<NoteStyle | undefined>
  readonly onSaved: (
    style: NoteStyle,
    payload: StyleAutosavePayload,
    meta: StyleAutosaveSavedMeta,
  ) => void
  readonly onError?: (error: ApiError, source: StyleAutosaveSource) => void
}

export interface StyleAutosaveController {
  readonly status: Readonly<Ref<StyleAutosaveStatus>>
  readonly justSaved: Readonly<Ref<boolean>>
  readonly saving: ComputedRef<boolean>
  readonly lastError: Readonly<Ref<ApiError | null>>
  /** `error` 态直接可用的错误文案；未出错时为空串。 */
  readonly errorMessage: Readonly<Ref<string>>
  /** 草稿变化后同步调度状态。 */
  readonly markChanged: () => void
  /** 立即保存（手动保存按钮 / 快捷键 / 离开保护）；有在途请求时复用同一个 Promise。 */
  readonly flush: (source: StyleAutosaveSource) => Promise<NoteStyle | undefined>
  /** `error` 态用户点击重试：清零退避计数并立即重新提交同一草稿。 */
  readonly retry: () => Promise<NoteStyle | undefined>
  /** 暂停防抖与重试计时器，离开确认等弹窗打开期间不再发起新的保存。 */
  readonly suspend: () => void
  /** 恢复被暂停的防抖与重试计时器，按当前状态重新排期。 */
  readonly resume: () => void
  /** 切换/新建/重置草稿时清理待执行任务与临时状态。 */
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

export function useStyleAutosave(options: UseStyleAutosaveOptions): StyleAutosaveController {
  const status = ref<StyleAutosaveStatus>('saved')
  const justSaved = ref(false)
  const lastError = ref<ApiError | null>(null)
  const errorMessage = ref('')
  const saving = computed(() => status.value === 'saving')
  let composing = false
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let justSavedTimer: ReturnType<typeof setTimeout> | null = null
  let savingPromise: Promise<NoteStyle | undefined> | null = null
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

  function scheduleDebounce(): void {
    clearDebounce()
    if (suspended) {
      return
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void attemptSave('auto')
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
      void attemptSave('auto')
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

  async function attemptSave(source: StyleAutosaveSource): Promise<NoteStyle | undefined> {
    clearDebounce()
    clearRetry()
    const payload = options.getPayload()
    if (payload === null || !options.isDirty()) {
      status.value = options.isDirty() ? 'unsaved' : 'saved'
      return undefined
    }
    const styleId = options.getStyleId()
    const created = styleId === null
    status.value = 'saving'
    clearJustSaved()
    const currentGeneration = generation
    const request = (async (): Promise<NoteStyle | undefined> => {
      try {
        const saved = created
          ? await options.saveCreate(payload)
          : await options.saveUpdate(styleId, payload)
        if (currentGeneration !== generation) {
          return undefined
        }
        if (saved === undefined) {
          if (options.isDirty()) {
            status.value = 'unsaved'
            scheduleDebounce()
          } else {
            status.value = 'saved'
          }
          return undefined
        }
        lastError.value = null
        errorMessage.value = ''
        retryAttempt = 0
        options.onSaved(saved, payload, { source, created })
        if (options.isDirty()) {
          status.value = 'unsaved'
          scheduleDebounce()
        } else {
          status.value = 'saved'
          scheduleJustSavedClear()
        }
        return saved
      } catch (error: unknown) {
        if (currentGeneration !== generation) {
          return undefined
        }
        const apiError = error as ApiError
        lastError.value = apiError
        errorMessage.value = apiError.message
        options.onError?.(apiError, source)
        if (isRetryable(apiError)) {
          status.value = 'offline'
          scheduleRetry()
        } else {
          status.value = 'error'
        }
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
    if (options.getPayload() === null || !options.isDirty()) {
      if (savingPromise !== null) {
        return
      }
      clearDebounce()
      clearRetry()
      status.value = options.isDirty() ? 'unsaved' : 'saved'
      return
    }
    if (
      composing ||
      savingPromise !== null ||
      status.value === 'offline' ||
      status.value === 'error'
    ) {
      return
    }
    status.value = 'unsaved'
    scheduleDebounce()
  }

  async function flush(source: StyleAutosaveSource): Promise<NoteStyle | undefined> {
    if (options.getPayload() === null) {
      clearDebounce()
      return undefined
    }
    if (!options.isDirty()) {
      clearDebounce()
      clearRetry()
      status.value = 'saved'
      return undefined
    }
    if (savingPromise !== null) {
      return savingPromise
    }
    return attemptSave(source)
  }

  async function retry(): Promise<NoteStyle | undefined> {
    retryAttempt = 0
    return flush('manual')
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
    lastError.value = null
    errorMessage.value = ''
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
    lastError: readonly(lastError),
    errorMessage: readonly(errorMessage),
    markChanged,
    flush,
    retry,
    suspend,
    resume,
    reset,
    dispose,
  }
}
