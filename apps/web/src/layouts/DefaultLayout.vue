<script setup lang="ts">
import { useDisplay } from 'vuetify'
import { useRoute, useRouter } from 'vue-router'

import GlobalQuickAdd from '@/components/global/GlobalQuickAdd.vue'
import GlobalStickyNoteDrawer from '@/components/global/GlobalStickyNoteDrawer.vue'
import GlobalTagDrawer from '@/components/global/GlobalTagDrawer.vue'
import AppBottomNavigation from '@/components/layout/AppBottomNavigation.vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import AppNavigationDrawer from '@/components/layout/AppNavigationDrawer.vue'
import GlobalSnackbar from '@/components/shared/GlobalSnackbar.vue'
import { collectNavItems, type NavItem } from '@/router/nav'
import { useUiStore } from '@/stores/ui'
import { quickAddLocation, type QuickAddType } from '@/types/globalActions'
import { localDayKey } from '@/utils/calendar'

const route = useRoute()
const router = useRouter()
const uiStore = useUiStore()
const { smAndDown } = useDisplay()
// 导航清单完全来自路由 meta；便签改为顶栏全局抽屉入口，不再占导航位。
const navItems: NavItem[] = collectNavItems(router.options.routes)

function openQuickAdd(type: QuickAddType): void {
  if (type === 'sticky-note') {
    uiStore.openStickyNotes({ focusQuickAdd: true })
    return
  }
  void router.push(quickAddLocation(type, localDayKey(new Date())))
}

function handleNavigationAction(action: string): void {
  if (action === 'sticky-notes') {
    uiStore.openStickyNotes()
  }
}
</script>

<template>
  <app-header />
  <app-navigation-drawer :items="navItems" @action="handleNavigationAction" />

  <v-main>
    <div
      class="app-content pa-4 pa-sm-5 pa-md-6"
      :class="{ 'app-content-wide': route.meta.wideContent === true }"
    >
      <router-view />
    </div>
  </v-main>

  <app-bottom-navigation :items="navItems" @action="handleNavigationAction" />
  <global-quick-add v-if="smAndDown" @select="openQuickAdd" />
  <global-sticky-note-drawer />
  <global-tag-drawer />
  <global-snackbar />
</template>

<style scoped>
.app-content {
  width: 100%;
  max-width: 1600px;
  margin-inline: auto;
}

/* 笔记页等宽屏路由允许内容区突破全局封顶，超宽屏再由 2400px 软顶兜住。 */
.app-content-wide {
  max-width: 2400px;
}
</style>
