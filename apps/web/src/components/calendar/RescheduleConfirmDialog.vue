<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import type { EventReschedulePayload } from '@/types/calendar'
import { formatCalendarDateTime } from '@/utils/calendar'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    payload: EventReschedulePayload | null
    pending?: boolean
  }>(),
  { pending: false },
)

const emit = defineEmits<{
  cancel: [payload: EventReschedulePayload]
  confirm: [payload: EventReschedulePayload]
  'update:modelValue': [value: boolean]
}>()

const { t, locale } = useI18n()
const { smAndDown } = useDisplay()
const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => {
    if (!value && props.payload !== null) {
      cancel()
    }
  },
})
const convertsMode = computed(
  () => props.payload !== null && props.payload.allDay !== props.payload.previousAllDay,
)

function cancel(): void {
  if (props.payload !== null) {
    emit('cancel', props.payload)
  }
  emit('update:modelValue', false)
}

function confirm(): void {
  if (props.payload !== null && !props.pending) {
    emit('confirm', props.payload)
  }
}
</script>

<template>
  <v-dialog
    v-model="visible"
    :fullscreen="smAndDown"
    max-width="580"
    :persistent="pending"
    scrollable
  >
    <v-card v-if="payload" class="calendar-reschedule-dialog" :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title class="d-flex align-center justify-space-between">
        <span>{{ t('calendar.reschedule.title') }}</span>
        <v-btn
          :aria-label="t('calendar.reschedule.close')"
          :disabled="pending"
          icon="mdi-close"
          variant="text"
          @click="cancel"
        />
      </v-card-title>
      <v-card-text>
        <p class="text-body-2 text-medium-emphasis mb-4">
          {{ t('calendar.reschedule.description') }}
        </p>
        <div
          class="calendar-reschedule-times"
          :class="{ 'calendar-reschedule-times-mobile': smAndDown }"
        >
          <section class="calendar-reschedule-time calendar-reschedule-time-before">
            <span class="text-caption">{{ t('calendar.reschedule.before') }}</span>
            <strong>{{
              formatCalendarDateTime(payload.previousStartsAt, payload.previousAllDay, locale)
            }}</strong>
            <span>{{
              formatCalendarDateTime(payload.previousEndsAt, payload.previousAllDay, locale)
            }}</span>
          </section>
          <v-icon aria-hidden="true" color="primary" icon="mdi-arrow-right" />
          <section class="calendar-reschedule-time calendar-reschedule-time-after">
            <span class="text-caption">{{ t('calendar.reschedule.after') }}</span>
            <strong data-test="reschedule-new-start">{{
              formatCalendarDateTime(payload.startsAt, payload.allDay, locale)
            }}</strong>
            <span data-test="reschedule-new-end">{{
              formatCalendarDateTime(payload.endsAt, payload.allDay, locale)
            }}</span>
          </section>
        </div>
        <v-alert
          v-if="convertsMode"
          class="mt-4"
          color="warning"
          density="compact"
          icon="mdi-swap-horizontal"
          :text="
            payload.allDay ? t('calendar.reschedule.toAllDay') : t('calendar.reschedule.toTimed')
          "
          variant="tonal"
        />
      </v-card-text>
      <v-card-actions class="px-6 pb-5">
        <v-spacer />
        <v-btn data-test="reschedule-cancel" :disabled="pending" @click="cancel">
          {{ t('calendar.reschedule.cancel') }}
        </v-btn>
        <v-btn color="primary" data-test="reschedule-confirm" :loading="pending" @click="confirm">
          {{ t('calendar.reschedule.confirm') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.calendar-reschedule-times {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 12px;
  align-items: center;
}

.calendar-reschedule-time {
  display: grid;
  gap: 8px;
  padding: 16px;
  font-size: 0.8rem;
  line-height: 1.5;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-md);
}

.calendar-reschedule-time-after {
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
}

.calendar-reschedule-time strong {
  font-size: 0.9rem;
}

.calendar-reschedule-times-mobile {
  grid-template-columns: minmax(0, 1fr);
}

.calendar-reschedule-times-mobile > .v-icon {
  transform: rotate(90deg);
}
</style>
