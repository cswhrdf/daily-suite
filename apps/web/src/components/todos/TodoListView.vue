<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Todo, TodoStatus } from '@/api/todos'
import AppSkeleton from '@/components/shared/AppSkeleton.vue'
import TodoListItem from '@/components/todos/TodoListItem.vue'
import type { TodoTimeGroup } from '@/types/todo'
import { todoTimeGroup } from '@/utils/todos'

const props = withDefaults(
  defineProps<{
    loading?: boolean
    pendingIds: ReadonlySet<string>
    subtasksOf: (parentId: number) => readonly Todo[]
    todos: readonly Todo[]
  }>(),
  { loading: false },
)

const emit = defineEmits<{
  edit: [todo: Todo]
  status: [id: number, status: TodoStatus]
}>()

const { t } = useI18n()
const groupKeys: TodoTimeGroup[] = ['today', 'week', 'inbox', 'later']
const groups = computed(() =>
  groupKeys.map((key) => ({
    key,
    title: t(`todos.list.${key}`),
    todos: props.todos.filter((todo) => todoTimeGroup(todo) === key),
  })),
)

function forwardStatus(id: number, status: TodoStatus): void {
  emit('status', id, status)
}
</script>

<template>
  <div :aria-busy="loading" :aria-label="t('todos.list.label')" class="todo-list-view">
    <section
      v-for="group in groups"
      :key="group.key"
      class="todo-list-group"
      :data-test="`todo-group-${group.key}`"
    >
      <header class="todo-list-group-header">
        <h2 class="text-h6">{{ group.title }}</h2>
        <v-chip size="small" variant="tonal">
          {{ t('todos.list.count', { count: group.todos.length }) }}
        </v-chip>
      </header>
      <div v-if="loading" class="todo-list-group-items" data-test="todo-list-loading">
        <app-skeleton v-for="index in 2" :key="index" height="120" type="article" />
      </div>
      <transition-group
        v-else-if="group.todos.length > 0"
        class="todo-list-group-items"
        name="todo-list"
        tag="div"
      >
        <todo-list-item
          v-for="todo in group.todos"
          :key="todo.id"
          :busy="pendingIds.has(String(todo.id)) || pendingIds.has('move')"
          :subtasks="subtasksOf(todo.id)"
          :todo="todo"
          @edit="emit('edit', $event)"
          @status="forwardStatus"
        />
      </transition-group>
      <p v-else class="text-body-2 text-medium-emphasis todo-list-group-empty">
        {{ t('todos.list.empty') }}
      </p>
    </section>
  </div>
</template>

<style scoped>
.todo-list-view {
  display: grid;
  gap: 24px;
}

.todo-list-group {
  min-width: 0;
}

.todo-list-group-header {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 12px;
}

.todo-list-group-header h2 {
  font-weight: 700;
}

.todo-list-group-items {
  position: relative;
  display: grid;
  gap: 12px;
}

.todo-list-move,
.todo-list-enter-active,
.todo-list-leave-active {
  transition:
    transform 300ms ease,
    opacity 300ms ease;
}

.todo-list-enter-from,
.todo-list-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

.todo-list-leave-active {
  position: absolute;
  width: 100%;
}

.todo-list-group-empty {
  padding: 20px;
  margin: 0;
  text-align: center;
  background: rgb(var(--v-theme-surface-variant));
  border: 1px dashed rgb(var(--v-theme-outline));
  border-radius: 12px;
}

@media (prefers-reduced-motion: reduce) {
  .todo-list-move,
  .todo-list-enter-active,
  .todo-list-leave-active {
    transition-duration: 0.01ms;
  }
}
</style>
