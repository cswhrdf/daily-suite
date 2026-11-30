<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import GlobalQuickAdd from '@/components/global/GlobalQuickAdd.vue'
import type { QuickAddType } from '@/types/globalActions'

const props = defineProps<{
  date: string
  eventCount: number
  todoCount: number
}>()

const emit = defineEmits<{
  quickAdd: [type: QuickAddType]
  search: []
}>()

const { locale, t } = useI18n()
const { smAndDown } = useDisplay()
const formattedDate = computed(() =>
  new Intl.DateTimeFormat(locale.value, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(new Date(`${props.date}T00:00:00`)),
)
const greeting = computed(() => {
  const hour = new Date().getHours()
  if (hour < 11) {
    return t('home.greeting.morning')
  }
  if (hour < 18) {
    return t('home.greeting.afternoon')
  }
  return t('home.greeting.evening')
})
</script>

<template>
  <header class="dashboard-header">
    <div class="dashboard-header-copy">
      <p class="dashboard-header-eyebrow">DAILY-SUITE · HOME</p>
      <h1 class="text-h4">{{ greeting }}</h1>
      <p class="dashboard-header-summary text-body-2">
        {{ formattedDate }} ·
        {{ t('home.header.summary', { todos: todoCount, events: eventCount }) }}
      </p>
    </div>
    <div class="dashboard-header-actions">
      <v-btn
        :aria-label="t('home.header.search')"
        class="dashboard-header-search"
        :icon="smAndDown"
        rounded="lg"
        variant="outlined"
        @click="emit('search')"
      >
        <v-icon aria-hidden="true" color="secondary" icon="mdi-magnify" start />
        <span v-if="!smAndDown">{{ t('home.header.search') }}</span>
      </v-btn>
      <global-quick-add @select="emit('quickAdd', $event)">
        <template #activator="{ props: activatorProps }">
          <v-btn
            v-bind="activatorProps"
            :aria-label="t('home.header.quickAdd')"
            color="primary"
            :icon="smAndDown"
            prepend-icon="mdi-plus"
            rounded="lg"
          >
            <span v-if="!smAndDown">{{ t('home.header.quickAdd') }}</span>
          </v-btn>
        </template>
      </global-quick-add>
    </div>
  </header>
</template>

<style scoped>
.dashboard-header {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  align-items: center;
  justify-content: space-between;
  padding-block-end: 24px;
  border-block-end: 1px solid rgb(var(--v-theme-outline));
}

.dashboard-header-copy h1 {
  font-weight: 750;
}

.dashboard-header-eyebrow {
  margin-block-end: 6px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  letter-spacing: 2px;
}

.dashboard-header-summary {
  margin: 8px 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.dashboard-header-actions {
  display: flex;
  flex: 1 1 360px;
  gap: 12px;
  justify-content: flex-end;
}

.dashboard-header-search {
  flex: 1 1 280px;
  justify-content: flex-start;
  max-width: 380px;
  color: rgb(var(--v-theme-on-surface-variant));
  background: rgb(var(--v-theme-surface));
}
</style>
