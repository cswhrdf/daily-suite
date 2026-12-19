<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useDisplay } from 'vuetify'

import GlobalSearchDialog from '@/components/global/GlobalSearchDialog.vue'
import { useShortcut } from '@/composables/useShortcut'
import { useUiStore } from '@/stores/ui'
import { ariaKeyshortcuts, modifierLabel, SHORTCUTS, shouldIgnoreShortcut } from '@/utils/shortcuts'

const route = useRoute()
const uiStore = useUiStore()
const { mdAndUp } = useDisplay()
const { t } = useI18n()
const searchOpen = ref(false)
// 路由 meta 的标题是 i18n key；只有显式声明为字符串时才展示当前页面名。
const pageTitle = computed(() => {
  const title = route.meta.title
  return typeof title === 'string' ? t(title) : ''
})

useShortcut([SHORTCUTS.globalSearch], (event) => {
  if (shouldIgnoreShortcut(event) || searchOpen.value) {
    return
  }
  if (route.name === 'notes' && document.querySelector('[data-test="notes-search"]') !== null) {
    uiStore.requestNotesSearchFocus()
    return
  }
  searchOpen.value = true
})
</script>

<template>
  <v-app-bar color="background" density="compact" flat>
    <div class="app-header-brand">
      <span aria-hidden="true" class="app-header-logo">D</span>
      <span class="app-header-title">{{ t('app.title') }}</span>
      <v-divider class="app-header-divider" vertical />
      <span v-if="pageTitle !== ''" class="app-header-page">{{ pageTitle }}</span>
    </div>
    <v-spacer />
    <v-btn
      :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.globalSearch)"
      :aria-label="t('globalSearch.open')"
      :icon="mdAndUp ? undefined : 'mdi-magnify'"
      :prepend-icon="mdAndUp ? 'mdi-magnify' : undefined"
      variant="text"
      @click="searchOpen = true"
    >
      <span v-if="mdAndUp">{{ t('globalSearch.open') }}</span>
      <span v-if="mdAndUp" aria-hidden="true" class="app-header-search-shortcut">
        {{ t('globalSearch.shortcut', { mod: modifierLabel() }) }}
      </span>
    </v-btn>
    <v-btn
      :aria-label="t('nav.stickyNotes')"
      :color="uiStore.stickyNoteDrawerOpen ? 'primary' : 'on-surface-variant'"
      data-test="app-header-sticky-notes"
      icon="mdi-note-text-outline"
      :variant="uiStore.stickyNoteDrawerOpen ? 'tonal' : 'text'"
      @click="uiStore.openStickyNotes()"
    />
    <v-btn
      :aria-label="t('nav.tags')"
      :color="uiStore.tagDrawerOpen ? 'primary' : 'on-surface-variant'"
      data-test="app-header-tags"
      icon="mdi-tag-multiple-outline"
      :variant="uiStore.tagDrawerOpen ? 'tonal' : 'text'"
      @click="uiStore.openTags()"
    />
    <v-btn
      :aria-label="t('nav.pluginSettings')"
      data-test="app-header-plugin-settings"
      icon="mdi-tune-variant"
      :to="{ name: 'plugin-settings' }"
      variant="text"
    />
    <!-- 纯占位头像：不承载交互与菜单，对读屏隐藏，后续接入账号体系再替换。 -->
    <v-avatar aria-hidden="true" class="app-header-avatar" size="30">Y</v-avatar>
    <global-search-dialog v-model="searchOpen" />
  </v-app-bar>
</template>

<style scoped>
.app-header-brand {
  display: flex;
  gap: 10px;
  align-items: center;
  min-width: 0;
  padding-inline-start: 16px;
}

.app-header-logo {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: rgb(var(--v-theme-on-primary));
  font-size: 14px;
  font-weight: 700;
  background: rgb(var(--v-theme-primary));
  border-radius: var(--v-style-radius-md);
}

.app-header-title {
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-header-divider {
  height: 14px;
  margin: 0;
  opacity: 0.24;
}

.app-header-page {
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface-variant));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-header-search-shortcut {
  flex-shrink: 0;
  padding: 0 var(--v-style-spacing-1);
  margin-inline-start: var(--v-style-spacing-1);
  font-family: monospace;
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  color: rgb(var(--v-theme-on-surface-variant));
  background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 8%, transparent);
  border-radius: var(--v-style-radius-full);
}

.app-header-avatar {
  flex-shrink: 0;
  margin-inline: var(--v-style-spacing-2) var(--v-style-spacing-4);
  color: rgb(var(--v-theme-on-surface));
  font-size: 12px;
  font-weight: 600;
  background: rgb(var(--v-theme-surface-variant));
}
</style>
