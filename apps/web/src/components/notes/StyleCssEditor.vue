<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'

import {
  createStyleCssCodeMirror,
  type StyleCssCodeMirrorView,
} from '@/components/notes/cssCodeMirror'
import { requireElement } from '@/utils/dom'

const props = withDefaults(
  defineProps<{
    css: string
    label: string
    disabled?: boolean
    placeholder?: string
  }>(),
  { disabled: false, placeholder: '' },
)

const emit = defineEmits<{
  save: []
  'update:css': [value: string]
  'history-change': [canUndo: boolean, canRedo: boolean]
}>()

const hostElement = ref<HTMLElement | null>(null)
const editor = shallowRef<StyleCssCodeMirrorView | null>(null)
let syncingContent = false

function syncCss(css: string): void {
  const current = editor.value
  if (current === null || current.getContent() === css) {
    return
  }
  syncingContent = true
  try {
    current.resetContent(css)
  } finally {
    syncingContent = false
  }
}

function focus(): void {
  editor.value?.focus()
}

function runHistory(command: 'undo' | 'redo'): void {
  editor.value?.runHistory(command)
}

onMounted(() => {
  const parent = requireElement(hostElement.value, '.style-css-editor-host')
  editor.value = createStyleCssCodeMirror({
    ariaLabel: props.label,
    content: props.css,
    disabled: props.disabled,
    placeholder: props.placeholder,
    onChange: (content) => {
      if (!syncingContent) {
        emit('update:css', content)
      }
    },
    onHistoryChange: (canUndo, canRedo) => {
      emit('history-change', canUndo, canRedo)
    },
    onSave: () => {
      emit('save')
    },
    parent,
  })
})

onBeforeUnmount(() => {
  editor.value?.destroy()
  editor.value = null
})

watch(
  () => props.css,
  (css) => {
    syncCss(css)
  },
  { flush: 'post', immediate: true },
)

watch(
  () => props.label,
  (label) => {
    editor.value?.setAriaLabel(label)
  },
)

watch(
  () => props.disabled,
  (disabled) => {
    editor.value?.setDisabled(disabled)
  },
)

defineExpose({ focus, runHistory })
</script>

<template>
  <div class="style-css-editor">
    <div ref="hostElement" class="style-css-editor-host" />
  </div>
</template>

<style scoped>
.style-css-editor {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 280px;
  overflow: hidden;
  background: rgb(var(--v-theme-surface-variant));

  /* 编辑区内容内边距；移动端收紧为单值 spacing-3。 */
  --style-css-editor-content-padding: var(--v-style-spacing-3) var(--v-style-spacing-5);
}

/* 焦点用内描边表达，避免外扩焦点环被 overflow 裁剪。 */
.style-css-editor:focus-within {
  box-shadow:
    var(--v-style-ring-focus-inset),
    inset 0 0 0 4px color-mix(in srgb, rgb(var(--v-theme-secondary)) 18%, transparent);
}

.style-css-editor-host {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

@media (width <= 600px) {
  .style-css-editor {
    --style-css-editor-content-padding: var(--v-style-spacing-3);

    min-height: 240px;
  }
}
</style>
