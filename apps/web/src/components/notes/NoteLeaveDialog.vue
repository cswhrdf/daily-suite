<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

const props = withDefaults(
  defineProps<{
    busy?: boolean
    errorMessage?: string
    modelValue: boolean
  }>(),
  { busy: false, errorMessage: '' },
)

const emit = defineEmits<{
  cancel: []
  discard: []
  save: []
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()

const cancelButton = ref<{ $el?: HTMLElement } | null>(null)

const visible = computed({
  get: () => props.modelValue,
  set: () => {
    emit('cancel')
  },
})

/** 打开后将初始焦点落在取消按钮，避免回车直接触发破坏性操作。 */
function focusCancel(): void {
  void nextTick(() => {
    cancelButton.value?.$el?.focus()
  })
}
</script>

<template>
  <v-dialog
    v-model="visible"
    :fullscreen="smAndDown"
    max-width="440"
    :persistent="busy"
    :scrollable="smAndDown"
    @after-enter="focusCancel"
  >
    <v-card :aria-busy="busy" data-test="note-leave-dialog" :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title>{{ t('notes.editor.autosave.leave.title') }}</v-card-title>
      <v-card-text>
        <p class="note-leave-message">{{ t('notes.editor.autosave.leave.message') }}</p>
        <p
          v-if="busy"
          aria-live="polite"
          class="note-leave-busy"
          data-test="note-leave-busy"
          role="status"
        >
          {{ t('notes.editor.autosave.leave.saving') }}
        </p>
        <v-alert
          v-if="errorMessage !== '' && !busy"
          class="note-leave-error"
          color="error"
          data-test="note-leave-error"
          density="compact"
          variant="tonal"
        >
          {{ errorMessage }}
        </v-alert>
      </v-card-text>
      <v-card-actions
        class="note-leave-actions"
        :class="{ 'note-leave-actions-stacked': smAndDown }"
      >
        <v-btn
          ref="cancelButton"
          data-test="note-leave-cancel"
          :disabled="busy"
          variant="text"
          @click="emit('cancel')"
        >
          {{ t('notes.editor.autosave.leave.cancel') }}
        </v-btn>
        <v-btn
          color="error"
          data-test="note-leave-discard"
          :disabled="busy"
          variant="text"
          @click="emit('discard')"
        >
          {{ t('notes.editor.autosave.leave.discard') }}
        </v-btn>
        <v-btn
          color="primary"
          data-test="note-leave-save"
          :disabled="busy"
          :loading="busy"
          variant="flat"
          @click="emit('save')"
        >
          {{ t('notes.editor.autosave.leave.saveAndLeave') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.note-leave-message {
  margin-block: 0;
  color: rgb(var(--v-theme-on-surface));
}

.note-leave-error {
  margin-block-start: var(--v-style-spacing-3);
}

.note-leave-busy {
  margin-block-start: var(--v-style-spacing-2);
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-leave-actions-stacked {
  flex-direction: column-reverse;
}

.note-leave-actions-stacked > :deep(*) {
  width: 100%;
  min-height: 44px;
}
</style>
