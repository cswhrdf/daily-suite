<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import EditorLeaveDialog from '@/components/notes/EditorLeaveDialog.vue'

/** 笔记页三选离开对话框：固定笔记文案与 `note-leave` data-test 前缀。 */
withDefaults(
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
</script>

<template>
  <editor-leave-dialog
    :busy="busy"
    :cancel-text="t('notes.editor.autosave.leave.cancel')"
    :discard-text="t('notes.editor.autosave.leave.discard')"
    :error-message="errorMessage"
    :message="t('notes.editor.autosave.leave.message')"
    :model-value="modelValue"
    :save-text="t('notes.editor.autosave.leave.saveAndLeave')"
    :saving-text="t('notes.editor.autosave.leave.saving')"
    test-prefix="note-leave"
    :title="t('notes.editor.autosave.leave.title')"
    @cancel="emit('cancel')"
    @discard="emit('discard')"
    @save="emit('save')"
  />
</template>
