import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { ApiError } from '@/api/errors'
import type { NoteDetail, NotePatch } from '@/api/notes'
import {
  AUTOSAVE_DEBOUNCE_MS,
  AUTOSAVE_JUST_SAVED_MS,
  useNoteAutosave,
  type NoteAutosaveController,
} from '@/composables/useNoteAutosave'

import { copyMarkdownNoteFixtures, toNoteDetail } from '../fixtures/entities'
import { at } from '../utils/data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('composables/useNoteAutosave')
  void allure.layer('unit')
  void allure.severity('normal')
  vi.useFakeTimers()
})

const controllers: NoteAutosaveController[] = []

afterEach(() => {
  controllers.splice(0).forEach((controller) => {
    controller.dispose()
  })
  document.body.innerHTML = ''
  vi.useRealTimers()
})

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

function detailOf(version = 1, content = 'changed'): NoteDetail {
  return {
    ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
    content_md: content,
    version,
  }
}

function apiError(
  kind: ApiError['kind'],
  message: string,
  status: number | null = null,
  currentVersion: number | null = null,
): ApiError {
  return new ApiError(kind, 'apiErrors.conflict', message, status, currentVersion)
}

interface HarnessState {
  noteId: number | null
  content: string
  savedContent: string
  baseVersion: number | null
}

type SaveContent = (noteId: number, input: NotePatch) => Promise<NoteDetail | undefined>

interface Harness {
  controller: NoteAutosaveController
  state: HarnessState
  saveContent: Mock<SaveContent>
  onSaved: Mock<(detail: NoteDetail, content: string) => void>
  onConflict: Mock<(currentVersion: number | null) => void>
}

function createHarness(
  options: {
    noteId?: number | null
    content?: string
    savedContent?: string
    baseVersion?: number | null
    withConflict?: boolean
  } = {},
): Harness {
  const state: HarnessState = {
    noteId: options.noteId === undefined ? 1 : options.noteId,
    content: options.content ?? 'base',
    savedContent: options.savedContent ?? 'base',
    baseVersion: options.baseVersion === undefined ? 0 : options.baseVersion,
  }
  const saveContent = vi.fn<SaveContent>(() => Promise.resolve(undefined))
  const onSaved = vi.fn<(detail: NoteDetail, content: string) => void>((detail, content) => {
    state.savedContent = content
    state.baseVersion = detail.version
  })
  const onConflict = vi.fn<(currentVersion: number | null) => void>(() => undefined)
  const controller = useNoteAutosave({
    noteId: () => state.noteId,
    getContent: () => state.content,
    getSavedContent: () => state.savedContent,
    getBaseVersion: () => state.baseVersion,
    saveContent,
    onSaved,
    ...(options.withConflict === false ? {} : { onConflict }),
  })
  controllers.push(controller)
  return { controller, state, saveContent, onSaved, onConflict }
}

describe('useNoteAutosave', () => {
  it('防抖 1000ms 后保存正文、推进基线并短暂展示成功反馈', async () => {
    const { controller, state, saveContent, onSaved } = createHarness()
    const detail = detailOf(1, 'changed')
    saveContent.mockResolvedValueOnce(detail)

    state.content = 'changed'
    controller.markChanged()
    expect(controller.status.value).toBe('unsaved')
    expect(controller.saving.value).toBe(false)

    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS - 1)
    expect(saveContent).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(saveContent).toHaveBeenCalledWith(1, { content_md: 'changed', expected_version: 0 })
    expect(onSaved).toHaveBeenCalledWith(detail, 'changed')
    expect(state.savedContent).toBe('changed')
    expect(state.baseVersion).toBe(1)
    expect(controller.status.value).toBe('saved')
    expect(controller.saving.value).toBe(false)
    expect(controller.justSaved.value).toBe(true)

    await vi.advanceTimersByTimeAsync(AUTOSAVE_JUST_SAVED_MS)
    expect(controller.justSaved.value).toBe(false)
  })

  it('保存期间继续编辑时成功后再防抖保存最新正文', async () => {
    const { controller, state, saveContent, onSaved } = createHarness()
    const first = deferred<NoteDetail>()
    const secondDetail = detailOf(2, 'v2')
    saveContent.mockReturnValueOnce(first.promise).mockResolvedValueOnce(secondDetail)

    state.content = 'v1'
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(controller.status.value).toBe('saving')
    expect(controller.saving.value).toBe(true)

    state.content = 'v2'
    controller.markChanged()
    expect(controller.status.value).toBe('saving')
    const sameRequest = controller.flush()
    expect(saveContent).toHaveBeenCalledTimes(1)

    const firstDetail = detailOf(1, 'v1')
    first.resolve(firstDetail)
    await expect(sameRequest).resolves.toEqual(firstDetail)
    expect(onSaved).toHaveBeenCalledWith(firstDetail, 'v1')
    expect(controller.status.value).toBe('unsaved')

    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveContent).toHaveBeenLastCalledWith(1, { content_md: 'v2', expected_version: 1 })
    expect(onSaved).toHaveBeenLastCalledWith(secondDetail, 'v2')
    expect(controller.status.value).toBe('saved')
  })

  it('IME 组合输入期间取消并暂停防抖，结束后恢复保存', async () => {
    const { controller, state, saveContent } = createHarness()
    saveContent.mockResolvedValue(detailOf(1, 'v2'))

    state.content = 'v1'
    controller.markChanged()
    document.dispatchEvent(new Event('compositionstart'))
    state.content = 'v2'
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveContent).not.toHaveBeenCalled()

    document.dispatchEvent(new Event('compositionend'))
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveContent).toHaveBeenCalledWith(1, { content_md: 'v2', expected_version: 0 })
    expect(controller.status.value).toBe('saved')
  })

  it('flush 在非密状态或组合输入期间安全返回，否则立即保存', async () => {
    const { controller, state, saveContent } = createHarness()
    const detail = detailOf(1, 'now')
    saveContent.mockResolvedValueOnce(detail)

    await expect(controller.flush()).resolves.toBeUndefined()

    state.noteId = null
    state.content = 'now'
    await expect(controller.flush()).resolves.toBeUndefined()
    state.noteId = 1

    document.dispatchEvent(new Event('compositionstart'))
    await expect(controller.flush()).resolves.toBeUndefined()
    document.dispatchEvent(new Event('compositionend'))
    expect(controller.status.value).toBe('unsaved')

    await expect(controller.flush()).resolves.toEqual(detail)
    expect(saveContent).toHaveBeenCalledWith(1, { content_md: 'now', expected_version: 0 })
    expect(controller.status.value).toBe('saved')
  })

  it('网络与 5xx 失败进入离线排队并按 1s→2s→5s→10s→30s 封顶重试', async () => {
    const { controller, state, saveContent } = createHarness()
    saveContent
      .mockRejectedValueOnce(apiError('network', '断网'))
      .mockRejectedValueOnce(apiError('server', '服务端异常', 503))
      .mockRejectedValue(apiError('network', '仍然断网'))

    state.content = 'first'
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveContent).toHaveBeenCalledTimes(1)
    expect(controller.status.value).toBe('offline')
    expect(controller.lastError.value?.kind).toBe('network')

    state.content = 'second'
    controller.markChanged()
    expect(controller.status.value).toBe('offline')

    await vi.advanceTimersByTimeAsync(1000)
    expect(saveContent).toHaveBeenCalledTimes(2)
    expect(saveContent).toHaveBeenLastCalledWith(1, { content_md: 'second', expected_version: 0 })
    expect(controller.lastError.value?.kind).toBe('server')

    await vi.advanceTimersByTimeAsync(2000)
    expect(saveContent).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(5000)
    expect(saveContent).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(10000)
    expect(saveContent).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(30000)
    expect(saveContent).toHaveBeenCalledTimes(6)
    await vi.advanceTimersByTimeAsync(30000)
    expect(saveContent).toHaveBeenCalledTimes(7)

    state.content = state.savedContent
    controller.markChanged()
    expect(controller.status.value).toBe('saved')
    await vi.advanceTimersByTimeAsync(30000)
    expect(saveContent).toHaveBeenCalledTimes(7)
  })

  it('离线时 flush 立即重试，组合输入期间触发的重试会暂停并稍后恢复', async () => {
    const { controller, state, saveContent } = createHarness()
    saveContent
      .mockRejectedValueOnce(apiError('network', '断网'))
      .mockResolvedValueOnce(detailOf(1, 'retry'))
    state.content = 'retry'
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(controller.status.value).toBe('offline')

    await expect(controller.flush()).resolves.toEqual(detailOf(1, 'retry'))
    expect(saveContent).toHaveBeenCalledTimes(2)
    expect(controller.status.value).toBe('saved')

    const composing = createHarness()
    composing.saveContent.mockRejectedValueOnce(apiError('network', '断网'))
    composing.state.content = 'compose retry'
    composing.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(composing.controller.status.value).toBe('offline')
    document.dispatchEvent(new Event('compositionstart'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(composing.saveContent).toHaveBeenCalledTimes(1)
    expect(composing.controller.status.value).toBe('unsaved')
    document.dispatchEvent(new Event('compositionend'))
    composing.saveContent.mockResolvedValueOnce(detailOf(1, 'compose retry'))
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(composing.saveContent).toHaveBeenCalledTimes(2)
    expect(composing.controller.status.value).toBe('saved')
  })

  it('不可重试错误保持未保存且不自动重试，再次编辑后可重新保存', async () => {
    const { controller, state, saveContent } = createHarness()
    saveContent
      .mockRejectedValueOnce(apiError('validation', '校验失败', 400))
      .mockResolvedValueOnce(detailOf(1, 'fixed'))
    state.content = 'bad'
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)

    expect(controller.status.value).toBe('unsaved')
    expect(controller.lastError.value?.kind).toBe('validation')
    await vi.advanceTimersByTimeAsync(30000)
    expect(saveContent).toHaveBeenCalledTimes(1)

    state.content = 'fixed'
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveContent).toHaveBeenCalledTimes(2)
    expect(controller.status.value).toBe('saved')
  })

  it('409 冲突停止自动保存并暴露冲突版本，reset 后恢复正常', async () => {
    const { controller, state, saveContent, onConflict } = createHarness()
    const conflict = apiError('conflict', '版本冲突', 409, 5)
    saveContent.mockRejectedValueOnce(conflict)

    state.content = 'mine'
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(controller.status.value).toBe('conflict')
    expect(controller.conflictVersion.value).toBe(5)
    expect(controller.lastError.value).toBe(conflict)
    expect(onConflict).toHaveBeenCalledWith(5)

    state.content = 'mine more'
    controller.markChanged()
    await expect(controller.flush()).resolves.toBeUndefined()
    await vi.advanceTimersByTimeAsync(30000)
    expect(saveContent).toHaveBeenCalledTimes(1)

    state.content = state.savedContent
    controller.markChanged()
    expect(controller.status.value).toBe('conflict')

    controller.reset()
    expect(controller.status.value).toBe('saved')
    expect(controller.conflictVersion.value).toBeNull()
    expect(controller.lastError.value).toBeNull()

    const withoutCallback = createHarness({ withConflict: false })
    withoutCallback.saveContent.mockRejectedValueOnce(conflict)
    withoutCallback.state.content = 'mine'
    withoutCallback.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(withoutCallback.controller.status.value).toBe('conflict')
  })

  it('保存被 store 拦截时保持未保存并重新防抖，内容回退时直接结束', async () => {
    const { controller, state, saveContent, onSaved } = createHarness()
    saveContent.mockResolvedValueOnce(undefined).mockResolvedValueOnce(detailOf(1, 'retry'))
    state.content = 'retry'
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(controller.status.value).toBe('unsaved')
    expect(onSaved).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveContent).toHaveBeenCalledTimes(2)
    expect(controller.status.value).toBe('saved')

    const reverted = createHarness()
    const blocked = deferred<NoteDetail | undefined>()
    reverted.saveContent.mockReturnValueOnce(blocked.promise)
    reverted.state.content = 'retry'
    reverted.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    reverted.state.content = reverted.state.savedContent
    reverted.controller.markChanged()
    expect(reverted.controller.status.value).toBe('saving')
    blocked.resolve(undefined)
    await vi.advanceTimersByTimeAsync(0)
    expect(reverted.controller.status.value).toBe('saved')
  })

  it('无主键、版本缺失与内容已同步时安全跳过保存', async () => {
    const noNote = createHarness({ noteId: null, content: 'dirty', savedContent: 'base' })
    noNote.controller.markChanged()
    expect(noNote.controller.status.value).toBe('saved')
    await noNote.controller.flush()
    expect(noNote.saveContent).not.toHaveBeenCalled()

    const scheduled = createHarness({ content: 'dirty', savedContent: 'base' })
    scheduled.controller.markChanged()
    scheduled.state.noteId = null
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(scheduled.saveContent).not.toHaveBeenCalled()

    const noVersion = createHarness({ baseVersion: null, content: 'dirty', savedContent: 'base' })
    noVersion.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(noVersion.saveContent).not.toHaveBeenCalled()
    expect(noVersion.controller.status.value).toBe('unsaved')

    const synced = createHarness({ content: 'dirty', savedContent: 'base' })
    synced.controller.markChanged()
    synced.state.savedContent = 'dirty'
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(synced.saveContent).not.toHaveBeenCalled()
    expect(synced.controller.status.value).toBe('saved')
  })

  it('reset 或 dispose 后忽略过期响应并清理定时任务', async () => {
    const staleSuccess = createHarness()
    const pendingSuccess = deferred<NoteDetail>()
    staleSuccess.saveContent.mockReturnValueOnce(pendingSuccess.promise)
    staleSuccess.state.content = 'stale'
    staleSuccess.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    staleSuccess.controller.reset()
    pendingSuccess.resolve(detailOf(1, 'stale'))
    await vi.advanceTimersByTimeAsync(0)
    expect(staleSuccess.onSaved).not.toHaveBeenCalled()
    expect(staleSuccess.controller.status.value).toBe('saved')

    const staleError = createHarness()
    const pendingError = deferred<NoteDetail>()
    staleError.saveContent.mockReturnValueOnce(pendingError.promise)
    staleError.state.content = 'stale'
    staleError.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    staleError.controller.reset()
    pendingError.reject(apiError('conflict', '冲突', 409, 2))
    await vi.advanceTimersByTimeAsync(0)
    expect(staleError.controller.status.value).toBe('saved')
    expect(staleError.controller.lastError.value).toBeNull()

    const disposed = createHarness()
    disposed.state.content = 'dirty'
    disposed.controller.markChanged()
    disposed.controller.dispose()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(disposed.saveContent).not.toHaveBeenCalled()
  })

  it('markSaved 手动保存后进入已保存态并在重复调用时重置反馈计时', async () => {
    const { controller } = createHarness()
    controller.markSaved()
    expect(controller.status.value).toBe('saved')
    expect(controller.justSaved.value).toBe(true)

    await vi.advanceTimersByTimeAsync(500)
    controller.markSaved()
    expect(controller.justSaved.value).toBe(true)
    await vi.advanceTimersByTimeAsync(AUTOSAVE_JUST_SAVED_MS - 1)
    expect(controller.justSaved.value).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(controller.justSaved.value).toBe(false)
  })

  it('外部保存链路报告冲突时同步暂停自动保存并记录版本', () => {
    const { controller, state, saveContent } = createHarness()
    state.content = 'dirty'
    controller.markChanged()
    controller.reportConflict(7)
    expect(controller.status.value).toBe('conflict')
    expect(controller.conflictVersion.value).toBe(7)
    controller.markChanged()
    expect(controller.status.value).toBe('conflict')
    controller.reportConflict(null)
    expect(controller.conflictVersion.value).toBeNull()
    expect(saveContent).not.toHaveBeenCalled()
  })

  it('suspend 暂停防抖与重试计时器，resume 按状态重新排期且不重复请求', async () => {
    const offlineRetry = createHarness()
    offlineRetry.saveContent
      .mockRejectedValueOnce(apiError('network', '断网'))
      .mockResolvedValueOnce(detailOf(1, 'retry'))
    offlineRetry.state.content = 'retry'
    offlineRetry.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(offlineRetry.saveContent).toHaveBeenCalledTimes(1)
    expect(offlineRetry.controller.status.value).toBe('offline')

    offlineRetry.controller.suspend()
    await vi.advanceTimersByTimeAsync(30000)
    expect(offlineRetry.saveContent).toHaveBeenCalledTimes(1)
    offlineRetry.controller.resume()
    await vi.advanceTimersByTimeAsync(2000)
    expect(offlineRetry.saveContent).toHaveBeenCalledTimes(2)
    expect(offlineRetry.controller.status.value).toBe('saved')

    // 未挂起时 resume 为幂等空操作。
    offlineRetry.controller.resume()

    offlineRetry.state.content = 'next'
    offlineRetry.saveContent.mockResolvedValueOnce(detailOf(2, 'next'))
    offlineRetry.controller.markChanged()
    offlineRetry.controller.suspend()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(offlineRetry.saveContent).toHaveBeenCalledTimes(2)
    offlineRetry.controller.resume()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(offlineRetry.saveContent).toHaveBeenCalledTimes(3)
    expect(offlineRetry.controller.status.value).toBe('saved')

    // 保存成功后再挂起并恢复不会重新排期。
    offlineRetry.controller.suspend()
    offlineRetry.controller.resume()
    await vi.advanceTimersByTimeAsync(30000)
    expect(offlineRetry.saveContent).toHaveBeenCalledTimes(3)

    // 挂起期间 flush 仍执行一次保存，但失败后不排重试；resume 再按 1s 重试。
    const suspended = createHarness()
    suspended.saveContent
      .mockRejectedValueOnce(apiError('network', '断网'))
      .mockResolvedValueOnce(detailOf(1, 'flushed'))
    suspended.state.content = 'flushed'
    suspended.controller.markChanged()
    suspended.controller.suspend()
    await expect(suspended.controller.flush()).resolves.toBeUndefined()
    expect(suspended.saveContent).toHaveBeenCalledTimes(1)
    expect(suspended.controller.status.value).toBe('offline')
    await vi.advanceTimersByTimeAsync(30000)
    expect(suspended.saveContent).toHaveBeenCalledTimes(1)
    suspended.controller.resume()
    await vi.advanceTimersByTimeAsync(1000)
    expect(suspended.saveContent).toHaveBeenCalledTimes(2)
    expect(suspended.controller.status.value).toBe('saved')

    // 挂起期间的新编辑不会排防抖，resume 后按未保存态补排一次。
    const suspendedDebounce = createHarness()
    suspendedDebounce.state.content = 'draft'
    suspendedDebounce.controller.suspend()
    suspendedDebounce.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(suspendedDebounce.saveContent).not.toHaveBeenCalled()
    expect(suspendedDebounce.controller.status.value).toBe('unsaved')
    suspendedDebounce.saveContent.mockResolvedValueOnce(detailOf(1, 'draft'))
    suspendedDebounce.controller.resume()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(suspendedDebounce.saveContent).toHaveBeenCalledTimes(1)
    expect(suspendedDebounce.controller.status.value).toBe('saved')

    // reset 会清除挂起标记，之后新编辑可正常防抖保存。
    const reset = createHarness()
    reset.state.content = 'after reset'
    reset.controller.markChanged()
    reset.controller.suspend()
    reset.controller.reset()
    reset.saveContent.mockResolvedValueOnce(detailOf(1, 'after reset'))
    reset.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(reset.saveContent).toHaveBeenCalledTimes(1)
    expect(reset.controller.status.value).toBe('saved')
  })

  it('在 effect scope 内自动注册卸载清理并在作用域停止后移除定时器', async () => {
    const saveContent = vi.fn<SaveContent>(() => Promise.resolve(undefined))
    const state: HarnessState = {
      noteId: 1,
      content: 'dirty',
      savedContent: 'base',
      baseVersion: 0,
    }
    const scope = effectScope()
    const controller = scope.run(() =>
      useNoteAutosave({
        noteId: () => state.noteId,
        getContent: () => state.content,
        getSavedContent: () => state.savedContent,
        getBaseVersion: () => state.baseVersion,
        saveContent,
        onSaved: () => undefined,
      }),
    )
    if (controller === undefined) {
      throw new Error('effect scope 未返回自动保存控制器')
    }
    controller.markChanged()
    scope.stop()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveContent).not.toHaveBeenCalled()
  })
})
