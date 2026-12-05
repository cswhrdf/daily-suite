<script setup lang="ts">
import { computed, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'

import type { StickyNote } from '@/api/stickyNotes'

const props = withDefaults(
  defineProps<{
    note: StickyNote
    index: number
    total: number
    busy?: boolean
  }>(),
  { busy: false },
)

const emit = defineEmits<{
  archive: [note: StickyNote]
  convert: [note: StickyNote]
  edit: [note: StickyNote]
  move: [id: number, direction: -1 | 1]
  restore: [note: StickyNote]
  togglePin: [note: StickyNote]
}>()

const { locale, t } = useI18n()
const itemStyle = computed<CSSProperties>(() => ({ '--sticky-note-color': props.note.color }))
const displayTitle = computed(() =>
  props.note.title.trim() === '' ? t('stickyNotes.card.untitled') : props.note.title,
)
// 条件放在 t() 外部：两个分支各自是字面量实参，i18n Ally 才能静态识别。
const pinLabel = computed(() =>
  props.note.is_pinned ? t('stickyNotes.drawerItem.unpin') : t('stickyNotes.drawerItem.pin'),
)
const updatedAt = computed(() =>
  new Intl.DateTimeFormat(locale.value, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(props.note.updated_at)),
)
</script>

<template>
  <article
    class="sticky-note-drawer-item"
    :data-test="`sticky-note-drawer-item-${note.id}`"
    :style="itemStyle"
  >
    <button
      :aria-label="t('stickyNotes.card.edit', { title: displayTitle })"
      class="sticky-note-drawer-item-edit"
      :data-test="`sticky-note-edit-${note.id}`"
      :disabled="busy"
      type="button"
      @click="emit('edit', note)"
    >
      <span class="sticky-note-drawer-item-statuses">
        <span v-if="note.is_pinned" class="sticky-note-drawer-item-status">
          <v-icon aria-hidden="true" icon="mdi-pin" size="14" />
          {{ t('stickyNotes.card.pinned') }}
        </span>
        <span v-if="note.is_archived" class="sticky-note-drawer-item-status">
          <v-icon aria-hidden="true" icon="mdi-archive" size="14" />
          {{ t('stickyNotes.card.archived') }}
        </span>
      </span>
      <h3 class="text-subtitle-2 sticky-note-drawer-item-title">{{ displayTitle }}</h3>
      <p v-if="note.content !== ''" class="sticky-note-drawer-item-preview">{{ note.content }}</p>
      <time class="sticky-note-drawer-item-date" :datetime="note.updated_at">
        {{ t('stickyNotes.drawerItem.updated', { date: updatedAt }) }}
      </time>
    </button>

    <v-menu location="bottom end">
      <template #activator="{ props: activatorProps }">
        <v-btn
          v-bind="activatorProps"
          :aria-label="t('stickyNotes.drawerItem.more', { title: displayTitle })"
          class="sticky-note-drawer-item-more"
          :data-test="`sticky-note-more-${note.id}`"
          :disabled="busy"
          icon="mdi-dots-vertical"
          variant="text"
          @click.stop
        />
      </template>
      <v-card min-width="180" rounded="lg">
        <v-list density="compact" nav>
          <v-list-item
            :data-test="`sticky-note-action-pin-${note.id}`"
            :disabled="busy"
            :prepend-icon="note.is_pinned ? 'mdi-pin-off' : 'mdi-pin-outline'"
            :title="pinLabel"
            @click="emit('togglePin', note)"
          />
          <v-list-item
            v-if="note.is_archived"
            :data-test="`sticky-note-action-restore-${note.id}`"
            :disabled="busy"
            prepend-icon="mdi-archive-arrow-up"
            :title="t('stickyNotes.drawerItem.restore')"
            @click="emit('restore', note)"
          />
          <v-list-item
            v-else
            :data-test="`sticky-note-action-archive-${note.id}`"
            :disabled="busy"
            prepend-icon="mdi-archive-arrow-down"
            :title="t('stickyNotes.drawerItem.archive')"
            @click="emit('archive', note)"
          />
          <v-list-item
            :data-test="`sticky-note-action-convert-${note.id}`"
            :disabled="busy"
            prepend-icon="mdi-checkbox-marked-circle-plus-outline"
            :title="t('stickyNotes.card.convert')"
            @click="emit('convert', note)"
          />
          <v-list-item
            :data-test="`sticky-note-action-up-${note.id}`"
            :disabled="busy || index === 0"
            prepend-icon="mdi-arrow-up"
            :title="t('stickyNotes.drawerItem.moveUp')"
            @click="emit('move', note.id, -1)"
          />
          <v-list-item
            :data-test="`sticky-note-action-down-${note.id}`"
            :disabled="busy || index === total - 1"
            prepend-icon="mdi-arrow-down"
            :title="t('stickyNotes.drawerItem.moveDown')"
            @click="emit('move', note.id, 1)"
          />
        </v-list>
      </v-card>
    </v-menu>
  </article>
</template>

<style scoped>
.sticky-note-drawer-item {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 44px;
  height: 112px;
  overflow: hidden;
  background: color-mix(in srgb, var(--sticky-note-color) 16%, rgb(var(--v-theme-surface)));
  border: var(--v-style-border-outline);
  border-radius: var(--v-style-radius-md);
}

.sticky-note-drawer-item::before {
  position: absolute;
  z-index: 1;
  inset-block: 0;
  inset-inline-start: 0;
  width: 4px;
  pointer-events: none;
  content: '';
  background: var(--sticky-note-color);
}

.sticky-note-drawer-item:focus-within,
.sticky-note-drawer-item:hover {
  border-color: rgb(var(--v-theme-primary));
}

.sticky-note-drawer-item-edit {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  height: 100%;
  padding: 8px 8px 8px 16px;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
}

.sticky-note-drawer-item-edit:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.sticky-note-drawer-item-statuses {
  display: flex;
  flex-shrink: 0;
  gap: 8px;
  min-height: 18px;
  align-items: center;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.sticky-note-drawer-item-status {
  display: inline-flex;
  gap: 3px;
  align-items: center;
}

.sticky-note-drawer-item-title,
.sticky-note-drawer-item-preview {
  flex-shrink: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sticky-note-drawer-item-title {
  font-weight: 700;
  line-height: 22px;
}

.sticky-note-drawer-item-preview {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  line-height: 18px;
}

.sticky-note-drawer-item-date {
  flex-shrink: 0;
  margin-top: auto;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  line-height: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sticky-note-drawer-item-more {
  place-self: center;
}
</style>
