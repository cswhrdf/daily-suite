<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import type { Tag } from '@/api/tags'
import {
  TODO_PRIORITIES,
  TODO_STATUSES,
  type Todo,
  type TodoInput,
  type TodoPriority,
  type TodoStatus,
} from '@/api/todos'
import SubtaskList from '@/components/todos/SubtaskList.vue'
import type { TodoMovePayload } from '@/types/todo'

const props = withDefaults(
  defineProps<{
    defaultStatus?: TodoStatus
    deleting?: boolean
    modelValue: boolean
    pendingIds: ReadonlySet<string>
    saving?: boolean
    siblings?: readonly Todo[]
    subtasks?: readonly Todo[]
    tags: readonly Tag[]
    todo: Todo | null
  }>(),
  {
    defaultStatus: 'pending',
    deleting: false,
    saving: false,
    siblings: () => [],
    subtasks: () => [],
  },
)

const emit = defineEmits<{
  remove: [id: number]
  reorder: [payload: TodoMovePayload]
  reschedule: [id: number, dueAt: string | null]
  save: [id: number | null, input: TodoInput]
  subtaskCreate: [parentId: number, title: string]
  subtaskRemove: [id: number]
  subtaskReorder: [parentId: number, orderedIds: number[]]
  subtaskStatus: [id: number, status: TodoStatus]
  'update:modelValue': [value: boolean]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
const title = ref('')
const description = ref('')
const status = ref<TodoStatus>('pending')
const priority = ref<TodoPriority>('medium')
const dueAt = ref('')
const tagIds = ref<number[]>([])
const attempted = ref(false)
const confirmOpen = ref(false)
const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => {
    if (!props.saving && !props.deleting) {
      emit('update:modelValue', value)
    }
  },
})
const busy = computed(() => props.saving || props.deleting)
const invalid = computed(() => title.value.trim() === '')
const tagOptions = computed(() => props.tags.map((tag) => ({ title: tag.name, value: tag.id })))
const statusItems = computed(() =>
  TODO_STATUSES.map((value) => ({ title: t(`todos.status.${value}`), value })),
)
const priorityItems = computed(() =>
  TODO_PRIORITIES.map((value) => ({ title: t(`todos.priority.${value}`), value })),
)
const siblingIndex = computed(() =>
  props.todo === null ? -1 : props.siblings.findIndex((todo) => todo.id === props.todo?.id),
)

function toLocalInput(value: string | null): string {
  if (value === null) {
    return ''
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

function toIso(value: string): string | null {
  if (value === '') {
    return null
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function reset(): void {
  title.value = props.todo?.title ?? ''
  description.value = props.todo?.description ?? ''
  status.value = props.todo?.status ?? props.defaultStatus
  priority.value = props.todo?.priority ?? 'medium'
  dueAt.value = toLocalInput(props.todo?.due_at ?? null)
  tagIds.value = props.todo?.tags.map((tag) => tag.id) ?? []
  attempted.value = false
  confirmOpen.value = false
}

function requestClose(): void {
  visible.value = false
}

function submit(): void {
  attempted.value = true
  if (invalid.value || busy.value) {
    return
  }
  emit('save', props.todo?.id ?? null, {
    title: title.value.trim(),
    description: description.value.trim(),
    status: status.value,
    priority: priority.value,
    due_at: toIso(dueAt.value),
    parent_id: props.todo?.parent_id ?? null,
    tag_ids: [...tagIds.value],
  })
}

function move(direction: -1 | 1): void {
  const todo = props.todo
  const target = siblingIndex.value + direction
  const sibling = props.siblings[target]
  if (todo === null || sibling === undefined || busy.value) {
    return
  }
  const orderedIds = props.siblings.map((item) => item.id)
  orderedIds.splice(siblingIndex.value, 1)
  orderedIds.splice(target, 0, todo.id)
  emit('reorder', { todoId: todo.id, targetStatus: todo.status, orderedIds })
}

function setDueIn(days: number): void {
  const date = new Date()
  date.setDate(date.getDate() + days)
  dueAt.value = toLocalInput(date.toISOString())
  if (props.todo !== null && !busy.value) {
    emit('reschedule', props.todo.id, date.toISOString())
  }
}

function clearDue(): void {
  dueAt.value = ''
  if (props.todo !== null && !busy.value) {
    emit('reschedule', props.todo.id, null)
  }
}

function confirmRemove(): void {
  if (props.todo !== null) {
    emit('remove', props.todo.id)
  }
}

function forwardSubtaskCreate(parentId: number, value: string): void {
  emit('subtaskCreate', parentId, value)
}

function forwardSubtaskReorder(parentId: number, orderedIds: number[]): void {
  emit('subtaskReorder', parentId, orderedIds)
}

function forwardSubtaskStatus(id: number, value: TodoStatus): void {
  emit('subtaskStatus', id, value)
}

watch(
  () => [props.modelValue, props.todo?.id] as const,
  ([open]) => {
    if (open) {
      reset()
    }
  },
  { immediate: true },
)

defineExpose({ clearDue, move, requestClose, reset, setDueIn, submit, toIso, toLocalInput })
</script>

<template>
  <v-dialog v-model="visible" :fullscreen="smAndDown" max-width="720" :persistent="busy" scrollable>
    <v-card :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title class="todo-edit-panel-header">
        <span>{{ t(todo === null ? 'todos.edit.createTitle' : 'todos.edit.title') }}</span>
        <v-btn
          :aria-label="t('todos.edit.close')"
          :disabled="busy"
          icon="mdi-close"
          variant="text"
          @click="requestClose"
        />
      </v-card-title>
      <v-divider />
      <v-card-text>
        <form id="todo-edit-form" novalidate @submit.prevent="submit">
          <v-text-field
            v-model="title"
            autocomplete="off"
            data-test="todo-edit-title"
            :disabled="busy"
            :error-messages="attempted && invalid ? [t('todos.edit.titleRequired')] : []"
            :label="t('todos.edit.titleField')"
            variant="outlined"
          />
          <v-textarea
            v-model="description"
            auto-grow
            data-test="todo-edit-description"
            :disabled="busy"
            :label="t('todos.edit.description')"
            rows="3"
            variant="outlined"
          />
          <div
            class="todo-edit-panel-fields"
            :class="{ 'todo-edit-panel-fields-mobile': smAndDown }"
          >
            <v-select
              v-model="status"
              data-test="todo-edit-status"
              :disabled="busy"
              :items="statusItems"
              :label="t('todos.edit.status')"
              variant="outlined"
            />
            <v-select
              v-model="priority"
              data-test="todo-edit-priority"
              :disabled="busy"
              :items="priorityItems"
              :label="t('todos.edit.priority')"
              variant="outlined"
            />
          </div>
          <v-text-field
            v-model="dueAt"
            clearable
            data-test="todo-edit-due-at"
            :disabled="busy"
            :label="t('todos.edit.dueAt')"
            type="datetime-local"
            variant="outlined"
          />
          <v-autocomplete
            v-model="tagIds"
            chips
            clearable
            closable-chips
            data-test="todo-edit-tags"
            :disabled="busy"
            :items="tagOptions"
            :label="t('todos.edit.tags')"
            multiple
            variant="outlined"
          />

          <div v-if="todo !== null" class="todo-edit-panel-alternatives">
            <span class="text-body-2">{{ t('todos.edit.reschedule') }}</span>
            <v-btn :disabled="busy" size="small" variant="outlined" @click="setDueIn(1)">
              {{ t('todos.edit.tomorrow') }}
            </v-btn>
            <v-btn :disabled="busy" size="small" variant="outlined" @click="setDueIn(7)">
              {{ t('todos.edit.nextWeek') }}
            </v-btn>
            <v-btn :disabled="busy" size="small" variant="text" @click="clearDue">
              {{ t('todos.edit.clearDue') }}
            </v-btn>
            <v-spacer />
            <v-btn
              :aria-label="t('todos.edit.moveUp')"
              :disabled="busy || siblingIndex <= 0"
              icon="mdi-arrow-up"
              size="small"
              variant="text"
              @click="move(-1)"
            />
            <v-btn
              :aria-label="t('todos.edit.moveDown')"
              :disabled="busy || siblingIndex < 0 || siblingIndex >= siblings.length - 1"
              icon="mdi-arrow-down"
              size="small"
              variant="text"
              @click="move(1)"
            />
          </div>

          <subtask-list
            v-if="todo !== null"
            :disabled="busy"
            :parent-id="todo.id"
            :pending-ids="pendingIds"
            :subtasks="subtasks"
            @create="forwardSubtaskCreate"
            @remove="emit('subtaskRemove', $event)"
            @reorder="forwardSubtaskReorder"
            @status="forwardSubtaskStatus"
          />
        </form>
      </v-card-text>
      <v-divider />
      <v-card-actions class="todo-edit-panel-actions">
        <v-btn
          v-if="todo !== null"
          color="error"
          data-test="todo-delete"
          :disabled="busy"
          prepend-icon="mdi-delete-outline"
          variant="text"
          @click="confirmOpen = true"
        >
          {{ t('todos.edit.delete') }}
        </v-btn>
        <v-spacer />
        <v-btn :disabled="busy" variant="text" @click="requestClose">
          {{ t('todos.edit.cancel') }}
        </v-btn>
        <v-btn
          color="primary"
          data-test="todo-save"
          :disabled="busy"
          form="todo-edit-form"
          :loading="saving"
          type="submit"
        >
          {{ t('todos.edit.save') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog v-model="confirmOpen" max-width="440">
    <v-card rounded="lg">
      <v-card-title>{{ t('todos.edit.deleteTitle') }}</v-card-title>
      <v-card-text>{{ t('todos.edit.deleteMessage', { title: todo?.title ?? '' }) }}</v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn data-test="todo-delete-cancel" variant="text" @click="confirmOpen = false">
          {{ t('todos.edit.deleteCancel') }}
        </v-btn>
        <v-btn
          color="error"
          data-test="todo-delete-confirm"
          :loading="deleting"
          @click="confirmRemove"
        >
          {{ t('todos.edit.deleteConfirm') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.todo-edit-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 12px 16px 24px;
}

.todo-edit-panel-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.todo-edit-panel-alternatives {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding-block: 4px 16px;
}

.todo-edit-panel-actions {
  padding: 12px 16px;
}

.todo-edit-panel-fields-mobile {
  grid-template-columns: 1fr;
}
</style>
