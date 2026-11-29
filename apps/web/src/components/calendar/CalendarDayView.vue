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
import CalendarSidebar from '@/components/calendar/CalendarSidebar.vue'
import type { CalendarDrop, CalendarItem } from '@/types/calendar'
import { calendarItemFromProps, calendarItemsForDay, toFullCalendarEvent } from '@/utils/calendar'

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
const dayTodos = computed(() =>
  calendarItemsForDay(props.items, props.date).filter((item) => item.kind === 'todo'),
)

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
  args.revert()
  if (item?.kind === 'event' && start !== null) {
    emit('drop', { item, startsAt: start.toISOString(), allDay: args.event.allDay })
  }
}

const options = computed<CalendarOptions>(() => ({
  plugins: [timeGridPlugin, interactionPlugin],
  initialView: 'timeGridDay',
  initialDate: props.date,
  headerToolbar: false,
  locale: zhCnLocale,
  height: smAndDown.value ? 640 : 820,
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
  <div class="calendar-day-layout" :class="{ 'calendar-day-layout-mobile': smAndDown }">
    <div class="calendar-surface calendar-time-surface" data-test="calendar-day-view">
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
