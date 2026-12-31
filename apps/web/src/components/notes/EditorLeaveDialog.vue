<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useDisplay } from 'vuetify'

/**
 * 编辑器三选离开对话框：取消 / 放弃修改 / 保存并离开。
 *
 * 文案与 data-test 前缀全部由调用方注入，笔记页与样式设计页共用同一交互与焦点策略。
 */
const props = withDefaults(
  defineProps<{
    busy?: boolean
    cancelText: string
    discardText: string
    errorMessage?: string
    message: string
    modelValue: boolean
    /** 名称为空等无法保存时的原因提示；空串时不渲染。 */
    nameHint?: string
    saveDisabled?: boolean
    saveText: string
    savingText: string
    testPrefix: string
    title: string
  }>(),
  { busy: false, errorMessage: '', nameHint: '', saveDisabled: false },
)

const emit = defineEmits<{
  cancel: []
  discard: []
  save: []
}>()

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
    <v-card :aria-busy="busy" :data-test="`${testPrefix}-dialog`" :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title>{{ title }}</v-card-title>
      <v-card-text>
        <p class="editor-leave-message">{{ message }}</p>
        <p v-if="nameHint !== ''" class="editor-leave-hint" :data-test="`${testPrefix}-name-hint`">
          {{ nameHint }}
        </p>
        <p
          v-if="busy"
          aria-live="polite"
          class="editor-leave-busy"
          :data-test="`${testPrefix}-busy`"
          role="status"
        >
          {{ savingText }}
        </p>
        <v-alert
          v-if="errorMessage !== '' && !busy"
          class="editor-leave-error"
          color="error"
          :data-test="`${testPrefix}-error`"
          density="compact"
          variant="tonal"
        >
          {{ errorMessage }}
        </v-alert>
      </v-card-text>
      <v-card-actions
        class="editor-leave-actions"
        :class="{ 'editor-leave-actions-stacked': smAndDown }"
      >
        <v-btn
          ref="cancelButton"
          :data-test="`${testPrefix}-cancel`"
          :disabled="busy"
          variant="text"
          @click="emit('cancel')"
        >
          {{ cancelText }}
        </v-btn>
        <v-btn
          color="error"
          :data-test="`${testPrefix}-discard`"
          :disabled="busy"
          variant="text"
          @click="emit('discard')"
        >
          {{ discardText }}
        </v-btn>
        <v-btn
          color="primary"
          :data-test="`${testPrefix}-save`"
          :disabled="busy || saveDisabled"
          :loading="busy"
          variant="flat"
          @click="emit('save')"
        >
          {{ saveText }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.editor-leave-message {
  margin-block: 0;
  color: rgb(var(--v-theme-on-surface));
}

.editor-leave-hint {
  margin-block: var(--v-style-spacing-2) 0;
  color: rgb(var(--v-theme-warning));
  font-size: 13px;
}

.editor-leave-busy {
  margin-block-start: var(--v-style-spacing-2);
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.editor-leave-error {
  margin-block-start: var(--v-style-spacing-3);
}

.editor-leave-actions-stacked {
  flex-direction: column-reverse;
}

.editor-leave-actions-stacked > :deep(*) {
  width: 100%;
  min-height: 44px;
}
</style>
