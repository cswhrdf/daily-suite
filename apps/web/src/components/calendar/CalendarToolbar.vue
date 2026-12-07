<script setup lang="ts">
import { computed } from 'vue'

import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import type { Tag } from '@/api/tags'
import TagFilterMenu from '@/components/tags/TagFilterMenu.vue'
import type { CalendarView } from '@/types/calendar'
import { CALENDAR_VIEWS } from '@/utils/calendar'

withDefaults(
  defineProps<{
    title: string
    view: CalendarView
    selectedTag: number | null
    tags: readonly Tag[]
    tagsLoading?: boolean
  }>(),
  { tagsLoading: false },
)

const emit = defineEmits<{
  create: []
  next: []
  previous: []
  today: []
  'update:selectedTag': [value: number | null]
  'update:view': [value: CalendarView]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
// 视图标签用「字面量 record」而不是 `calendar.view.${mode}`：i18n Ally 只能识别
// 字面量实参；record 每次求值时会把 3 个 key 都写成字面量，切换语言时也随之更新。
const viewLabels = computed<Record<CalendarView, string>>(() => ({
  month: t('calendar.view.month'),
  week: t('calendar.view.week'),
  day: t('calendar.view.day'),
}))
</script>

<template>
  <section
    :aria-label="t('calendar.toolbar.label')"
    class="calendar-toolbar"
    :class="{ 'calendar-toolbar-mobile': smAndDown }"
  >
    <div class="calendar-toolbar-heading">
      <h2 class="calendar-toolbar-title">{{ title }}</h2>
      <div class="calendar-toolbar-navigation" role="group">
        <v-btn
          :aria-label="t('calendar.toolbar.previous')"
          density="comfortable"
          icon="mdi-chevron-left"
          variant="outlined"
          @click="emit('previous')"
        />
        <v-btn
          class="calendar-toolbar-today"
          color="primary"
          data-test="calendar-today"
          variant="outlined"
          @click="emit('today')"
        >
          {{ t('calendar.toolbar.today') }}
        </v-btn>
        <v-btn
          :aria-label="t('calendar.toolbar.next')"
          density="comfortable"
          icon="mdi-chevron-right"
          variant="outlined"
          @click="emit('next')"
        />
      </div>
    </div>
    <div class="calendar-toolbar-actions">
      <div
        :aria-label="t('calendar.toolbar.viewMode')"
        class="calendar-toolbar-view-mode"
        role="group"
      >
        <v-btn
          v-for="mode in CALENDAR_VIEWS"
          :key="mode"
          :aria-label="viewLabels[mode]"
          :aria-pressed="view === mode"
          :color="view === mode ? 'primary' : undefined"
          :data-test="`calendar-view-${mode}`"
          :icon="smAndDown"
          :size="smAndDown ? 'small' : 'default'"
          :variant="view === mode ? 'flat' : 'text'"
          @click="emit('update:view', mode)"
        >
          <v-icon
            :icon="
              mode === 'month'
                ? 'mdi-calendar-month-outline'
                : mode === 'week'
                  ? 'mdi-calendar-week-outline'
                  : 'mdi-calendar-today-outline'
            "
          />
          <span v-if="!smAndDown" class="ms-2">{{ viewLabels[mode] }}</span>
        </v-btn>
      </div>
      <tag-filter-menu
        :disabled="tagsLoading"
        :loading="tagsLoading"
        :model-value="selectedTag"
        :tags="tags"
        @update:model-value="emit('update:selectedTag', $event)"
      />
      <v-btn
        color="primary"
        data-test="calendar-create"
        prepend-icon="mdi-plus"
        @click="emit('create')"
      >
        {{ t('calendar.page.new') }}
      </v-btn>
    </div>
  </section>
</template>

<style scoped>
.calendar-toolbar,
.calendar-toolbar-heading,
.calendar-toolbar-navigation,
.calendar-toolbar-actions,
.calendar-toolbar-view-mode {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.calendar-toolbar {
  justify-content: space-between;
  padding-block-end: 8px;
}

.calendar-toolbar-heading {
  flex: 1 1 480px;
  justify-content: space-between;
}

.calendar-toolbar-title {
  margin: 0;
  font-size: clamp(1.45rem, 2.5vw, 2rem);
  font-weight: 750;
  line-height: 1.3;
}

.calendar-toolbar-navigation {
  flex-wrap: nowrap;
}

.calendar-toolbar-today {
  min-width: 76px;
}

.calendar-toolbar-actions {
  justify-content: flex-end;
}

.calendar-toolbar-view-mode {
  flex-wrap: nowrap;
  gap: 2px;
  padding: 4px;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-lg);
}

.calendar-toolbar-mobile .calendar-toolbar-heading {
  flex-basis: 100%;
}

.calendar-toolbar-mobile .calendar-toolbar-actions {
  width: 100%;
  justify-content: space-between;
}
</style>
