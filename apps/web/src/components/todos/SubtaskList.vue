<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { useI18n } from 'vue-i18n'

import type { Todo, TodoStatus } from '@/api/todos'
import { subtaskProgress } from '@/utils/todos'

const props = withDefaults(
  defineProps<{
    disabled?: boolean
    parentId: number
    pendingIds: ReadonlySet<string>
    subtasks: readonly Todo[]
  }>(),
  { disabled: false },
)

const emit = defineEmits<{
  create: [parentId: number, title: string]
  remove: [id: number]
  reorder: [parentId: number, orderedIds: number[]]
  status: [id: number, status: TodoStatus]
}>()

const { t } = useI18n()
const title = ref('')
const localSubtasks = ref<Todo[]>([])
const progress = computed(() => subtaskProgress(props.subtasks))
const draggingDisabled = computed(
  () => props.disabled || props.pendingIds.has('move') || props.pendingIds.has('create'),
)

function add(): void {
  const value = title.value.trim()
  if (value === '' || props.disabled || props.pendingIds.has('create')) {
    return
  }
  emit('create', props.parentId, value)
  title.value = ''
}

function changeStatus(todo: Todo, value: unknown): void {
  emit('status', todo.id, value === true ? 'done' : 'pending')
}

// 条件放在 t() 外部：两个分支各自是字面量实参，i18n Ally 才能静态识别。
function statusLabel(todo: Todo): string {
  return todo.status === 'done'
    ? t('todos.subtasks.restore', { title: todo.title })
    : t('todos.subtasks.complete', { title: todo.title })
}

function emitOrder(): void {
  emit(
    'reorder',
    props.parentId,
    localSubtasks.value.map((todo) => todo.id),
  )
}

function move(index: number, direction: -1 | 1): void {
  const target = index + direction
  if (draggingDisabled.value || target < 0 || target >= localSubtasks.value.length) {
    return
  }
  const next = [...localSubtasks.value]
  next.splice(target, 0, ...next.splice(index, 1))
  localSubtasks.value = next
  emitOrder()
}

watch(
  () => props.subtasks,
  (subtasks) => {
    localSubtasks.value = [...subtasks]
  },
  { immediate: true },
)

defineExpose({ add, emitOrder, move })
</script>

<template>
  <section class="subtask-list" data-test="subtask-list">
    <h3 class="text-subtitle-1">
      {{ t('todos.subtasks.title', { completed: progress.completed, total: progress.total }) }}
    </h3>
    <div class="subtask-list-add">
      <v-text-field
        v-model="title"
        data-test="subtask-title"
        density="comfortable"
        :disabled="disabled || pendingIds.has('create')"
        hide-details
        :label="t('todos.subtasks.addPlaceholder')"
        variant="outlined"
        @keydown.enter.prevent="add"
      />
      <v-btn
        :aria-label="t('todos.subtasks.add')"
        color="primary"
        data-test="subtask-add"
        :disabled="disabled || title.trim() === '' || pendingIds.has('create')"
        icon="mdi-plus"
        :title="t('todos.subtasks.add')"
        variant="tonal"
        @click="add"
      />
    </div>
    <p
      v-if="localSubtasks.length === 0"
      class="text-body-2 text-medium-emphasis subtask-list-empty"
    >
      {{ t('todos.subtasks.empty') }}
    </p>
    <vue-draggable
      v-else
      v-model="localSubtasks"
      :animation="150"
      class="subtask-list-items"
      :disabled="draggingDisabled"
      handle=".subtask-list-drag-handle"
      item-key="id"
      scroll
      @end="emitOrder"
    >
      <div
        v-for="(todo, index) in localSubtasks"
        :key="todo.id"
        class="subtask-list-item"
        :data-test="`subtask-${todo.id}`"
      >
        <v-icon aria-hidden="true" class="subtask-list-drag-handle" icon="mdi-drag" size="18" />
        <v-checkbox-btn
          :aria-label="statusLabel(todo)"
          color="success"
          :disabled="disabled || pendingIds.has(String(todo.id))"
          :model-value="todo.status === 'done'"
          @update:model-value="changeStatus(todo, $event)"
        />
        <span :class="{ 'subtask-list-item-done': todo.status === 'done' }">{{ todo.title }}</span>
        <v-btn
          :aria-label="t('todos.subtasks.moveUp', { title: todo.title })"
          :disabled="draggingDisabled || index === 0"
          icon="mdi-arrow-up"
          size="x-small"
          variant="text"
          @click="move(index, -1)"
        />
        <v-btn
          :aria-label="t('todos.subtasks.moveDown', { title: todo.title })"
          :disabled="draggingDisabled || index === localSubtasks.length - 1"
          icon="mdi-arrow-down"
          size="x-small"
          variant="text"
          @click="move(index, 1)"
        />
        <v-btn
          :aria-label="t('todos.subtasks.delete', { title: todo.title })"
          color="error"
          :disabled="disabled || pendingIds.has(String(todo.id))"
          icon="mdi-delete-outline"
          size="x-small"
          variant="text"
          @click="emit('remove', todo.id)"
        />
      </div>
    </vue-draggable>
  </section>
</template>

<style scoped>
.subtask-list {
  padding-top: 8px;
}

.subtask-list h3 {
  margin-bottom: 12px;
  font-weight: 650;
}

.subtask-list-add {
  display: flex;
  gap: 8px;
  align-items: center;
}

.subtask-list-empty {
  margin: 16px 0 0;
}

.subtask-list-items {
  display: grid;
  gap: 4px;
  margin-top: 12px;
}

.subtask-list-item {
  display: flex;
  gap: 2px;
  align-items: center;
  min-width: 0;
  padding: 4px 6px;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-md);
}

.subtask-list-item > span {
  flex: 1;
  min-width: 80px;
  overflow-wrap: anywhere;
}

.subtask-list-item-done {
  color: rgb(var(--v-theme-on-surface-variant));
  text-decoration: line-through;
}

.subtask-list-drag-handle {
  cursor: grab;
}
</style>
