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
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import CollapsedChipsSelect from '@/components/shared/CollapsedChipsSelect.vue'
import SubtaskList from '@/components/todos/SubtaskList.vue'
import { DESCRIPTION_ROWS, useDescriptionMaxHeight } from '@/composables/useDescriptionField'
import { useDirtyGuard, useSnapshotDirty } from '@/composables/useDirtyGuard'
import type { TodoMovePayload } from '@/types/todo'
import {
  buildTodoRecurrence,
  createDefaultRecurrence,
  nextRecurrenceDate,
  parseTodoRecurrence,
  RECURRENCE_FREQUENCIES,
  RECURRENCE_MONTH_DAYS,
  RECURRENCE_WEEKDAYS,
  type RecurrenceFrequency,
  type RecurrenceWeekday,
} from '@/utils/todoRecurrence'
import { todoRescheduleDate, type TodoReschedulePreset } from '@/utils/todos'

type TaskKind = 'single' | 'repeating'
type RecurrenceError = 'timeRequired' | 'intervalInvalid' | 'weekdayRequired' | 'monthDayRequired'
type RecurrencePreset = 'daily' | 'weeklyMonday' | 'weeklyFriday' | 'weekdays' | 'monthFirst'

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
// 描述自适应高度并受视口比例封顶，超长内容在框内滚动而不撑高弹窗。
const descriptionMaxHeight = useDescriptionMaxHeight()
const title = ref('')
const description = ref('')
const status = ref<TodoStatus>('pending')
const priority = ref<TodoPriority>('medium')
const taskKind = ref<TaskKind>('single')
// 标题与备选文案按条件切换：条件放在 t() 外部，两个分支各自是字面量 key。
const panelTitle = computed(() =>
  props.todo === null ? t('todos.edit.createTitle') : t('todos.edit.title'),
)
const alternativeLabel = computed(() =>
  taskKind.value === 'single' ? t('todos.edit.reschedule') : t('todos.recurrence.presets'),
)
const singleDueAt = ref('')
const startsAt = ref('')
const dueAt = ref('')
const recurrenceFrequency = ref<RecurrenceFrequency>('DAILY')
const recurrenceInterval = ref(1)
const recurrenceWeekdays = ref<RecurrenceWeekday[]>([])
const recurrenceMonthDays = ref<number[]>([])
const tagIds = ref<number[]>([])
const attempted = ref(false)
const confirmOpen = ref(false)
const busy = computed(() => props.saving || props.deleting)
const invalid = computed(() => title.value.trim() === '')
const tagOptions = computed(() => props.tags.map((tag) => ({ title: tag.name, value: tag.id })))
const statusItems = computed(() =>
  TODO_STATUSES.map((value) => ({ title: t(`todos.status.${value}`), value })),
)
const priorityItems = computed(() =>
  TODO_PRIORITIES.map((value) => ({ title: t(`todos.priority.${value}`), value })),
)
const frequencyItems = computed(() =>
  RECURRENCE_FREQUENCIES.map((value) => ({
    title: t(`todos.recurrence.${value.toLowerCase()}`),
    value,
  })),
)
const weekdayItems = computed(() =>
  RECURRENCE_WEEKDAYS.map((value) => ({
    title: t(`todos.recurrence.weekday.${value}`),
    value,
  })),
)
const monthDayItems = computed(() =>
  RECURRENCE_MONTH_DAYS.map((value) => ({
    title: t('todos.recurrence.monthDay', { day: value }),
    value,
  })),
)
const siblingIndex = computed(() =>
  props.todo === null ? -1 : props.siblings.findIndex((todo) => todo.id === props.todo?.id),
)

function formSnapshot(): string {
  return JSON.stringify({
    title: title.value,
    description: description.value,
    status: status.value,
    priority: priority.value,
    taskKind: taskKind.value,
    singleDueAt: singleDueAt.value,
    startsAt: startsAt.value,
    dueAt: dueAt.value,
    recurrenceFrequency: recurrenceFrequency.value,
    recurrenceInterval: recurrenceInterval.value,
    recurrenceWeekdays: recurrenceWeekdays.value,
    recurrenceMonthDays: recurrenceMonthDays.value,
    tagIds: tagIds.value,
  })
}

const { isDirty, resetBaseline } = useSnapshotDirty(formSnapshot)
const { discardOpen, visible, requestClose, cancelDiscard, confirmDiscard } = useDirtyGuard({
  isOpen: () => props.modelValue,
  isDirty: () => isDirty.value,
  isBusy: () => busy.value,
  onChange: (value) => {
    emit('update:modelValue', value)
  },
})

function toLocalInput(value: string | null): string {
  if (value === null) {
    return ''
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 19)
}

function toLocalTimeInput(value: string | null): string {
  const local = toLocalInput(value)
  return local === '' ? '' : local.slice(11, 19)
}

function toLocalTimeIso(value: string, dayOffset = 0, today = new Date()): string | null {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value)
  if (match === null) {
    return null
  }
  const hours = Number(match[1])
  const minutes = Number(match[2])
  const seconds = Number(match[3] ?? '0')
  if (hours > 23 || minutes > 59 || seconds > 59) {
    return null
  }
  return new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() + dayOffset,
    hours,
    minutes,
    seconds,
  ).toISOString()
}

function toIso(value: string): string | null {
  if (value === '') {
    return null
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

const recurrenceError = computed<RecurrenceError | null>(() => {
  if (taskKind.value === 'single') {
    return null
  }
  if (toLocalTimeIso(startsAt.value) === null || toLocalTimeIso(dueAt.value) === null) {
    return 'timeRequired'
  }
  if (
    recurrenceFrequency.value === 'DAILY' &&
    (!Number.isInteger(recurrenceInterval.value) ||
      recurrenceInterval.value < 1 ||
      recurrenceInterval.value > 999)
  ) {
    return 'intervalInvalid'
  }
  if (recurrenceFrequency.value === 'WEEKLY' && recurrenceWeekdays.value.length === 0) {
    return 'weekdayRequired'
  }
  if (recurrenceFrequency.value === 'MONTHLY' && recurrenceMonthDays.value.length === 0) {
    return 'monthDayRequired'
  }
  return null
})

function reset(): void {
  title.value = props.todo?.title ?? ''
  description.value = props.todo?.description ?? ''
  status.value = props.todo?.status ?? props.defaultStatus
  priority.value = props.todo?.priority ?? 'medium'
  const rrule = props.todo?.rrule ?? ''
  const recurrence = parseTodoRecurrence(rrule) ?? createDefaultRecurrence()
  const repeating = rrule.trim() !== ''
  taskKind.value = repeating ? 'repeating' : 'single'
  singleDueAt.value = repeating ? '' : toLocalInput(props.todo?.due_at ?? null)
  startsAt.value = repeating ? toLocalTimeInput(props.todo?.starts_at ?? null) : ''
  dueAt.value = repeating ? toLocalTimeInput(props.todo?.due_at ?? null) : ''
  recurrenceFrequency.value = recurrence.frequency
  recurrenceInterval.value = recurrence.interval
  recurrenceWeekdays.value = recurrence.weekdays
  recurrenceMonthDays.value = recurrence.monthDays
  tagIds.value = props.todo?.tags.map((tag) => tag.id) ?? []
  attempted.value = false
  confirmOpen.value = false
  discardOpen.value = false
  resetBaseline()
}

function submit(): void {
  attempted.value = true
  if (invalid.value || recurrenceError.value !== null || busy.value) {
    return
  }
  const today = new Date()
  const overnight = dueAt.value <= startsAt.value
  const recurrence = {
    frequency: recurrenceFrequency.value,
    interval: recurrenceInterval.value,
    monthDays: recurrenceMonthDays.value,
    weekdays: recurrenceWeekdays.value,
  }
  const recurrenceStart = nextRecurrenceDate(recurrence, today)
  emit('save', props.todo?.id ?? null, {
    title: title.value.trim(),
    description: description.value.trim(),
    status: status.value,
    priority: priority.value,
    starts_at:
      taskKind.value === 'repeating' ? toLocalTimeIso(startsAt.value, 0, recurrenceStart) : null,
    due_at:
      taskKind.value === 'repeating'
        ? toLocalTimeIso(dueAt.value, overnight ? 1 : 0, recurrenceStart)
        : toIso(singleDueAt.value),
    rrule: taskKind.value === 'repeating' ? buildTodoRecurrence(recurrence) : '',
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

function applyDueDate(date: Date): void {
  singleDueAt.value = toLocalInput(date.toISOString())
  if (props.todo !== null && !busy.value) {
    emit('reschedule', props.todo.id, date.toISOString())
  }
}

function setDueIn(days: number): void {
  const date = new Date()
  date.setDate(date.getDate() + days)
  applyDueDate(date)
}

function setDuePreset(preset: TodoReschedulePreset): void {
  applyDueDate(todoRescheduleDate(preset))
}

function clearDue(): void {
  singleDueAt.value = ''
  if (props.todo !== null && !busy.value) {
    emit('reschedule', props.todo.id, null)
  }
}

function applyRecurrencePreset(preset: RecurrencePreset): void {
  switch (preset) {
    case 'daily':
      recurrenceFrequency.value = 'DAILY'
      recurrenceInterval.value = 1
      break
    case 'weeklyMonday':
      recurrenceFrequency.value = 'WEEKLY'
      recurrenceWeekdays.value = ['MO']
      break
    case 'weeklyFriday':
      recurrenceFrequency.value = 'WEEKLY'
      recurrenceWeekdays.value = ['FR']
      break
    case 'weekdays':
      recurrenceFrequency.value = 'WEEKLY'
      recurrenceWeekdays.value = ['MO', 'TU', 'WE', 'TH', 'FR']
      break
    case 'monthFirst':
      recurrenceFrequency.value = 'MONTHLY'
      recurrenceMonthDays.value = [1]
      break
  }
}

function clearRecurrence(): void {
  const recurrence = createDefaultRecurrence()
  taskKind.value = 'single'
  startsAt.value = ''
  dueAt.value = ''
  recurrenceFrequency.value = recurrence.frequency
  recurrenceInterval.value = recurrence.interval
  recurrenceWeekdays.value = recurrence.weekdays
  recurrenceMonthDays.value = recurrence.monthDays
}

function cancelRemove(): void {
  confirmOpen.value = false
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

defineExpose({
  cancelDiscard,
  clearDue,
  confirmDiscard,
  isDirty,
  move,
  requestClose,
  reset,
  setDueIn,
  setDuePreset,
  submit,
  toIso,
  toLocalInput,
  toLocalTimeInput,
  toLocalTimeIso,
})
</script>

<template>
  <v-dialog v-model="visible" :fullscreen="smAndDown" max-width="720" :persistent="busy" scrollable>
    <v-card :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title class="todo-edit-panel-header">
        <span>{{ panelTitle }}</span>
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
            class="description-field"
            data-test="todo-edit-description"
            :disabled="busy"
            :label="t('todos.edit.description')"
            :max-height="descriptionMaxHeight"
            :rows="DESCRIPTION_ROWS"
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
          <div class="todo-edit-panel-kind">
            <span class="text-body-2">{{ t('todos.recurrence.type') }}</span>
            <v-btn-toggle
              v-model="taskKind"
              :aria-label="t('todos.recurrence.type')"
              color="primary"
              data-test="todo-task-kind"
              density="comfortable"
              :disabled="busy"
              divided
              mandatory
              variant="outlined"
            >
              <v-btn data-test="todo-task-kind-single" value="single">
                {{ t('todos.recurrence.single') }}
              </v-btn>
              <v-btn data-test="todo-task-kind-repeating" value="repeating">
                {{ t('todos.recurrence.repeating') }}
              </v-btn>
            </v-btn-toggle>
          </div>
          <v-text-field
            v-if="taskKind === 'single'"
            v-model="singleDueAt"
            clearable
            data-test="todo-edit-due-at"
            :disabled="busy"
            :label="t('todos.edit.dueAt')"
            step="1"
            type="datetime-local"
            variant="outlined"
          />
          <div v-else class="todo-edit-panel-recurrence" data-test="todo-recurrence-fields">
            <div
              class="todo-edit-panel-fields"
              :class="{ 'todo-edit-panel-fields-mobile': smAndDown }"
            >
              <v-text-field
                v-model="startsAt"
                data-test="todo-edit-starts-at"
                :disabled="busy"
                :label="t('todos.recurrence.startsAt')"
                step="1"
                type="time"
                variant="outlined"
              />
              <v-text-field
                v-model="dueAt"
                data-test="todo-edit-due-at"
                :disabled="busy"
                :label="t('todos.recurrence.dueAt')"
                step="1"
                type="time"
                variant="outlined"
              />
            </div>
            <p class="text-body-2 text-medium-emphasis todo-edit-panel-recurrence-hint">
              {{ t('todos.recurrence.timeHint') }}
            </p>
            <div
              class="todo-edit-panel-fields"
              :class="{ 'todo-edit-panel-fields-mobile': smAndDown }"
            >
              <v-select
                v-model="recurrenceFrequency"
                data-test="todo-recurrence-frequency"
                :disabled="busy"
                :items="frequencyItems"
                :label="t('todos.recurrence.frequency')"
                variant="outlined"
              />
              <v-text-field
                v-if="recurrenceFrequency === 'DAILY'"
                v-model.number="recurrenceInterval"
                data-test="todo-recurrence-interval"
                :disabled="busy"
                :label="t('todos.recurrence.interval')"
                max="999"
                min="1"
                step="1"
                type="number"
                variant="outlined"
              />
              <collapsed-chips-select
                v-if="recurrenceFrequency === 'WEEKLY'"
                v-model="recurrenceWeekdays"
                clearable
                data-test="todo-recurrence-weekdays"
                :disabled="busy"
                :items="weekdayItems"
                :label="t('todos.recurrence.weekdays')"
              />
              <collapsed-chips-select
                v-if="recurrenceFrequency === 'MONTHLY'"
                v-model="recurrenceMonthDays"
                clearable
                data-test="todo-recurrence-month-days"
                :disabled="busy"
                :items="monthDayItems"
                :label="t('todos.recurrence.monthDays')"
              />
            </div>
            <v-alert
              v-if="attempted && recurrenceError !== null"
              data-test="todo-recurrence-error"
              density="compact"
              :text="t(`todos.recurrence.${recurrenceError}`)"
              type="error"
              variant="tonal"
            />
          </div>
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
            <span class="text-body-2">
              {{ alternativeLabel }}
            </span>
            <template v-if="taskKind === 'single'">
              <v-btn
                data-test="todo-reschedule-today"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="setDuePreset('today')"
              >
                {{ t('todos.edit.today') }}
              </v-btn>
              <v-btn
                data-test="todo-reschedule-tomorrow"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="setDuePreset('tomorrow')"
              >
                {{ t('todos.edit.tomorrow') }}
              </v-btn>
              <v-btn
                data-test="todo-reschedule-day-after-tomorrow"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="setDuePreset('dayAfterTomorrow')"
              >
                {{ t('todos.edit.dayAfterTomorrow') }}
              </v-btn>
              <v-btn
                data-test="todo-reschedule-next-monday"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="setDuePreset('nextMonday')"
              >
                {{ t('todos.edit.nextMonday') }}
              </v-btn>
              <v-btn
                data-test="todo-reschedule-next-month"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="setDuePreset('nextMonth')"
              >
                {{ t('todos.edit.nextMonth') }}
              </v-btn>
              <v-btn :disabled="busy" size="small" variant="text" @click="clearDue">
                {{ t('todos.edit.clearDue') }}
              </v-btn>
            </template>
            <template v-else>
              <v-btn
                color="primary"
                data-test="todo-recurrence-preset-daily"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="applyRecurrencePreset('daily')"
              >
                {{ t('todos.recurrence.daily') }}
              </v-btn>
              <v-btn
                color="primary"
                data-test="todo-recurrence-preset-weekly-monday"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="applyRecurrencePreset('weeklyMonday')"
              >
                {{ t('todos.recurrence.weeklyMonday') }}
              </v-btn>
              <v-btn
                color="primary"
                data-test="todo-recurrence-preset-weekly-friday"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="applyRecurrencePreset('weeklyFriday')"
              >
                {{ t('todos.recurrence.weeklyFriday') }}
              </v-btn>
              <v-btn
                color="primary"
                data-test="todo-recurrence-preset-weekdays"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="applyRecurrencePreset('weekdays')"
              >
                {{ t('todos.recurrence.weekdaysPreset') }}
              </v-btn>
              <v-btn
                color="primary"
                data-test="todo-recurrence-preset-month-1"
                :disabled="busy"
                size="small"
                variant="outlined"
                @click="applyRecurrencePreset('monthFirst')"
              >
                {{ t('todos.recurrence.monthlyFirst') }}
              </v-btn>
              <v-btn
                color="secondary"
                data-test="todo-recurrence-clear"
                :disabled="busy"
                size="small"
                variant="text"
                @click="clearRecurrence"
              >
                {{ t('todos.recurrence.clear') }}
              </v-btn>
            </template>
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

  <app-confirm-dialog
    v-model="confirmOpen"
    cancel-data-test="todo-delete-cancel"
    :cancel-text="t('todos.edit.deleteCancel')"
    confirm-data-test="todo-delete-confirm"
    :confirm-text="t('todos.edit.deleteConfirm')"
    :loading="deleting"
    :message="t('todos.edit.deleteMessage', { title: todo?.title ?? '' })"
    :title="t('todos.edit.deleteTitle')"
    @cancel="cancelRemove"
    @confirm="confirmRemove"
  />

  <app-confirm-dialog
    v-model="discardOpen"
    cancel-data-test="todo-discard-cancel"
    :cancel-text="t('todos.edit.keepEditing')"
    confirm-data-test="todo-discard-confirm"
    :confirm-text="t('todos.edit.discard')"
    :message="t('todos.edit.discardMessage')"
    :title="t('todos.edit.discardTitle')"
    @cancel="cancelDiscard"
    @confirm="confirmDiscard"
  />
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

.todo-edit-panel-kind {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}

.todo-edit-panel-recurrence {
  display: grid;
  gap: 4px;
  margin-bottom: 16px;
}

.todo-edit-panel-recurrence-hint {
  margin: 0 0 12px;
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

/* 描述达到上限后框内滚动：滚动条只引用主题 token；v-field__input 是 Vuetify 第三方固定类名。 */
/* stylelint-disable-next-line selector-class-pattern */
.description-field :deep(textarea.v-field__input) {
  scrollbar-width: thin;
  scrollbar-color: rgb(var(--v-theme-on-surface), 0.32) transparent;
}
</style>
