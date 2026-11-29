import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Todo, TodoPage, TodoPatch, TodoQuery, TodoStatus } from '@/api/todos'
import { DEFAULT_TODO_FILTERS, useTodosStore } from '@/stores/todos'
import { useTagsStore } from '@/stores/tags'
import type { TodoTimeGroup } from '@/types/todo'
import { TODO_TIME_GROUPS, todoTimeGroup } from '@/utils/todos'

import { tagFixtures } from '../fixtures/entities'
import { copyTodoFixtures } from '../fixtures/todos'
import { at, required } from '../utils/data'
beforeEach(() => {
  void allure.epic('待办')
  void allure.feature('stores/todos')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listPage: vi.fn(),
  listNext: vi.fn(),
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
    listPage: mocks.listPage,
    listNext: mocks.listNext,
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

function todoPage(results: Todo[], next: string | null = null, count = results.length): TodoPage {
  return { count, next, previous: null, results }
}

function manyTodos(count = 60): Todo[] {
  const fixtures = copyTodoFixtures()
  const statuses = ['pending', 'in_progress', 'done'] as const
  const dueDates: Record<TodoTimeGroup, string | null> = {
    today: '2026-11-28T10:00:00Z',
    week: '2026-11-29T04:00:00Z',
    inbox: null,
    later: '2027-01-01T00:00:00Z',
  }
  return Array.from({ length: count }, (_, index) => {
    const group = TODO_TIME_GROUPS[index % TODO_TIME_GROUPS.length] ?? 'today'
    return {
      ...at(fixtures, index % fixtures.length),
      id: index + 1,
      title: `批量待办 ${String(index + 1)}`,
      status: statuses[index % statuses.length] ?? 'pending',
      due_at: dueDates[group],
      position: Math.floor(index / statuses.length),
      parent_id: null,
    }
  })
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
  mocks.listPage.mockImplementation((query?: TodoQuery) => {
    const todos = copyTodoFixtures().filter(
      (todo) => query?.status === undefined || todo.status === query.status,
    )
    return Promise.resolve(todoPage(todos))
  })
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

  it('首页保留服务端游标，筛选本地执行并维护请求生命周期', async () => {
    const store = useTodosStore()
    await store.fetchList({
      ...DEFAULT_TODO_FILTERS,
      view: 'today',
      status: 'pending',
      priority: 'high',
      tag: 1,
      search: '采购',
    })
    expect(mocks.listPage).toHaveBeenCalledTimes(3)
    for (const status of ['pending', 'in_progress', 'done'] as const) {
      expect(mocks.listPage).toHaveBeenCalledWith({
        ordering: 'position',
        search: '采购',
        priority: 'high',
        tag: 1,
        status,
      })
    }
    expect(store.listRequest.status).toBe('success')

    const request = deferred<TodoPage>()
    mocks.listPage.mockReturnValueOnce(request.promise)
    const refreshing = store.fetchList()
    expect(store.listRequest.status).toBe('refreshing')
    request.resolve({ ...todoPage(copyTodoFixtures()), previous: '/todos/' })
    await refreshing

    mocks.listPage.mockRejectedValueOnce(apiError('加载失败'))
    await expect(store.fetchList()).rejects.toMatchObject({ message: '加载失败' })
    expect(store.listRequest.status).toBe('error')
    expect(store.listRequest.error?.message).toBe('加载失败')
  })

  it('列表按 view 请求可见分组并下推筛选，渲染归属不经过本地重分组', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const fixtures = copyTodoFixtures()
    const serverToday = { ...at(fixtures, 0), id: 30, due_at: '2027-01-01T00:00:00Z' }
    const serverWeek = at(fixtures, 1)
    mocks.listPage.mockImplementation((query?: TodoQuery) =>
      Promise.resolve(
        todoPage(query?.group === 'today' ? [serverToday, at(fixtures, 5)] : [serverWeek]),
      ),
    )
    const store = useTodosStore()
    await store.fetchList({
      ...DEFAULT_TODO_FILTERS,
      view: 'week',
      status: 'done',
      priority: 'high',
      tag: 1,
      search: '采购',
    })

    expect(mocks.listPage).toHaveBeenCalledTimes(2)
    for (const group of ['today', 'week'] as const) {
      expect(mocks.listPage).toHaveBeenCalledWith({
        ordering: 'position',
        search: '采购',
        priority: 'high',
        tag: 1,
        status: 'done',
        group,
      })
    }
    expect(store.byListGroup.today.map((todo) => todo.id)).toEqual([30])
    expect(store.byListGroup.week.map((todo) => todo.id)).toEqual([2])
    delete store.itemsById['30']
    expect(store.byListGroup.today).toEqual([])

    mocks.listPage.mockClear()
    await store.fetchList({ ...DEFAULT_TODO_FILTERS, view: 'inbox' })
    expect(mocks.listPage).toHaveBeenCalledTimes(1)
    expect(mocks.listPage).toHaveBeenCalledWith({ ordering: 'position', group: 'inbox' })
  })

  it('请求序号阻止旧响应和旧错误覆盖新结果', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const store = useTodosStore()
    const oldRequest = deferred<TodoPage>()
    const newRequest = deferred<TodoPage>()
    mocks.listPage.mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(newRequest.promise)
    const oldFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, view: 'today', search: '旧' })
    const newFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, view: 'today', search: '新' })
    newRequest.resolve(todoPage([at(copyTodoFixtures(), 1)]))
    await newFetch
    oldRequest.resolve(todoPage(copyTodoFixtures()))
    await oldFetch
    expect(store.ids).toEqual(['2'])
    expect(store.filters.search).toBe('新')

    const failedOld = deferred<TodoPage>()
    const latest = deferred<TodoPage>()
    mocks.listPage.mockReturnValueOnce(failedOld.promise).mockReturnValueOnce(latest.promise)
    const failedFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, view: 'today', search: '旧' })
    const latestFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, view: 'today', search: '新' })
    latest.resolve(todoPage([at(copyTodoFixtures(), 0)]))
    await latestFetch
    failedOld.reject(apiError('旧失败'))
    await expect(failedFetch).resolves.toBeUndefined()
    expect(store.listRequest.status).toBe('success')
  })

  it('看板模式旧首页响应不会覆盖新筛选结果', async () => {
    const store = useTodosStore()
    const stale = deferred<TodoPage>()
    const latestTodo = { ...at(copyTodoFixtures(), 0), id: 99 }
    mocks.listPage.mockImplementation((query?: TodoQuery) => {
      if (query?.search === '旧' && query.status === 'pending') {
        return stale.promise
      }
      return Promise.resolve(
        todoPage(query?.search === '新' && query.status === 'pending' ? [latestTodo] : []),
      )
    })

    const staleFetch = store.fetchList({ ...DEFAULT_TODO_FILTERS, search: '旧' })
    await store.fetchList({ ...DEFAULT_TODO_FILTERS, search: '新' })
    stale.resolve(todoPage(copyTodoFixtures()))
    await staleFetch

    expect(store.ids).toEqual(['99'])
    expect(store.filters.search).toBe('新')
    expect(store.boardPagination.pending.next).toBeNull()
  })

  it('60 条数据按四时间桶独立续页，只追加当前桶并最终全部加载', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const todos = manyTodos()
    const pageSize = 5
    mocks.listPage.mockImplementation((query?: TodoQuery) => {
      const group = query?.group ?? 'today'
      const scoped = todos.filter((todo) => todoTimeGroup(todo) === group)
      return Promise.resolve(
        todoPage(scoped.slice(0, pageSize), `/todos/?group=${group}&page=2`, scoped.length),
      )
    })
    mocks.listNext.mockImplementation((url: string) => {
      const parsed = new URL(url, 'http://localhost')
      const group = parsed.searchParams.get('group') as TodoTimeGroup
      const pageNumber = Number(parsed.searchParams.get('page'))
      const scoped = todos.filter((todo) => todoTimeGroup(todo) === group)
      const start = (pageNumber - 1) * pageSize
      const nextPage = start + pageSize < scoped.length ? pageNumber + 1 : null
      return Promise.resolve({
        ...todoPage(
          scoped.slice(start, start + pageSize),
          nextPage === null ? null : `/todos/?group=${group}&page=${String(nextPage)}`,
          scoped.length,
        ),
        previous: `/todos/?group=${group}&page=${String(pageNumber - 1)}`,
      })
    })
    const store = useTodosStore()
    await store.fetchList()

    expect(store.allOrdered).toHaveLength(20)
    for (const group of TODO_TIME_GROUPS) {
      expect(store.byListGroup[group]).toHaveLength(5)
      expect(store.listPagination[group].count).toBe(15)
      expect(store.hasListMore(group)).toBe(true)
    }

    const loading = store.loadListGroup('today')
    await expect(store.loadListGroup('today')).resolves.toBeUndefined()
    expect(mocks.listNext).toHaveBeenCalledTimes(1)
    await loading
    expect(store.byListGroup.today).toHaveLength(10)
    expect(store.byListGroup.week).toHaveLength(5)
    expect(store.byListGroup.inbox).toHaveLength(5)
    expect(store.byListGroup.later).toHaveLength(5)
    expect(mocks.listNext).toHaveBeenLastCalledWith('/todos/?group=today&page=2')

    await store.loadListGroup('week')
    expect(store.byListGroup.today).toHaveLength(10)
    expect(store.byListGroup.week).toHaveLength(10)
    expect(store.listPagination.today.next).toBe('/todos/?group=today&page=3')

    for (const group of TODO_TIME_GROUPS) {
      while (store.hasListMore(group)) {
        await store.loadListGroup(group)
      }
      expect(store.byListGroup[group].map((todo) => todo.id)).toEqual(
        todos.filter((todo) => todoTimeGroup(todo) === group).map((todo) => todo.id),
      )
      await store.loadListGroup(group)
    }
    expect(store.allOrdered.map((todo) => todo.id)).toEqual(todos.map((todo) => todo.id))
    expect(mocks.listNext).toHaveBeenCalledTimes(8)
  })

  it('60 条三状态数据按列独立续页，推进 pending 不影响其他游标', async () => {
    const todos = manyTodos()
    const pageSize = 5
    mocks.listPage.mockImplementation((query?: TodoQuery) => {
      const status = query?.status ?? 'pending'
      const scoped = todos.filter((todo) => todo.status === status)
      return Promise.resolve(
        todoPage(scoped.slice(0, pageSize), `/todos/?status=${status}&page=2`, scoped.length),
      )
    })
    mocks.listNext.mockImplementation((url: string) => {
      const parsed = new URL(url, 'http://localhost')
      const status = parsed.searchParams.get('status') as TodoStatus
      const pageNumber = Number(parsed.searchParams.get('page'))
      const scoped = todos.filter((todo) => todo.status === status)
      const start = (pageNumber - 1) * pageSize
      const nextPage = start + pageSize < scoped.length ? pageNumber + 1 : null
      return Promise.resolve({
        ...todoPage(
          scoped.slice(start, start + pageSize),
          nextPage === null ? null : `/todos/?status=${status}&page=${String(nextPage)}`,
          scoped.length,
        ),
        previous: `/todos/?status=${status}&page=${String(pageNumber - 1)}`,
      })
    })
    const store = useTodosStore()
    await store.fetchList()

    expect(store.allOrdered).toHaveLength(15)
    expect(store.hasMore('pending')).toBe(true)
    expect(store.hasMore('in_progress')).toBe(true)
    expect(store.hasMore('done')).toBe(true)
    await store.loadMore('pending')
    expect(store.byStatus.pending).toHaveLength(10)
    expect(store.byStatus.in_progress).toHaveLength(5)
    expect(store.byStatus.done).toHaveLength(5)
    expect(mocks.listNext).toHaveBeenCalledTimes(1)
    expect(mocks.listNext).toHaveBeenLastCalledWith('/todos/?status=pending&page=2')
    expect(store.boardPagination.in_progress.next).toBe('/todos/?status=in_progress&page=2')
    expect(store.boardPagination.done.next).toBe('/todos/?status=done&page=2')

    await store.loadMore('pending')
    await store.loadMore('pending')
    expect(store.byStatus.pending).toHaveLength(20)
    expect(store.hasMore('pending')).toBe(false)
    await store.loadMore('pending')
    expect(mocks.listNext).toHaveBeenCalledTimes(3)

    await store.loadMore('in_progress')
    expect(store.byStatus.pending).toHaveLength(20)
    expect(store.byStatus.in_progress).toHaveLength(10)
    expect(store.byStatus.done).toHaveLength(5)
    expect(store.boardPagination.pending.next).toBeNull()
  })

  it('看板列续页有独立加载锁，失败保留本列游标', async () => {
    const store = useTodosStore()
    store.boardPagination.pending.next = '/todos/?status=pending&page=2'
    const request = deferred<TodoPage>()
    mocks.listNext.mockReturnValueOnce(request.promise)
    const loading = store.loadMore('pending')
    expect(store.boardLoadingMore.pending).toBe(true)
    expect(store.boardLoadingMore.in_progress).toBe(false)
    await expect(store.loadMore('pending')).resolves.toBeUndefined()
    request.reject(apiError('本列续页失败'))
    await expect(loading).rejects.toMatchObject({ message: '本列续页失败' })
    expect(store.boardLoadingMore.pending).toBe(false)
    expect(store.boardPagination.pending.next).toBe('/todos/?status=pending&page=2')
  })

  it('看板列续页响应缺少 previous 时归一为 null', async () => {
    const store = useTodosStore()
    await store.fetchList()
    store.boardPagination.in_progress.next = '/todos/?status=in_progress&page=2'
    mocks.listNext.mockResolvedValueOnce(todoPage([at(copyTodoFixtures(), 1)]))
    await store.loadMore('in_progress')
    expect(store.boardPagination.in_progress.previous).toBeNull()
    expect(store.boardLoadingMore.in_progress).toBe(false)
  })

  it('看板列过期续页响应不会覆盖新首页', async () => {
    const store = useTodosStore()
    await store.fetchList()
    store.boardPagination.done.next = '/todos/?status=done&page=2'
    const stale = deferred<TodoPage>()
    mocks.listNext.mockReturnValueOnce(stale.promise)
    const loading = store.loadMore('done')
    const latest = [{ ...at(copyTodoFixtures(), 0), id: 99 }]
    mocks.listPage.mockImplementation((query?: TodoQuery) =>
      Promise.resolve(todoPage(query?.status === 'pending' ? latest : [])),
    )
    await store.fetchList({ ...DEFAULT_TODO_FILTERS, search: '新' })
    stale.resolve(todoPage(copyTodoFixtures()))
    await loading
    expect(store.ids).toEqual(['99'])
    expect(store.boardLoadingMore.done).toBe(false)
  })

  it('列表分组续页失败保留游标，过期响应不会覆盖新首页', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const store = useTodosStore()
    const fixtures = copyTodoFixtures()
    mocks.listPage.mockResolvedValueOnce(todoPage(fixtures, '/todos/?group=today&page=2'))
    await store.fetchList({ ...DEFAULT_TODO_FILTERS, view: 'today' })
    mocks.listNext.mockRejectedValueOnce(apiError('续页失败'))
    await expect(store.loadListGroup('today')).rejects.toMatchObject({ message: '续页失败' })
    expect(store.listLoadingMore.today).toBe(false)
    expect(store.listPagination.today.next).toBe('/todos/?group=today&page=2')

    const stale = deferred<TodoPage>()
    mocks.listNext.mockReturnValueOnce(stale.promise)
    const loading = store.loadListGroup('today')
    expect(store.listLoadingMore.today).toBe(true)
    mocks.listPage.mockResolvedValueOnce(todoPage([at(fixtures, 0)]))
    await store.fetchList({ ...DEFAULT_TODO_FILTERS, view: 'today' })
    stale.resolve(todoPage(fixtures))
    await loading
    expect(store.ids).toEqual(['1'])
    expect(store.listLoadingMore.today).toBe(false)
  })

  it('列表变更后刷新服务端分组，刷新失败不误报变更回滚', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const first = at(copyTodoFixtures(), 0)
    mocks.listPage.mockImplementation((query?: TodoQuery) =>
      Promise.resolve(todoPage(query?.group === 'today' ? [first] : [])),
    )
    const store = useTodosStore()
    await store.fetchList()
    mocks.update.mockResolvedValueOnce({ ...first, title: '服务端已保存' })
    await expect(store.update(1, { title: '服务端已保存' })).resolves.toMatchObject({
      title: '服务端已保存',
    })
    expect(store.byListGroup.today.map((todo) => todo.id)).toEqual([1])

    mocks.update.mockResolvedValueOnce({ ...first, title: '再次保存' })
    mocks.listPage.mockRejectedValueOnce(apiError('刷新失败'))
    await expect(store.update(1, { title: '再次保存' })).resolves.toMatchObject({
      title: '再次保存',
    })
    expect(store.listRequest.error?.message).toBe('刷新失败')

    mocks.remove.mockResolvedValueOnce(undefined)
    await expect(store.remove(1)).resolves.toBe(true)
    expect(store.listPagination.today.count).toBe(0)
    expect(store.byListGroup.today).toEqual([])

    await store.fetchList()
    mocks.remove.mockRejectedValueOnce(apiError('删除失败'))
    await expect(store.remove(1)).rejects.toMatchObject({ message: '删除失败' })
    expect(store.byListGroup.today.map((todo) => todo.id)).toEqual([1])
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
    expect(store.boardPagination.pending.count).toBe(4)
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
    expect(store.byId(11)).toBeUndefined()
    expect(store.byId(12)).toBeUndefined()
    await expect(store.remove(1)).resolves.toBe(false)
    await expect(store.remove(999)).resolves.toBe(false)
    request.reject(apiError('删除失败'))
    await expect(removing).rejects.toMatchObject({ message: '删除失败' })
    expect(store.ids[0]).toBe('1')
    expect(store.byId(11)).toBeDefined()
    expect(store.byId(12)).toBeDefined()

    mocks.remove.mockResolvedValueOnce(undefined)
    await expect(store.remove(1)).resolves.toBe(true)
    // 删除 1 会级联删除子任务 12（pending）与 11（done），各状态列计数都要递减。
    expect(store.boardPagination.pending.count).toBe(1)
    expect(store.boardPagination.done.count).toBe(1)
    expect(store.byId(11)).toBeUndefined()
    expect(store.byId(12)).toBeUndefined()
    expect(store.ids).not.toContain('11')
    expect(store.ids).not.toContain('12')
  })

  it('级联删除父任务时清理子任务索引，失败时子任务一并恢复', async () => {
    const store = await loadedStore()
    const previousItems = { ...store.itemsById }
    const previousIds = [...store.ids]
    mocks.remove.mockRejectedValueOnce(apiError('删除失败'))

    await expect(store.remove(1)).rejects.toMatchObject({ message: '删除失败' })
    expect(store.itemsById).toEqual(previousItems)
    expect(store.ids).toEqual(previousIds)
    expect(store.subtasksOf(1).map((todo) => todo.id)).toEqual([11, 12])

    mocks.remove.mockResolvedValueOnce(undefined)
    await expect(store.remove(1)).resolves.toBe(true)
    expect(store.itemsById['1']).toBeUndefined()
    expect(store.itemsById['11']).toBeUndefined()
    expect(store.itemsById['12']).toBeUndefined()
    expect(store.ids).not.toContain('1')
    expect(store.ids).not.toContain('11')
    expect(store.ids).not.toContain('12')
    expect(store.subtasksOf(1)).toEqual([])
    expect(store.mutationPendingIds.size).toBe(0)
  })

  it('列表四分组删除时同步剔除各自分组索引并递减分页总数', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const todos = manyTodos()
    mocks.listPage.mockImplementation((query?: TodoQuery) => {
      const group = query?.group ?? 'today'
      const scoped = todos.filter((todo) => todoTimeGroup(todo) === group)
      return Promise.resolve(todoPage(scoped, null, scoped.length))
    })
    mocks.remove.mockResolvedValue(undefined)
    const store = useTodosStore()
    await store.fetchList()

    for (const group of TODO_TIME_GROUPS) {
      const todo = required(
        todos.find((item) => todoTimeGroup(item) === group),
        `${group} 分组待办`,
      )
      const before = store.listPagination[group].count
      await expect(store.remove(todo.id)).resolves.toBe(true)
      expect(store.listPagination[group].count).toBe(Math.max(0, before - 1))
      expect(store.byListGroup[group].map((item) => item.id)).not.toContain(todo.id)
    }
    expect(mocks.remove).toHaveBeenCalledTimes(TODO_TIME_GROUPS.length)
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

  it('60 条懒加载数据同列与跨列重排前补齐全集，ordered_ids 不缺项', async () => {
    const todos = manyTodos()
    const store = useTodosStore()
    mocks.listPage.mockImplementation((query?: TodoQuery) => {
      const status = query?.status ?? 'pending'
      const scoped = todos.filter((todo) => todo.status === status)
      return Promise.resolve(todoPage(scoped.slice(0, 5), `/todos/?status=${status}&page=2`))
    })
    mocks.list.mockImplementation((query?: TodoQuery) =>
      Promise.resolve(todos.filter((todo) => todo.status === query?.status)),
    )
    mocks.move.mockResolvedValue(undefined)
    await store.fetchList()

    await expect(store.reorder(1, 'pending', [4, 1])).resolves.toBe(true)
    expect(mocks.list).toHaveBeenNthCalledWith(1, { status: 'pending', ordering: 'position' })
    const sameScope = todos.filter((todo) => todo.status === 'pending').map((todo) => todo.id)
    const sameCall = mocks.move.mock.calls[0] as
      [number, { status: string; ordered_ids: number[] }] | undefined
    expect(sameCall?.[1].status).toBe('pending')
    expect(sameCall?.[1].ordered_ids).toEqual(expect.arrayContaining(sameScope))
    expect(sameCall?.[1].ordered_ids).toHaveLength(sameScope.length)

    await expect(store.reorder(1, 'in_progress', [2, 1])).resolves.toBe(true)
    const targetScope = todos.filter((todo) => todo.status === 'in_progress').map((todo) => todo.id)
    const crossCall = mocks.move.mock.calls[1] as [number, { ordered_ids: number[] }] | undefined
    expect(crossCall?.[1].ordered_ids).toHaveLength(targetScope.length + 1)
    expect(crossCall?.[1].ordered_ids).toEqual(expect.arrayContaining([...targetScope, 1]))
    expect(mocks.list).toHaveBeenNthCalledWith(2, {
      status: 'in_progress',
      ordering: 'position',
    })
    expect(mocks.list).toHaveBeenCalledTimes(2)
  })

  it('列表四桶懒加载下跨状态重排仍补齐源目标全集并刷新分组', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const todos = manyTodos()
    mocks.listPage.mockImplementation((query?: TodoQuery) => {
      const group = query?.group ?? 'today'
      const scoped = todos.filter((todo) => todoTimeGroup(todo) === group)
      return Promise.resolve(
        todoPage(scoped.slice(0, 5), `/todos/?group=${group}&page=2`, scoped.length),
      )
    })
    mocks.list.mockImplementation((query?: TodoQuery) =>
      Promise.resolve(todos.filter((todo) => todo.status === query?.status)),
    )
    mocks.move.mockResolvedValue(undefined)
    const store = useTodosStore()
    await store.fetchList()

    await expect(store.reorder(1, 'in_progress', [2, 1])).resolves.toBe(true)
    expect(mocks.list).toHaveBeenCalledTimes(2)
    expect(mocks.list).toHaveBeenCalledWith({ status: 'pending', ordering: 'position' })
    expect(mocks.list).toHaveBeenCalledWith({ status: 'in_progress', ordering: 'position' })
    const targetScope = todos.filter((todo) => todo.status === 'in_progress').map((todo) => todo.id)
    expect(mocks.move).toHaveBeenCalledWith(1, {
      status: 'in_progress',
      ordered_ids: expect.arrayContaining([...targetScope, 1]) as number[],
    })
    const input = mocks.move.mock.calls[0]?.[1] as { ordered_ids: number[] }
    expect(input.ordered_ids).toHaveLength(targetScope.length + 1)
    expect(mocks.listPage).toHaveBeenCalledTimes(8)
  })

  it('懒加载子任务重排补齐同父同状态组，补齐失败不调用 move 并解除锁定', async () => {
    const fixtures = copyTodoFixtures()
    const hiddenChild = { ...at(fixtures, 5), id: 13, position: 2 }
    const store = useTodosStore()
    mocks.listPage.mockImplementationOnce((query?: TodoQuery) =>
      Promise.resolve(
        todoPage(
          fixtures.filter((todo) => todo.status === query?.status),
          '/todos/?page=2',
        ),
      ),
    )
    mocks.list.mockResolvedValueOnce([...fixtures, hiddenChild])
    mocks.move.mockResolvedValueOnce(undefined)
    await store.fetchList()

    await expect(store.reorder(12, 'pending', [12])).resolves.toBe(true)
    expect(mocks.move).toHaveBeenCalledWith(12, {
      status: 'pending',
      ordered_ids: [12, 13],
    })

    store.boardPagination.pending.next = '/todos/?page=3'
    store.boardPagination.done.next = '/todos/?page=3'
    mocks.list.mockRejectedValueOnce(apiError('补齐失败'))
    await expect(store.reorder(1, 'done', [3, 1])).rejects.toMatchObject({ message: '补齐失败' })
    expect(store.mutationPendingIds.has('move')).toBe(false)
    expect(mocks.move).toHaveBeenCalledTimes(1)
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
