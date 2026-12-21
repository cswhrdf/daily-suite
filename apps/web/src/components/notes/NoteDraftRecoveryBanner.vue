<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatDateTime } from '@/utils/format'

const props = withDefaults(
  defineProps<{
    savedAt?: number | null
    stale?: boolean
  }>(),
  { savedAt: null, stale: false },
)

const emit = defineEmits<{
  discard: []
  restore: []
}>()

const { t } = useI18n()

const savedAtText = computed(() =>
  props.savedAt !== null && Number.isFinite(props.savedAt)
    ? t('notes.editor.autosave.recovery.savedAt', {
        time: formatDateTime(new Date(props.savedAt).toISOString()),
      })
    : null,
)
</script>

<template>
  <div
    aria-live="polite"
    class="note-draft-recovery-banner"
    data-test="note-draft-recovery-banner"
    role="status"
  >
    <v-icon
      aria-hidden="true"
      class="note-draft-recovery-icon"
      color="info"
      icon="mdi-content-restore"
    />
    <div class="note-draft-recovery-content">
      <p class="note-draft-recovery-title">{{ t('notes.editor.autosave.recovery.title') }}</p>
      <p class="note-draft-recovery-description">
        {{ t('notes.editor.autosave.recovery.description') }}
      </p>
      <p v-if="savedAtText !== null" class="note-draft-recovery-saved-at">
        {{ savedAtText }}
      </p>
      <p v-if="stale" class="note-draft-recovery-stale">
        {{ t('notes.editor.autosave.recovery.conflictHint') }}
      </p>
      <div class="note-draft-recovery-actions">
        <v-btn
          color="primary"
          data-test="note-draft-recovery-restore"
          size="small"
          variant="flat"
          @click="emit('restore')"
        >
          {{
            stale
              ? t('notes.editor.autosave.recovery.restoreWithConflict')
              : t('notes.editor.autosave.recovery.restore')
          }}
        </v-btn>
        <v-btn
          color="error"
          data-test="note-draft-recovery-discard"
          size="small"
          variant="text"
          @click="emit('discard')"
        >
          {{ t('notes.editor.autosave.recovery.discard') }}
        </v-btn>
      </div>
    </div>
  </div>
</template>

<style scoped>
.note-draft-recovery-banner {
  display: flex;
  gap: var(--v-style-spacing-3);
  align-items: flex-start;
  padding: var(--v-style-spacing-3);
  color: rgb(var(--v-theme-on-surface));
  background: color-mix(in srgb, rgb(var(--v-theme-info)) 10%, rgb(var(--v-theme-surface)));
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);
}

.note-draft-recovery-icon {
  flex-shrink: 0;
  margin-block-start: 2px;
}

.note-draft-recovery-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--v-style-spacing-2);
  min-width: 0;
}

.note-draft-recovery-title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
}

.note-draft-recovery-description {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-draft-recovery-saved-at,
.note-draft-recovery-stale {
  margin: 0;
  font-size: 12px;
}

.note-draft-recovery-saved-at {
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-draft-recovery-stale {
  font-weight: 500;
  color: rgb(var(--v-theme-warning));
}

.note-draft-recovery-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-2);
  align-items: center;
}
</style>
