<script setup lang="ts">
import type { CalendarOptions, EventClickArg, EventDropArg } from '@fullcalendar/core'
import zhCnLocale from '@fullcalendar/core/locales/zh-cn'
import type { DateClickArg } from '@fullcalendar/interaction'
import FullCalendar from '@fullcalendar/vue3'
import { computed, ref, watch } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import CalendarItemBlock from '@/components/calendar/CalendarItemBlock.vue'
import { VIEW_PRESETS } from '@/components/calendar/viewPresets'
import type { CalendarDrop, CalendarItem, CalendarView } from '@/types/calendar'
import { calendarItemFromProps, toFullCalendarEvent } from '@/utils/calendar'

/**
 * 日历公共渲染面：月、周、日视图只在 ``VIEW_PRESETS`` 中查表取配置，
 * 时间轴渲染、事件块定位与拖拽/点击处理全部复用同一份实现。
 */
const props = defineProps<{
  date: string
  items: readonly CalendarItem[]
  view: CalendarView
}>()

const emit = defineEmits<{
  create: [date: string]
  drop: [payload: CalendarDrop]
  open: [item: CalendarItem]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
const calendarRef = ref<InstanceType<typeof FullCalendar> | null>(null)
const preset = computed(() => VIEW_PRESETS[props.view])
const surfaceClasses = computed(() => [
  preset.value.surfaceClass,
  ...(smAndDown.value ? preset.value.mobileClasses : []),
])
const responsiveGrid = computed<Partial<CalendarOptions>>(() => {
  const { dayMaxEvents, eventDisplay } = preset.value
  const mobile = smAndDown.value
  return {
    ...(dayMaxEvents === null
      ? {}
      : { dayMaxEvents: mobile ? dayMaxEvents.mobile : dayMaxEvents.desktop }),
    ...(eventDisplay === null
      ? {}
      : { eventDisplay: mobile ? eventDisplay.mobile : eventDisplay.desktop }),
  }
})

function openEvent(args: EventClickArg): void {
  args.jsEvent.preventDefault()
  const item = calendarItemFromProps(args.event.extendedProps)
  if (item !== null) {
    emit('open', item)
  }
}

function confirmDrop(args: EventDropArg): void {
  const item = calendarItemFromProps(args.event.extendedProps)
  const droppedStart = args.event.start
  // 先在原位置展示网格，精确时间经对话框确认后才由 Store 乐观提交。
  args.revert()
  if (item?.kind !== 'event' || droppedStart === null) {
    return
  }
  // 月视图的全天日程只携带目标本地日历日，避免时刻部分造成跨日偏移。
  const start =
    args.event.allDay && preset.value.allDayDropUsesLocalDate
      ? new Date(droppedStart.getFullYear(), droppedStart.getMonth(), droppedStart.getDate())
      : droppedStart
  emit('drop', { item, startsAt: start.toISOString(), allDay: args.event.allDay })
}

function handleDateClick(args: DateClickArg): void {
  if (smAndDown.value && !preset.value.mobileDateCreate) {
    return
  }
  emit('create', args.dateStr)
}

const options = computed<CalendarOptions>(() => {
  const activePreset = preset.value
  const mobile = smAndDown.value
  return {
    ...activePreset.grid,
    ...responsiveGrid.value,
    plugins: activePreset.plugins,
    initialView: activePreset.initialView,
    initialDate: props.date,
    headerToolbar: false,
    locale: zhCnLocale,
    allDayText: t('calendar.item.allDay'),
    // 只有月视图会渲染「更多」链接，时间轴视图会忽略该配置。
    moreLinkContent: (args) => t('calendar.more', { count: args.num }),
    height: mobile ? activePreset.height.mobile : activePreset.height.desktop,
    events: props.items.map(toFullCalendarEvent),
    editable: true,
    eventDurationEditable: false,
    eventClick: openEvent,
    eventDrop: confirmDrop,
    dateClick: handleDateClick,
  }
})

watch(
  () => props.date,
  (date) => calendarRef.value?.getApi().gotoDate(date),
)
</script>

<template>
  <div class="calendar-surface" :class="surfaceClasses" :data-test="preset.testId">
    <full-calendar ref="calendarRef" :options="options">
      <template #event-content="arg">
        <calendar-item-block
          v-if="calendarItemFromProps(arg.event.extendedProps)"
          :compact="preset.compactEvents && smAndDown"
          :item="calendarItemFromProps(arg.event.extendedProps)!"
          :time-text="arg.timeText"
        />
      </template>
    </full-calendar>
  </div>
</template>
