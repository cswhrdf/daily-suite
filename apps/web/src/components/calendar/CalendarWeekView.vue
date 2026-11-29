<script setup lang="ts">
import type { CalendarOptions, EventClickArg, EventDropArg } from '@fullcalendar/core'
import zhCnLocale from '@fullcalendar/core/locales/zh-cn'
import interactionPlugin from '@fullcalendar/interaction'
import timeGridPlugin from '@fullcalendar/timegrid'
import FullCalendar from '@fullcalendar/vue3'
import { computed, ref, watch } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import CalendarItemBlock from '@/components/calendar/CalendarItemBlock.vue'
import type { CalendarDrop, CalendarItem } from '@/types/calendar'
import { calendarItemFromProps, toFullCalendarEvent } from '@/utils/calendar'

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
const calendarRef = ref<InstanceType<typeof FullCalendar> | null>(null)

function openEvent(args: EventClickArg): void {
  args.jsEvent.preventDefault()
  const item = calendarItemFromProps(args.event.extendedProps)
  if (item !== null) {
    emit('open', item)
  }
}

function confirmDrop(args: EventDropArg): void {
  const item = calendarItemFromProps(args.event.extendedProps)
  const start = args.event.start
  // 先在原位置展示网格，精确时间经对话框确认后才由 Store 乐观提交。
  args.revert()
  if (item?.kind === 'event' && start !== null) {
    emit('drop', { item, startsAt: start.toISOString(), allDay: args.event.allDay })
  }
}

const options = computed<CalendarOptions>(() => ({
  plugins: [timeGridPlugin, interactionPlugin],
  initialView: 'timeGridWeek',
  initialDate: props.date,
  headerToolbar: false,
  locale: zhCnLocale,
  firstDay: 1,
  height: smAndDown.value ? 640 : 820,
  expandRows: true,
  allDaySlot: true,
  allDayText: t('calendar.item.allDay'),
  slotDuration: '00:30:00',
  slotLabelInterval: '01:00',
  slotMinTime: '06:00:00',
  slotMaxTime: '24:00:00',
  nowIndicator: true,
  scrollTime: '08:00:00',
  events: props.items.map(toFullCalendarEvent),
  editable: true,
  eventDurationEditable: false,
  eventClick: openEvent,
  eventDrop: confirmDrop,
  dateClick: (args) => {
    emit('create', args.dateStr)
  },
}))

watch(
  () => props.date,
  (date) => calendarRef.value?.getApi().gotoDate(date),
)
</script>

<template>
  <div class="calendar-surface calendar-time-surface" data-test="calendar-week-view">
    <full-calendar ref="calendarRef" :options="options">
      <template #event-content="arg">
        <calendar-item-block
          v-if="calendarItemFromProps(arg.event.extendedProps)"
          :item="calendarItemFromProps(arg.event.extendedProps)!"
          :time-text="arg.timeText"
        />
      </template>
    </full-calendar>
  </div>
</template>
