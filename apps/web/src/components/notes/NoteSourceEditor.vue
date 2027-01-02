<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ToolbarCommand } from '@/components/notes/editorToolbar'
import {
  createMarkdownEdit,
  type MarkdownEdit,
  type MarkdownSelection,
} from '@/components/notes/markdownCommands'
import { createNoteCodeMirror, type NoteCodeMirrorView } from '@/components/notes/noteCodeMirror'
import { requireElement } from '@/utils/dom'
import { formatShortcut, SHORTCUTS } from '@/utils/shortcuts'

const props = withDefaults(
  defineProps<{
    content: string
    disabled?: boolean
    meta?: string
    noteContents?: ReadonlyMap<string, string>
    noteTitles?: readonly string[]
  }>(),
  {
    disabled: false,
    meta: '',
    noteContents: () => new Map<string, string>(),
    noteTitles: () => [],
  },
)

const emit = defineEmits<{
  save: []
  'update:content': [value: string]
}>()

const { t } = useI18n()
const hostElement = ref<HTMLElement | null>(null)
const editor = shallowRef<NoteCodeMirrorView | null>(null)
const cursor = ref({ line: 1, col: 1 })
let syncingContent = false
const isReady = computed(() => editor.value !== null && !props.disabled)
const positionLabel = computed(() =>
  t('notes.editor.status.position', { line: cursor.value.line, col: cursor.value.col }),
)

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

function scrollToLine(line: number): void {
  editor.value?.scrollToLine(line)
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
  const edit = createMarkdownEdit(currentEditor.getContent(), currentEditor.getSelection(), command)
  if (edit !== null) {
    currentEditor.applyEdit(edit)
  }
}

onMounted(() => {
  const parent = requireElement(hostElement.value, '.note-source-editor-host')
  editor.value = createNoteCodeMirror({
    ariaLabel: t('notes.editor.content'),
    content: props.content,
    disabled: props.disabled,
    getNoteContent: (title) => props.noteContents.get(title),
    getNoteTitles: () => props.noteTitles,
    onChange: (content) => {
      if (!syncingContent) {
        emit('update:content', content)
      }
    },
    onCursor: (line, col) => {
      cursor.value = { line, col }
    },
    onSave: requestSave,
    parent,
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

function getSelection(): MarkdownSelection {
  return editor.value?.getSelection() ?? { from: 0, to: 0 }
}

function applyEdit(edit: MarkdownEdit): void {
  editor.value?.applyEdit(edit)
}

defineExpose({
  focus,
  getMarkdown,
  getSelection,
  applyEdit,
  isReady,
  runCommand,
  scrollToLine,
  setContent,
})
</script>

<template>
  <div class="note-source-editor">
    <div ref="hostElement" class="note-source-editor-host" />
    <div class="note-source-editor-status" data-test="note-editor-status">
      <span>{{ t('notes.editor.status.language') }}</span>
      <span aria-hidden="true" class="note-source-editor-status-sep">·</span>
      <span data-test="note-editor-position">{{ positionLabel }}</span>
      <span aria-hidden="true" class="note-source-editor-status-sep">·</span>
      <span>{{ formatShortcut(SHORTCUTS.saveNote) }}</span>
      <span class="note-source-editor-meta" data-test="note-editor-status-meta">{{ meta }}</span>
    </div>
  </div>
</template>

<style scoped>
/* 外层容器承担卡片外观：边框、圆角、焦点环都落在这里，CodeMirror 主题只管正文。 */
.note-source-editor {
  display: flex;
  flex-direction: column;
  min-width: 0;

  /* clip 而非 hidden：保持卡片圆角裁剪，同时不作为滚动容器，让状态条可 sticky 到滚动视口底。 */
  overflow: clip;
  background: rgb(var(--v-theme-surface-variant));
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);

  --note-source-editor-min-height: 420px;

  &:focus-within {
    border-color: rgb(var(--v-theme-secondary));
    box-shadow:
      var(--v-style-ring-focus-outline),
      0 0 0 6px color-mix(in srgb, rgb(var(--v-theme-secondary)) 18%, transparent);
  }
}

/* 宿主只负责撑开剩余高度，让状态条始终贴在卡片底部；CodeMirror 根节点保持块级铺满宽度。 */
.note-source-editor-host {
  flex: 1;
  min-width: 0;
}

/* 状态条钉在滚动视口底部：正文超长时仍可见，不随内容滚走。 */
.note-source-editor-status {
  position: sticky;
  bottom: 0;
  z-index: 1;
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-2);
  align-items: center;
  padding-block: var(--v-style-spacing-1);
  padding-inline: var(--v-style-spacing-3);
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
  background: rgb(var(--v-theme-surface-variant));
  border-top: var(--v-style-border-divider);
}

.note-source-editor-meta {
  flex-shrink: 0;
  margin-inline-start: auto;
  white-space: nowrap;
}

.note-source-editor-status-sep {
  opacity: 0.5;
}

@media (width <= 600px) {
  .note-source-editor {
    --note-source-editor-min-height: 360px;
  }
}
</style>
