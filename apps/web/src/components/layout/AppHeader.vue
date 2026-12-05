<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import GlobalQuickAdd from '@/components/global/GlobalQuickAdd.vue'
import GlobalSearchDialog from '@/components/global/GlobalSearchDialog.vue'
import { useUiStore } from '@/stores/ui'
import { quickAddLocation, type QuickAddType } from '@/types/globalActions'
import { localDayKey } from '@/utils/calendar'

const route = useRoute()
const router = useRouter()
const uiStore = useUiStore()
const { mdAndUp } = useDisplay()
const { t } = useI18n()
const searchOpen = ref(false)

const title = computed(() => {
  const titleKey = route.meta.title
  return typeof titleKey === 'string' ? t(titleKey) : t('app.title')
})

function openQuickAdd(type: QuickAddType): void {
  if (type === 'sticky-note') {
    uiStore.openStickyNotes({ focusQuickAdd: true })
    return
  }
  void router.push(quickAddLocation(type, localDayKey(new Date())))
}
</script>

<template>
  <v-app-bar color="surface" density="compact" flat>
    <v-app-bar-title>{{ title }}</v-app-bar-title>
    <v-spacer />
    <v-btn
      :aria-label="t('nav.stickyNotes')"
      data-test="app-header-sticky-notes"
      icon="mdi-note-text-outline"
      variant="text"
      @click="uiStore.openStickyNotes()"
    />
    <v-btn
      :aria-label="t('globalSearch.open')"
      :icon="mdAndUp ? undefined : 'mdi-magnify'"
      :prepend-icon="mdAndUp ? 'mdi-magnify' : undefined"
      variant="text"
      @click="searchOpen = true"
    >
      <span v-if="mdAndUp">{{ t('globalSearch.open') }}</span>
    </v-btn>
    <v-btn
      :aria-label="t('nav.pluginSettings')"
      data-test="app-header-plugin-settings"
      icon="mdi-tune-variant"
      :to="{ name: 'plugin-settings' }"
      variant="text"
    />
    <global-quick-add v-if="mdAndUp" @select="openQuickAdd" />
    <global-search-dialog v-model="searchOpen" />
  </v-app-bar>
</template>
