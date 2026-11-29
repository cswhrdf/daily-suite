<script setup lang="ts">
import { ref, watch } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import { TODO_STATUSES, type Todo, type TodoStatus } from '@/api/todos'
import TodoBoardColumn from '@/components/todos/TodoBoardColumn.vue'
import type { TodoMovePayload } from '@/types/todo'

const props = withDefaults(
  defineProps<{
    hasMore: (status: TodoStatus) => boolean
    loading?: boolean
    loadingMore: Readonly<Record<TodoStatus, boolean>>
    loadMore: (status: TodoStatus) => Promise<void>
    pendingIds: ReadonlySet<string>
    subtasksOf: (parentId: number) => readonly Todo[]
    todos: readonly Todo[]
  }>(),
  { loading: false },
)

const emit = defineEmits<{
  create: [status: TodoStatus]
  edit: [todo: Todo]
  move: [payload: TodoMovePayload]
  status: [id: number, status: TodoStatus]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
const columns = ref<Record<TodoStatus, Todo[]>>({
  pending: [],
  in_progress: [],
  done: [],
})

function distribute(): void {
  columns.value = {
    pending: props.todos.filter((todo) => todo.status === 'pending'),
    in_progress: props.todos.filter((todo) => todo.status === 'in_progress'),
    done: props.todos.filter((todo) => todo.status === 'done'),
  }
}

function updateColumn(status: TodoStatus, items: Todo[]): void {
  columns.value = { ...columns.value, [status]: items }
}

function onDragEnd(payload: TodoMovePayload): void {
  emit('move', payload)
}

function forwardStatus(id: number, status: TodoStatus): void {
  emit('status', id, status)
}

watch(() => props.todos, distribute, { immediate: true })
defineExpose({ columns, distribute, onDragEnd, updateColumn })
</script>

<template>
  <div
    :aria-label="t('todos.board.label')"
    class="todo-board-view"
    :class="{ 'todo-board-view-mobile': smAndDown }"
    data-test="todo-board"
  >
    <todo-board-column
      v-for="status in TODO_STATUSES"
      :key="status"
      :disabled="pendingIds.has('move')"
      :has-more="hasMore(status)"
      :items="columns[status]"
      :load-more="loadMore"
      :loading="loading"
      :loading-more="loadingMore[status]"
      :pending-ids="pendingIds"
      :status="status"
      :subtasks-of="subtasksOf"
      @create="emit('create', $event)"
      @drag-end="onDragEnd"
      @edit="emit('edit', $event)"
      @status="forwardStatus"
      @update:items="updateColumn(status, $event)"
    />
  </div>
</template>

<style scoped>
.todo-board-view {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px;
  align-items: stretch;
  height: max(420px, calc(100dvh - 424px));
  min-height: 420px;
}

.todo-board-view-mobile {
  grid-template-columns: repeat(3, minmax(280px, 1fr));
  padding-bottom: 12px;
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  scroll-snap-type: inline proximity;
}

.todo-board-view-mobile :deep(.todo-board-column) {
  min-width: 280px;
  scroll-snap-align: start;
}
</style>
