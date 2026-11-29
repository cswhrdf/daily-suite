import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ApiError } from '@/api/errors'
import {
  create as createTodo,
  fetchRange as fetchTodoRange,
  list as listTodos,
  listNext as listNextTodos,
  listPage as listTodoPage,
  move as moveTodo,
  remove as removeTodo,
  update as updateTodo,
  type Todo,
  type TodoInput,
  type TodoOrdering,
  type TodoPatch,
  type TodoPriority,
  type TodoQuery,
  type TodoRangeQuery,
  type TodoStatus,
} from '@/api/todos'
import { useTagsStore } from '@/stores/tags'
import type { TodoTimeGroup, TodoTimeView, TodoViewMode } from '@/types/todo'
import { createRequestState, type RequestState } from '@/types/request'
import {
  ids as entityIds,
  itemsById as indexById,
  mutationPendingIds as createMutationPendingIds,
} from '@/utils/normalize'
import {
  isDueThisWeek,
  isDueToday,
  isOverdue,
  matchesTimeView,
  TODO_TIME_GROUPS,
  todoGroupsForView,
} from '@/utils/todos'

const CREATE_PENDING_KEY = 'create'
const MOVE_PENDING_KEY = 'move'
const VIEW_MODE_STORAGE_KEY = 'daily-suite.todos.view-mode'

export interface TodoFilters {
  view: TodoTimeView
  status: TodoStatus | null
  priority: TodoPriority | null
  tag: number | null
  search: string
  parent_id: number | null
  ordering: TodoOrdering
}

export const DEFAULT_TODO_FILTERS: TodoFilters = {
  view: 'all',
  status: null,
  priority: null,
  tag: null,
  search: '',
  parent_id: null,
  ordering: 'position',
}

function entityKey(id: Todo['id']): string {
  return String(id)
}

function readViewMode(): TodoViewMode {
  if (typeof localStorage === 'undefined') {
    return 'board'
  }
  try {
    return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'list' ? 'list' : 'board'
  } catch {
    return 'board'
  }
}

function byPosition(left: Todo, right: Todo): number {
  return left.position - right.position || left.id - right.id
}

interface TodoPagination {
  count: number
  next: string | null
  previous: string | null
}

function emptyPagination(): TodoPagination {
  return { count: 0, next: null, previous: null }
}

function emptyPaginationByStatus(): Record<TodoStatus, TodoPagination> {
  return {
    pending: emptyPagination(),
    in_progress: emptyPagination(),
    done: emptyPagination(),
  }
}

function emptyPaginationByGroup(): Record<TodoTimeGroup, TodoPagination> {
  return {
    today: emptyPagination(),
    week: emptyPagination(),
    inbox: emptyPagination(),
    later: emptyPagination(),
  }
}

function emptyListGroupIds(): Record<TodoTimeGroup, string[]> {
  return { today: [], week: [], inbox: [], later: [] }
}

/** 待办列表、看板与日历投影共享的规范化实体仓库。 */
export const useTodosStore = defineStore('todos', () => {
  const tagsStore = useTagsStore()
  const itemsById = ref<Record<string, Todo>>({})
  const ids = ref<string[]>([])
  const filters = ref<TodoFilters>({ ...DEFAULT_TODO_FILTERS })
  const viewMode = ref<TodoViewMode>(readViewMode())
  // 看板按状态分页，列表按服务端时间桶分页；两种模式的游标与加载锁完全独立。
  const boardPagination = ref<Record<TodoStatus, TodoPagination>>(emptyPaginationByStatus())
  const listPagination = ref<Record<TodoTimeGroup, TodoPagination>>(emptyPaginationByGroup())
  const listGroupIds = ref<Record<TodoTimeGroup, string[]>>(emptyListGroupIds())
  const listRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const editingId = ref<number | null>(null)
  const mutationPendingIds = ref(createMutationPendingIds())
  const boardLoadingMore = ref<Record<TodoStatus, boolean>>({
    pending: false,
    in_progress: false,
    done: false,
  })
  const listLoadingMore = ref<Record<TodoTimeGroup, boolean>>({
    today: false,
    week: false,
    inbox: false,
    later: false,
  })
  const listRevision = ref(0)
  let listSequence = 0
  let loadedListSequence = 0
  let nextTemporaryId = 0

  const hasMore = computed(
    () => (status: TodoStatus) => boardPagination.value[status].next !== null,
  )
  const hasListMore = computed(
    () => (group: TodoTimeGroup) => listPagination.value[group].next !== null,
  )
  const allOrdered = computed<Todo[]>(() =>
    ids.value
      .flatMap((id) => {
        const todo = itemsById.value[id]
        return todo === undefined ? [] : [todo]
      })
      .sort(byPosition),
  )
  const ordered = computed<Todo[]>(() => allOrdered.value.filter((todo) => todo.parent_id === null))
  const visible = computed<Todo[]>(() => {
    const search = filters.value.search.trim().toLocaleLowerCase()
    return ordered.value.filter((todo) => {
      const matchesView = matchesTimeView(todo, filters.value.view)
      const matchesStatus = filters.value.status === null || todo.status === filters.value.status
      const matchesPriority =
        filters.value.priority === null || todo.priority === filters.value.priority
      const matchesTag =
        filters.value.tag === null || todo.tags.some((tag) => tag.id === filters.value.tag)
      const matchesSearch =
        search === '' ||
        todo.title.toLocaleLowerCase().includes(search) ||
        todo.description.toLocaleLowerCase().includes(search)
      return matchesView && matchesStatus && matchesPriority && matchesTag && matchesSearch
    })
  })
  const today = computed<Todo[]>(() =>
    ordered.value.filter((todo) => isDueToday(todo) || isOverdue(todo)),
  )
  const overdue = computed<Todo[]>(() => ordered.value.filter((todo) => isOverdue(todo)))
  const thisWeek = computed<Todo[]>(() => ordered.value.filter((todo) => isDueThisWeek(todo)))
  const inbox = computed<Todo[]>(() => ordered.value.filter((todo) => todo.due_at === null))
  const byStatus = computed<Record<TodoStatus, Todo[]>>(() => ({
    pending: visible.value.filter((todo) => todo.status === 'pending'),
    in_progress: visible.value.filter((todo) => todo.status === 'in_progress'),
    done: visible.value.filter((todo) => todo.status === 'done'),
  }))
  const subtasksOf = computed(
    () => (parentId: number) => allOrdered.value.filter((todo) => todo.parent_id === parentId),
  )
  const byId = computed(() => (id: Todo['id']) => itemsById.value[entityKey(id)])

  function todosForListGroup(group: TodoTimeGroup): Todo[] {
    return listGroupIds.value[group]
      .map((id) => itemsById.value[id])
      .filter((todo): todo is Todo => todo?.parent_id === null)
  }

  // 分组归属只来自服务端 group 请求建立的索引，绝不在渲染时按本地日期重新分桶。
  const byListGroup = computed<Record<TodoTimeGroup, Todo[]>>(() => ({
    today: todosForListGroup('today'),
    week: todosForListGroup('week'),
    inbox: todosForListGroup('inbox'),
    later: todosForListGroup('later'),
  }))

  function summaries(tagIds: readonly number[]): Todo['tags'] {
    return tagIds.flatMap((id) => {
      const tag = tagsStore.byId(id)
      return tag === undefined ? [] : [{ id: tag.id, name: tag.name, color: tag.color }]
    })
  }

  function optimisticPatch(todo: Todo, patch: TodoPatch & Partial<Pick<Todo, 'position'>>): Todo {
    const { tag_ids: tagIds, ...fields } = patch
    const statusChanged = patch.status !== undefined && patch.status !== todo.status
    return {
      ...todo,
      ...fields,
      ...(tagIds === undefined ? {} : { tags: summaries(tagIds) }),
      ...(statusChanged
        ? { completed_at: patch.status === 'done' ? new Date().toISOString() : null }
        : {}),
    }
  }

  function upsertMany(todos: readonly Todo[]): void {
    const nextItems = { ...itemsById.value }
    const nextIds = [...ids.value]
    for (const todo of todos) {
      const key = entityKey(todo.id)
      if (nextItems[key] === undefined) {
        nextIds.push(key)
      }
      nextItems[key] = todo
    }
    itemsById.value = nextItems
    ids.value = nextIds
  }

  function setViewMode(mode: TodoViewMode): void {
    viewMode.value = mode
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode)
    } catch {
      // 隐私模式等存储不可用时仍保留本次会话内的视图切换。
    }
  }

  async function fetchList(nextFilters: TodoFilters = filters.value): Promise<void> {
    const sequence = ++listSequence
    listRevision.value += 1
    boardLoadingMore.value = { pending: false, in_progress: false, done: false }
    listLoadingMore.value = { today: false, week: false, inbox: false, later: false }
    filters.value = { ...nextFilters }
    listRequest.value.status = listRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    listRequest.value.error = null
    const board = viewMode.value === 'board'
    const sharedQuery: TodoQuery = {
      ordering: nextFilters.ordering,
      ...(nextFilters.search.trim() === '' ? {} : { search: nextFilters.search }),
      ...(nextFilters.priority === null ? {} : { priority: nextFilters.priority }),
      ...(nextFilters.tag === null ? {} : { tag: nextFilters.tag }),
    }
    try {
      if (board) {
        // search/priority/tag 下推到各状态请求；today/week/inbox 含本地 OR 规则，仍本地过滤。
        // 本地过滤与分页可能让某列暂时为空，列内续页会持续到出现匹配项或该状态游标耗尽。
        const pages = await Promise.all([
          listTodoPage({ ...sharedQuery, status: 'pending' }),
          listTodoPage({ ...sharedQuery, status: 'in_progress' }),
          listTodoPage({ ...sharedQuery, status: 'done' }),
        ] as const)
        if (sequence !== listSequence) {
          return
        }
        const todos = pages.flatMap((page) => page.results)
        itemsById.value = indexById(todos, (todo) => entityKey(todo.id))
        ids.value = entityIds(todos, (todo) => entityKey(todo.id))
        const [pendingPage, inProgressPage, donePage] = pages
        boardPagination.value = {
          pending: {
            count: pendingPage.count,
            next: pendingPage.next ?? null,
            previous: pendingPage.previous ?? null,
          },
          in_progress: {
            count: inProgressPage.count,
            next: inProgressPage.next ?? null,
            previous: inProgressPage.previous ?? null,
          },
          done: {
            count: donePage.count,
            next: donePage.next ?? null,
            previous: donePage.previous ?? null,
          },
        }
        listPagination.value = emptyPaginationByGroup()
        listGroupIds.value = emptyListGroupIds()
      } else {
        const groups = todoGroupsForView(nextFilters.view)
        const entries = await Promise.all(
          groups.map(async (group) => ({
            group,
            page: await listTodoPage({
              ...sharedQuery,
              ...(nextFilters.status === null ? {} : { status: nextFilters.status }),
              group,
            }),
          })),
        )
        if (sequence !== listSequence) {
          return
        }
        const todos = entries.flatMap((entry) => entry.page.results)
        itemsById.value = indexById(todos, (todo) => entityKey(todo.id))
        ids.value = entityIds(todos, (todo) => entityKey(todo.id))
        const nextPagination = emptyPaginationByGroup()
        const nextGroupIds = emptyListGroupIds()
        for (const { group, page } of entries) {
          nextPagination[group] = {
            count: page.count,
            next: page.next ?? null,
            previous: page.previous ?? null,
          }
          nextGroupIds[group] = page.results.map((todo) => entityKey(todo.id))
        }
        listPagination.value = nextPagination
        listGroupIds.value = nextGroupIds
        boardPagination.value = emptyPaginationByStatus()
      }
      loadedListSequence = sequence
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

  /** 追加指定看板列下一页。 */
  async function loadMore(status: TodoStatus): Promise<void> {
    const next = boardPagination.value[status].next
    const sequence = loadedListSequence
    if (next === null || boardLoadingMore.value[status]) {
      return
    }
    boardLoadingMore.value = { ...boardLoadingMore.value, [status]: true }
    try {
      const page = await listNextTodos(next)
      if (sequence !== listSequence) {
        return
      }
      upsertMany(page.results)
      boardPagination.value = {
        ...boardPagination.value,
        [status]: {
          count: page.count,
          next: page.next ?? null,
          previous: page.previous ?? null,
        },
      }
    } finally {
      if (sequence === listSequence) {
        boardLoadingMore.value = { ...boardLoadingMore.value, [status]: false }
      }
    }
  }

  /** 只追加指定时间分组的下一页，其他分组的实体顺序与游标保持不变。 */
  async function loadListGroup(group: TodoTimeGroup): Promise<void> {
    const next = listPagination.value[group].next
    const sequence = loadedListSequence
    if (next === null || listLoadingMore.value[group]) {
      return
    }
    listLoadingMore.value = { ...listLoadingMore.value, [group]: true }
    try {
      const page = await listNextTodos(next)
      if (sequence !== listSequence) {
        return
      }
      upsertMany(page.results)
      listGroupIds.value = {
        ...listGroupIds.value,
        [group]: [
          ...new Set([
            ...listGroupIds.value[group],
            ...page.results.map((todo) => entityKey(todo.id)),
          ]),
        ],
      }
      listPagination.value = {
        ...listPagination.value,
        [group]: {
          count: page.count,
          next: page.next ?? null,
          previous: page.previous ?? null,
        },
      }
    } finally {
      if (sequence === listSequence) {
        listLoadingMore.value = { ...listLoadingMore.value, [group]: false }
      }
    }
  }

  /** 变更已成功时刷新失败只展示列表错误，不把服务端已提交的变更误报为回滚。 */
  async function refreshListAfterMutation(): Promise<void> {
    if (viewMode.value === 'list') {
      try {
        await fetchList()
      } catch {
        // listRequest 已保存刷新错误；这里保留变更接口的成功结果。
      }
    }
  }

  async function fetchRange(query: TodoRangeQuery): Promise<Todo[]> {
    const todos = await fetchTodoRange(query)
    upsertMany(todos)
    return todos
  }

  async function create(input: TodoInput): Promise<Todo | undefined> {
    if (mutationPendingIds.value.has(CREATE_PENDING_KEY)) {
      return undefined
    }
    mutationPendingIds.value.add(CREATE_PENDING_KEY)
    const temporaryId = --nextTemporaryId
    const temporaryKey = entityKey(temporaryId)
    const now = new Date().toISOString()
    const status = input.status ?? 'pending'
    const parentId = input.parent_id ?? null
    const positions = allOrdered.value
      .filter((todo) => todo.parent_id === parentId && todo.status === status)
      .map((todo) => todo.position)
    const temporary: Todo = {
      id: temporaryId,
      title: input.title,
      description: input.description ?? '',
      status,
      priority: input.priority ?? 'medium',
      starts_at: input.starts_at ?? null,
      due_at: input.due_at ?? null,
      rrule: input.rrule ?? '',
      position: positions.length === 0 ? 0 : Math.max(...positions) + 1,
      parent_id: parentId,
      source_sticky_note_id: null,
      tags: summaries(input.tag_ids ?? []),
      completed_at: status === 'done' ? now : null,
      created_at: now,
      updated_at: now,
    }
    itemsById.value = { ...itemsById.value, [temporaryKey]: temporary }
    ids.value = [...ids.value, temporaryKey]

    try {
      const todo = await createTodo(input)
      const nextItems = Object.fromEntries(
        Object.entries(itemsById.value).filter(([id]) => id !== temporaryKey),
      )
      nextItems[entityKey(todo.id)] = todo
      itemsById.value = nextItems
      ids.value = ids.value.map((id) => (id === temporaryKey ? entityKey(todo.id) : id))
      boardPagination.value[todo.status].count += 1
      await refreshListAfterMutation()
      return todo
    } catch (error: unknown) {
      itemsById.value = Object.fromEntries(
        Object.entries(itemsById.value).filter(([id]) => id !== temporaryKey),
      )
      ids.value = ids.value.filter((id) => id !== temporaryKey)
      throw error
    } finally {
      mutationPendingIds.value.delete(CREATE_PENDING_KEY)
    }
  }

  async function update(id: Todo['id'], input: TodoPatch): Promise<Todo | undefined> {
    const key = entityKey(id)
    const previous = itemsById.value[key]
    if (previous === undefined || mutationPendingIds.value.has(key)) {
      return undefined
    }
    mutationPendingIds.value.add(key)
    itemsById.value = { ...itemsById.value, [key]: optimisticPatch(previous, input) }
    try {
      const todo = await updateTodo(id, input)
      itemsById.value = { ...itemsById.value, [key]: todo }
      await refreshListAfterMutation()
      return todo
    } catch (error: unknown) {
      itemsById.value = { ...itemsById.value, [key]: previous }
      throw error
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  async function setStatus(id: Todo['id'], status: TodoStatus): Promise<Todo | undefined> {
    return await update(id, { status })
  }

  async function reschedule(id: Todo['id'], dueAt: string | null): Promise<Todo | undefined> {
    return await update(id, { due_at: dueAt })
  }

  async function remove(id: Todo['id']): Promise<boolean> {
    const key = entityKey(id)
    const previous = itemsById.value[key]
    if (previous === undefined || mutationPendingIds.value.has(key)) {
      return false
    }
    mutationPendingIds.value.add(key)
    // 后端删除父任务会级联删除子任务，乐观阶段同步剔除父任务与全部已加载子任务。
    const removedTodos = [
      previous,
      ...Object.values(itemsById.value).filter((todo) => todo.parent_id === id),
    ]
    const removedKeys = removedTodos.map((todo) => entityKey(todo.id))
    const isRemoved = (itemId: string): boolean => removedKeys.includes(itemId)
    const previousItems = { ...itemsById.value }
    const previousIds = [...ids.value]
    const previousListGroupIds = { ...listGroupIds.value }
    itemsById.value = Object.fromEntries(
      Object.entries(itemsById.value).filter(([itemId]) => !isRemoved(itemId)),
    )
    ids.value = ids.value.filter((itemId) => !isRemoved(itemId))
    listGroupIds.value = {
      today: listGroupIds.value.today.filter((itemId) => !isRemoved(itemId)),
      week: listGroupIds.value.week.filter((itemId) => !isRemoved(itemId)),
      inbox: listGroupIds.value.inbox.filter((itemId) => !isRemoved(itemId)),
      later: listGroupIds.value.later.filter((itemId) => !isRemoved(itemId)),
    }
    try {
      await removeTodo(id)
      for (const todo of removedTodos) {
        boardPagination.value[todo.status].count = Math.max(
          0,
          boardPagination.value[todo.status].count - 1,
        )
      }
      for (const group of TODO_TIME_GROUPS) {
        const removedInGroup = removedKeys.filter((itemId) =>
          previousListGroupIds[group].includes(itemId),
        ).length
        if (removedInGroup > 0) {
          listPagination.value[group].count = Math.max(
            0,
            listPagination.value[group].count - removedInGroup,
          )
        }
      }
      return true
    } catch (error: unknown) {
      itemsById.value = previousItems
      ids.value = previousIds
      listGroupIds.value = previousListGroupIds
      throw error
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  /**
   * 乐观完成跨列移动；失败时恢复所有列的状态、位置和原始 ID 快照。
   *
   * 后端要求「状态 + 父任务」作用域的完整 ID 集合，而现有契约没有轻量 ID 端点。
   * 列表可能只加载部分时间桶，因此重排前总是读取源状态与目标状态全集；
   * 看板只补游标尚未耗尽的状态，MOVE_PENDING_KEY 在补齐期间就锁定拖拽。
   */
  async function reorder(
    todoId: number,
    targetStatus: TodoStatus,
    orderedIds: number[],
  ): Promise<boolean> {
    const key = entityKey(todoId)
    const previousTodo = itemsById.value[key]
    if (
      previousTodo === undefined ||
      orderedIds.length === 0 ||
      !orderedIds.includes(todoId) ||
      mutationPendingIds.value.has(MOVE_PENDING_KEY) ||
      mutationPendingIds.value.has(key)
    ) {
      return false
    }

    mutationPendingIds.value.add(MOVE_PENDING_KEY)
    try {
      const currentTodo = previousTodo
      const sourceStatus = currentTodo.status
      const statuses = [...new Set<TodoStatus>([sourceStatus, targetStatus])]
      const incompleteStatuses =
        viewMode.value === 'list'
          ? statuses
          : statuses.filter((status) => boardPagination.value[status].next !== null)
      if (incompleteStatuses.length > 0) {
        const completeScopes = await Promise.all(
          incompleteStatuses.map(async (status) => ({
            status,
            todos: await listTodos({ status, ordering: filters.value.ordering }),
          })),
        )
        for (const scope of completeScopes) {
          upsertMany(scope.todos)
          boardPagination.value[scope.status] = {
            count: scope.todos.length,
            next: null,
            previous: null,
          }
        }
      }
      // 拖拽开始时捕获的实体即本次重排快照；状态全集补齐只增不丢。
      const previousItems = { ...itemsById.value }
      const previousIds = [...ids.value]
      const sourceIds = allOrdered.value
        .filter(
          (todo) =>
            todo.parent_id === currentTodo.parent_id &&
            todo.status === sourceStatus &&
            todo.id !== todoId,
        )
        .map((todo) => todo.id)
      const targetScopeIds = allOrdered.value
        .filter(
          (todo) =>
            todo.parent_id === currentTodo.parent_id &&
            todo.status === targetStatus &&
            (sourceStatus === targetStatus || todo.id !== todoId),
        )
        .map((todo) => todo.id)
      const targetScope = new Set(targetScopeIds)
      const requested = [...new Set(orderedIds)].filter(
        (id) => id === todoId || targetScope.has(id),
      )
      const requestedExisting = requested.filter((id) => id !== todoId)
      const mergeIds = sourceStatus === targetStatus ? requested : requestedExisting
      const remaining = [...mergeIds]
      const visibleIds = new Set(mergeIds)
      const completeOrderedIds = targetScopeIds
        .map((id) => (visibleIds.has(id) ? remaining.shift() : id))
        .filter((id): id is number => id !== undefined)
      if (sourceStatus !== targetStatus) {
        const movedIndex = requested.indexOf(todoId)
        const nextId = requested.slice(movedIndex + 1).find((id) => completeOrderedIds.includes(id))
        const previousId = requested
          .slice(0, movedIndex)
          .reverse()
          .find((id) => completeOrderedIds.includes(id))
        const insertionIndex =
          nextId === undefined
            ? previousId === undefined
              ? completeOrderedIds.length
              : completeOrderedIds.indexOf(previousId) + 1
            : completeOrderedIds.indexOf(nextId)
        completeOrderedIds.splice(insertionIndex, 0, todoId)
      }
      const targetPositions = new Map(completeOrderedIds.map((id, index) => [id, index]))
      const sourcePositions = new Map(sourceIds.map((id, index) => [id, index]))
      // todoId 必然已并入目标列顺序，indexOf 与 targetPositions 的结果一致。
      const movedPosition = completeOrderedIds.indexOf(todoId)
      itemsById.value = Object.fromEntries(
        Object.entries(itemsById.value).map(([itemKey, todo]) => {
          if (todo.id === todoId) {
            return [
              itemKey,
              optimisticPatch(todo, {
                status: targetStatus,
                position: movedPosition,
              }),
            ]
          }
          const targetPosition = targetPositions.get(todo.id)
          const sourcePosition = sourcePositions.get(todo.id)
          if (targetPosition !== undefined) {
            return [itemKey, { ...todo, position: targetPosition }]
          }
          if (sourcePosition !== undefined && sourceStatus !== targetStatus) {
            return [itemKey, { ...todo, position: sourcePosition }]
          }
          return [itemKey, todo]
        }),
      )

      try {
        await moveTodo(todoId, { status: targetStatus, ordered_ids: completeOrderedIds })
        await refreshListAfterMutation()
        return true
      } catch (error: unknown) {
        itemsById.value = previousItems
        ids.value = previousIds
        throw error
      }
    } finally {
      mutationPendingIds.value.delete(MOVE_PENDING_KEY)
    }
  }

  return {
    itemsById,
    ids,
    filters,
    viewMode,
    boardPagination,
    listPagination,
    listRequest,
    editingId,
    mutationPendingIds,
    boardLoadingMore,
    listLoadingMore,
    listRevision,
    hasMore,
    hasListMore,
    allOrdered,
    ordered,
    visible,
    today,
    overdue,
    thisWeek,
    inbox,
    byStatus,
    byListGroup,
    subtasksOf,
    byId,
    fetchList,
    loadMore,
    loadListGroup,
    fetchRange,
    create,
    update,
    setStatus,
    reorder,
    reschedule,
    remove,
    upsertMany,
    setViewMode,
  }
})
