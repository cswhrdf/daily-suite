<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Event } from '@/api/events'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'

const props = defineProps<{
  events: readonly Event[]
}>()

const emit = defineEmits<{
  viewAll: []
}>()

const { locale, t } = useI18n()
const allDayEvents = computed(() => props.events.filter((event) => event.all_day))
const timedEvents = computed(() =>
  props.events
    .filter((event) => !event.all_day)
    .toSorted((left, right) => left.starts_at.localeCompare(right.starts_at) || left.id - right.id),
)
const conflictIds = computed<ReadonlySet<number>>(() => {
  const conflicts = new Set<number>()
  const events = timedEvents.value
  for (let leftIndex = 0; leftIndex < events.length; leftIndex += 1) {
    const left = events[leftIndex]
    if (left === undefined) {
      continue
    }
    for (let rightIndex = leftIndex + 1; rightIndex < events.length; rightIndex += 1) {
      const right = events[rightIndex]
      if (right === undefined) {
        continue
      }
      const overlaps =
        new Date(left.starts_at).getTime() < new Date(right.ends_at).getTime() &&
        new Date(right.starts_at).getTime() < new Date(left.ends_at).getTime()
      if (overlaps) {
        conflicts.add(left.id)
        conflicts.add(right.id)
      }
    }
  }
  return conflicts
})

function time(value: string): string {
  return new Intl.DateTimeFormat(locale.value, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value))
}

function timeRange(event: Event): string {
  const range = `${time(event.starts_at)}–${time(event.ends_at)}`
  return event.location.trim() === '' ? range : `${range} · ${event.location}`
}
</script>

<template>
  <v-card class="dashboard-panel today-event-panel" rounded="lg" variant="outlined">
    <v-card-item>
      <div class="dashboard-panel-heading">
        <div class="dashboard-panel-title-group">
          <v-icon aria-hidden="true" color="secondary" icon="mdi-calendar-clock-outline" />
          <h2 class="text-h6">{{ t('home.events.title') }}</h2>
        </div>
        <v-btn color="secondary" size="small" variant="text" @click="emit('viewAll')">
          {{ t('home.events.openCalendar') }}
          <v-icon aria-hidden="true" end icon="mdi-arrow-right" size="16" />
        </v-btn>
      </div>
    </v-card-item>
    <v-divider />
    <app-empty-state
      v-if="events.length === 0"
      class="dashboard-panel-empty"
      :description="t('home.events.emptyDescription')"
      icon="mdi-calendar-blank-outline"
      :title="t('home.events.empty')"
    />
    <div v-else class="today-event-content">
      <div v-if="allDayEvents.length > 0" class="today-event-all-day">
        <v-chip
          v-for="event in allDayEvents"
          :key="event.id"
          color="secondary"
          :data-test="`dashboard-all-day-${event.id}`"
          size="small"
          variant="tonal"
        >
          {{ t('home.events.allDay', { title: event.title }) }}
        </v-chip>
      </div>
      <ol v-if="timedEvents.length > 0" class="today-event-timeline">
        <li
          v-for="event in timedEvents"
          :key="event.id"
          class="today-event-entry"
          :data-test="`dashboard-event-${event.id}`"
        >
          <time class="today-event-time" :datetime="event.starts_at">
            {{ time(event.starts_at) }}
          </time>
          <span aria-hidden="true" class="today-event-dot" />
          <article class="today-event-card">
            <div class="today-event-card-heading">
              <h3>{{ event.title }}</h3>
              <v-chip
                v-if="conflictIds.has(event.id)"
                color="warning"
                :data-test="`dashboard-event-conflict-${event.id}`"
                size="x-small"
                variant="tonal"
              >
                <v-icon aria-hidden="true" icon="mdi-alert-outline" size="14" start />
                {{ t('home.events.conflict') }}
              </v-chip>
            </div>
            <p>{{ timeRange(event) }}</p>
          </article>
        </li>
      </ol>
    </div>
  </v-card>
</template>

<style scoped>
.dashboard-panel-heading,
.dashboard-panel-title-group {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.dashboard-panel-heading {
  justify-content: space-between;
}

.dashboard-panel-title-group h2 {
  font-weight: 700;
}

.dashboard-panel-empty {
  padding: 24px;
}

.today-event-content {
  padding: 20px;
}

.today-event-all-day {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-block-end: 18px;
}

.today-event-timeline {
  position: relative;
  padding: 0;
  margin: 0;
  list-style: none;
}

.today-event-timeline::before {
  position: absolute;
  inset-block: 10px;
  inset-inline-start: 72px;
  width: 2px;
  content: '';
  background: rgb(var(--v-theme-outline));
}

.today-event-entry {
  position: relative;
  display: grid;
  grid-template-columns: 54px 16px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  margin-block-end: 16px;
}

.today-event-entry:last-child {
  margin-block-end: 0;
}

.today-event-time {
  padding-block-start: 15px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.today-event-dot {
  z-index: 1;
  width: 12px;
  height: 12px;
  margin-block-start: 18px;
  background: rgb(var(--v-theme-secondary));
  border: 3px solid rgb(var(--v-theme-surface));
  border-radius: 50%;
  box-shadow: 0 0 0 2px rgb(var(--v-theme-secondary));
}

.today-event-card {
  padding: 12px 14px;
  background: rgb(var(--v-theme-secondary-container));
  border-inline-start: 4px solid rgb(var(--v-theme-secondary));
  border-radius: 8px;
  color: rgb(var(--v-theme-on-secondary-container));
}

.today-event-card-heading {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.today-event-card h3 {
  margin: 0;
  font-size: 15px;
}

.today-event-card p {
  margin: 5px 0 0;
  font-size: 13px;
}
</style>
