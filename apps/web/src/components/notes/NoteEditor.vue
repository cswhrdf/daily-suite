<script setup lang="ts">
import StarterKit from '@tiptap/starter-kit'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { Markdown, type MarkdownStorage } from 'tiptap-markdown'
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ToolbarCommand } from '@/components/notes/editorToolbar'
import { PLUGIN_KEY_HTML_STYLE, resolveExtensions } from '@/components/notes/extensions'

const props = withDefaults(
  defineProps<{
    content: string
    disabled?: boolean
    pluginKeys?: readonly string[]
  }>(),
  { disabled: false, pluginKeys: () => [] },
)

const emit = defineEmits<{
  save: []
  'update:content': [value: string]
}>()

interface MarkdownCommands {
  setContent: (
    content: string,
    options: { contentType: 'markdown'; emitUpdate: boolean },
  ) => boolean
}

interface MarkdownReadableEditor {
  storage: unknown
}

const { t } = useI18n()
let syncingContent = false
// 扩展组合由父组件以编辑器 key 固定到单次实例，切换插件时重建而不混入旧 schema。
const enabledPlugins: ReadonlySet<string> = new Set(props.pluginKeys)
const editor = useEditor({
  content: props.content,
  editable: !props.disabled,
  extensions: [
    StarterKit,
    Markdown.configure({
      html: enabledPlugins.has(PLUGIN_KEY_HTML_STYLE),
      linkify: true,
      transformCopiedText: true,
      transformPastedText: true,
    }),
    ...resolveExtensions(enabledPlugins),
  ],
  editorProps: {
    attributes: {
      'aria-label': t('notes.editor.content'),
      'aria-multiline': 'true',
      class: 'note-editor-content',
      'data-test': 'note-markdown-editor',
      role: 'textbox',
    },
    handleKeyDown: (_view, event) => {
      if (event.key.toLocaleLowerCase() !== 's' || (!event.ctrlKey && !event.metaKey)) {
        return false
      }
      event.preventDefault()
      requestSave()
      return true
    },
  },
  onUpdate: ({ editor: currentEditor }) => {
    if (!syncingContent) {
      emit('update:content', getEditorMarkdown(currentEditor))
    }
  },
})
const isReady = computed(() => editor.value !== undefined && !props.disabled)

function getEditorMarkdown(currentEditor: MarkdownReadableEditor): string {
  const storage = currentEditor.storage as { markdown: MarkdownStorage }
  return storage.markdown.getMarkdown()
}

function getMarkdown(): string {
  return editor.value === undefined ? props.content : getEditorMarkdown(editor.value)
}

function setContent(markdown: string): void {
  const currentEditor = editor.value
  if (currentEditor === undefined) {
    return
  }
  syncingContent = true
  try {
    // tiptap-markdown 负责把源文本解析为文档；显式声明内容类型供后续版本适配。
    const commands = currentEditor.commands as unknown as MarkdownCommands
    commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false })
  } finally {
    syncingContent = false
  }
}

function focus(): void {
  editor.value?.commands.focus()
}

function requestSave(): void {
  if (!props.disabled) {
    emit('save')
  }
}

function runCommand(command: ToolbarCommand): void {
  const chain = editor.value?.chain().focus()
  if (chain === undefined || props.disabled) {
    return
  }
  switch (command) {
    case 'bold':
      chain.toggleBold().run()
      break
    case 'italic':
      chain.toggleItalic().run()
      break
    case 'heading':
      chain.toggleHeading({ level: 2 }).run()
      break
    case 'bulletList':
      chain.toggleBulletList().run()
      break
    case 'orderedList':
      chain.toggleOrderedList().run()
      break
    case 'blockquote':
      chain.toggleBlockquote().run()
      break
    case 'codeBlock':
      chain.toggleCodeBlock().run()
      break
    case 'undo':
      chain.undo().run()
      break
    case 'redo':
      chain.redo().run()
      break
  }
}

watch(
  () => props.content,
  (content) => {
    if (editor.value !== undefined && content !== getMarkdown()) {
      setContent(content)
    }
  },
  { flush: 'post' },
)
watch(
  () => props.disabled,
  (disabled) => {
    editor.value?.setEditable(!disabled)
  },
)

defineExpose({ focus, getMarkdown, isReady, runCommand, setContent })
</script>

<template>
  <div class="note-editor">
    <editor-content v-if="editor" class="note-editor-document" :editor="editor" />
  </div>
</template>

<style scoped lang="scss">
.note-editor-document {
  min-height: 420px;
}

:deep(.note-editor-content) {
  min-height: 420px;
  padding: var(--v-style-spacing-5) 0 64px;
  font-size: 16px;
  line-height: 1.75;
  outline: none;
  overflow-wrap: anywhere;

  > *:first-child {
    margin-top: 0;
  }

  h1,
  h2,
  h3 {
    margin-block: 1.5em 0.5em;
    line-height: 1.35;
  }

  p {
    margin-block: 0.75em;
  }

  ul,
  ol {
    padding-inline-start: var(--v-style-spacing-6);
  }

  blockquote {
    padding-left: var(--v-style-spacing-4);
    border-left: 3px solid rgb(var(--v-theme-primary));
  }

  pre {
    padding: var(--v-style-spacing-3);
    overflow-x: auto;
    color: rgb(var(--v-theme-on-surface));
    background: rgb(var(--v-theme-on-surface), 0.06);
    border-radius: var(--v-style-radius-md);
  }
}

@media (width <= 600px) {
  .note-editor-document,
  :deep(.note-editor-content) {
    min-height: 360px;
  }

  :deep(.note-editor-content) {
    padding-bottom: var(--v-style-spacing-8);
  }
}
</style>
