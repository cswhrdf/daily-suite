<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ToolbarCommand } from '@/components/notes/editorToolbar'
import { createMarkdownEdit } from '@/components/notes/markdownCommands'
import { createNoteCodeMirror, type NoteCodeMirrorView } from '@/components/notes/noteCodeMirror'

const props = withDefaults(
  defineProps<{
    content: string
    disabled?: boolean
  }>(),
  { disabled: false },
)

const emit = defineEmits<{
  save: []
  'update:content': [value: string]
}>()

const { t } = useI18n()
const hostElement = ref<HTMLElement | null>(null)
const editor = shallowRef<NoteCodeMirrorView | null>(null)
let syncingContent = false
const isReady = computed(() => editor.value !== null && !props.disabled)

function getMarkdown(): string {
  return editor.value?.getContent() ?? props.content
}

function setContent(markdown: string): void {
  const currentEditor = editor.value
  if (currentEditor === null || currentEditor.getContent() === markdown) {
    return
  }
  syncingContent = true
  try {
    currentEditor.setContent(markdown)
  } finally {
    syncingContent = false
  }
}

function focus(): void {
  editor.value?.focus()
}

function requestSave(): void {
  if (!props.disabled) {
    emit('save')
  }
}

function runCommand(command: ToolbarCommand): void {
  const currentEditor = editor.value
  if (currentEditor === null || props.disabled) {
    return
  }
  currentEditor.focus()
  if (command === 'undo' || command === 'redo') {
    currentEditor.runHistory(command)
    return
  }
  currentEditor.applyEdit(
    createMarkdownEdit(currentEditor.getContent(), currentEditor.getSelection(), command),
  )
}

onMounted(() => {
  if (hostElement.value === null) {
    return
  }
  editor.value = createNoteCodeMirror({
    ariaLabel: t('notes.editor.content'),
    content: props.content,
    disabled: props.disabled,
    onChange: (content) => {
      if (!syncingContent) {
        emit('update:content', content)
      }
    },
    onSave: requestSave,
    parent: hostElement.value,
  })
})

onBeforeUnmount(() => {
  editor.value?.destroy()
  editor.value = null
})

watch(
  () => props.content,
  (content) => {
    if (content !== getMarkdown()) {
      setContent(content)
    }
  },
  { flush: 'post' },
)
watch(
  () => props.disabled,
  (disabled) => {
    editor.value?.setDisabled(disabled)
  },
)

defineExpose({ focus, getMarkdown, isReady, runCommand, setContent })
</script>

<template>
  <div ref="hostElement" class="note-source-editor" />
</template>

<style scoped lang="scss">
.note-source-editor {
  min-width: 0;

  --note-source-editor-min-height: 420px;
}

@media (width <= 600px) {
  .note-source-editor {
    --note-source-editor-min-height: 360px;
  }
}
</style>
