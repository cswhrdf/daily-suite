<script setup lang="ts">
import { computed } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import CalendarItemBlock from '@/components/calendar/CalendarItemBlock.vue'
import type { CalendarItem } from '@/types/calendar'
import { eventSpansMultipleDays, formatCalendarDateTime } from '@/utils/calendar'

const props = withDefaults(
  defineProps<{
    title: string
    items: readonly CalendarItem[]
    date: string
    showLegend?: boolean
  }>(),
  { showLegend: true },
)

const emit = defineEmits<{
  open: [item: CalendarItem]
}>()

/** 悬停提示的字符与行数上限：浮层非交互不可滚动，超限时截断并在行尾追加省略号。 */
const TOOLTIP_MAX_CHARS = 300
const TOOLTIP_MAX_LINES = 8

const { t, locale } = useI18n()
const { smAndDown } = useDisplay()
const visibleItems = computed(() => props.items.slice(0, 6))

function itemTime(item: CalendarItem): string {
  if (item.kind === 'todo') {
    return `${t('calendar.item.todo')} · ${formatCalendarDateTime(item.start, false, locale.value)}`
  }
  const start = formatCalendarDateTime(item.start, item.allDay, locale.value)
  const end = ` – ${formatCalendarDateTime(item.end, item.allDay, locale.value)}`
  return `${t('calendar.item.event')} · ${start}${end}`
}

/** 仅逾期待办与全天/跨天日程展示描述摘要：它们的上下文最需要速览，其余条目只看标题。 */
function itemDescription(item: CalendarItem): string {
  if (item.kind === 'todo') {
    return item.overdue ? item.todo.description : ''
  }
  return item.allDay || eventSpansMultipleDays(item.event) ? item.event.description : ''
}

/** 归一化提示文本：与摘要同源的 CRLF/首尾空白处理，去掉行尾空白并压缩连续空行。 */
function normalizeTooltip(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
}

/**
 * 悬停提示只补全被截断的摘要：与摘要同源，空描述不启用。
 * 先按字符封顶再按源行截断（渲染行另由 CSS line-clamp 兜底自动折行）；
 * 截断后去掉尾部空行，并在最后一行行尾追加省略号。
 */
function itemTooltip(item: CalendarItem): string {
  let text = normalizeTooltip(itemDescription(item))
  if (text === '') {
    return ''
  }
  let truncated = false
  if (text.length > TOOLTIP_MAX_CHARS) {
    text = text.slice(0, TOOLTIP_MAX_CHARS)
    truncated = true
  }
  const lines = text.split('\n')
  if (lines.length > TOOLTIP_MAX_LINES) {
    lines.splice(TOOLTIP_MAX_LINES)
    truncated = true
  }
  while (truncated && lines.length > 1 && lines.at(-1) === '') {
    lines.pop()
  }
  const output = lines.join('\n')
  return truncated ? `${output}…` : output
}
</script>

<template>
  <aside class="calendar-sidebar">
    <div class="calendar-sidebar-heading">
      <h2 class="text-h6">{{ title }}</h2>
      <span class="text-caption text-medium-emphasis">{{ date }}</span>
    </div>
    <div v-if="visibleItems.length > 0" class="calendar-sidebar-list">
      <v-tooltip
        v-for="item in visibleItems"
        :key="item.key"
        :close-delay="100"
        content-class="calendar-sidebar-tooltip"
        :disabled="smAndDown || itemTooltip(item) === ''"
        location="top"
        :max-width="320"
        :open-delay="300"
        :text="itemTooltip(item)"
      >
        <template #activator="{ props: tooltipProps }">
          <button
            v-bind="tooltipProps"
            class="calendar-sidebar-item"
            :class="`calendar-sidebar-item-${item.kind}`"
            :data-test="`calendar-sidebar-${item.key}`"
            type="button"
            @click="emit('open', item)"
          >
            <calendar-item-block
              :description="itemDescription(item)"
              :item="item"
              show-meta
              :time-text="itemTime(item)"
            />
          </button>
        </template>
      </v-tooltip>
    </div>
    <p v-else class="calendar-sidebar-empty text-body-2 text-medium-emphasis">
      {{ t('calendar.sidebar.empty') }}
    </p>

    <template v-if="showLegend">
      <v-divider class="my-5" />
      <h3 class="text-subtitle-2 mb-3">{{ t('calendar.legend.title') }}</h3>
      <ul class="calendar-legend">
        <li>
          <v-icon
            aria-hidden="true"
            color="secondary"
            icon="mdi-calendar-blank-outline"
            size="18"
          />{{ t('calendar.legend.event') }}
        </li>
        <li>
          <v-icon
            aria-hidden="true"
            color="primary"
            icon="mdi-checkbox-marked-outline"
            size="18"
          />{{ t('calendar.legend.todo') }}
        </li>
        <li>
          <v-icon aria-hidden="true" color="error" icon="mdi-alert-circle-outline" size="18" />{{
            t('calendar.legend.overdue')
          }}
        </li>
        <li>
          <v-icon aria-hidden="true" color="success" icon="mdi-check-circle-outline" size="18" />{{
            t('calendar.legend.completed')
          }}
        </li>
      </ul>
      <div class="calendar-sidebar-note">
        <h3 class="text-subtitle-2">{{ t('calendar.timePolicy.title') }}</h3>
        <p>{{ t('calendar.timePolicy.description') }}</p>
      </div>
      <div class="calendar-sidebar-edit-hint">
        <strong>{{ t('calendar.editHint.title') }}</strong>
        <span>{{ t('calendar.editHint.month') }}</span>
        <span>{{ t('calendar.editHint.drag') }}</span>
        <span>{{ t('calendar.editHint.todo') }}</span>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.calendar-sidebar {
  min-width: 0;
  padding: 20px;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-outline);
  border-radius: var(--v-style-radius-lg);
}

.calendar-sidebar-heading {
  display: flex;
  gap: 12px;
  align-items: baseline;
  justify-content: space-between;
  margin-block-end: 16px;
}

.calendar-sidebar-heading h2 {
  font-weight: 700;
}

.calendar-sidebar-list {
  display: grid;
  gap: 12px;
}

.calendar-sidebar-item {
  width: 100%;
  padding: 0;
  overflow: hidden;
  color: inherit;
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-md);
}

.calendar-sidebar-item:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.calendar-sidebar-empty {
  margin: 0;
}

.calendar-legend {
  display: grid;
  gap: 10px;
  padding: 0;
  margin: 0;
  list-style: none;
}

.calendar-legend li {
  display: flex;
  gap: 10px;
  align-items: center;
  font-size: 0.875rem;
}

.calendar-sidebar-note {
  padding: 14px;
  margin-block-start: 20px;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-md);
}

.calendar-sidebar-note p {
  margin: 8px 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 0.75rem;
  line-height: 1.7;
}

.calendar-sidebar-edit-hint {
  display: grid;
  gap: 8px;
  padding: 14px;
  margin-block-start: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 0.75rem;
  text-align: center;
  border: var(--v-style-border-dashed);
  border-radius: var(--v-style-radius-md);
}

.calendar-sidebar-edit-hint strong {
  color: rgb(var(--v-theme-secondary));
  font-size: 0.875rem;
}
</style>
