<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import type { Event, EventInput } from '@/api/events'
import type { Tag } from '@/api/tags'
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import { DESCRIPTION_ROWS, useDescriptionMaxHeight } from '@/composables/useDescriptionField'
import { useDirtyGuard, useSnapshotDirty } from '@/composables/useDirtyGuard'
import {
  fromDateInput,
  fromDateInputPlusDays,
  fromDateTimeLocalInput,
  localDayKey,
  toDateTimeLocalInput,
} from '@/utils/calendar'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    event: Event | null
    initialDate: string
    tags: readonly Tag[]
    saving?: boolean
    deleting?: boolean
  }>(),
  { saving: false, deleting: false },
)

const emit = defineEmits<{
  remove: [id: number]
  save: [id: number | null, input: EventInput]
  'update:modelValue': [value: boolean]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
// 描述自适应高度并受视口比例封顶，超长内容在框内滚动而不撑高弹窗。
const descriptionMaxHeight = useDescriptionMaxHeight()
const deleteOpen = ref(false)
const form = reactive({
  title: '',
  description: '',
  location: '',
  startsAt: '',
  endsAt: '',
  allDay: false,
  tagIds: [] as number[],
})
const errors = reactive({ title: '', startsAt: '', endsAt: '' })
const dialogTitle = computed(() => {
  if (props.event === null) {
    return t('calendar.edit.createTitle')
  }
  return t('calendar.edit.title')
})

function formSnapshot(): string {
  return JSON.stringify({
    title: form.title,
    description: form.description,
    location: form.location,
    startsAt: form.startsAt,
    endsAt: form.endsAt,
    allDay: form.allDay,
    tagIds: form.tagIds,
  })
}

const { isDirty, resetBaseline } = useSnapshotDirty(formSnapshot)
const busy = computed(() => props.saving || props.deleting)
const { discardOpen, visible, requestClose, cancelDiscard, confirmDiscard } = useDirtyGuard({
  isOpen: () => props.modelValue,
  isDirty: () => isDirty.value,
  isBusy: () => busy.value,
  onChange: (value) => {
    emit('update:modelValue', value)
  },
})

function defaultStart(): Date {
  if (props.initialDate.includes('T')) {
    return new Date(props.initialDate)
  }
  return new Date(`${props.initialDate}T09:00:00`)
}

function resetForm(): void {
  if (!props.modelValue) {
    return
  }
  const event = props.event
  const start = event === null ? defaultStart() : new Date(event.starts_at)
  const end = event === null ? new Date(start.getTime() + 60 * 60 * 1000) : new Date(event.ends_at)
  const inclusiveEnd = new Date(end)
  inclusiveEnd.setDate(inclusiveEnd.getDate() - 1)
  form.title = event?.title ?? ''
  form.description = event?.description ?? ''
  form.location = event?.location ?? ''
  form.allDay = event?.all_day ?? false
  form.startsAt = form.allDay ? localDayKey(start) : toDateTimeLocalInput(start.toISOString())
  form.endsAt = form.allDay ? localDayKey(inclusiveEnd) : toDateTimeLocalInput(end.toISOString())
  form.tagIds = event?.tags.map((tag) => tag.id) ?? []
  errors.title = ''
  errors.startsAt = ''
  errors.endsAt = ''
  deleteOpen.value = false
  discardOpen.value = false
  resetBaseline()
}

watch(() => [props.modelValue, props.event, props.initialDate] as const, resetForm, {
  immediate: true,
})

function changeAllDay(value: boolean): void {
  if (value === form.allDay) {
    return
  }
  if (value) {
    const startDate = form.startsAt.slice(0, 10)
    const endDate = form.endsAt.slice(0, 10)
    form.startsAt = startDate
    // 定时日程恰好结束于次日零点时，该次日不属于包含式结束日期。
    form.endsAt =
      form.endsAt.slice(11, 16) === '00:00' && endDate > startDate
        ? localDayKey(fromDateInputPlusDays(endDate, -1))
        : endDate
  } else {
    form.startsAt = `${form.startsAt.slice(0, 10)}T09:00`
    form.endsAt = `${form.endsAt.slice(0, 10)}T10:00`
  }
  form.allDay = value
}

function validate(): boolean {
  errors.title = form.title.trim() === '' ? t('calendar.edit.titleRequired') : ''
  errors.startsAt = form.startsAt === '' ? t('calendar.edit.startRequired') : ''
  errors.endsAt = form.endsAt === '' ? t('calendar.edit.endRequired') : ''
  if (form.startsAt !== '' && form.endsAt !== '') {
    const start = new Date(form.allDay ? `${form.startsAt}T00:00:00` : form.startsAt).getTime()
    const end = new Date(form.allDay ? `${form.endsAt}T00:00:00` : form.endsAt).getTime()
    const invalidOrder = form.allDay ? end < start : end <= start
    if (!Number.isFinite(start) || !Number.isFinite(end) || invalidOrder) {
      errors.endsAt = t('calendar.edit.endAfterStart')
    }
  }
  return errors.title === '' && errors.startsAt === '' && errors.endsAt === ''
}

function cancelRemove(): void {
  deleteOpen.value = false
}

function confirmRemove(): void {
  if (props.event !== null) {
    emit('remove', props.event.id)
  }
}

function submit(): void {
  if (props.saving || props.deleting || !validate()) {
    return
  }
  const input: EventInput = {
    title: form.title.trim(),
    description: form.description.trim(),
    location: form.location.trim(),
    starts_at: form.allDay ? fromDateInput(form.startsAt) : fromDateTimeLocalInput(form.startsAt),
    ends_at: form.allDay
      ? fromDateInputPlusDays(form.endsAt, 1)
      : fromDateTimeLocalInput(form.endsAt),
    all_day: form.allDay,
    tag_ids: [...form.tagIds],
  }
  emit('save', props.event?.id ?? null, input)
}

defineExpose({ cancelDiscard, changeAllDay, confirmDiscard, isDirty, requestClose, submit })
</script>

<template>
  <v-dialog
    v-model="visible"
    :fullscreen="smAndDown"
    max-width="680"
    :persistent="saving || deleting"
    scrollable
  >
    <v-card :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title class="d-flex align-center justify-space-between">
        <span>{{ dialogTitle }}</span>
        <v-btn
          :aria-label="t('calendar.edit.close')"
          :disabled="saving || deleting"
          icon="mdi-close"
          variant="text"
          @click="requestClose"
        />
      </v-card-title>
      <v-form @submit.prevent="submit">
        <v-card-text class="calendar-event-form">
          <v-text-field
            v-model="form.title"
            data-test="event-edit-title"
            :disabled="saving"
            :error-messages="errors.title"
            :label="t('calendar.edit.titleField')"
            required
            variant="outlined"
          />
          <div class="calendar-event-form-grid">
            <v-text-field
              v-model="form.startsAt"
              data-test="event-edit-starts-at"
              :disabled="saving"
              :error-messages="errors.startsAt"
              :label="t('calendar.edit.startsAt')"
              required
              :type="form.allDay ? 'date' : 'datetime-local'"
              variant="outlined"
            />
            <v-text-field
              v-model="form.endsAt"
              data-test="event-edit-ends-at"
              :disabled="saving"
              :error-messages="errors.endsAt"
              :hint="form.allDay ? t('calendar.edit.endExclusive') : undefined"
              :label="t('calendar.edit.endsAt')"
              persistent-hint
              required
              :type="form.allDay ? 'date' : 'datetime-local'"
              variant="outlined"
            />
          </div>
          <v-checkbox
            color="primary"
            data-test="event-edit-all-day"
            density="comfortable"
            hide-details
            :label="t('calendar.edit.allDay')"
            :model-value="form.allDay"
            @update:model-value="changeAllDay(Boolean($event))"
          />
          <v-text-field
            v-model="form.location"
            data-test="event-edit-location"
            :disabled="saving"
            :label="t('calendar.edit.location')"
            prepend-inner-icon="mdi-map-marker-outline"
            variant="outlined"
          />
          <v-textarea
            v-model="form.description"
            auto-grow
            class="description-field"
            data-test="event-edit-description"
            :disabled="saving"
            :label="t('calendar.edit.description')"
            :max-height="descriptionMaxHeight"
            :rows="DESCRIPTION_ROWS"
            variant="outlined"
          />
          <v-autocomplete
            v-model="form.tagIds"
            chips
            closable-chips
            data-test="event-edit-tags"
            :disabled="saving"
            item-title="name"
            item-value="id"
            :items="tags"
            :label="t('calendar.edit.tags')"
            multiple
            variant="outlined"
          />
        </v-card-text>
        <v-card-actions class="calendar-event-form-actions">
          <v-btn
            v-if="event"
            color="error"
            :disabled="saving || deleting"
            prepend-icon="mdi-delete-outline"
            variant="text"
            @click="deleteOpen = true"
          >
            {{ t('calendar.edit.delete') }}
          </v-btn>
          <v-spacer />
          <v-btn :disabled="saving || deleting" @click="requestClose">
            {{ t('calendar.edit.cancel') }}
          </v-btn>
          <v-btn color="primary" data-test="event-edit-save" :loading="saving" type="submit">
            {{ t('calendar.edit.save') }}
          </v-btn>
        </v-card-actions>
      </v-form>
    </v-card>
  </v-dialog>

  <app-confirm-dialog
    v-model="deleteOpen"
    :cancel-text="t('calendar.edit.deleteCancel')"
    confirm-data-test="event-delete-confirm"
    :confirm-text="t('calendar.edit.deleteConfirm')"
    :loading="deleting"
    :message="t('calendar.edit.deleteMessage', { title: event?.title ?? '' })"
    :title="t('calendar.edit.deleteTitle')"
    @cancel="cancelRemove"
    @confirm="confirmRemove"
  />

  <app-confirm-dialog
    v-model="discardOpen"
    cancel-data-test="event-discard-cancel"
    :cancel-text="t('calendar.edit.keepEditing')"
    confirm-data-test="event-discard-confirm"
    :confirm-text="t('calendar.edit.discard')"
    :message="t('calendar.edit.discardMessage')"
    :title="t('calendar.edit.discardTitle')"
    @cancel="cancelDiscard"
    @confirm="confirmDiscard"
  />
</template>

<style scoped>
.calendar-event-form {
  display: grid;
  gap: 12px;
}

.calendar-event-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
  gap: 12px;
}

.calendar-event-form-actions {
  padding: 16px 24px 20px;
}

/* 描述达到上限后框内滚动：滚动条只引用主题 token；v-field__input 是 Vuetify 第三方固定类名。 */
/* stylelint-disable-next-line selector-class-pattern */
.description-field :deep(textarea.v-field__input) {
  scrollbar-width: thin;
  scrollbar-color: rgb(var(--v-theme-on-surface), 0.32) transparent;
}
</style>
