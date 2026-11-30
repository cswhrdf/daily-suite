<script setup lang="ts">
import { computed } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import CalendarSidebar from '@/components/calendar/CalendarSidebar.vue'
import CalendarSurface from '@/components/calendar/CalendarSurface.vue'
import type { CalendarDrop, CalendarItem } from '@/types/calendar'
import { calendarItemsForDay } from '@/utils/calendar'

// 日视图保留原有对外契约，时间轴交给 CalendarSurface，侧栏只投影当天待办。
const props = defineProps<{
  date: string
  items: readonly CalendarItem[]
}>()

const emit = defineEmits<{
  create: [date: string]
  drop: [payload: CalendarDrop]
  open: [item: CalendarItem]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
const dayTodos = computed(() =>
  calendarItemsForDay(props.items, props.date).filter((item) => item.kind === 'todo'),
)
</script>

<template>
  <div class="calendar-day-layout" :class="{ 'calendar-day-layout-mobile': smAndDown }">
    <calendar-surface
      :date="date"
      :items="items"
      view="day"
      @create="emit('create', $event)"
      @drop="emit('drop', $event)"
      @open="emit('open', $event)"
    />
    <calendar-sidebar
      :date="date"
      :items="dayTodos"
      :show-legend="false"
      :title="t('calendar.sidebar.dayTodos')"
      @open="emit('open', $event)"
    />
  </div>
</template>

<style scoped>
.calendar-day-layout {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr);
  gap: 24px;
  align-items: start;
}

.calendar-day-layout-mobile {
  grid-template-columns: minmax(0, 1fr);
}
</style>
