<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Todo, TodoStatus } from '@/api/todos'
import TagChipList from '@/components/tags/TagChipList.vue'
import { formatTodoDate, isOverdue, subtaskProgress } from '@/utils/todos'

const props = withDefaults(
  defineProps<{
    busy?: boolean
    draggable?: boolean
    subtasks: readonly Todo[]
    todo: Todo
  }>(),
  { busy: false, draggable: false },
)

const emit = defineEmits<{
  edit: [todo: Todo]
  status: [id: number, status: TodoStatus]
}>()

const { locale, t } = useI18n()
const done = computed(() => props.todo.status === 'done')
// 条件放在 t() 外部：两个分支各自是字面量实参，i18n Ally 才能静态识别。
const statusLabel = computed(() =>
  done.value
    ? t('todos.item.restore', { title: props.todo.title })
    : t('todos.item.complete', { title: props.todo.title }),
)
const recurring = computed(() => props.todo.rrule.trim() !== '')
const progress = computed(() => subtaskProgress(props.subtasks))
const priorityIcon = computed(
  () =>
    ({
      low: 'mdi-arrow-down',
      medium: 'mdi-minus',
      high: 'mdi-arrow-up',
    })[props.todo.priority],
)
const statusIcon = computed(
  () =>
    ({
      pending: 'mdi-circle-outline',
      in_progress: 'mdi-play-circle-outline',
      done: 'mdi-check-circle',
    })[props.todo.status],
)
const recurrenceLabel = computed(() => {
  if (props.todo.starts_at !== null && props.todo.due_at !== null) {
    return t('todos.item.recurrenceRange', {
      start: formatTodoDate(props.todo.starts_at, locale.value),
      end: formatTodoDate(props.todo.due_at, locale.value),
    })
  }
  return props.todo.due_at === null
    ? ''
    : t('todos.item.nextOccurrence', { date: formatTodoDate(props.todo.due_at, locale.value) })
})
const dueLabel = computed(() => {
  if (recurring.value || props.todo.due_at === null) {
    return ''
  }
  const date = formatTodoDate(props.todo.due_at, locale.value)
  return isOverdue(props.todo) ? t('todos.item.overdue', { date }) : t('todos.item.due', { date })
})

function changeStatus(value: unknown): void {
  emit('status', props.todo.id, value === true ? 'done' : 'pending')
}

/** 标题与复选框语义等价：点击标题直接切换完成 / 未完成。 */
function toggleStatus(): void {
  emit('status', props.todo.id, done.value ? 'pending' : 'done')
}

defineExpose({ changeStatus })
</script>

<template>
  <article
    class="todo-list-item"
    :class="{
      'todo-list-item-done': done,
      'todo-list-item-progress': todo.status === 'in_progress',
      'todo-list-item-busy': busy,
    }"
    :data-test="`todo-item-${todo.id}`"
    :data-todo-id="todo.id"
  >
    <div v-if="draggable" class="todo-board-drag-handle">
      <v-icon aria-hidden="true" icon="mdi-drag" size="18" />
      <span class="text-caption">{{ t('todos.item.drag', { title: todo.title }) }}</span>
    </div>
    <div class="todo-list-item-heading">
      <v-checkbox-btn
        :aria-label="statusLabel"
        :color="done ? 'success' : 'primary'"
        :data-test="`todo-status-${todo.id}`"
        :disabled="busy"
        :model-value="done"
        @update:model-value="changeStatus"
      />
      <button
        :aria-label="statusLabel"
        :aria-pressed="done"
        class="todo-list-item-title"
        :data-test="`todo-title-${todo.id}`"
        type="button"
        @click="toggleStatus"
      >
        {{ todo.title }}
      </button>
      <v-chip
        :color="todo.priority === 'high' ? 'secondary' : undefined"
        size="small"
        :variant="todo.priority === 'high' ? 'tonal' : 'outlined'"
      >
        <v-icon aria-hidden="true" :icon="priorityIcon" size="14" start />
        {{ t(`todos.priority.${todo.priority}`) }}
      </v-chip>
      <v-btn
        :aria-label="t('todos.item.edit', { title: todo.title })"
        data-test="todo-edit-button"
        :disabled="busy"
        icon="mdi-pencil-outline"
        size="x-small"
        variant="text"
        @click.stop="emit('edit', todo)"
      />
    </div>

    <button
      :aria-label="t('todos.item.edit', { title: todo.title })"
      class="todo-list-item-body"
      data-test="todo-edit"
      type="button"
      @click="emit('edit', todo)"
    >
      <span v-if="todo.description !== ''" class="todo-list-item-description">
        {{ todo.description }}
      </span>
      <span class="todo-list-item-meta">
        <v-chip
          :color="todo.status === 'done' ? 'success' : undefined"
          size="small"
          variant="text"
          @click.stop
        >
          <v-icon aria-hidden="true" :icon="statusIcon" size="16" start />
          {{ t(`todos.status.${todo.status}`) }}
        </v-chip>
        <span v-if="recurring" class="todo-list-item-due" :data-test="`todo-recurrence-${todo.id}`">
          <v-icon aria-hidden="true" icon="mdi-repeat" size="16" />
          {{ recurrenceLabel }}
        </span>
        <span
          v-if="dueLabel !== ''"
          class="todo-list-item-due"
          :class="{ 'todo-list-item-overdue': isOverdue(todo) }"
        >
          <v-icon aria-hidden="true" icon="mdi-clock-outline" size="16" />
          {{ dueLabel }}
        </span>
        <span v-if="todo.completed_at !== null" class="todo-list-item-completed">
          {{ t('todos.item.completedAt', { date: formatTodoDate(todo.completed_at, locale) }) }}
        </span>
        <span v-if="todo.source_sticky_note_id !== null" class="todo-list-item-source">
          <v-icon aria-hidden="true" icon="mdi-note-text-outline" size="15" />
          {{ t('todos.item.source') }}
        </span>
      </span>
    </button>
    <tag-chip-list v-if="todo.tags.length > 0" :tags="todo.tags" />

    <div v-if="progress.total > 0" class="todo-list-item-subtasks">
      <div class="todo-list-item-progress-label">
        <v-icon aria-hidden="true" icon="mdi-format-list-checks" size="17" />
        <span>
          {{ t('todos.item.subtasks', { completed: progress.completed, total: progress.total }) }}
        </span>
        <span>{{ progress.percentage }}%</span>
      </div>
      <v-progress-linear
        :aria-label="
          t('todos.item.subtasks', { completed: progress.completed, total: progress.total })
        "
        color="secondary"
        height="6"
        :model-value="progress.percentage"
        rounded
      />
    </div>
  </article>
</template>

<style scoped>
.todo-list-item {
  position: relative;
  padding: 16px;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-outline);
  border-radius: var(--v-style-radius-lg);
  box-shadow: var(--v-style-shadow-raised);
  transition: border-color 120ms ease;
}

.todo-list-item:hover,
.todo-list-item:focus-within {
  border-color: rgb(var(--v-theme-primary));
}

.todo-list-item::before {
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  width: 4px;
  content: '';
  background: rgb(var(--v-theme-primary));
}

.todo-list-item-progress::before {
  background: rgb(var(--v-theme-secondary));
}

.todo-list-item-done::before {
  background: rgb(var(--v-theme-success));
}

.todo-list-item-busy {
  opacity: 0.7;
}

.todo-board-drag-handle {
  display: flex;
  gap: 4px;
  align-items: center;
  margin-bottom: 4px;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: grab;
}

.todo-list-item-heading {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.todo-list-item-title {
  flex: 1 1 180px;
  padding: 2px 0;
  color: rgb(var(--v-theme-on-surface));
  font-weight: 650;
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-sm);
}

.todo-list-item-title:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 3px;
}

.todo-list-item-body {
  display: block;
  width: 100%;
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
}

.todo-list-item-body:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 3px;
}

.todo-list-item-body:hover .todo-list-item-description {
  color: rgb(var(--v-theme-on-surface));
}

.todo-list-item-done .todo-list-item-title {
  color: rgb(var(--v-theme-on-surface-variant));
  text-decoration: line-through;
}

.todo-list-item-description {
  display: block;
  margin: 4px 0 10px 40px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 14px;
  white-space: pre-wrap;
}

.todo-list-item-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  align-items: center;
  margin-block: 8px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.todo-list-item-due,
.todo-list-item-source {
  display: inline-flex;
  gap: 4px;
  align-items: center;
}

.todo-list-item-overdue {
  color: rgb(var(--v-theme-error));
  font-weight: 650;
}

.todo-list-item-completed {
  color: rgb(var(--v-theme-success));
}

.todo-list-item-subtasks {
  margin-top: 12px;
}

.todo-list-item-progress-label {
  display: flex;
  gap: 7px;
  align-items: center;
  margin-bottom: 7px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.todo-list-item-progress-label span:last-child {
  margin-left: auto;
}
</style>
