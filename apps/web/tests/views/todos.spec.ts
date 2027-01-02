import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Todo, TodoPage, TodoQuery } from '@/api/todos'
import TodoBoardView from '@/components/todos/TodoBoardView.vue'
import TodoEditPanel from '@/components/todos/TodoEditPanel.vue'
import TodoListView from '@/components/todos/TodoListView.vue'
import TodoToolbar from '@/components/todos/TodoToolbar.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useTagsStore } from '@/stores/tags'
import { useTodosStore } from '@/stores/todos'
import type { TodoTimeGroup } from '@/types/todo'
import { todoTimeGroup } from '@/utils/todos'
import TodosView from '@/views/TodosView.vue'

import { tagFixtures } from '../fixtures/entities'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('待办')
  void allure.feature('views/TodosView')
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
  listTags: vi.fn(),
}))

const display = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  const { computed } = await import('vue')
  return {
    ...actual,
    useDisplay: () => ({
      smAndDown: computed(() => display.smAndDown),
      mdAndUp: computed(() => !display.smAndDown),
      height: computed(() => 900),
    }),
  }
})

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

vi.mock('@/api/tags', () => ({
  list: mocks.listTags,
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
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

async function makeRouter(initialPath = '/todos'): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/todos', component: { template: '<div />' } },
      { path: '/calendar', component: { template: '<div />' } },
    ],
  })
  await router.push(initialPath)
  await router.isReady()
  return router
}

interface MountedView {
  wrapper: ReturnType<typeof mount>
  store: ReturnType<typeof useTodosStore>
  tagsStore: ReturnType<typeof useTagsStore>
  router: Router
}

function todoPage(results: Todo[], next: string | null = null): TodoPage {
  return { count: results.length, next, previous: null, results }
}

async function mountView(initialPath?: string): Promise<MountedView> {
  const pinia: Pinia = createPinia()
  setActivePinia(pinia)
  const store = useTodosStore()
  const tagsStore = useTagsStore()
  const router = await makeRouter(initialPath)
  const wrapper = mount(TodosView, {
    global: {
      plugins: [pinia, router],
      stubs: {
        TodoToolbar: true,
        TodoBoardView: true,
        TodoListView: true,
        TodoEditPanel: true,
      },
    },
  })
  await flushPromises()
  return { wrapper, store, tagsStore, router }
}

beforeEach(() => {
  localStorage.clear()
  display.smAndDown = false
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listPage.mockImplementation((query?: TodoQuery) => {
    const todos = copyTodoFixtures().filter(
      (todo) =>
        (query?.status === undefined || todo.status === query.status) &&
        (query?.group === undefined || todoTimeGroup(todo) === query.group),
    )
    return Promise.resolve(todoPage(todos))
  })
  mocks.listTags.mockResolvedValue(tagFixtures.map((tag) => ({ ...tag })))
  useSnackbarState().dismiss()
})

describe('TodosView', () => {
  it('非法 view/status 回退默认，合法数组 query 取首值并下推筛选', async () => {
    const invalid = await mountView('/todos?view=invalid&status=invalid&tag=-2&priority=invalid')
    expect(invalid.store.filters).toMatchObject({
      view: 'all',
      status: null,
      priority: null,
      tag: null,
    })
    invalid.wrapper.unmount()

    mocks.listPage.mockClear()
    const valid = await mountView(
      '/todos?view=today&view=inbox&status=pending&status=done&priority=high&tag=1&tag=2&search=采购',
    )
    expect(valid.store.filters).toMatchObject({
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
    valid.wrapper.unmount()
  })

  it('工具条写回 query，视图模式只写 localStorage，清除恢复默认', async () => {
    const { wrapper, router } = await mountView()
    const toolbar = wrapper.findComponent(TodoToolbar)
    toolbar.vm.$emit('update:viewMode', 'board')
    await flushPromises()
    expect(mocks.listPage).toHaveBeenCalledTimes(3)
    toolbar.vm.$emit('update:view', 'inbox')
    await flushPromises()
    expect(router.currentRoute.value.query['view']).toBe('inbox')
    toolbar.vm.$emit('update:status', 'done')
    await flushPromises()
    expect(router.currentRoute.value.query['status']).toBe('done')
    toolbar.vm.$emit('update:priority', 'low')
    await flushPromises()
    toolbar.vm.$emit('update:selectedTag', 2)
    await flushPromises()
    toolbar.vm.$emit('update:search', '家庭')
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({
      view: 'inbox',
      status: 'done',
      priority: 'low',
      tag: '2',
      search: '家庭',
    })
    toolbar.vm.$emit('update:viewMode', 'list')
    expect(localStorage.getItem('daily-suite.todos.view-mode')).toBe('list')
    expect(router.currentRoute.value.query['mode']).toBeUndefined()
    toolbar.vm.$emit('clear')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
    wrapper.unmount()
  })

  it('看板移动成功提交目标列完整顺序并保留乐观结果', async () => {
    const { wrapper, store } = await mountView()
    mocks.move.mockResolvedValueOnce(undefined)

    wrapper.findComponent(TodoBoardView).vm.$emit('move', {
      todoId: 1,
      targetStatus: 'done',
      orderedIds: [3, 1],
    })
    await flushPromises()

    expect(mocks.move).toHaveBeenCalledWith(1, { status: 'done', ordered_ids: [3, 1] })
    expect(store.byId(1)?.status).toBe('done')
    expect(store.mutationPendingIds.has('move')).toBe(false)
    wrapper.unmount()
  })

  it('看板移动载荷进入 Store，失败提示已回滚', async () => {
    const { wrapper, store } = await mountView()
    mocks.move.mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '移动失败', null))
    wrapper.findComponent(TodoBoardView).vm.$emit('move', {
      todoId: 1,
      targetStatus: 'done',
      orderedIds: [3, 1],
    })
    await flushPromises()
    expect(store.byId(1)?.status).toBe('pending')
    expect(useSnackbarState().state.message).toContain('已恢复原状态')
    expect(useSnackbarState().state.message).toContain('移动失败')
    wrapper.unmount()
  })

  it('复选框状态和改期事件进入 Store，编辑保存成功关闭面板', async () => {
    const { wrapper, store } = await mountView()
    mocks.update.mockImplementation((id: number, patch: Partial<Todo>) =>
      Promise.resolve({ ...at(copyTodoFixtures(), 0), id, ...patch }),
    )
    const board = wrapper.findComponent(TodoBoardView)
    board.vm.$emit('status', 1, 'done')
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(1, { status: 'done' })

    board.vm.$emit('edit', at(copyTodoFixtures(), 0))
    await flushPromises()
    const panel = wrapper.findComponent(TodoEditPanel)
    expect(panel.exists()).toBe(true)
    panel.vm.$emit('reschedule', 1, null)
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(1, { due_at: null })
    panel.vm.$emit('save', 1, { title: '保存标题' })
    await flushPromises()
    expect(store.editingId).toBeNull()
    expect(wrapper.findComponent(TodoEditPanel).exists()).toBe(false)
    expect(useSnackbarState().state.message).toBe('待办修改已保存。')
    wrapper.unmount()
  })

  it('列新建使用目标状态，保存成功提示创建结果', async () => {
    const { wrapper } = await mountView()
    mocks.create.mockResolvedValue({ ...at(copyTodoFixtures(), 0), id: 20, title: '新建' })
    wrapper.findComponent(TodoBoardView).vm.$emit('create', 'in_progress')
    await flushPromises()
    const panel = wrapper.findComponent(TodoEditPanel)
    expect(panel.props('defaultStatus')).toBe('in_progress')
    panel.vm.$emit('save', null, { title: '新建', status: 'in_progress' })
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledWith({ title: '新建', status: 'in_progress' })
    expect(useSnackbarState().state.message).toBe('待办已创建。')
    expect(wrapper.findComponent(TodoEditPanel).exists()).toBe(false)
    wrapper.unmount()
  })

  it('query 携带 create=1 时直接打开新建面板', async () => {
    const { wrapper } = await mountView('/todos?create=1')
    const panel = wrapper.findComponent(TodoEditPanel)
    expect(panel.exists()).toBe(true)
    expect(panel.props('defaultStatus')).toBe('pending')
    expect(panel.props('todo')).toBeNull()
    wrapper.unmount()
  })

  it('子任务新增、状态、排序和删除事件均接入 Store', async () => {
    const { wrapper } = await mountView('/todos?todo=1')
    const panel = wrapper.findComponent(TodoEditPanel)
    expect(panel.props('todo')).toMatchObject({ id: 1 })
    mocks.create.mockResolvedValue({ ...at(copyTodoFixtures(), 4), id: 13 })
    mocks.update.mockResolvedValue({ ...at(copyTodoFixtures(), 5), status: 'done' })
    mocks.move.mockResolvedValue(undefined)
    mocks.remove.mockResolvedValue(undefined)

    panel.vm.$emit('subtaskCreate', 1, '新步骤')
    await flushPromises()
    panel.vm.$emit('subtaskStatus', 12, 'done')
    await flushPromises()
    panel.vm.$emit('subtaskReorder', 1, [12, 11])
    await flushPromises()
    panel.vm.$emit('subtaskRemove', 12)
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledWith({ title: '新步骤', parent_id: 1 })
    expect(mocks.update).toHaveBeenCalledWith(12, { status: 'done' })
    // 移动接口接收目标列完整顺序：可见的 12、11 与列内其余子任务 13 合并后提交。
    expect(mocks.move).toHaveBeenCalledWith(12, {
      status: 'done',
      ordered_ids: [12, 13, 11],
    })
    expect(mocks.remove).toHaveBeenCalledWith(12)
    expect(wrapper.findComponent(TodoEditPanel).exists()).toBe(true)
    wrapper.unmount()
  })

  it('列表模式呈现当前 view 的服务端分组，空态提供清除入口', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const populated = await mountView()
    expect(populated.wrapper.findComponent(TodoListView).props('groups')).toEqual([
      'today',
      'week',
      'inbox',
      'later',
    ])
    populated.wrapper.unmount()

    for (const [view, groups] of [
      ['today', ['today']],
      ['week', ['today', 'week']],
      ['inbox', ['inbox']],
    ] as const) {
      localStorage.setItem('daily-suite.todos.view-mode', 'list')
      const filtered = await mountView(`/todos?view=${view}`)
      expect(filtered.wrapper.findComponent(TodoListView).props('groups')).toEqual(groups)
      filtered.wrapper.unmount()
    }

    mocks.listPage.mockResolvedValue(todoPage([]))
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const empty = await mountView('/todos?view=today')
    expect(empty.wrapper.text()).toContain('没有匹配的待办')
    empty.wrapper.unmount()
  })

  it('分组首页为空但仍有续页时保留滚动组件继续探测', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    mocks.listPage.mockImplementation((query?: TodoQuery) =>
      Promise.resolve(todoPage([], query?.group === 'today' ? '/todos/?group=today&page=2' : null)),
    )
    const { wrapper } = await mountView()
    expect(wrapper.findComponent(TodoListView).exists()).toBe(true)
    expect(wrapper.find('.app-empty-state').exists()).toBe(false)
    wrapper.unmount()
  })

  it('首次加载保留看板列骨架，首次失败可重试', async () => {
    const request = deferred<TodoPage>()
    mocks.listPage.mockReturnValueOnce(request.promise)
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = await makeRouter()
    const loading = mount(TodosView, {
      global: {
        plugins: [pinia, router],
        stubs: { TodoToolbar: true, TodoBoardView: true },
      },
    })
    expect(loading.findComponent(TodoBoardView).props('loading')).toBe(true)
    request.resolve(todoPage(copyTodoFixtures()))
    await flushPromises()
    expect(loading.findComponent(TodoBoardView).props('loading')).toBe(false)
    loading.unmount()

    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const listRequest = deferred<TodoPage>()
    mocks.listPage.mockReturnValueOnce(listRequest.promise)
    const listPinia = createPinia()
    setActivePinia(listPinia)
    const listRouter = await makeRouter()
    const listLoading = mount(TodosView, {
      global: {
        plugins: [listPinia, listRouter],
        stubs: { TodoToolbar: true, TodoListView: true },
      },
    })
    expect(listLoading.findComponent(TodoListView).props('loading')).toBe(true)
    listRequest.resolve(todoPage(copyTodoFixtures()))
    await flushPromises()
    expect(listLoading.findComponent(TodoListView).props('loading')).toBe(false)
    listLoading.unmount()

    localStorage.setItem('daily-suite.todos.view-mode', 'board')
    mocks.listPage.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '加载失败', null),
    )
    const failed = await mountView()
    expect(failed.wrapper.text()).toContain('加载失败')
    await failed.wrapper.find('.app-error-state .v-btn').trigger('click')
    await flushPromises()
    expect(failed.wrapper.findComponent(TodoBoardView).exists()).toBe(true)
    failed.wrapper.unmount()
  })

  it('列表分组加载直连对应游标，分组计数使用服务端分组总数', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const { wrapper, store } = await mountView()
    store.listPagination.today.next = '/todos/?group=today&page=2'
    mocks.listNext.mockResolvedValueOnce(
      todoPage([{ ...at(copyTodoFixtures(), 0), id: 20 }], '/todos/?group=today&page=3'),
    )
    const list = wrapper.findComponent(TodoListView)
    const loadMore = list.props('loadMore') as (group: TodoTimeGroup) => Promise<void>
    await loadMore('today')
    expect(mocks.listNext).toHaveBeenCalledWith('/todos/?group=today&page=2')
    expect(store.byListGroup.today.map((todo) => todo.id)).toContain(20)
    expect(store.listPagination.week.next).toBeNull()

    store.listPagination.today.count = 42
    store.listPagination.week.count = 23
    store.listPagination.inbox.count = 12
    await nextTick()
    expect(wrapper.findComponent(TodoListView).props('counts')).toEqual({
      today: 42,
      week: 23,
      inbox: 12,
      later: 0,
    })
    wrapper.unmount()
  })

  it('页头移除后不再提供标签管理入口，已加载标签不重复请求', async () => {
    const { wrapper, tagsStore } = await mountView()
    expect(mocks.listTags).toHaveBeenCalledTimes(1)
    expect(tagsStore.ordered).toHaveLength(2)
    // 标签管理已全局化到顶栏抽屉，待办页不再渲染入口按钮。
    expect(wrapper.findAll('button').some((button) => button.text().includes('管理标签'))).toBe(
      false,
    )
    expect(wrapper.text()).not.toContain('待办 · 任务流转矩阵')
    wrapper.unmount()
  })

  it('关闭 URL 打开的面板会清理 todo 查询参数', async () => {
    const { wrapper, router, store } = await mountView('/todos?todo=1')
    expect(store.editingId).toBe(1)
    const panel = wrapper.findComponent(TodoEditPanel)
    panel.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(store.editingId).toBeNull()
    expect(router.currentRoute.value.query['todo']).toBeUndefined()
    expect(wrapper.findComponent(TodoEditPanel).exists()).toBe(false)
    wrapper.unmount()
  })

  it('子任务面板以同级子任务作为排序基准', async () => {
    const { wrapper } = await mountView('/todos?todo=11')
    const panel = wrapper.findComponent(TodoEditPanel)
    expect(panel.props('todo')).toMatchObject({ id: 11 })
    expect(panel.props('siblings')).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 11 })]),
    )
    wrapper.unmount()
  })

  it('未知待办 ID 打开面板时按新建态处理', async () => {
    const { wrapper } = await mountView()
    wrapper.findComponent(TodoBoardView).vm.$emit('edit', { ...at(copyTodoFixtures(), 0), id: 999 })
    await flushPromises()
    const panel = wrapper.findComponent(TodoEditPanel)
    expect(panel.props('todo')).toBeNull()
    expect(panel.props('subtasks')).toEqual([])
    expect(panel.props('siblings')).toEqual([])
    wrapper.unmount()
  })

  it('空结果按筛选状态给出清除或新建入口', async () => {
    mocks.listPage.mockResolvedValue(todoPage([]))
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const plain = await mountView()
    expect(plain.wrapper.text()).toContain('还没有待办')
    await plain.wrapper.find('.app-empty-state .v-btn').trigger('click')
    await flushPromises()
    expect(plain.wrapper.findComponent(TodoEditPanel).props('todo')).toBeNull()
    plain.wrapper.unmount()

    mocks.listPage.mockResolvedValue(todoPage([]))
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const filtered = await mountView('/todos?status=done')
    expect(filtered.wrapper.text()).toContain('没有匹配的待办')
    await filtered.wrapper.find('.app-empty-state .v-btn').trigger('click')
    await flushPromises()
    expect(filtered.router.currentRoute.value.query).toEqual({})
    filtered.wrapper.unmount()
  })

  it('任一筛选条件都视作已筛选', async () => {
    for (const query of ['priority=high', 'tag=1', 'search=家庭']) {
      mocks.listPage.mockResolvedValue(todoPage([]))
      localStorage.setItem('daily-suite.todos.view-mode', 'list')
      const { wrapper } = await mountView(`/todos?${query}`)
      expect(wrapper.text()).toContain('没有匹配的待办')
      wrapper.unmount()
    }
  })

  it('工具栏新建按钮打开新建面板', async () => {
    const { wrapper } = await mountView()
    wrapper.findComponent(TodoToolbar).vm.$emit('create')
    await flushPromises()
    expect(wrapper.findComponent(TodoEditPanel).props('todo')).toBeNull()
    wrapper.unmount()
  })

  it('保存重复提交被拦截，保存失败提示回滚', async () => {
    const { wrapper } = await mountView('/todos?todo=1')
    const panel = wrapper.findComponent(TodoEditPanel)
    const request = deferred<Todo>()
    mocks.update.mockReturnValueOnce(request.promise)
    panel.vm.$emit('save', 1, { title: '第一次' })
    panel.vm.$emit('save', 1, { title: '第二次' })
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    request.reject(new ApiError('network', 'apiErrors.network', '保存失败', null))
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('保存失败')
    expect(wrapper.findComponent(TodoEditPanel).exists()).toBe(true)
    wrapper.unmount()
  })

  it('提交中的待办保存返回空结果时保持面板开启', async () => {
    const { wrapper, store } = await mountView('/todos?todo=1')
    store.mutationPendingIds.add('1')
    wrapper.findComponent(TodoEditPanel).vm.$emit('save', 1, { title: '提交中的待办' })
    await flushPromises()
    await nextTick()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(wrapper.findComponent(TodoEditPanel).exists()).toBe(true)
    expect(wrapper.findComponent(TodoEditPanel).props('todo')).toMatchObject({ id: 1 })
    wrapper.unmount()
  })

  it('删除重复提交被拦截，成功后关闭面板，失败提示回滚', async () => {
    const { wrapper, store } = await mountView()
    wrapper.findComponent(TodoBoardView).vm.$emit('edit', at(copyTodoFixtures(), 0))
    await flushPromises()
    const panel = wrapper.findComponent(TodoEditPanel)
    const removal = deferred<undefined>()
    mocks.remove.mockReturnValueOnce(removal.promise)
    panel.vm.$emit('remove', 1)
    panel.vm.$emit('remove', 1)
    await flushPromises()
    expect(mocks.remove).toHaveBeenCalledTimes(1)
    removal.resolve(undefined)
    await flushPromises()
    expect(store.byId(1)).toBeUndefined()
    expect(wrapper.findComponent(TodoEditPanel).exists()).toBe(false)
    expect(useSnackbarState().state.message).toBe('待办已删除。')

    mocks.remove.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '删除失败', null),
    )
    wrapper.findComponent(TodoBoardView).vm.$emit('edit', at(copyTodoFixtures(), 1))
    await flushPromises()
    wrapper.findComponent(TodoEditPanel).vm.$emit('remove', 2)
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('删除失败')
    wrapper.unmount()
  })

  it('子任务排序忽略未知项、父任务不匹配与无可重排的组', async () => {
    const { wrapper } = await mountView('/todos?todo=1')
    const panel = wrapper.findComponent(TodoEditPanel)
    // 未知 ID、顶级任务（父任务不匹配）、单元素状态组、空列表都不产生请求。
    panel.vm.$emit('subtaskReorder', 1, [999])
    panel.vm.$emit('subtaskReorder', 1, [999, 1])
    panel.vm.$emit('subtaskReorder', 1, [11])
    panel.vm.$emit('subtaskReorder', 1, [])
    await flushPromises()
    expect(mocks.move).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('懒加载下可见单项子任务组也会补齐后提交完整顺序', async () => {
    const todos = copyTodoFixtures()
    const hiddenChild = { ...at(todos, 5), id: 13, position: 2 }
    mocks.listPage.mockImplementationOnce((query?: TodoQuery) =>
      Promise.resolve(
        todoPage(
          todos.filter((todo) => todo.status === query?.status),
          '/todos/?page=2',
        ),
      ),
    )
    mocks.list.mockResolvedValueOnce([...todos, hiddenChild])
    mocks.move.mockResolvedValueOnce(undefined)
    const { wrapper } = await mountView('/todos?todo=1')

    wrapper.findComponent(TodoEditPanel).vm.$emit('subtaskReorder', 1, [12])
    await flushPromises()
    expect(mocks.move).toHaveBeenCalledWith(12, {
      status: 'pending',
      ordered_ids: [12, 13],
    })
    wrapper.unmount()
  })

  it('列表模式单项子任务组也先补齐再提交，避免隐藏时间桶缺项', async () => {
    localStorage.setItem('daily-suite.todos.view-mode', 'list')
    const todos = copyTodoFixtures()
    const hiddenChild = { ...at(todos, 5), id: 13, position: 2 }
    mocks.list.mockResolvedValueOnce([...todos, hiddenChild])
    mocks.move.mockResolvedValueOnce(undefined)
    const { wrapper } = await mountView('/todos?todo=1')

    wrapper.findComponent(TodoEditPanel).vm.$emit('subtaskReorder', 1, [12])
    await flushPromises()
    expect(mocks.list).toHaveBeenCalledWith({ status: 'pending', ordering: 'position' })
    expect(mocks.move).toHaveBeenCalledWith(12, {
      status: 'pending',
      ordered_ids: [12, 13],
    })
    wrapper.unmount()
  })

  it('混合状态子任务按状态分组串行提交同组完整顺序', async () => {
    const todos = copyTodoFixtures()
    // 额外补一条 done 与一条 pending，让两个状态组都出现位置变化。
    const doneExtra: Todo = { ...at(todos, 4), id: 14, title: '额外完成子任务', position: 1 }
    const pendingExtra: Todo = { ...at(todos, 5), id: 15, title: '额外待处理子任务', position: 2 }
    const allTodos = [...todos, doneExtra, pendingExtra]
    mocks.listPage.mockImplementation((query?: TodoQuery) =>
      Promise.resolve(
        todoPage(
          allTodos.filter((todo) => query?.status === undefined || todo.status === query.status),
        ),
      ),
    )
    const { wrapper } = await mountView('/todos?todo=1')
    mocks.move.mockResolvedValue(undefined)

    // 顺序 11(done)、14(done)、12(pending)、15(pending) 混合了两种状态。
    wrapper.findComponent(TodoEditPanel).vm.$emit('subtaskReorder', 1, [11, 14, 12, 15])
    await flushPromises()

    expect(mocks.move.mock.calls).toEqual([
      [11, { status: 'done', ordered_ids: [11, 14] }],
      [12, { status: 'pending', ordered_ids: [12, 15] }],
    ])
    wrapper.unmount()
  })

  it('分组提交中任一组失败即提示回滚并停止后续组', async () => {
    const todos = copyTodoFixtures()
    const doneExtra: Todo = { ...at(todos, 4), id: 14, title: '额外完成子任务', position: 1 }
    const pendingExtra: Todo = { ...at(todos, 5), id: 15, title: '额外待处理子任务', position: 2 }
    const allTodos = [...todos, doneExtra, pendingExtra]
    mocks.listPage.mockImplementation((query?: TodoQuery) =>
      Promise.resolve(
        todoPage(
          allTodos.filter((todo) => query?.status === undefined || todo.status === query.status),
        ),
      ),
    )
    const { wrapper } = await mountView('/todos?todo=1')
    mocks.move.mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '排序失败', null))

    wrapper.findComponent(TodoEditPanel).vm.$emit('subtaskReorder', 1, [11, 14, 12, 15])
    await flushPromises()

    expect(mocks.move).toHaveBeenCalledTimes(1)
    expect(useSnackbarState().state.message).toContain('排序失败')
    wrapper.unmount()
  })

  it('面板可见性事件向上展开时不关闭面板', async () => {
    const { wrapper, store } = await mountView('/todos?todo=1')
    const panel = wrapper.findComponent(TodoEditPanel)
    panel.vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(store.editingId).toBe(1)
    expect(wrapper.findComponent(TodoEditPanel).exists()).toBe(true)
    expect(wrapper.findComponent(TodoEditPanel).props('modelValue')).toBe(true)
    wrapper.unmount()
  })

  it('标签已加载时再次进入页面不再请求', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const tagsStore = useTagsStore()
    tagsStore.listRequest.status = 'success'
    const router = await makeRouter()
    const wrapper = mount(TodosView, {
      global: {
        plugins: [pinia, router],
        stubs: {
          TodoToolbar: true,
          TodoBoardView: true,
          TodoListView: true,
          TodoEditPanel: true,
        },
      },
    })
    await flushPromises()
    expect(mocks.listTags).not.toHaveBeenCalled()
    expect(wrapper.findComponent(TodoBoardView).exists()).toBe(true)
    wrapper.unmount()
  })

  it('标签加载失败不阻断待办列表', async () => {
    mocks.listTags.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '标签失败', null),
    )
    const { wrapper, tagsStore } = await mountView()
    expect(tagsStore.listRequest.status).toBe('error')
    expect(wrapper.findComponent(TodoBoardView).exists()).toBe(true)
    wrapper.unmount()
  })

  it('看板真空态与筛选空态提供新建或清除入口', async () => {
    mocks.listPage.mockResolvedValue(todoPage([]))
    const empty = await mountView()
    expect(empty.wrapper.findComponent(TodoBoardView).exists()).toBe(false)
    expect(empty.wrapper.text()).toContain('还没有待办')
    await empty.wrapper.find('.app-empty-state .v-btn').trigger('click')
    await flushPromises()
    expect(empty.wrapper.findComponent(TodoEditPanel).props('todo')).toBeNull()
    empty.wrapper.unmount()

    const filtered = await mountView('/todos?priority=high')
    expect(filtered.wrapper.findComponent(TodoBoardView).exists()).toBe(false)
    expect(filtered.wrapper.text()).toContain('没有匹配的待办')
    await filtered.wrapper.find('.app-empty-state .v-btn').trigger('click')
    await flushPromises()
    expect(filtered.router.currentRoute.value.query).toEqual({})
    filtered.wrapper.unmount()
  })

  it('后台刷新显示进度并保留看板，失败可重试', async () => {
    const { wrapper, store } = await mountView()
    const originalTodos = wrapper.findComponent(TodoBoardView).props('todos') as readonly Todo[]
    const request = deferred<TodoPage>()
    mocks.listPage.mockReturnValueOnce(request.promise)

    const refreshing = store.fetchList().catch(() => undefined)
    await nextTick()
    expect(wrapper.find('[data-test="todos-refreshing"]').exists()).toBe(true)
    expect(wrapper.findComponent(TodoBoardView).props('todos')).toEqual(originalTodos)
    request.reject(new ApiError('network', 'apiErrors.network', '后台刷新失败', null))
    await refreshing
    await flushPromises()
    expect(wrapper.find('[data-test="todos-refreshing"]').exists()).toBe(false)
    expect(wrapper.findComponent(TodoBoardView).props('todos')).toEqual(originalTodos)
    expect(wrapper.text()).toContain('后台刷新失败')

    const retry = wrapper
      .findAll('.v-alert button')
      .find((button) => button.text().includes('重试'))
    await retry?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('后台刷新失败')
    wrapper.unmount()
  })

  it('已有数据时刷新失败显示内联错误并可重试', async () => {
    const { wrapper, store } = await mountView()
    mocks.listPage.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '刷新失败', null),
    )
    await store.fetchList().catch(() => undefined)
    await flushPromises()
    expect(wrapper.text()).toContain('刷新失败')

    const retry = wrapper
      .findAll('.v-alert button')
      .find((button) => button.text().includes('重试'))
    await retry?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('刷新失败')
    wrapper.unmount()
  })

  it('从日历跳来时显示返回日历入口并恢复原视图与日期', async () => {
    const { wrapper, router } = await mountView(
      '/todos?todo=1&from=calendar&calendar_view=week&calendar_date=2027-01-02',
    )
    const back = wrapper.find('[data-test="todos-back-to-calendar"]')
    expect(back.exists()).toBe(true)
    expect(back.text()).toContain('返回日历')

    await back.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/calendar')
    expect(router.currentRoute.value.query).toEqual({ view: 'week', date: '2027-01-02' })
    wrapper.unmount()
  })

  it('缺参数时返回日历回到默认视图，无来源参数不显示入口，移动端改用图标按钮', async () => {
    const bare = await mountView('/todos?from=calendar')
    await bare.wrapper.find('[data-test="todos-back-to-calendar"]').trigger('click')
    await flushPromises()
    expect(bare.router.currentRoute.value.path).toBe('/calendar')
    expect(bare.router.currentRoute.value.query).toEqual({})
    bare.wrapper.unmount()

    const plain = await mountView()
    expect(plain.wrapper.find('[data-test="todos-back-to-calendar"]').exists()).toBe(false)
    plain.wrapper.unmount()

    display.smAndDown = true
    const mobile = await mountView('/todos?from=calendar&calendar_view=month')
    const icon = mobile.wrapper.find('[data-test="todos-back-to-calendar"]')
    expect(icon.attributes('aria-label')).toBe('返回日历')
    expect(icon.attributes('title')).toBe('返回日历')
    mobile.wrapper.unmount()
  })

  it('筛选变更与关闭编辑面板都保留日历返回参数', async () => {
    const filtered = await mountView(
      '/todos?from=calendar&calendar_view=week&calendar_date=2027-01-02',
    )
    filtered.wrapper.findComponent(TodoToolbar).vm.$emit('update:status', 'done')
    await flushPromises()
    expect(filtered.router.currentRoute.value.query).toEqual({
      from: 'calendar',
      calendar_view: 'week',
      calendar_date: '2027-01-02',
      status: 'done',
    })
    filtered.wrapper.unmount()

    const opened = await mountView(
      '/todos?todo=1&from=calendar&calendar_view=week&calendar_date=2027-01-02',
    )
    const panel = opened.wrapper.findComponent(TodoEditPanel)
    expect(panel.exists()).toBe(true)
    panel.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(opened.router.currentRoute.value.query).toEqual({
      from: 'calendar',
      calendar_view: 'week',
      calendar_date: '2027-01-02',
    })
    opened.wrapper.unmount()
  })
})
