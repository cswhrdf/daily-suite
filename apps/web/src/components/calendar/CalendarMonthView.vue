<script setup lang="ts">
import CalendarSurface from '@/components/calendar/CalendarSurface.vue'
import type { CalendarDrop, CalendarItem } from '@/types/calendar'

// 月视图保留原有对外契约，内部渲染完全交给 CalendarSurface。
defineProps<{
  date: string
  items: readonly CalendarItem[]
}>()

const emit = defineEmits<{
  create: [date: string]
  drop: [payload: CalendarDrop]
  open: [item: CalendarItem]
}>()
</script>

<template>
  <calendar-surface
    :date="date"
    :items="items"
    view="month"
    @create="emit('create', $event)"
    @drop="emit('drop', $event)"
    @open="emit('open', $event)"
  />
</template>
