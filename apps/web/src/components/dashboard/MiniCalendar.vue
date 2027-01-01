<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MiniCalendarDay } from '@/api/dashboard'
import { localDayKey } from '@/utils/calendar'

const props = withDefaults(
  defineProps<{
    days: readonly MiniCalendarDay[]
    month: string
    selectedDate: string
    loading?: boolean
  }>(),
  { loading: false },
)

const emit = defineEmits<{
  changeMonth: [month: string]
  selectDate: [date: string]
}>()

const { locale, t } = useI18n()
// 星期标签逐个写成字面量 key：i18n Ally 只能识别 t('字面量')，
// 循环里拼 `home.calendar.weekdays.${key}` 会被误判为未使用文案。
const weekdayLabels = computed(() => [
  t('home.calendar.weekdays.mon'),
  t('home.calendar.weekdays.tue'),
  t('home.calendar.weekdays.wed'),
  t('home.calendar.weekdays.thu'),
  t('home.calendar.weekdays.fri'),
  t('home.calendar.weekdays.sat'),
  t('home.calendar.weekdays.sun'),
])

interface CalendarCell {
  date: string
  dayNumber: number
  inCurrentMonth: boolean
  hasEvents: boolean
  hasDueTodos: boolean
  hasCompletedTodos: boolean
}

const monthStart = computed(() => {
  // 月份字符串固定为 YYYY-MM，直接切片避免索引可能为 undefined 的兜底分支。
  const year = Number(props.month.slice(0, 4))
  const month = Number(props.month.slice(5, 7))
  return new Date(year, month - 1, 1)
})
const monthTitle = computed(() =>
  new Intl.DateTimeFormat(locale.value, { year: 'numeric', month: 'long' }).format(
    monthStart.value,
  ),
)
const cells = computed<CalendarCell[]>(() => {
  const first = monthStart.value
  const leadingDays = (first.getDay() + 6) % 7
  const markers = new Map(props.days.map((day) => [day.date, day]))
  return Array.from({ length: 42 }, (_, index) => {
    const value = new Date(first.getFullYear(), first.getMonth(), index - leadingDays + 1)
    const date = localDayKey(value)
    const marker = markers.get(date)
    return {
      date,
      dayNumber: value.getDate(),
      inCurrentMonth: value.getMonth() === first.getMonth(),
      hasEvents: marker?.has_events ?? false,
      hasDueTodos: marker?.has_due_todos ?? false,
      hasCompletedTodos: marker?.has_completed_todos ?? false,
    }
  })
})
const today = computed(() => localDayKey(new Date()))

function monthKey(value: Date): string {
  return `${String(value.getFullYear())}-${String(value.getMonth() + 1).padStart(2, '0')}`
}

function changeMonth(amount: number): void {
  const current = monthStart.value
  emit('changeMonth', monthKey(new Date(current.getFullYear(), current.getMonth() + amount, 1)))
}

function goToday(): void {
  emit('changeMonth', monthKey(new Date()))
}

function dateLabel(cell: CalendarCell): string {
  const markers = [
    cell.hasEvents ? t('home.calendar.hasEvents') : '',
    cell.hasDueTodos ? t('home.calendar.hasTodos') : '',
    cell.hasCompletedTodos ? t('home.calendar.hasCompletedTodos') : '',
  ].filter((label) => label !== '')
  const date = new Intl.DateTimeFormat(locale.value, { dateStyle: 'full' }).format(
    new Date(`${cell.date}T00:00:00`),
  )
  return markers.length === 0 ? date : `${date}，${markers.join('，')}`
}
</script>

<template>
  <v-card class="dashboard-panel mini-calendar" rounded="lg" variant="outlined">
    <v-card-item>
      <div class="mini-calendar-heading">
        <h2 class="text-h6">{{ monthTitle }}</h2>
        <div class="mini-calendar-controls">
          <v-btn
            :aria-label="t('home.calendar.previous')"
            icon="mdi-chevron-left"
            size="x-small"
            variant="text"
            @click="changeMonth(-1)"
          />
          <v-btn color="secondary" size="x-small" variant="text" @click="goToday">
            {{ t('home.calendar.today') }}
          </v-btn>
          <v-btn
            :aria-label="t('home.calendar.next')"
            icon="mdi-chevron-right"
            size="x-small"
            variant="text"
            @click="changeMonth(1)"
          />
        </div>
      </div>
    </v-card-item>
    <v-progress-linear
      v-if="loading"
      :aria-label="t('home.calendar.loading')"
      data-test="mini-calendar-loading"
      indeterminate
    />
    <div aria-hidden="true" class="mini-calendar-grid mini-calendar-weekdays">
      <span v-for="label in weekdayLabels" :key="label">{{ label }}</span>
    </div>
    <div class="mini-calendar-grid mini-calendar-days">
      <button
        v-for="cell in cells"
        :key="cell.date"
        :aria-current="cell.date === today ? 'date' : undefined"
        :aria-label="dateLabel(cell)"
        :aria-pressed="cell.date === selectedDate"
        class="mini-calendar-day"
        :class="{
          'mini-calendar-day-outside': !cell.inCurrentMonth,
          'mini-calendar-day-selected': cell.date === selectedDate,
          'mini-calendar-day-today': cell.date === today,
        }"
        :data-test="`mini-calendar-date-${cell.date}`"
        type="button"
        @click="emit('selectDate', cell.date)"
      >
        <span>{{ cell.dayNumber }}</span>
        <span aria-hidden="true" class="mini-calendar-markers">
          <span
            v-if="cell.hasEvents"
            class="mini-calendar-marker mini-calendar-marker-event"
            :data-test="`mini-calendar-event-${cell.date}`"
          />
          <span
            v-if="cell.hasDueTodos"
            class="mini-calendar-marker mini-calendar-marker-todo"
            :data-test="`mini-calendar-todo-${cell.date}`"
          />
          <span
            v-if="cell.hasCompletedTodos"
            class="mini-calendar-marker mini-calendar-marker-completed"
            :data-test="`mini-calendar-completed-${cell.date}`"
          />
        </span>
      </button>
    </div>
    <div class="mini-calendar-legend">
      <span
        ><i class="mini-calendar-marker mini-calendar-marker-event" />{{
          t('home.calendar.eventLegend')
        }}</span
      >
      <span
        ><i class="mini-calendar-marker mini-calendar-marker-todo" />{{
          t('home.calendar.todoLegend')
        }}</span
      >
      <span
        ><i class="mini-calendar-marker mini-calendar-marker-completed" />{{
          t('home.calendar.completedLegend')
        }}</span
      >
    </div>
  </v-card>
</template>

<style scoped>
.mini-calendar-heading,
.mini-calendar-controls {
  display: flex;
  gap: 4px;
  align-items: center;
  justify-content: space-between;
}

.mini-calendar-heading h2 {
  font-weight: 700;
}

.mini-calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  text-align: center;
}

.mini-calendar-weekdays {
  padding: 0 12px 8px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.mini-calendar-days {
  gap: 3px;
  padding: 0 12px;
}

.mini-calendar-day {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 3px;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1;
  min-width: 0;
  padding: 3px;
  color: rgb(var(--v-theme-on-surface));
  font-size: 13px;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-md);
}

.mini-calendar-day:hover,
.mini-calendar-day:focus-visible {
  background: rgb(var(--v-theme-primary-container));
  outline: 0;
}

.mini-calendar-day-outside {
  /* 非本月日期仍用次要色，但不再叠加透明度，避免文字对比度低于 4.5:1。 */
  color: rgb(var(--v-theme-on-surface-variant));
}

.mini-calendar-day-today {
  box-shadow: var(--v-style-ring-focus-inset);
}

.mini-calendar-day-selected {
  color: rgb(var(--v-theme-on-primary));
  background: rgb(var(--v-theme-primary));
}

.mini-calendar-day-selected:hover,
.mini-calendar-day-selected:focus-visible {
  background: rgb(var(--v-theme-primary));
}

.mini-calendar-markers {
  display: flex;
  flex-flow: row nowrap;
  gap: 3px;
  align-items: center;
  height: 5px;
}

/* 三种标记共用 5px 外框；透明边框占位，实心与空心切换时尺寸不跳动。 */
.mini-calendar-marker {
  display: inline-block;
  flex: 0 0 auto;
  box-sizing: border-box;
  width: 5px;
  height: 5px;
  border: var(--v-style-border-transparent);
}

/* 日程：实心圆。 */
.mini-calendar-marker-event {
  background: rgb(var(--v-theme-secondary));
  border-radius: 50%;
}

/* 未完成待办：空心圆，中心透出格底；与已完成的实心方形成形状与填充双重区分。 */
.mini-calendar-marker-todo {
  background: transparent;
  border-color: rgb(var(--v-theme-primary));
  border-radius: 50%;
}

/* 已完成待办：实心方。 */
.mini-calendar-marker-completed {
  background: rgb(var(--v-theme-success));
  border-radius: 0;
}

/* 选中格底色即 primary，任何 primary/secondary 系颜色都会失效，故统一改用
   on-primary 单一墨色，仅靠形状（实心圆 / 空心圆 / 实心方）区分。 */
.mini-calendar-day-selected .mini-calendar-marker-event,
.mini-calendar-day-selected .mini-calendar-marker-completed {
  background: rgb(var(--v-theme-on-primary));
}

.mini-calendar-day-selected .mini-calendar-marker-todo {
  background: transparent;
  border-color: rgb(var(--v-theme-on-primary));
}

.mini-calendar-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-1) 16px;
  justify-content: center;
  padding: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.mini-calendar-legend span {
  display: inline-flex;
  gap: 5px;
  align-items: center;
}
</style>
