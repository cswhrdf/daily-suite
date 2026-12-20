<script setup lang="ts">
import { computed, ref, toValue } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'

const props = withDefaults(
  defineProps<{
    disabled?: boolean
    inheritedFolderName?: string | null
    inheritedPublic?: boolean
    isPublic: boolean
    noteId: number
    noteTitle: string
  }>(),
  { disabled: false, inheritedFolderName: null, inheritedPublic: false },
)

const { smAndDown } = useDisplay()
const { t } = useI18n()
const store = useNotesStore()
const snackbar = useSnackbar()
const toggling = ref(false)
const isInheritedMobile = computed(() => props.inheritedPublic && toValue(smAndDown))
const inheritedHint = computed(() =>
  props.inheritedFolderName === null || props.inheritedFolderName === ''
    ? t('notes.sharing.toggle.inheritedHintGeneric')
    : t('notes.sharing.toggle.inheritedHint', { name: props.inheritedFolderName }),
)
const switchAriaLabel = computed(() => {
  if (!props.inheritedPublic) {
    return t('notes.sharing.toggle.noteAria', { title: props.noteTitle })
  }
  return props.inheritedFolderName === null || props.inheritedFolderName === ''
    ? t('notes.sharing.toggle.inheritedNoteAriaGeneric', { title: props.noteTitle })
    : t('notes.sharing.toggle.inheritedNoteAria', {
        title: props.noteTitle,
        name: props.inheritedFolderName,
      })
})

async function onChange(next: boolean | null): Promise<void> {
  if (toggling.value || props.disabled || props.inheritedPublic) {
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

function onChipClick(): void {
  if (isInheritedMobile.value) {
    snackbar.info(inheritedHint.value)
  }
}
</script>

<template>
  <v-tooltip :disabled="!inheritedPublic" location="top" :text="inheritedHint">
    <template #activator="{ props: tooltipProps }">
      <div
        v-bind="tooltipProps"
        class="note-share-toggle"
        data-test="note-share-toggle"
        :tabindex="inheritedPublic && !smAndDown ? 0 : undefined"
      >
        <v-chip
          v-if="isPublic"
          :class="{ 'note-share-chip-action': isInheritedMobile }"
          color="success"
          data-test="note-share-badge"
          prepend-icon="mdi-earth"
          :role="isInheritedMobile ? 'button' : undefined"
          size="small"
          :tabindex="isInheritedMobile ? 0 : undefined"
          variant="tonal"
          @click="onChipClick"
          @keydown.enter.prevent="onChipClick"
          @keydown.space.prevent="onChipClick"
        >
          {{
            inheritedPublic
              ? t('notes.sharing.toggle.inheritedPublic')
              : t('notes.sharing.toggle.public')
          }}
        </v-chip>
        <v-switch
          v-if="!isInheritedMobile"
          :aria-label="switchAriaLabel"
          color="success"
          :data-test="`note-share-switch-${String(noteId)}`"
          density="compact"
          :disabled="disabled || inheritedPublic || toggling"
          hide-details
          inset
          :label="
            isPublic ? t('notes.sharing.toggle.switchPublic') : t('notes.sharing.toggle.private')
          "
          :loading="toggling"
          :model-value="isPublic"
          @update:model-value="onChange"
        />
      </div>
    </template>
  </v-tooltip>
</template>

<style scoped>
.note-share-toggle {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-1);
  align-items: center;
}

.note-share-chip-action {
  cursor: pointer;
}
</style>
