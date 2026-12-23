import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { NoteStyle } from '@/api/styles'
import { useStylesStore } from '@/stores/styles'

import { at } from '../utils/data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('stores/styles')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  listStyles: vi.fn(),
  createStyle: vi.fn(),
  updateStyle: vi.fn(),
  deleteStyle: vi.fn(),
  setStyleGlobal: vi.fn(),
}))

vi.mock('@/api/styles', () => ({
  list: undefined,
  listStyles: mocks.listStyles,
  createStyle: mocks.createStyle,
  updateStyle: mocks.updateStyle,
  deleteStyle: mocks.deleteStyle,
  setStyleGlobal: mocks.setStyleGlobal,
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

const styles: NoteStyle[] = [
  {
    id: 1,
    name: '全局样式',
    css: '.a{}',
    is_global: true,
    updated_at: '2026-12-03T08:00:00Z',
  },
  {
    id: 2,
    name: '普通样式',
    css: '.b{}',
    is_global: false,
    updated_at: '2026-12-02T08:00:00Z',
  },
]

function apiError(message: string): ApiError {
  return new ApiError('network', 'apiErrors.network', message, null)
}

beforeEach(() => {
  setActivePinia(createPinia())
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listStyles.mockResolvedValue(styles.map((style) => ({ ...style })))
})

describe('styles store', () => {
  it('加载列表并派生全局绑定聚合，失败可重试', async () => {
    const store = useStylesStore()

    await store.fetchStyles()

    expect(store.styles).toHaveLength(2)
    expect(store.hasGlobalBinding).toBe(true)
    expect(store.globalBindingCount).toBe(1)
    expect(store.listRequest.status).toBe('success')

    const pending = deferred<NoteStyle[]>()
    mocks.listStyles.mockReturnValueOnce(pending.promise)
    const refreshing = store.fetchStyles()
    expect(store.listRequest.status).toBe('refreshing')
    pending.resolve([{ ...at(styles, 1) }])
    await refreshing
    expect(store.hasGlobalBinding).toBe(false)
    expect(store.globalBindingCount).toBe(0)

    mocks.listStyles.mockRejectedValueOnce(apiError('列表失败'))
    await expect(store.fetchStyles()).rejects.toMatchObject({ message: '列表失败' })
    expect(store.listRequest.status).toBe('error')
    expect(store.listRequest.error?.message).toBe('列表失败')
  })

  it('选中态随列表变化：保留仍存在的选中项，失效时回退到首项或空', async () => {
    const store = useStylesStore()
    await store.fetchStyles()
    store.select(2)

    await store.fetchStyles()
    expect(store.selectedId).toBe(2)

    mocks.listStyles.mockResolvedValueOnce([{ ...at(styles, 0) }])
    await store.fetchStyles()
    expect(store.selectedId).toBe(1)

    mocks.listStyles.mockResolvedValueOnce([])
    await store.fetchStyles()
    expect(store.selectedId).toBeNull()
  })

  it('新建样式前置到列表并选中，并发新建只保留首个请求', async () => {
    const store = useStylesStore()
    await store.fetchStyles()
    const pending = deferred<NoteStyle>()
    mocks.createStyle.mockReturnValueOnce(pending.promise)

    const first = store.create({ name: '新样式' })
    await expect(store.create({ name: '重复提交' })).resolves.toBeUndefined()
    pending.resolve({
      id: 3,
      name: '新样式',
      css: '',
      is_global: false,
      updated_at: '2026-12-04T08:00:00Z',
    })
    await expect(first).resolves.toMatchObject({ id: 3 })
    expect(store.styles[0]?.id).toBe(3)
    expect(store.selectedId).toBe(3)
    expect(store.isPending(3)).toBe(false)
  })

  it('更新样式替换列表项，未知 ID 或进行中请求返回 undefined', async () => {
    const store = useStylesStore()
    await store.fetchStyles()
    await expect(store.update(999, { name: '不存在' })).resolves.toBeUndefined()

    const pending = deferred<NoteStyle>()
    mocks.updateStyle.mockReturnValueOnce(pending.promise)
    const updating = store.update(1, { css: '.c{}' })
    expect(store.isPending(1)).toBe(true)
    await expect(store.update(1, { css: '.d{}' })).resolves.toBeUndefined()
    pending.resolve({ ...at(styles, 0), css: '.c{}' })
    await updating
    expect(store.styles.find((style) => style.id === 1)?.css).toBe('.c{}')
    expect(store.isPending(1)).toBe(false)
  })

  it('删除样式从列表移除并调整选中态，未知 ID 与进行中请求返回 false', async () => {
    const store = useStylesStore()
    await store.fetchStyles()
    store.select(2)
    await expect(store.remove(999)).resolves.toBe(false)

    const pending = deferred<undefined>()
    mocks.deleteStyle.mockReturnValueOnce(pending.promise)
    const removing = store.remove(2)
    await expect(store.remove(2)).resolves.toBe(false)
    pending.resolve(undefined)
    await expect(removing).resolves.toBe(true)
    expect(store.styles.map((style) => style.id)).toEqual([1])
    expect(store.selectedId).toBe(1)

    // 删除非选中样式时保留当前选中项。
    await store.fetchStyles()
    store.select(1)
    mocks.deleteStyle.mockResolvedValueOnce(undefined)
    await expect(store.remove(2)).resolves.toBe(true)
    expect(store.selectedId).toBe(1)

    mocks.deleteStyle.mockResolvedValueOnce(undefined)
    await expect(store.remove(1)).resolves.toBe(true)
    expect(store.selectedId).toBeNull()
  })

  it('切换全局绑定就地更新样式，进行中重复调用返回当前项', async () => {
    const store = useStylesStore()
    await store.fetchStyles()
    const pending = deferred<NoteStyle>()
    mocks.setStyleGlobal.mockReturnValueOnce(pending.promise)

    const toggling = store.toggleGlobal(2, true)
    expect(store.isPending(2)).toBe(true)
    await expect(store.toggleGlobal(2, true)).resolves.toMatchObject({ id: 2 })
    pending.resolve({ ...at(styles, 1), is_global: true })
    await toggling
    expect(store.styles.find((style) => style.id === 2)?.is_global).toBe(true)
    expect(store.globalBindingCount).toBe(2)
    expect(store.isPending(2)).toBe(false)

    mocks.setStyleGlobal.mockRejectedValueOnce(apiError('绑定失败'))
    await expect(store.toggleGlobal(2, false)).rejects.toMatchObject({ message: '绑定失败' })
    expect(store.isPending(2)).toBe(false)
  })

  it('select 为 null 时清空选中', async () => {
    const store = useStylesStore()
    await store.fetchStyles()
    store.select(1)
    expect(store.selectedId).toBe(1)
    store.select(null)
    expect(store.selectedId).toBeNull()
  })
})
