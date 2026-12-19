<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ApiError } from '@/api/errors'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'

const props = withDefaults(
  defineProps<{
    disabled?: boolean
    isPublic: boolean
    noteId: number
    noteTitle: string
  }>(),
  { disabled: false },
)

const { t } = useI18n()
const store = useNotesStore()
const snackbar = useSnackbar()
const toggling = ref(false)

async function onChange(next: boolean | null): Promise<void> {
  if (toggling.value) {
    return
  }
  toggling.value = true
  try {
    await store.update(props.noteId, { is_public: Boolean(next) })
  } catch (error: unknown) {
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  } finally {
    toggling.value = false
  }
}
</script>

<template>
  <div class="note-share-toggle" data-test="note-share-toggle">
    <v-chip
      v-if="isPublic"
      color="success"
      data-test="note-share-badge"
      prepend-icon="mdi-earth"
      size="small"
      variant="tonal"
    >
      {{ t('notes.sharing.toggle.public') }}
    </v-chip>
    <v-switch
      :aria-label="t('notes.sharing.toggle.noteAria', { title: noteTitle })"
      color="success"
      :data-test="`note-share-switch-${String(noteId)}`"
      density="compact"
      :disabled="disabled || toggling"
      hide-details
      inset
      :label="isPublic ? t('notes.sharing.toggle.switchPublic') : t('notes.sharing.toggle.private')"
      :loading="toggling"
      :model-value="isPublic"
      @update:model-value="onChange"
    />
  </div>
</template>

<style scoped>
.note-share-toggle {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-1);
  align-items: center;
}
</style>
