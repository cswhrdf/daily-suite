<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import { ELEVATION } from '@/theme/styles'
import type { QuickAddType } from '@/types/globalActions'

const emit = defineEmits<{
  select: [type: QuickAddType]
}>()

const { smAndDown } = useDisplay()
const { t } = useI18n()
const items = computed(() => [
  { type: 'sticky-note' as const, icon: 'mdi-note-plus-outline', title: t('quickAdd.note') },
  {
    type: 'todo' as const,
    icon: 'mdi-checkbox-marked-circle-plus-outline',
    title: t('quickAdd.todo'),
  },
  { type: 'event' as const, icon: 'mdi-calendar-plus-outline', title: t('quickAdd.event') },
])

function select(type: QuickAddType): void {
  emit('select', type)
}
</script>

<template>
  <v-menu location="bottom end">
    <template #activator="{ props }">
      <slot name="activator" :props="props">
        <v-btn
          v-if="smAndDown"
          v-bind="props"
          :aria-label="t('quickAdd.action')"
          class="global-quick-add-fab"
          color="primary"
          data-test="global-quick-add-fab"
          :elevation="ELEVATION.overlay"
          icon="mdi-plus"
          size="large"
        />
        <v-btn
          v-else
          v-bind="props"
          color="primary"
          data-test="global-quick-add"
          prepend-icon="mdi-plus"
          rounded="lg"
        >
          {{ t('quickAdd.action') }}
        </v-btn>
      </slot>
    </template>
    <v-card min-width="220" rounded="lg">
      <v-list :aria-label="t('quickAdd.action')" density="comfortable">
        <v-list-item
          v-for="item in items"
          :key="item.type"
          :data-test="`quick-add-${item.type}`"
          :prepend-icon="item.icon"
          :title="item.title"
          @click="select(item.type)"
        />
      </v-list>
    </v-card>
  </v-menu>
</template>

<style scoped>
.global-quick-add-fab {
  position: fixed;
  z-index: 1005;
  inset-inline-end: 20px;
  inset-block-end: 88px;
}
</style>
