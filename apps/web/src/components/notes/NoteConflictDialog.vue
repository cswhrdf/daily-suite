<script setup lang="ts">
import { computed, nextTick, ref, toValue } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

const props = withDefaults(
  defineProps<{
    busy?: boolean
    errorMessage?: string
    modelValue: boolean
    pendingAction?: 'keep' | 'load' | null
  }>(),
  { busy: false, errorMessage: '', pendingAction: null },
)

const emit = defineEmits<{
  'keep-mine': []
  'load-server': []
  'update:modelValue': [value: boolean]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()

const dismissButton = ref<{ $el?: HTMLElement } | null>(null)
const keepMineButton = ref<{ $el?: HTMLElement } | null>(null)

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => {
    emit('update:modelValue', value)
  },
})

/** 打开后聚焦安全默认按钮：桌面落「稍后处理」，窄屏落「保留我的版本」。 */
function focusDefaultAction(): void {
  void nextTick(() => {
    const target = toValue(smAndDown) ? keepMineButton.value : dismissButton.value
    target?.$el?.focus()
  })
}

function dismiss(): void {
  emit('update:modelValue', false)
}
</script>

<template>
  <v-dialog
    v-model="visible"
    :fullscreen="smAndDown"
    max-width="440"
    :persistent="busy"
    :scrollable="smAndDown"
    @after-enter="focusDefaultAction"
  >
    <v-card :aria-busy="busy" data-test="note-conflict-dialog" :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title>{{ t('notes.editor.autosave.conflict.title') }}</v-card-title>
      <v-card-text>
        <p class="note-conflict-message">{{ t('notes.editor.autosave.conflict.message') }}</p>
        <p class="note-conflict-hint">{{ t('notes.editor.autosave.conflict.hint') }}</p>
        <v-alert
          v-if="errorMessage !== ''"
          class="note-conflict-error"
          color="error"
          data-test="note-conflict-error"
          density="compact"
          variant="tonal"
        >
          {{ errorMessage }}
        </v-alert>
      </v-card-text>
      <v-card-actions
        class="note-conflict-actions"
        :class="{ 'note-conflict-actions-stacked': smAndDown }"
      >
        <v-btn
          ref="dismissButton"
          data-test="note-conflict-dismiss"
          :disabled="busy"
          variant="text"
          @click="dismiss"
        >
          {{ t('notes.editor.autosave.conflict.dismiss') }}
        </v-btn>
        <v-btn
          color="error"
          data-test="note-conflict-load-server"
          :disabled="busy"
          :loading="busy && pendingAction === 'load'"
          variant="outlined"
          @click="emit('load-server')"
        >
          {{ t('notes.editor.autosave.conflict.loadServer') }}
        </v-btn>
        <v-btn
          ref="keepMineButton"
          color="primary"
          data-test="note-conflict-keep-mine"
          :disabled="busy"
          :loading="busy && pendingAction === 'keep'"
          variant="flat"
          @click="emit('keep-mine')"
        >
          {{ t('notes.editor.autosave.conflict.keepMine') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.note-conflict-message {
  margin-block: 0 var(--v-style-spacing-2);
  color: rgb(var(--v-theme-on-surface));
}

.note-conflict-hint {
  margin-block: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-conflict-error {
  margin-block-start: var(--v-style-spacing-3);
}

.note-conflict-actions-stacked {
  flex-direction: column-reverse;
}

.note-conflict-actions-stacked > :deep(*) {
  width: 100%;
  min-height: 44px;
}
</style>
