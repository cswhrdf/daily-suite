<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { NavItem } from '@/router/nav'

const props = defineProps<{
  items: NavItem[]
}>()

const emit = defineEmits<{
  action: [action: string]
}>()

const route = useRoute()
const { smAndDown } = useDisplay()
const { t } = useI18n()

const selectedPath = computed(() => {
  return props.items.some((item) => item.to === route.path) ? route.path : ''
})
</script>

<template>
  <v-bottom-navigation
    v-if="smAndDown"
    :aria-label="t('nav.label')"
    color="primary"
    grow
    :model-value="selectedPath"
  >
    <template v-for="item in items" :key="item.to ?? item.action">
      <v-btn
        v-if="item.action !== undefined"
        :aria-label="t(item.title)"
        :data-test="`bottom-nav-action-${item.action}`"
        :value="item.action"
        variant="text"
        @click="emit('action', item.action)"
      >
        <span class="text-caption">{{ t(item.title) }}</span>
      </v-btn>
      <v-btn
        v-else
        :aria-label="t(item.title)"
        v-bind="item.to ? { to: item.to } : {}"
        :value="item.to"
        variant="text"
      >
        <span class="text-caption">{{ t(item.title) }}</span>
      </v-btn>
    </template>
  </v-bottom-navigation>
</template>
