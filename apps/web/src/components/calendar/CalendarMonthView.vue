<script setup lang="ts">
import interactionPlugin from '@fullcalendar/interaction'
import dayGridPlugin from '@fullcalendar/daygrid'
import type { CalendarOptions, EventClickArg, EventDropArg } from '@fullcalendar/core'
import zhCnLocale from '@fullcalendar/core/locales/zh-cn'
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

function confirmDrop(args: EventDropArg): void {
  const item = calendarItemFromProps(args.event.extendedProps)
  const droppedStart = args.event.start
  // 先恢复原位置，精确改期经对话框确认后才由 Store 乐观提交。
  args.revert()
  if (item?.kind === 'event' && droppedStart !== null) {
    // 全天日程只携带目标本地日历日，避免拖拽时刻的时间部分造成跨日偏移。
    const start = args.event.allDay
      ? new Date(droppedStart.getFullYear(), droppedStart.getMonth(), droppedStart.getDate())
      : droppedStart
    emit('drop', { item, startsAt: start.toISOString(), allDay: args.event.allDay })
  }
}

const options = computed<CalendarOptions>(() => ({
  plugins: [dayGridPlugin, interactionPlugin],
  initialView: 'dayGridMonth',
  initialDate: props.date,
  headerToolbar: false,
  locale: zhCnLocale,
  firstDay: 1,
  fixedWeekCount: true,
  height: smAndDown.value ? 'auto' : 760,
  events: props.items.map(toFullCalendarEvent),
  editable: true,
  eventStartEditable: true,
  eventDurationEditable: false,
  eventDrop: confirmDrop,
  eventDisplay: smAndDown.value ? 'list-item' : 'block',
  dayMaxEvents: smAndDown.value ? 3 : 4,
  moreLinkContent: (args) => t('calendar.more', { count: args.num }),
  dateClick: (args) => {
    if (!smAndDown.value) {
      emit('create', args.dateStr)
    }
  },
  eventClick: (args: EventClickArg) => {
    args.jsEvent.preventDefault()
    const item = calendarItemFromProps(args.event.extendedProps)
    if (item !== null) {
      emit('open', item)
    }
  },
}))

watch(
  () => props.date,
  (date) => calendarRef.value?.getApi().gotoDate(date),
)
</script>

<template>
  <div
    class="calendar-surface calendar-month-surface"
    :class="{ 'calendar-month-surface-mobile': smAndDown }"
    data-test="calendar-month-view"
  >
    <full-calendar ref="calendarRef" :options="options">
      <template #event-content="arg">
        <calendar-item-block
          v-if="calendarItemFromProps(arg.event.extendedProps)"
          :compact="smAndDown"
          :item="calendarItemFromProps(arg.event.extendedProps)!"
          :time-text="arg.timeText"
        />
      </template>
    </full-calendar>
  </div>
</template>
