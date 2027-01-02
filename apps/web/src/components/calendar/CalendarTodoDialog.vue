<script setup lang="ts">
import { computed } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import type { Todo, TodoStatus } from '@/api/todos'
import TagChipList from '@/components/tags/TagChipList.vue'
import { formatCalendarDateTime } from '@/utils/calendar'
import { isOverdue, subtaskProgress } from '@/utils/todos'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    todo: Todo
    pending?: boolean
    subtasks?: readonly Todo[]
  }>(),
  { pending: false, subtasks: () => [] },
)

const emit = defineEmits<{
  openInTodos: [id: number]
  toggleStatus: [id: number, status: TodoStatus]
  'update:modelValue': [value: boolean]
}>()

const { t, locale } = useI18n()
const { smAndDown } = useDisplay()
const done = computed(() => props.todo.status === 'done')
const overdue = computed(() => isOverdue(props.todo))
const description = computed(() => props.todo.description.replace(/\r\n?/g, '\n').trim())
const dueText = computed(() =>
  props.todo.due_at === null ? '—' : formatCalendarDateTime(props.todo.due_at, false, locale.value),
)
const completedText = computed(() =>
  props.todo.completed_at === null
    ? ''
    : t('todos.item.completedAt', {
        date: formatCalendarDateTime(props.todo.completed_at, false, locale.value),
      }),
)
const progress = computed(() => subtaskProgress(props.subtasks))
// 条件放在 t() 外部：两个分支各自是字面量实参，i18n Ally 才能静态识别。
const toggleText = computed(() =>
  done.value ? t('calendar.todoDialog.restore') : t('calendar.todoDialog.complete'),
)
const toggleLabel = computed(() =>
  done.value
    ? t('todos.item.restore', { title: props.todo.title })
    : t('todos.item.complete', { title: props.todo.title }),
)
const nextStatus = computed<TodoStatus>(() => (done.value ? 'pending' : 'done'))
const statusColor = computed(() => (done.value ? 'success' : 'primary'))

function close(): void {
  emit('update:modelValue', false)
}

function toggleStatus(): void {
  emit('toggleStatus', props.todo.id, nextStatus.value)
}
</script>

<template>
  <v-dialog
    :aria-label="t('calendar.todoDialog.title')"
    :fullscreen="smAndDown"
    max-width="560"
    :model-value="modelValue"
    scrollable
    @update:model-value="emit('update:modelValue', $event)"
  >
    <v-card data-test="calendar-todo-dialog" :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title class="calendar-todo-dialog-header">
        <div class="calendar-todo-dialog-heading">
          <span class="calendar-todo-dialog-eyebrow text-caption">
            {{ t('calendar.todoDialog.title') }}
          </span>
          <h2 class="calendar-todo-dialog-title text-h6">{{ todo.title }}</h2>
        </div>
        <v-btn
          :aria-label="t('calendar.todoDialog.close')"
          data-test="calendar-todo-dialog-close"
          icon="mdi-close"
          variant="text"
          @click="close"
        />
      </v-card-title>
      <v-divider />
      <v-card-text>
        <dl
          class="calendar-todo-dialog-fields"
          :class="{ 'calendar-todo-dialog-fields-mobile': smAndDown }"
        >
          <div class="calendar-todo-dialog-field">
            <dt>{{ t('todos.edit.status') }}</dt>
            <dd class="calendar-todo-dialog-chips">
              <v-chip :color="statusColor" size="small" variant="tonal">
                {{ t(`todos.status.${todo.status}`) }}
              </v-chip>
              <v-chip v-if="overdue" color="error" size="small" variant="tonal">
                {{ t('calendar.item.overdue') }}
              </v-chip>
              <span v-if="completedText !== ''" class="calendar-todo-dialog-meta">
                {{ completedText }}
              </span>
            </dd>
          </div>
          <div class="calendar-todo-dialog-field">
            <dt>{{ t('calendar.item.dueAt') }}</dt>
            <dd data-test="calendar-todo-dialog-due">{{ dueText }}</dd>
          </div>
          <div class="calendar-todo-dialog-field">
            <dt>{{ t('todos.edit.priority') }}</dt>
            <dd>{{ t(`todos.priority.${todo.priority}`) }}</dd>
          </div>
          <div v-if="todo.tags.length > 0" class="calendar-todo-dialog-field">
            <dt>{{ t('todos.edit.tags') }}</dt>
            <dd><tag-chip-list :tags="todo.tags" /></dd>
          </div>
          <div v-if="description !== ''" class="calendar-todo-dialog-field">
            <dt>{{ t('todos.edit.description') }}</dt>
            <dd
              class="calendar-todo-dialog-description"
              data-test="calendar-todo-dialog-description"
            >
              {{ description }}
            </dd>
          </div>
        </dl>
        <p
          v-if="progress.total > 0"
          class="calendar-todo-dialog-subtasks"
          data-test="calendar-todo-dialog-subtasks"
        >
          <v-icon aria-hidden="true" icon="mdi-format-list-checks" size="16" />
          {{ t('todos.item.subtasks', { completed: progress.completed, total: progress.total }) }}
        </p>
        <p class="calendar-todo-dialog-hint text-caption">
          {{ t('calendar.todoDialog.hint') }}
        </p>
      </v-card-text>
      <v-divider />
      <v-card-actions class="calendar-todo-dialog-actions">
        <v-btn
          data-test="calendar-todo-dialog-open-todos"
          :disabled="pending"
          prepend-icon="mdi-open-in-new"
          variant="text"
          @click="emit('openInTodos', todo.id)"
        >
          {{ t('calendar.todoDialog.openInTodos') }}
        </v-btn>
        <v-spacer />
        <v-btn
          :aria-label="toggleLabel"
          color="primary"
          data-test="calendar-todo-dialog-toggle"
          :disabled="pending"
          :loading="pending"
          @click="toggleStatus"
        >
          {{ toggleText }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.calendar-todo-dialog-header {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  padding: 16px 12px 16px 24px;
}

.calendar-todo-dialog-heading {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.calendar-todo-dialog-eyebrow,
.calendar-todo-dialog-meta {
  color: rgb(var(--v-theme-on-surface-variant));
}

.calendar-todo-dialog-title {
  margin: 0;
  overflow-wrap: anywhere;
}

.calendar-todo-dialog-fields {
  display: grid;
  gap: 14px;
  margin: 0;
}

.calendar-todo-dialog-field {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

.calendar-todo-dialog-fields-mobile .calendar-todo-dialog-field {
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}

.calendar-todo-dialog-field dt {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  line-height: 1.6;
}

.calendar-todo-dialog-field dd {
  min-width: 0;
  margin: 0;
  line-height: 1.6;
}

.calendar-todo-dialog-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.calendar-todo-dialog-description {
  max-height: min(40vh, 320px);
  overflow-y: auto;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.calendar-todo-dialog-subtasks {
  display: flex;
  gap: 6px;
  align-items: center;
  margin: 14px 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.calendar-todo-dialog-hint {
  margin: 16px 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.calendar-todo-dialog-actions {
  padding: 12px 16px;
}
</style>
