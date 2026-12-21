<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TocHeading } from '@/utils/noteToc'

const props = withDefaults(
  defineProps<{
    headings: readonly TocHeading[]
    activeKey?: string | null
    dialog?: boolean
  }>(),
  { activeKey: null, dialog: false },
)

const emit = defineEmits<{
  select: [heading: TocHeading]
  close: []
}>()

const { t } = useI18n()
const filterText = ref('')
const filterField = ref<{ focus: () => void } | null>(null)

const normalizedQuery = computed(() => filterText.value.trim().toLocaleLowerCase())
const minLevel = computed(() => Math.min(...props.headings.map((heading) => heading.level)))
const filteredHeadings = computed(() => {
  const query = normalizedQuery.value
  if (query === '') {
    return props.headings
  }
  return props.headings.filter((heading) => heading.text.toLocaleLowerCase().includes(query))
})

function indentFor(level: number): string {
  return `${String((level - minLevel.value) * 12 + 12)}px`
}

function focusFilter(): void {
  filterField.value?.focus()
}

/** 桌面浮层非模态但可退出：点击面板与目录按钮之外即关闭。 */
function handlePointerDown(event: PointerEvent): void {
  const target = event.target
  const inside =
    target instanceof Element &&
    target.closest('[data-test="note-toc-panel"], [data-test="note-toc-toggle"]') !== null
  if (inside) {
    return
  }
  emit('close')
}

onMounted(() => {
  if (!props.dialog) {
    document.addEventListener('pointerdown', handlePointerDown)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handlePointerDown)
})

defineExpose({ focusFilter })
</script>

<template>
  <nav
    id="notes-toc-panel"
    :aria-label="t('notes.editor.toc.title')"
    :class="['notes-editor-toc', { 'notes-editor-toc-dialog': dialog }]"
    data-test="note-toc-panel"
  >
    <div class="notes-editor-toc-header">
      <span class="notes-editor-toc-title">{{ t('notes.editor.toc.title') }}</span>
      <v-btn
        :aria-label="t('notes.editor.toc.close')"
        data-test="note-toc-close"
        icon="mdi-close"
        size="x-small"
        variant="text"
        @click="emit('close')"
        @keydown.esc.stop="emit('close')"
      />
    </div>
    <div class="notes-editor-toc-filter">
      <v-text-field
        id="notes-toc-filter"
        ref="filterField"
        v-model="filterText"
        clearable
        density="compact"
        hide-details
        :placeholder="t('notes.editor.toc.filterPlaceholder')"
        variant="outlined"
        @keydown.esc.stop="emit('close')"
      />
    </div>
    <div v-if="headings.length === 0" class="notes-editor-toc-empty" data-test="note-toc-empty">
      <v-icon icon="mdi-format-header-pound" size="24" />
      <span class="notes-editor-toc-empty-title">{{ t('notes.editor.toc.emptyTitle') }}</span>
      <span class="notes-editor-toc-empty-hint">{{ t('notes.editor.toc.emptyHint') }}</span>
    </div>
    <div
      v-else-if="filteredHeadings.length === 0"
      class="notes-editor-toc-empty"
      data-test="note-toc-no-match"
    >
      <span>{{ t('notes.editor.toc.noMatch') }}</span>
    </div>
    <div v-else class="notes-editor-toc-list">
      <button
        v-for="heading in filteredHeadings"
        :key="heading.key"
        :aria-current="activeKey === heading.key ? 'true' : undefined"
        :class="`notes-editor-toc-item notes-editor-toc-item-level-${String(heading.level)}`"
        data-test="note-toc-item"
        :style="{ paddingInlineStart: indentFor(heading.level) }"
        type="button"
        @click="emit('select', heading)"
        @keydown.esc.stop="emit('close')"
      >
        <span class="notes-editor-toc-item-text">{{ heading.text }}</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.notes-editor-toc {
  position: absolute;
  inset-block-start: var(--v-style-spacing-2);
  inset-inline-end: var(--v-style-spacing-2);
  z-index: 6;
  display: flex;
  flex-direction: column;
  width: clamp(240px, 22vw, 320px);
  max-height: calc(100% - 16px);
  overflow: hidden;
  background: rgb(var(--v-theme-surface) / 82%);
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);
  box-shadow: var(--v-style-shadow-overlay);
  backdrop-filter: blur(8px) saturate(140%);
}

[class*='v-theme--dark'] .notes-editor-toc {
  background: rgb(var(--v-theme-surface) / 86%);
  backdrop-filter: blur(10px) saturate(140%);
}

@supports not (backdrop-filter: blur(1px)) {
  .notes-editor-toc {
    background: rgb(var(--v-theme-surface) / 96%);
  }
}

.notes-editor-toc-header {
  display: flex;
  flex: 0 0 auto;
  gap: var(--v-style-spacing-2);
  align-items: center;
  justify-content: space-between;
  min-height: 32px;
  padding-inline: var(--v-style-spacing-3);
  border-bottom: var(--v-style-border-divider);
}

.notes-editor-toc-title {
  font-size: 12px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface));
}

.notes-editor-toc-filter {
  flex: 0 0 auto;
  padding-block-start: var(--v-style-spacing-2);
  padding-inline: var(--v-style-spacing-2);
}

.notes-editor-toc-filter :deep(.v-field) {
  min-height: 28px;
}

.notes-editor-toc-list {
  flex: 1;
  min-height: 0;
  padding-block: var(--v-style-spacing-1);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.notes-editor-toc-item {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 28px;
  padding-block: 0;
  padding-inline-end: var(--v-style-spacing-3);
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface));
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
}

.notes-editor-toc-item:hover {
  background: rgb(var(--v-theme-on-surface) / 6%);
}

.notes-editor-toc-item[aria-current='true'] {
  background: rgb(var(--v-theme-primary) / 12%);
  box-shadow: inset 2px 0 0 rgb(var(--v-theme-primary));
}

.notes-editor-toc-item-level-1 {
  font-weight: 500;
}

.notes-editor-toc-item-level-2 {
  font-weight: 400;
}

.notes-editor-toc-item-level-3,
.notes-editor-toc-item-level-4,
.notes-editor-toc-item-level-5,
.notes-editor-toc-item-level-6 {
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.notes-editor-toc-item-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notes-editor-toc-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--v-style-spacing-2);
  align-items: center;
  justify-content: center;
  padding: var(--v-style-spacing-4);
  overflow: hidden;
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
}

.notes-editor-toc-empty-title {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface));
}

@media (width <= 1100px) {
  .notes-editor-toc {
    position: fixed;
    inset-block-start: 72px;
    inset-inline-end: var(--v-style-spacing-4);
    max-height: calc(100dvh - 120px);
  }
}

.notes-editor-toc.notes-editor-toc-dialog {
  position: static;
  flex: 1;
  width: 100%;
  height: 100%;
  max-height: none;
  background: rgb(var(--v-theme-surface));
  border: 0;
  border-radius: var(--v-style-radius-none);
  box-shadow: none;
  backdrop-filter: none;
}
</style>
