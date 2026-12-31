import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { ApiError } from '@/api/errors'
import type { NoteStyle } from '@/api/styles'
import { AUTOSAVE_DEBOUNCE_MS, AUTOSAVE_JUST_SAVED_MS } from '@/composables/useNoteAutosave'
import {
  useStyleAutosave,
  type StyleAutosaveController,
  type StyleAutosavePayload,
  type StyleAutosaveSavedMeta,
  type StyleAutosaveSource,
} from '@/composables/useStyleAutosave'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('composables/useStyleAutosave')
  void allure.layer('unit')
  void allure.severity('normal')
  vi.useFakeTimers()
})

const controllers: StyleAutosaveController[] = []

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

function styleOf(id: number, name: string, css: string): NoteStyle {
  return { id, name, css, is_global: false, updated_at: '2026-12-31T08:00:00Z' }
}

function apiError(kind: ApiError['kind'], message: string): ApiError {
  return new ApiError(kind, 'apiErrors.unknown', message, null)
}

interface HarnessState {
  styleId: number | null
  name: string
  css: string
  savedName: string
  savedCss: string
}

type SaveCreate = (input: StyleAutosavePayload) => Promise<NoteStyle | undefined>
type SaveUpdate = (id: number, input: StyleAutosavePayload) => Promise<NoteStyle | undefined>
type OnSaved = (
  style: NoteStyle,
  payload: StyleAutosavePayload,
  meta: StyleAutosaveSavedMeta,
) => void
type OnError = (error: ApiError, source: StyleAutosaveSource) => void

interface Harness {
  controller: StyleAutosaveController
  state: HarnessState
  saveCreate: Mock<SaveCreate>
  saveUpdate: Mock<SaveUpdate>
  onSaved: Mock<OnSaved>
  onError: Mock<OnError>
  setDraft: (name: string, css: string) => void
}

function createHarness(
  options: { name?: string; css?: string; createMode?: boolean } = {},
): Harness {
  const name = options.name ?? 'base'
  const css = options.css ?? 'body{}'
  const createMode = options.createMode === true
  const state: HarnessState = {
    styleId: createMode ? null : 1,
    name,
    css,
    savedName: createMode ? '' : name,
    savedCss: createMode ? '' : css,
  }
  const saveCreate = vi.fn<SaveCreate>(() => Promise.resolve(undefined))
  const saveUpdate = vi.fn<SaveUpdate>(() => Promise.resolve(undefined))
  const onSaved = vi.fn<OnSaved>((style, payload) => {
    state.savedName = payload.name
    state.savedCss = payload.css
    state.styleId = style.id
  })
  const onError = vi.fn<OnError>(() => undefined)
  const controller = useStyleAutosave({
    getStyleId: () => state.styleId,
    getPayload: () => (state.name.trim() === '' ? null : { name: state.name, css: state.css }),
    isDirty: () => state.name !== state.savedName || state.css !== state.savedCss,
    saveCreate,
    saveUpdate,
    onSaved,
    onError,
  })
  controllers.push(controller)
  return {
    controller,
    state,
    saveCreate,
    saveUpdate,
    onSaved,
    onError,
    setDraft(nextName, nextCss) {
      state.name = nextName
      state.css = nextCss
    },
  }
}

describe('useStyleAutosave', () => {
  it('防抖 1000ms 后更新已存在样式、推进基线并短暂展示成功反馈', async () => {
    const harness = createHarness()
    const { controller, state, saveUpdate, onSaved } = harness
    const saved = styleOf(1, '新名称', '.a{}')
    saveUpdate.mockResolvedValueOnce(saved)

    harness.setDraft('新名称', '.a{}')
    controller.markChanged()
    expect(controller.status.value).toBe('unsaved')
    expect(controller.saving.value).toBe(false)

    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS - 1)
    expect(saveUpdate).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(saveUpdate).toHaveBeenCalledWith(1, { name: '新名称', css: '.a{}' })
    expect(onSaved).toHaveBeenCalledWith(
      saved,
      { name: '新名称', css: '.a{}' },
      {
        source: 'auto',
        created: false,
      },
    )
    expect(state.savedName).toBe('新名称')
    expect(state.savedCss).toBe('.a{}')
    expect(controller.status.value).toBe('saved')
    expect(controller.justSaved.value).toBe(true)

    await vi.advanceTimersByTimeAsync(AUTOSAVE_JUST_SAVED_MS)
    expect(controller.justSaved.value).toBe(false)
  })

  it('新建态（无主键）调用 saveCreate，成功后由回调写入主键并继续走 update', async () => {
    const harness = createHarness({ name: '', css: '', createMode: true })
    const { controller, saveCreate, saveUpdate } = harness
    saveCreate.mockResolvedValueOnce(styleOf(7, '论文', 'p{}'))

    // 空白草稿不脏：不调度保存。
    controller.markChanged()
    expect(controller.status.value).toBe('saved')

    harness.setDraft('论文', 'p{}')
    controller.markChanged()
    expect(controller.status.value).toBe('unsaved')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveCreate).toHaveBeenCalledWith({ name: '论文', css: 'p{}' })
    expect(controller.status.value).toBe('saved')

    saveUpdate.mockResolvedValueOnce(styleOf(7, '论文', 'p{color:red}'))
    harness.setDraft('论文', 'p{color:red}')
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveUpdate).toHaveBeenCalledWith(7, { name: '论文', css: 'p{color:red}' })
    expect(saveCreate).toHaveBeenCalledTimes(1)
  })

  it('名称清空时暂停自动保存并进入未保存态，清空回基线则恢复已保存', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    harness.setDraft('', 'body{}')
    controller.markChanged()
    expect(controller.status.value).toBe('unsaved')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS * 2)
    expect(saveUpdate).not.toHaveBeenCalled()

    harness.setDraft('base', 'body{}')
    controller.markChanged()
    expect(controller.status.value).toBe('saved')
  })

  it('保存期间继续输入时，成功后只推进到已发送内容并继续调度下一次保存', async () => {
    const harness = createHarness()
    const { controller, saveUpdate, onSaved } = harness
    const pending = deferred<NoteStyle | undefined>()
    saveUpdate.mockReturnValueOnce(pending.promise)

    harness.setDraft('第一版', '.a{}')
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(controller.status.value).toBe('saving')

    harness.setDraft('第二版', '.a{}')
    controller.markChanged()
    saveUpdate.mockResolvedValueOnce(styleOf(1, '第二版', '.a{}'))
    pending.resolve(styleOf(1, '第一版', '.a{}'))
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)

    expect(onSaved).toHaveBeenCalledWith(
      styleOf(1, '第一版', '.a{}'),
      { name: '第一版', css: '.a{}' },
      { source: 'auto', created: false },
    )
    expect(saveUpdate).toHaveBeenLastCalledWith(1, { name: '第二版', css: '.a{}' })
    expect(controller.status.value).toBe('saved')
  })

  it('可重试错误进入 offline 并按退避重试，成功后清零计数', async () => {
    const harness = createHarness()
    const { controller, saveUpdate, onError } = harness
    saveUpdate.mockRejectedValueOnce(apiError('network', '断网'))
    saveUpdate.mockRejectedValueOnce(apiError('server', '500'))
    saveUpdate.mockResolvedValueOnce(styleOf(1, 'x', '.a{}'))

    harness.setDraft('x', '.a{}')
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(controller.status.value).toBe('offline')
    expect(controller.lastError.value?.message).toBe('断网')
    expect(onError).toHaveBeenCalledWith(expect.any(ApiError), 'auto')

    await vi.advanceTimersByTimeAsync(1000)
    expect(saveUpdate).toHaveBeenCalledTimes(2)
    expect(controller.status.value).toBe('offline')

    await vi.advanceTimersByTimeAsync(2000)
    expect(saveUpdate).toHaveBeenCalledTimes(3)
    expect(controller.status.value).toBe('saved')
    expect(controller.lastError.value).toBeNull()
  })

  it('不可重试错误进入 error 并停止自动保存，retry 可立即重提同一草稿', async () => {
    const harness = createHarness()
    const { controller, saveUpdate, onError } = harness
    saveUpdate.mockRejectedValueOnce(apiError('validation', '名称不合法'))

    harness.setDraft('x', '.a{}')
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(controller.status.value).toBe('error')
    expect(onError).toHaveBeenCalledWith(expect.any(ApiError), 'auto')

    // error 态下继续输入不会重新调度自动保存。
    harness.setDraft('y', '.a{}')
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS * 2)
    expect(saveUpdate).toHaveBeenCalledTimes(1)

    saveUpdate.mockResolvedValueOnce(styleOf(1, 'y', '.a{}'))
    await controller.retry()
    expect(saveUpdate).toHaveBeenCalledTimes(2)
    expect(saveUpdate).toHaveBeenLastCalledWith(1, { name: 'y', css: '.a{}' })
    expect(controller.status.value).toBe('saved')
  })

  it('flush 立即保存并复用同一在途 Promise，干净时直接返回', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    const pending = deferred<NoteStyle | undefined>()
    saveUpdate.mockReturnValueOnce(pending.promise)

    harness.setDraft('a', '.a{}')
    const first = controller.flush('manual')
    const second = controller.flush('manual')
    expect(saveUpdate).toHaveBeenCalledTimes(1)
    pending.resolve(styleOf(1, 'a', '.a{}'))
    await Promise.all([first, second])
    expect(controller.status.value).toBe('saved')

    await controller.flush('manual')
    expect(saveUpdate).toHaveBeenCalledTimes(1)
  })

  it('名称为空时 flush 不发请求且保持未保存态', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    harness.setDraft('', 'x{}')
    controller.markChanged()
    expect(controller.status.value).toBe('unsaved')
    await controller.flush('manual')
    expect(saveUpdate).not.toHaveBeenCalled()
    expect(controller.status.value).toBe('unsaved')
  })

  it('输入法组合期间暂停调度，组合结束后恢复', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    saveUpdate.mockResolvedValueOnce(styleOf(1, '中文', '.a{}'))

    document.dispatchEvent(new Event('compositionstart'))
    harness.setDraft('中文', '.a{}')
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS * 2)
    expect(saveUpdate).not.toHaveBeenCalled()

    document.dispatchEvent(new Event('compositionend'))
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveUpdate).toHaveBeenCalledTimes(1)
  })

  it('suspend 暂停计时器，resume 按 offline / unsaved 重新排期', async () => {
    const offlineHarness = createHarness()
    offlineHarness.saveUpdate.mockRejectedValueOnce(apiError('network', '断网'))
    offlineHarness.setDraft('x', '.a{}')
    offlineHarness.controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(offlineHarness.controller.status.value).toBe('offline')

    offlineHarness.controller.suspend()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(offlineHarness.saveUpdate).toHaveBeenCalledTimes(1)

    offlineHarness.saveUpdate.mockResolvedValueOnce(styleOf(1, 'x', '.a{}'))
    offlineHarness.controller.resume()
    await vi.advanceTimersByTimeAsync(2000)
    expect(offlineHarness.saveUpdate).toHaveBeenCalledTimes(2)
    expect(offlineHarness.controller.status.value).toBe('saved')
    offlineHarness.controller.resume()

    const unsavedHarness = createHarness()
    unsavedHarness.saveUpdate.mockResolvedValueOnce(styleOf(1, 'y', '.a{}'))
    unsavedHarness.setDraft('y', '.a{}')
    unsavedHarness.controller.markChanged()
    unsavedHarness.controller.suspend()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS * 2)
    expect(unsavedHarness.saveUpdate).not.toHaveBeenCalled()
    unsavedHarness.controller.resume()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(unsavedHarness.saveUpdate).toHaveBeenCalledTimes(1)
  })

  it('保存中 reset 会丢弃过期成功结果并清空状态', async () => {
    const harness = createHarness()
    const { controller, saveUpdate, onSaved } = harness
    const pending = deferred<NoteStyle | undefined>()
    saveUpdate.mockReturnValueOnce(pending.promise)

    harness.setDraft('x', '.a{}')
    const inFlight = controller.flush('manual')
    expect(controller.status.value).toBe('saving')
    controller.reset()
    pending.resolve(styleOf(1, 'x', '.a{}'))
    await inFlight
    expect(onSaved).not.toHaveBeenCalled()
    expect(controller.status.value).toBe('saved')
  })

  it('保存中 reset 会丢弃过期失败结果', async () => {
    const harness = createHarness()
    const { controller, saveUpdate, onError } = harness
    const pending = deferred<NoteStyle | undefined>()
    saveUpdate.mockReturnValueOnce(pending.promise)

    harness.setDraft('x', '.a{}')
    const inFlight = controller.flush('manual')
    controller.reset()
    pending.reject(apiError('validation', 'x'))
    await inFlight
    expect(onError).not.toHaveBeenCalled()
    expect(controller.status.value).toBe('saved')
  })

  it('保存接口返回 undefined 时按草稿是否仍脏决定状态', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    saveUpdate.mockResolvedValueOnce(undefined)
    harness.setDraft('x', '.a{}')
    await controller.flush('manual')
    expect(controller.status.value).toBe('unsaved')

    // 干净分支直接返回，不再调用接口。
    harness.setDraft('base', 'body{}')
    await controller.flush('manual')
    expect(saveUpdate).toHaveBeenCalledTimes(1)
    expect(controller.status.value).toBe('saved')
  })

  it('保存中回到基线时不覆盖 saving 状态，完成后按剩余差异继续保存', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    const pending = deferred<NoteStyle | undefined>()
    saveUpdate.mockReturnValueOnce(pending.promise)
    harness.setDraft('x', '.a{}')
    const inFlight = controller.flush('manual')
    controller.markChanged()
    expect(controller.status.value).toBe('saving')

    harness.setDraft('base', 'body{}')
    controller.markChanged()
    expect(controller.status.value).toBe('saving')

    // 保存成功后基线推进到已发送内容，草稿已改回旧值 → 继续调度一次保存。
    saveUpdate.mockResolvedValueOnce(styleOf(1, 'base', 'body{}'))
    pending.resolve(styleOf(1, 'x', '.a{}'))
    await inFlight
    expect(controller.status.value).toBe('unsaved')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveUpdate).toHaveBeenLastCalledWith(1, { name: 'base', css: 'body{}' })
    expect(controller.status.value).toBe('saved')
  })

  it('连续可重试失败按 1/2/5/10/30 秒退避，逐步增长', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    saveUpdate.mockRejectedValue(apiError('network', '断网'))

    harness.setDraft('x', '.a{}')
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveUpdate).toHaveBeenCalledTimes(1)
    let calls = 1
    for (const delay of [1000, 2000, 5000, 10000, 30000]) {
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(saveUpdate).toHaveBeenCalledTimes(calls)
      await vi.advanceTimersByTimeAsync(1)
      calls += 1
      expect(saveUpdate).toHaveBeenCalledTimes(calls)
    }
    expect(controller.status.value).toBe('offline')
  })

  it('暂停期间即使脏也不排期防抖与重试，恢复后重新排期', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    controller.suspend()
    harness.setDraft('x', '.a{}')
    controller.markChanged()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS * 2)
    expect(saveUpdate).not.toHaveBeenCalled()

    // 暂停期间手动 flush 失败：可重试错误也不排重试计时器。
    saveUpdate.mockRejectedValueOnce(apiError('network', '断网'))
    await controller.flush('manual')
    expect(controller.status.value).toBe('offline')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(saveUpdate).toHaveBeenCalledTimes(1)

    saveUpdate.mockResolvedValueOnce(styleOf(1, 'x', '.a{}'))
    controller.resume()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS + 1000)
    expect(saveUpdate).toHaveBeenCalledTimes(2)
    expect(controller.status.value).toBe('saved')
  })

  it('定时器到点时若名称已清空或草稿已回到基线则不发起保存', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    harness.setDraft('x', '.a{}')
    controller.markChanged()
    // 未经 markChanged 地清空名称：到点时按不可保存处理并保持未保存态。
    harness.setDraft('', '.a{}')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveUpdate).not.toHaveBeenCalled()
    expect(controller.status.value).toBe('unsaved')

    harness.setDraft('y', '.a{}')
    controller.markChanged()
    // 未经 markChanged 地回到基线：到点时直接回到已保存。
    harness.setDraft('base', 'body{}')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    expect(saveUpdate).not.toHaveBeenCalled()
    expect(controller.status.value).toBe('saved')
  })

  it('保存接口返回 undefined 且期间草稿已回到基线时进入已保存态', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    const pending = deferred<NoteStyle | undefined>()
    saveUpdate.mockReturnValueOnce(pending.promise)
    harness.setDraft('x', '.a{}')
    const inFlight = controller.flush('manual')
    harness.setDraft('base', 'body{}')
    pending.resolve(undefined)
    await inFlight
    expect(controller.status.value).toBe('saved')
  })

  it('dispose 清理定时器、成功反馈定时器并移除 IME 监听', async () => {
    const harness = createHarness()
    const { controller, saveUpdate } = harness
    saveUpdate.mockResolvedValueOnce(styleOf(1, 'x', '.a{}'))
    harness.setDraft('x', '.a{}')
    controller.markChanged()
    controller.dispose()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS * 2)
    expect(saveUpdate).not.toHaveBeenCalled()

    const second = createHarness()
    second.saveUpdate.mockResolvedValueOnce(styleOf(1, 'x', '.a{}'))
    second.setDraft('x', '.a{}')
    await second.controller.flush('manual')
    expect(second.controller.justSaved.value).toBe(true)
    second.controller.dispose()
    expect(second.controller.justSaved.value).toBe(false)

    // 已移除 IME 监听：派发组合事件不会触发重新调度。
    document.dispatchEvent(new Event('compositionstart'))
    document.dispatchEvent(new Event('compositionend'))
    expect(second.controller.status.value).toBe('saved')
  })
})
