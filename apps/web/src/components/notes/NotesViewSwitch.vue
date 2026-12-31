<script setup lang="ts">
import { useI18n } from 'vue-i18n'

/** 笔记视图：`mine` 我的笔记，`shared` 共享笔记。 */
export type NotesView = 'mine' | 'shared'

const props = defineProps<{
  /** 当前激活的视图。 */
  active: NotesView
  /** 宽度模式：`fill` 占满父容器等分，`hug` 按内容宽度且两段等宽。 */
  width: 'fill' | 'hug'
  /** data-test 前缀，两段按钮分别为 `<prefix>-mine` 与 `<prefix>-shared`。 */
  testPrefix: string
}>()

const emit = defineEmits<{
  select: [view: NotesView]
}>()

const { t } = useI18n()

function isActive(view: NotesView): boolean {
  return props.active === view
}

/** 激活段点击为 no-op，保持可聚焦但不重复导航。 */
function select(view: NotesView): void {
  if (isActive(view)) {
    return
  }
  emit('select', view)
}
</script>

<template>
  <div
    :aria-label="t('notes.browser.viewsLabel')"
    class="notes-view-switch"
    :class="`notes-view-switch-${width}`"
    role="group"
  >
    <button
      :aria-current="isActive('mine') ? 'page' : undefined"
      class="notes-view-switch-btn"
      :class="{ 'notes-view-switch-btn-active': isActive('mine') }"
      :data-test="`${testPrefix}-mine`"
      type="button"
      @click="select('mine')"
    >
      {{ t('notes.browser.mineTab') }}
    </button>
    <button
      :aria-current="isActive('shared') ? 'page' : undefined"
      class="notes-view-switch-btn"
      :class="{ 'notes-view-switch-btn-active': isActive('shared') }"
      :data-test="`${testPrefix}-shared`"
      type="button"
      @click="select('shared')"
    >
      {{ t('notes.browser.sharedTab') }}
    </button>
  </div>
</template>

<style scoped>
.notes-view-switch {
  display: flex;
  gap: var(--v-style-spacing-1);
  padding: 2px;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-lg);
}

.notes-view-switch-fill {
  flex: 1 1 auto;
  min-width: 0;
}

.notes-view-switch-hug {
  flex: 0 0 auto;
}

.notes-view-switch-btn {
  min-height: 32px;
  padding-inline: var(--v-style-spacing-3);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-md);
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.notes-view-switch-fill .notes-view-switch-btn {
  flex: 1 1 0;
  min-width: 0;
  padding-inline: var(--v-style-spacing-2);
}

.notes-view-switch-hug .notes-view-switch-btn {
  min-width: 88px;
}

.notes-view-switch-btn-active {
  color: rgb(var(--v-theme-on-primary-container));
  background: rgb(var(--v-theme-primary-container));
}

.notes-view-switch-btn:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.notes-view-switch-btn:hover:not(.notes-view-switch-btn-active) {
  background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 6%, transparent);
}

.notes-view-switch-btn:active:not(.notes-view-switch-btn-active) {
  background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 12%, transparent);
}

@media (prefers-reduced-motion: reduce) {
  .notes-view-switch-btn {
    transition: none;
  }
}
</style>
