<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

const props = withDefaults(
  defineProps<{
    initialValue: string
    invalid?: boolean
    label: string
    placeholder: string
    requiredMessage: string
    saving?: boolean
    testId: string
  }>(),
  { invalid: false, saving: false },
)

const emit = defineEmits<{
  cancel: []
  commit: [value: string]
  input: [value: string]
}>()

const { t } = useI18n()
const draft = ref(props.initialValue)
const rejected = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)
const errorId = useId()
const showError = computed(() => props.invalid || rejected.value)
let unmounted = false

onMounted(() => {
  void nextTick(() => {
    focus()
    inputRef.value?.select()
  })
})

onBeforeUnmount(() => {
  unmounted = true
})

/** 供父组件在提交失败后把焦点交还给输入框，输入内容保持不变。 */
function focus(): void {
  inputRef.value?.focus()
}

function onInput(): void {
  rejected.value = false
  emit('input', draft.value)
}

/** Enter 与失焦共用提交：trim 后为空则保持编辑态并提示，不向上抛出提交。 */
function submit(): void {
  if (unmounted || props.saving) {
    return
  }
  const value = draft.value.trim()
  if (value === '') {
    rejected.value = true
    focus()
    return
  }
  rejected.value = false
  emit('commit', value)
}

function cancel(): void {
  if (unmounted || props.saving) {
    return
  }
  emit('cancel')
}

defineExpose({ focus })
</script>

<template>
  <div class="notes-inline-title">
    <input
      ref="inputRef"
      v-model="draft"
      :aria-describedby="showError ? errorId : undefined"
      :aria-invalid="showError"
      :aria-label="label"
      class="notes-inline-title-input"
      data-shortcut-guard="inline-title"
      :data-test="testId"
      :disabled="saving"
      :placeholder="placeholder"
      type="text"
      @blur="submit"
      @input="onInput"
      @keydown.enter.prevent="submit"
      @keydown.esc.prevent.stop="cancel"
    />
    <v-progress-circular
      v-if="saving"
      :aria-label="t('notes.inlineTitle.saving')"
      class="notes-inline-title-progress"
      color="primary"
      indeterminate
      size="16"
      width="2"
    />
    <v-btn
      v-else
      :aria-label="t('notes.inlineTitle.confirm')"
      :data-test="`${testId}-confirm`"
      icon="mdi-check"
      size="x-small"
      variant="text"
      @click="submit"
      @mousedown.prevent
    />
    <v-btn
      :aria-label="t('notes.inlineTitle.cancel')"
      :data-test="`${testId}-cancel`"
      :disabled="saving"
      icon="mdi-close"
      size="x-small"
      variant="text"
      @click="cancel"
      @mousedown.prevent
    />
    <p
      v-if="showError"
      :id="errorId"
      class="notes-inline-title-error"
      :data-test="`${testId}-error`"
      role="alert"
    >
      {{ requiredMessage }}
    </p>
  </div>
</template>

<style scoped>
.notes-inline-title {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-1);
  align-items: center;
  min-width: 0;
}

.notes-inline-title-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding-inline: var(--v-style-spacing-2);
  font: inherit;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-sm);
  outline: none;

  &:focus {
    box-shadow: var(--v-style-ring-focus-outline);
  }

  &[aria-invalid='true'] {
    border-color: rgb(var(--v-theme-error));

    &:focus {
      box-shadow: 0 0 0 2px rgb(var(--v-theme-error));
    }
  }
}

.notes-inline-title-progress {
  flex-shrink: 0;
}

.notes-inline-title-error {
  flex-basis: 100%;
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-error));
}
</style>
