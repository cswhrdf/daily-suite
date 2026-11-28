import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Todo, TodoPatch } from '@/api/todos'
import { DEFAULT_TODO_FILTERS, useTodosStore } from '@/stores/todos'
import { useTagsStore } from '@/stores/tags'

import { tagFixtures } from '../fixtures/entities'
import { copyTodoFixtures } from '../fixtures/todos'
import { at, required } from '../utils/data'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  fetchRange: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  move: vi.fn(),
}))

vi.mock('@/api/todos', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/todos')>()
  return {
    ...actual,
    list: mocks.list,
    fetchRange: mocks.fetchRange,
    create: mocks.create,
    update: mocks.update,
    remove: mocks.remove,
    move: mocks.move,
  }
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

function apiError(message: string): ApiError {
  return new ApiError('network', 'apiErrors.network', message, null)
}

async function loadedStore(): Promise<ReturnType<typeof useTodosStore>> {
  const store = useTodosStore()
  await store.fetchList()
  return store
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
  localStorage.clear()
  setActivePinia(createPinia())
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.list.mockResolvedValue(copyTodoFixtures())
  const tagsStore = useTagsStore()
  tagsStore.itemsById = Object.fromEntries(tagFixtures.map((tag) => [String(tag.id), { ...tag }]))
  tagsStore.ids = tagFixtures.map((tag) => String(tag.id))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('todos store', () => {
  it('规范化实体并派生今天、逾期、本周、收集箱、状态列和子任务', async () => {
    const store = await loadedStore()

    expect(store.ids).toHaveLength(6)
    expect(store.ordered.map((todo) => todo.id)).toEqual([1, 2, 3, 4])
    expect(store.today.map((todo) => todo.id)).toEqual([1, 4])
    expect(store.overdue.map((todo) => todo.id)).toEqual([4])
    expect(store.thisWeek.map((todo) => todo.id)).toEqual([1, 2, 4])
    expect(store.inbox.map((todo) => todo.id)).toEqual([3])
    expect(store.byStatus.pending.map((todo) => todo.id)).toEqual([1, 4])
    expect(store.byStatus.in_progress.map((todo) => todo.id)).toEqual([2])
    expect(store.byStatus.done.map((todo) => todo.id)).toEqual([3])
    expect(store.subtasksOf(1).map((todo) => todo.id)).toEqual([11, 12])
    expect(store.byId(1)?.title).toContain('采购')

    store.filters = { ...DEFAULT_TODO_FILTERS, view: 'today', status: 'pending' }
    expect(store.visible.map((todo) => todo.id)).toEqual([1, 4])
    store.filters = { ...store.filters, priority: 'low', tag: 1, search: '采购' }
    expect(store.visible).toEqual([])
    store.filters = { ...store.filters, priority: 'high' }
    expect(store.visible.map((todo) => todo.id)).toEqual([1])
    store.filters = { ...store.filters, view: 'inbox', status: null, tag: null, search: '' }
    expect(store.visible.map((todo) => todo.id)).toEqual([])
    store.filters = { ...store.filters, priority: null, view: 'all', status: 'done' }
    expect(store.visible.map((todo) => todo.id)).toEqual([3])
  })

  it('列表保留全集供本地筛选与完整列重排，并维护请求生命周期', async () => {
    const store = useTodosStore()
    await store.fetchList({
      ...DEFAULT_TODO_FILTERS,
      view: 'today',
      status: 'pending',
      priority: 'high',
      tag: 1,
      search: '采购',
    })
    expect(mocks.list).toHaveBeenCalledWith({ ordering: 'position' })
    expect(store.listRequest.status).toBe('success')

    const request = deferred<Todo[]>()
    mocks.list.mockReturnValueOnce(request.promise)
    const refreshing = store.fetchList()
    expect(store.listRequest.status).toBe('refreshing')
    request.resolve(copyTodoFixtures())
    await refreshing

    mocks.list.mockRejectedValueOnce(apiError('加载失败'))
    await expect(store.fetchList()).rejects.toMatchObject({ message: '加载失败' })
    expect(store.listRequest.status).toBe('error')
    expect(store.listRequest.error?.message).toBe('加载失败')
  })

  it('请求序号阻止旧响应和旧错误覆盖新结果', async () => {
    const store = useTodosStore()
    const oldRequest = deferred<Todo[]>()
    const newRequest = deferred<Todo[]>()
    mocks.list.mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(newRequest.promise)
    const oldFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, search: '旧' })
    const newFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, search: '新' })
    newRequest.resolve([at(copyTodoFixtures(), 1)])
    await newFetch
    oldRequest.resolve(copyTodoFixtures())
    await oldFetch
    expect(store.ids).toEqual(['2'])
    expect(store.filters.search).toBe('新')

    const failedOld = deferred<Todo[]>()
    const latest = deferred<Todo[]>()
    mocks.list.mockReturnValueOnce(failedOld.promise).mockReturnValueOnce(latest.promise)
    const failedFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, search: '旧' })
    const latestFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, search: '新' })
    latest.resolve([at(copyTodoFixtures(), 0)])
    await latestFetch
    failedOld.reject(apiError('旧失败'))
    await expect(failedFetch).resolves.toBeUndefined()
    expect(store.listRequest.status).toBe('success')
  })

  it('范围查询只合并投影实体，不替换当前列表', async () => {
    const store = await loadedStore()
    const projected = { ...at(copyTodoFixtures(), 0), id: 20, title: '日历投影' }
    mocks.fetchRange.mockResolvedValue([projected])
    await expect(store.fetchRange({ due_after: '2026-11-28T00:00:00Z' })).resolves.toEqual([
      projected,
    ])
    expect(store.byId(20)).toEqual(projected)
    expect(store.byId(1)).toBeDefined()
    store.upsertMany([{ ...projected, title: '更新投影' }])
    expect(store.ids.filter((id) => id === '20')).toHaveLength(1)
    expect(store.byId(20)?.title).toBe('更新投影')
  })

  it('乐观新建替换临时实体并拦截重复提交', async () => {
    const store = await loadedStore()
    const request = deferred<Todo>()
    mocks.create.mockReturnValue(request.promise)
    const input = {
      title: '新待办',
      status: 'done' as const,
      starts_at: '2026-12-01T08:00:00Z',
      due_at: '2026-12-01T09:00:00Z',
      rrule: 'FREQ=DAILY;INTERVAL=1',
      tag_ids: [1],
    }
    const creating = store.create(input)
    expect(store.byId(-1)).toMatchObject({
      title: '新待办',
      status: 'done',
      priority: 'medium',
      description: '',
      starts_at: '2026-12-01T08:00:00Z',
      due_at: '2026-12-01T09:00:00Z',
      rrule: 'FREQ=DAILY;INTERVAL=1',
      parent_id: null,
      tags: [{ id: 1, name: '家庭', color: '#C2410C' }],
    })
    expect(store.byId(-1)?.completed_at).not.toBeNull()
    await expect(store.create(input)).resolves.toBeUndefined()
    const response = { ...at(copyTodoFixtures(), 0), id: 20, title: '新待办' }
    request.resolve(response)
    await expect(creating).resolves.toEqual(response)
    expect(store.byId(-1)).toBeUndefined()
    expect(store.byId(20)).toEqual(response)
    expect(store.pagination.count).toBe(7)
  })

  it('新建失败移除临时项，子任务使用当前范围末尾位置', async () => {
    const store = await loadedStore()
    mocks.create.mockRejectedValueOnce(apiError('创建失败'))
    const pending = store.create({ title: '失败后回滚', parent_id: 1 })
    expect(store.byId(-1)?.position).toBe(2)
    await expect(pending).rejects.toMatchObject({ message: '创建失败' })
    expect(store.byId(-1)).toBeUndefined()
    expect(store.ids).toHaveLength(6)
    expect(store.mutationPendingIds.size).toBe(0)
  })

  it('更新、状态与改期成功使用服务端结果，失败只回滚当前实体', async () => {
    const store = await loadedStore()
    const request = deferred<Todo>()
    mocks.update.mockReturnValueOnce(request.promise)
    const updating = store.update(1, { title: '乐观标题', tag_ids: [2] })
    expect(store.byId(1)?.title).toBe('乐观标题')
    expect(store.byId(1)?.tags[0]?.name).toBe('工作')
    await expect(store.update(1, { title: '重复' })).resolves.toBeUndefined()
    await expect(store.update(999, { title: '不存在' })).resolves.toBeUndefined()
    request.reject(apiError('保存失败'))
    await expect(updating).rejects.toMatchObject({ message: '保存失败' })
    expect(store.byId(1)?.title).toBe('整理本周家庭采购清单')

    mocks.update.mockImplementation((id: number, patch: TodoPatch) =>
      Promise.resolve({ ...required(store.byId(id), `待办 ${String(id)}`), ...patch }),
    )
    await store.setStatus(1, 'done')
    await store.reschedule(1, null)
    expect(mocks.update).toHaveBeenNthCalledWith(2, 1, { status: 'done' })
    expect(mocks.update).toHaveBeenNthCalledWith(3, 1, { due_at: null })
  })

  it('删除成功更新计数，失败恢复原索引并拦截未知和重复删除', async () => {
    const store = await loadedStore()
    const request = deferred<undefined>()
    mocks.remove.mockReturnValueOnce(request.promise)
    const removing = store.remove(1)
    expect(store.byId(1)).toBeUndefined()
    await expect(store.remove(1)).resolves.toBe(false)
    await expect(store.remove(999)).resolves.toBe(false)
    request.reject(apiError('删除失败'))
    await expect(removing).rejects.toMatchObject({ message: '删除失败' })
    expect(store.ids[0]).toBe('1')

    mocks.remove.mockResolvedValueOnce(undefined)
    await expect(store.remove(1)).resolves.toBe(true)
    expect(store.pagination.count).toBe(5)
  })

  it('跨列移动乐观更新目标完整顺序，重复提交被拦截', async () => {
    const store = await loadedStore()
    const request = deferred<undefined>()
    mocks.move.mockReturnValueOnce(request.promise)
    const moving = store.reorder(1, 'in_progress', [2, 1])
    expect(store.byId(1)?.status).toBe('in_progress')
    expect(store.byId(1)?.position).toBe(1)
    expect(store.byId(2)?.position).toBe(0)
    expect(store.byId(4)?.position).toBe(0)
    await expect(store.reorder(1, 'done', [3, 1])).resolves.toBe(false)
    request.resolve(undefined)
    await expect(moving).resolves.toBe(true)
    expect(mocks.move).toHaveBeenCalledWith(1, {
      status: 'in_progress',
      ordered_ids: [2, 1],
    })
    expect(store.mutationPendingIds.size).toBe(0)
  })

  it('move 失败恢复原列、原状态、位置和 ID 快照', async () => {
    const store = await loadedStore()
    const previousItems = { ...store.itemsById }
    const previousIds = [...store.ids]
    mocks.move.mockRejectedValueOnce(apiError('移动失败'))

    await expect(store.reorder(1, 'done', [3, 1])).rejects.toMatchObject({
      message: '移动失败',
    })
    expect(store.itemsById).toEqual(previousItems)
    expect(store.ids).toEqual(previousIds)
    expect(store.byId(1)?.status).toBe('pending')
    expect(store.byId(3)?.position).toBe(0)
    expect(store.mutationPendingIds.size).toBe(0)
  })

  it('无效移动和提交中同实体更新不调用接口', async () => {
    const store = await loadedStore()
    await expect(store.reorder(999, 'done', [999])).resolves.toBe(false)
    await expect(store.reorder(1, 'done', [])).resolves.toBe(false)
    await expect(store.reorder(1, 'done', [3])).resolves.toBe(false)
    store.mutationPendingIds.add('1')
    await expect(store.reorder(1, 'done', [1, 3])).resolves.toBe(false)
    expect(mocks.move).not.toHaveBeenCalled()
  })

  it('视图偏好独立持久化，非法或空值回退看板', async () => {
    const store = await loadedStore()
    store.setViewMode('list')
    expect(localStorage.getItem('daily-suite.todos.view-mode')).toBe('list')
    setActivePinia(createPinia())
    expect(useTodosStore().viewMode).toBe('list')
    localStorage.setItem('daily-suite.todos.view-mode', 'invalid')
    setActivePinia(createPinia())
    expect(useTodosStore().viewMode).toBe('board')
  })

  it('存储不可用或读取异常时回退看板', () => {
    vi.stubGlobal('localStorage', {
      getItem: (): string | null => {
        throw new Error('不可用')
      },
    })
    setActivePinia(createPinia())
    expect(useTodosStore().viewMode).toBe('board')

    vi.stubGlobal('localStorage', undefined)
    setActivePinia(createPinia())
    expect(useTodosStore().viewMode).toBe('board')
    vi.unstubAllGlobals()
  })

  it('索引中缺失的实体不参与投影', async () => {
    const store = await loadedStore()
    store.ids = [...store.ids, '999']
    expect(store.allOrdered.map((todo) => todo.id)).not.toContain(999)
    expect(store.ordered).toHaveLength(4)
  })

  it('空范围新建使用 0 位置并忽略未知标签', async () => {
    const store = await loadedStore()
    const request = deferred<Todo>()
    mocks.create.mockReturnValueOnce(request.promise)
    const creating = store.create({
      title: '新子步骤',
      parent_id: 1,
      status: 'in_progress',
      tag_ids: [999],
    })
    expect(store.byId(-1)).toMatchObject({ position: 0, tags: [] })
    const response = {
      ...at(copyTodoFixtures(), 4),
      id: 30,
      parent_id: 1,
      status: 'in_progress' as const,
    }
    request.resolve(response)
    await expect(creating).resolves.toEqual(response)
    expect(store.byId(30)).toEqual(response)
  })

  it('移动时按后置与追加规则计算目标列完整顺序', async () => {
    const store = await loadedStore()
    mocks.move.mockResolvedValue(undefined)
    await expect(store.reorder(1, 'in_progress', [1, 2])).resolves.toBe(true)
    expect(mocks.move).toHaveBeenNthCalledWith(1, 1, {
      status: 'in_progress',
      ordered_ids: [1, 2],
    })
    await expect(store.reorder(4, 'done', [4])).resolves.toBe(true)
    expect(mocks.move).toHaveBeenNthCalledWith(2, 4, {
      status: 'done',
      ordered_ids: [3, 4],
    })
  })

  it('同列排序提交同状态组完整顺序，不混入其它状态或父任务的待办', async () => {
    const store = await loadedStore()
    mocks.move.mockResolvedValue(undefined)

    // 顶级 pending 组为 1、4；子任务 12 也是 pending，但父任务不同，必须排除。
    await expect(store.reorder(1, 'pending', [4, 1])).resolves.toBe(true)
    expect(mocks.move).toHaveBeenNthCalledWith(1, 1, {
      status: 'pending',
      ordered_ids: [4, 1],
    })

    // 子任务混合状态传入时只保留被移动项所在状态组：12 为 pending，11 为 done。
    await expect(store.reorder(12, 'pending', [12, 11])).resolves.toBe(true)
    expect(mocks.move).toHaveBeenNthCalledWith(2, 12, {
      status: 'pending',
      ordered_ids: [12],
    })
  })
})
