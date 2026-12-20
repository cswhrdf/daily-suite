<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useDisplay } from 'vuetify'

import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import ShortcutKeys from '@/components/shared/ShortcutKeys.vue'
import { useUiStore } from '@/stores/ui'
import { isMacPlatform } from '@/utils/platform'
import {
  orderedShortcutGroups,
  shortcutCatalogEntries,
  type ShortcutCatalogId,
  type ShortcutGroupId,
  type ShortcutSpec,
} from '@/utils/shortcuts'

defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [open: boolean]
}>()

interface ShortcutRow {
  id: ShortcutCatalogId
  label: string
  scope: string | null
  specs: readonly ShortcutSpec[]
}

interface ShortcutGroup {
  id: ShortcutGroupId
  title: string
  rows: ShortcutRow[]
}

const { t } = useI18n()
const { smAndDown } = useDisplay()
const route = useRoute()
const uiStore = useUiStore()
const catalogEntries = shortcutCatalogEntries()
// 路由 meta 的标题是 i18n key；只有显式声明为字符串时才展示当前页面名。
const pageTitle = computed(() => {
  const title = route.meta.title
  return typeof title === 'string' ? t(title) : ''
})
const subtitle = computed(() => t('shortcuts.subtitle', { page: pageTitle.value }))
const platformLabel = computed(() =>
  isMacPlatform() ? t('shortcuts.platform.mac') : t('shortcuts.platform.other'),
)
const registeredKeys = computed(
  () => new Set(uiStore.registeredShortcuts.map((item) => `${item.scope}:${item.id}`)),
)

function groupTitle(group: ShortcutGroupId): string {
  if (group !== 'page') {
    return t(`shortcuts.groups.${group}`)
  }
  return pageTitle.value === ''
    ? t('shortcuts.groups.page')
    : `${t('shortcuts.groups.page')} · ${pageTitle.value}`
}

function rowsForGroup(group: ShortcutGroupId): ShortcutRow[] {
  return catalogEntries
    .filter(([id, entry]) => {
      if (entry.group !== group) {
        return false
      }
      return group === 'common' || registeredKeys.value.has(`${group}:${id}`)
    })
    .map(([id, entry]) => ({
      id,
      label: t(entry.labelKey),
      scope: entry.scopeKey === undefined ? null : t(entry.scopeKey),
      specs: entry.specs,
    }))
}

// 面板完全由挂载期登记的快捷键驱动；页面分组即使为空也保留，以显示空状态。
const groups = computed<ShortcutGroup[]>(() =>
  orderedShortcutGroups()
    .map((group) => ({
      id: group,
      title: groupTitle(group),
      rows: rowsForGroup(group),
    }))
    .filter((group) => group.id === 'page' || group.rows.length > 0),
)

function close(): void {
  emit('update:modelValue', false)
}
</script>

<template>
  <v-dialog
    :fullscreen="smAndDown"
    max-width="720"
    :model-value="modelValue"
    :rounded="smAndDown ? '0' : 'lg'"
    scrollable
    @update:model-value="emit('update:modelValue', $event)"
  >
    <v-card
      class="global-shortcuts-dialog"
      :class="{ 'global-shortcuts-dialog-mobile': smAndDown }"
      data-test="global-shortcuts-dialog"
      :rounded="smAndDown ? '0' : 'lg'"
    >
      <header
        class="global-shortcuts-header"
        :class="{ 'global-shortcuts-header-mobile': smAndDown }"
      >
        <div class="global-shortcuts-heading">
          <h2 class="global-shortcuts-title">{{ t('shortcuts.title') }}</h2>
          <p class="global-shortcuts-subtitle" data-test="shortcuts-subtitle">{{ subtitle }}</p>
        </div>
        <span class="global-shortcuts-platform" data-test="shortcuts-platform">
          {{ platformLabel }}
        </span>
        <v-btn
          :aria-label="t('shortcuts.close')"
          data-test="shortcuts-close"
          icon="mdi-close"
          variant="text"
          @click="close"
        />
      </header>
      <v-divider />
      <v-card-text
        class="global-shortcuts-body"
        :class="{ 'global-shortcuts-body-mobile': smAndDown }"
      >
        <section
          v-for="group in groups"
          :key="group.id"
          class="global-shortcuts-group"
          :data-test="`shortcuts-group-${group.id}`"
        >
          <h3 class="global-shortcuts-group-title">{{ group.title }}</h3>
          <app-empty-state
            v-if="group.id === 'page' && group.rows.length === 0"
            class="global-shortcuts-empty"
            :description="t('shortcuts.empty.pageDescription')"
            icon="mdi-keyboard-off-outline"
            :title="t('shortcuts.empty.pageTitle')"
          />
          <div
            v-else
            class="global-shortcuts-rows"
            :class="{ 'global-shortcuts-rows-two-column': !smAndDown }"
            role="list"
          >
            <div
              v-for="row in group.rows"
              :key="row.id"
              class="global-shortcuts-row"
              :data-test="`shortcut-row-${row.id}`"
              role="listitem"
            >
              <span class="global-shortcuts-row-label">
                <span class="global-shortcuts-row-action">{{ row.label }}</span>
                <span v-if="row.scope !== null" class="global-shortcuts-row-scope">
                  · {{ row.scope }}
                </span>
              </span>
              <shortcut-keys :specs="row.specs" />
            </div>
          </div>
        </section>
      </v-card-text>
      <v-divider />
      <footer class="global-shortcuts-footer">
        <span v-if="!smAndDown" class="global-shortcuts-hint">{{ t('shortcuts.hintClose') }}</span>
        <v-spacer />
        <v-btn data-test="shortcuts-footer-close" variant="text" @click="close">
          {{ t('shortcuts.closeAction') }}
        </v-btn>
      </footer>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.global-shortcuts-dialog {
  display: flex;
  flex-direction: column;
  background: rgb(var(--v-theme-surface));
}

.global-shortcuts-dialog-mobile {
  height: 100%;
}

.global-shortcuts-header {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-3);
  align-items: center;
  padding: var(--v-style-spacing-4) var(--v-style-spacing-3) var(--v-style-spacing-4)
    var(--v-style-spacing-6);
}

.global-shortcuts-header-mobile {
  padding: var(--v-style-spacing-3) var(--v-style-spacing-2) var(--v-style-spacing-3)
    var(--v-style-spacing-4);
}

.global-shortcuts-heading {
  flex: 1;
  min-width: 0;
}

.global-shortcuts-title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
}

.global-shortcuts-subtitle {
  margin: var(--v-style-spacing-1) 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.global-shortcuts-platform {
  flex-shrink: 0;
  padding: 0 var(--v-style-spacing-2);
  font-size: 12px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
  background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 8%, transparent);
  border-radius: var(--v-style-radius-full);
}

.global-shortcuts-body {
  max-height: min(70vh, 560px);
  padding: var(--v-style-spacing-4) var(--v-style-spacing-6) var(--v-style-spacing-2);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.global-shortcuts-body-mobile {
  flex: 1;
  max-height: none;
  padding: var(--v-style-spacing-4) var(--v-style-spacing-4) var(--v-style-spacing-2);
}

.global-shortcuts-group {
  margin-bottom: var(--v-style-spacing-5);
}

.global-shortcuts-group-title {
  position: sticky;
  top: calc(var(--v-style-spacing-4) * -1);
  z-index: 1;
  padding-block: var(--v-style-spacing-1);
  margin: 0 0 var(--v-style-spacing-2);
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  background: rgb(var(--v-theme-surface));
}

.global-shortcuts-rows {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--v-style-spacing-1) var(--v-style-spacing-6);
}

.global-shortcuts-rows-two-column {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.global-shortcuts-row {
  display: flex;
  gap: var(--v-style-spacing-3);
  align-items: center;
  justify-content: space-between;
  min-height: 36px;
  padding: var(--v-style-spacing-1) var(--v-style-spacing-2);
  border-radius: var(--v-style-radius-md);
}

.global-shortcuts-row-label {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-1);
  align-items: baseline;
  min-width: 0;
  font-size: 14px;
  line-height: 1.4;
  color: rgb(var(--v-theme-on-surface));
}

.global-shortcuts-row-scope {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.global-shortcuts-empty {
  padding: var(--v-style-spacing-5);
  background: rgb(var(--v-theme-surface-variant));
}

.global-shortcuts-footer {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-3);
  align-items: center;
  padding: var(--v-style-spacing-3) var(--v-style-spacing-6);
}

.global-shortcuts-hint {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}
</style>
