<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { CalendarItem } from '@/types/calendar'

const props = withDefaults(
  defineProps<{
    item: CalendarItem
    timeText?: string
    compact?: boolean
    showMeta?: boolean
    /** 侧栏速览用的单行描述摘要；空字符串不渲染。 */
    description?: string
  }>(),
  { timeText: '', compact: false, showMeta: false, description: '' },
)

const { t } = useI18n()
// 归一化换行并去掉首尾空白：trim 后含换行等价于「至少两个非空行」，判定与渲染同源。
const normalizedDescription = computed(() => props.description.replace(/\r\n?/g, '\n').trim())
const hasMultipleLines = computed(() => normalizedDescription.value.includes('\n'))
const completed = computed(() => props.item.kind === 'todo' && props.item.status === 'done')
const overdue = computed(() => props.item.kind === 'todo' && props.item.overdue)
const icon = computed(() => {
  if (completed.value) {
    return 'mdi-check-circle-outline'
  }
  if (overdue.value) {
    return 'mdi-alert-circle-outline'
  }
  return props.item.kind === 'event' ? 'mdi-calendar-blank-outline' : 'mdi-checkbox-marked-outline'
})
const kindLabel = computed(() => {
  if (completed.value) {
    return t('calendar.item.completed')
  }
  if (overdue.value) {
    return t('calendar.item.overdue')
  }
  if (props.item.kind === 'event') {
    return t('calendar.item.event')
  }
  return t('calendar.item.todo')
})
const accessibleLabel = computed(() =>
  [
    kindLabel.value,
    props.item.title,
    props.timeText || (props.item.allDay ? t('calendar.item.allDay') : ''),
  ]
    .filter(Boolean)
    .join(' · '),
)
</script>

<template>
  <div
    :aria-label="accessibleLabel"
    class="calendar-item-block"
    :class="{
      'calendar-item-block-compact': compact,
      'calendar-item-block-completed': completed,
      'calendar-item-block-overdue': overdue,
      'calendar-item-block-event': item.kind === 'event',
      'calendar-item-block-todo': item.kind === 'todo',
      'calendar-item-block-meta': showMeta,
    }"
    :data-calendar-item="item.key"
    :data-readonly="item.kind === 'todo' ? 'true' : 'false'"
  >
    <v-icon aria-hidden="true" class="calendar-item-block-icon" :icon="icon" size="14" />
    <div class="calendar-item-block-body">
      <span v-if="showMeta" class="calendar-item-block-kind">{{ kindLabel }}</span>
      <span class="calendar-item-block-title">{{ item.title }}</span>
      <span v-if="showMeta" class="calendar-item-block-time">
        {{ timeText || (item.allDay ? t('calendar.item.allDay') : t('calendar.item.dueAt')) }}
      </span>
      <div v-if="normalizedDescription !== ''" class="calendar-item-block-description-row">
        <v-icon
          v-if="hasMultipleLines"
          aria-hidden="true"
          class="calendar-item-block-description-icon"
          icon="mdi-text-box-outline"
          size="14"
        />
        <span class="calendar-item-block-description">{{ normalizedDescription }}</span>
      </div>
    </div>
    <span v-if="!showMeta && item.kind === 'todo'" class="calendar-item-block-inline-time">
      {{ kindLabel }}
    </span>
  </div>
</template>
