import { toApiError } from '@/api/errors'
import http from '@/api/http'
import type { components, operations } from '@/api/schema'

// 类型直接取自 OpenAPI 生成结果，避免手写 DTO 与后端契约漂移。
export type TodoStatus = components['schemas']['StatusEnum']
export type TodoPriority = components['schemas']['PriorityEnum']
export type TodoOrdering = 'position' | '-position' | 'due_at' | '-due_at' | '-updated_at'

// 运行时列表与生成的状态、优先级枚举保持一致，编译期由 satisfies 校验。
export const TODO_STATUSES = [
  'pending',
  'in_progress',
  'done',
] as const satisfies readonly TodoStatus[]
export const TODO_PRIORITIES = ['low', 'medium', 'high'] as const satisfies readonly TodoPriority[]

// 摘要序列化器的颜色字段在 schema 中是宽泛 string，这里收窄到标签色板，与 Tag 保持一致。
export type TodoTagSummary = Omit<components['schemas']['TagSummary'], 'color'> & {
  readonly color: components['schemas']['Tag']['color']
}

/** 读接口必然返回这些字段；生成类型因序列化器允许缺省而标为可选，故在此收窄。 */
type TodoReadFields =
  'title' | 'description' | 'status' | 'priority' | 'starts_at' | 'due_at' | 'rrule' | 'parent_id'

type TodoWritableFields =
  'description' | 'status' | 'priority' | 'starts_at' | 'due_at' | 'rrule' | 'parent_id' | 'tag_ids'

export type Todo = Omit<components['schemas']['Todo'], TodoReadFields | 'tags'> &
  Required<Pick<components['schemas']['Todo'], TodoReadFields>> & {
    readonly tags: TodoTagSummary[]
  }

// 写请求体复用同一个序列化器，因此可写字段从生成类型中挑选。
export type TodoInput = Pick<components['schemas']['Todo'], 'title'> &
  Partial<Pick<components['schemas']['Todo'], TodoWritableFields>>

export type TodoPatch = Partial<TodoInput>

export type TodoMoveInput = components['schemas']['TodoMove']

type TodoListParams = NonNullable<operations['todos_list']['parameters']['query']>

export type TodoQuery = Omit<
  TodoListParams,
  'ordering' | 'priority' | 'status' | 'tag' | 'parent_id' | 'page'
> & {
  tag?: number | null
  status?: TodoStatus | null
  priority?: TodoPriority | null
  parent_id?: number | null
  ordering?: TodoOrdering
}

export type TodoRangeQuery = Pick<TodoQuery, 'due_after' | 'due_before' | 'overdue' | 'ordering'>

type PaginatedTodoList = Omit<components['schemas']['PaginatedTodoList'], 'results'> & {
  results: Todo[]
}

function queryParams(query: TodoQuery): Record<string, number | string> {
  const params: Record<string, number | string> = {}
  if (query.tag !== undefined && query.tag !== null) {
    params['tag'] = query.tag
  }
  if (query.search !== undefined && query.search.trim() !== '') {
    params['search'] = query.search.trim()
  }
  if (query.status !== undefined && query.status !== null) {
    params['status'] = query.status
  }
  if (query.priority !== undefined && query.priority !== null) {
    params['priority'] = query.priority
  }
  if (query.parent_id !== undefined && query.parent_id !== null) {
    params['parent_id'] = query.parent_id
  }
  if (query.due_after !== undefined) {
    params['due_after'] = query.due_after
  }
  if (query.due_before !== undefined) {
    params['due_before'] = query.due_before
  }
  if (query.overdue !== undefined) {
    params['overdue'] = String(query.overdue)
  }
  if (query.ordering !== undefined) {
    params['ordering'] = query.ordering
  }
  return params
}

async function fetchAll(query: TodoQuery): Promise<Todo[]> {
  const todos: Todo[] = []
  let nextPage: string | null = '/todos/'
  let firstPage = true
  while (nextPage !== null) {
    const response: { data: PaginatedTodoList } = firstPage
      ? await http.get<PaginatedTodoList>(nextPage, { params: queryParams(query) })
      : await http.get<PaginatedTodoList>(nextPage)
    todos.push(...response.data.results)
    nextPage = response.data.next ?? null
    firstPage = false
  }
  return todos
}

/** 获取筛选后的全部待办，并自动跟随分页游标。 */
export async function list(query: TodoQuery = {}): Promise<Todo[]> {
  try {
    return await fetchAll(query)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 获取日历投影范围内及未完成逾期的全部待办。 */
export async function fetchRange(query: TodoRangeQuery): Promise<Todo[]> {
  try {
    return await fetchAll(query)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 读取单条待办。 */
export async function get(id: Todo['id']): Promise<Todo> {
  try {
    const { data } = await http.get<Todo>(`/todos/${String(id)}/`)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 新建待办或一层子任务。 */
export async function create(input: TodoInput): Promise<Todo> {
  try {
    const { data } = await http.post<Todo>('/todos/', input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 局部更新待办字段。 */
export async function update(id: Todo['id'], input: TodoPatch): Promise<Todo> {
  try {
    const { data } = await http.patch<Todo>(`/todos/${String(id)}/`, input)
    return data
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 删除待办。 */
export async function remove(id: Todo['id']): Promise<void> {
  try {
    await http.delete(`/todos/${String(id)}/`)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}

/** 移动待办并提交目标状态列的完整顺序。 */
export async function move(id: Todo['id'], input: TodoMoveInput): Promise<void> {
  try {
    await http.post<Todo[]>(`/todos/${String(id)}/move/`, input)
  } catch (error: unknown) {
    throw toApiError(error)
  }
}
