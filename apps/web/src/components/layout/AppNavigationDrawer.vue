<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { NavItem } from '@/router/nav'

defineProps<{
  items: NavItem[]
}>()

const emit = defineEmits<{
  action: [action: string]
}>()

const { mdAndUp } = useDisplay()
const { t } = useI18n()
const route = useRoute()

/** 路由项指向当前路径时视为激活，竖栏据此叠加激活底色。 */
function isActive(item: NavItem): boolean {
  return item.to !== undefined && item.to === route.path
}
</script>

<template>
  <v-navigation-drawer
    v-if="mdAndUp"
    :aria-label="t('nav.label')"
    color="background"
    permanent
    width="64"
  >
    <!--
      v-list 默认 role="list"，而带 to 的条目会被渲染为 role="link"，
      与 role="list" 的子节点要求冲突；改用 group 让链接语义保持原样。
    -->
    <v-list class="nav-rail" role="group">
      <template v-for="item in items" :key="item.to ?? item.action">
        <v-btn
          v-if="item.action !== undefined"
          active-color="primary"
          :aria-label="t(item.title)"
          class="nav-item"
          color="on-surface-variant"
          :data-test="`nav-action-${item.action}`"
          stacked
          :title="t(item.title)"
          variant="text"
          @click="emit('action', item.action)"
        >
          <v-icon aria-hidden="true" :icon="item.icon" />
          <span class="nav-item-label">{{ t(item.title) }}</span>
        </v-btn>
        <v-btn
          v-else
          active-color="primary"
          :aria-label="t(item.title)"
          class="nav-item"
          :class="{ 'nav-item-active': isActive(item) }"
          color="on-surface-variant"
          stacked
          :title="t(item.title)"
          :to="item.to"
          variant="text"
        >
          <v-icon aria-hidden="true" :icon="item.icon" />
          <span class="nav-item-label">{{ t(item.title) }}</span>
        </v-btn>
      </template>
    </v-list>
  </v-navigation-drawer>
</template>

<style scoped lang="scss">
.nav-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--v-style-spacing-1);
}

.nav-item {
  // 竖栏只用 token 底色表达状态，先关掉 Vuetify 自带的 currentColor 叠加，避免双重着色。
  --v-activated-opacity: 0;
  --v-hover-opacity: 0;

  flex-direction: column;
  gap: 2px;
  width: 100%;

  // stacked 会带来 72px 的固定高与最小宽，竖栏只有 64 宽，这里改回内容自适应。
  height: auto;
  min-width: 0;
  min-height: 52px;
  padding: 6px 2px;
  border-radius: var(--v-style-radius-lg);

  &:hover {
    background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 5%, transparent);
  }
}

.nav-item.nav-item-active {
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 14%, transparent);
}

.nav-item-label {
  margin-block-start: var(--v-style-spacing-1);
  font-size: 11px;
  line-height: 1.2;
  white-space: nowrap;
}
</style>
