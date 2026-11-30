import type { TodoStatus } from '@/api/todos'

export type TodoTimeView = 'all' | 'today' | 'week' | 'inbox'
export type TodoViewMode = 'list' | 'board'
export type TodoTimeGroup = Exclude<TodoTimeView, 'all'> | 'later'

export interface TodoMovePayload {
  todoId: number
  targetStatus: TodoStatus
  orderedIds: number[]
}
