import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ApiError } from '@/api/errors'
import {
  create as createTodo,
  fetchRange as fetchTodoRange,
  list as listTodos,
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
import type { TodoTimeView, TodoViewMode } from '@/types/todo'
import { createRequestState, type RequestState } from '@/types/request'
import {
  ids as entityIds,
  itemsById as indexById,
  mutationPendingIds as createMutationPendingIds,
} from '@/utils/normalize'
import { isDueThisWeek, isDueToday, isOverdue, matchesTimeView } from '@/utils/todos'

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

/** 待办列表、看板与日历投影共享的规范化实体仓库。 */
export const useTodosStore = defineStore('todos', () => {
  const tagsStore = useTagsStore()
  const itemsById = ref<Record<string, Todo>>({})
  const ids = ref<string[]>([])
  const filters = ref<TodoFilters>({ ...DEFAULT_TODO_FILTERS })
  const viewMode = ref<TodoViewMode>(readViewMode())
  const pagination = ref({ count: 0, next: null as string | null, previous: null as string | null })
  const listRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const editingId = ref<number | null>(null)
  const mutationPendingIds = ref(createMutationPendingIds())
  let listSequence = 0
  let nextTemporaryId = 0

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
    filters.value = { ...nextFilters }
    listRequest.value.status = listRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    listRequest.value.error = null
    // 看板与子任务重排需要完整目标列，筛选在本地执行，避免隐藏项造成顺序缺失。
    const requestQuery: TodoQuery = { ordering: nextFilters.ordering }
    try {
      const todos = await listTodos(requestQuery)
      if (sequence !== listSequence) {
        return
      }
      itemsById.value = indexById(todos, (todo) => entityKey(todo.id))
      ids.value = entityIds(todos, (todo) => entityKey(todo.id))
      pagination.value = { count: todos.length, next: null, previous: null }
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
      pagination.value.count += 1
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
    const previousIds = [...ids.value]
    itemsById.value = Object.fromEntries(
      Object.entries(itemsById.value).filter(([itemId]) => itemId !== key),
    )
    ids.value = ids.value.filter((itemId) => itemId !== key)
    try {
      await removeTodo(id)
      pagination.value.count = Math.max(0, pagination.value.count - 1)
      return true
    } catch (error: unknown) {
      itemsById.value = { ...itemsById.value, [key]: previous }
      ids.value = previousIds
      throw error
    } finally {
      mutationPendingIds.value.delete(key)
    }
  }

  /** 乐观完成跨列移动；失败时恢复所有列的状态、位置和原始 ID 快照。 */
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

    const previousItems = { ...itemsById.value }
    const previousIds = [...ids.value]
    const sourceStatus = previousTodo.status
    const sourceIds = allOrdered.value
      .filter(
        (todo) =>
          todo.parent_id === previousTodo.parent_id &&
          todo.status === sourceStatus &&
          todo.id !== todoId,
      )
      .map((todo) => todo.id)
    const targetScopeIds = allOrdered.value
      .filter(
        (todo) =>
          todo.parent_id === previousTodo.parent_id &&
          todo.status === targetStatus &&
          (sourceStatus === targetStatus || todo.id !== todoId),
      )
      .map((todo) => todo.id)
    const targetScope = new Set(targetScopeIds)
    const requested = [...new Set(orderedIds)].filter((id) => id === todoId || targetScope.has(id))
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
    mutationPendingIds.value.add(MOVE_PENDING_KEY)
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
      return true
    } catch (error: unknown) {
      itemsById.value = previousItems
      ids.value = previousIds
      throw error
    } finally {
      mutationPendingIds.value.delete(MOVE_PENDING_KEY)
    }
  }

  return {
    itemsById,
    ids,
    filters,
    viewMode,
    pagination,
    listRequest,
    editingId,
    mutationPendingIds,
    allOrdered,
    ordered,
    visible,
    today,
    overdue,
    thisWeek,
    inbox,
    byStatus,
    subtasksOf,
    byId,
    fetchList,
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
