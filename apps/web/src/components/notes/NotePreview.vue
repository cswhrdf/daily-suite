<script setup lang="ts">
import DOMPurify from 'dompurify'
import katex from 'katex'
import MarkdownIt from 'markdown-it'
import mermaid from 'mermaid'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  configureHtmlMarkdown,
  configureMathMarkdown,
  configureMermaidMarkdown,
  configureWikilinkMarkdown,
  PLUGIN_KEY_HTML_STYLE,
  PLUGIN_KEY_MATH,
  PLUGIN_KEY_MERMAID,
  sanitizeNoteHtml,
} from '@/components/notes/extensions'
import { attributeText, parseNoteIdList, sharedIndexKey } from '@/utils/noteGraph'

import 'katex/dist/katex.min.css'

const props = withDefaults(
  defineProps<{
    content: string
    noteIndex?: ReadonlyMap<string, readonly number[]>
    sharedIndex?: ReadonlyMap<string, readonly number[]>
    selfIndex?: ReadonlyMap<string, readonly number[]>
    currentUsername?: string
    pluginKeys?: readonly string[]
  }>(),
  {
    noteIndex: () => new Map<string, readonly number[]>(),
    sharedIndex: () => new Map<string, readonly number[]>(),
    selfIndex: () => new Map<string, readonly number[]>(),
    currentUsername: '',
    pluginKeys: () => [],
  },
)

const emit = defineEmits<{
  'open-note': [id: number, anchor?: string]
  'open-shared-note': [id: number, anchor?: string]
  'open-shared-search': [username: string, title: string]
  'ambiguous-title': [title: string, candidates: number[], anchor?: string]
}>()

let nextDiagramId = 0

interface MermaidTarget {
  container: HTMLElement
  id: string
  preview: HTMLElement
  source: string
}

const { t } = useI18n()
const previewElement = ref<HTMLElement | null>(null)
let renderRevision = 0

const renderedHtml = computed(() => {
  const enabled = new Set(props.pluginKeys)
  const parser = new MarkdownIt({
    html: enabled.has(PLUGIN_KEY_HTML_STYLE),
    linkify: true,
  })
  configureWikilinkMarkdown(parser, {
    resolveOwn: (title) => props.noteIndex.get(title),
    resolveShared: (username, title) => props.sharedIndex.get(sharedIndexKey(username, title)),
    resolveSelf: (title) => props.selfIndex.get(title),
    currentUsername: props.currentUsername,
  })
  if (enabled.has(PLUGIN_KEY_MATH)) {
    configureMathMarkdown(parser)
  }
  if (enabled.has(PLUGIN_KEY_MERMAID)) {
    configureMermaidMarkdown(parser)
  }
  if (enabled.has(PLUGIN_KEY_HTML_STYLE)) {
    configureHtmlMarkdown(parser)
  }
  return DOMPurify.sanitize(parser.render(props.content), {
    FORBID_ATTR: ['style'],
    FORBID_CONTENTS: ['script', 'iframe', 'object', 'style'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'style'],
  })
})

/** 水合编辑器扩展输出的安全占位节点，避免预览维护另一套 Markdown 规则。 */
function hydrateStaticPlugins(root: HTMLElement): void {
  root
    .querySelectorAll<HTMLElement>('[data-type="math-inline"], [data-type="math-block"]')
    .forEach((element) => {
      const displayMode = element.dataset['type'] === 'math-block'
      element.classList.add(displayMode ? 'note-math-block' : 'note-math-inline')
      element.innerHTML = katex.renderToString(element.dataset['source'] ?? '', {
        displayMode,
        throwOnError: false,
      })
    })
  root.querySelectorAll<HTMLElement>('[data-type="math-unclosed-block"]').forEach((element) => {
    element.textContent = element.dataset['source'] ?? ''
  })
  root
    .querySelectorAll<HTMLElement>('[data-note-html-block], [data-note-html-inline]')
    .forEach((element) => {
      element.innerHTML = sanitizeNoteHtml(element.dataset['source'] ?? '')
    })
}

function readAnchor(anchorElement: Element): string | null {
  const raw = anchorElement.getAttribute('data-note-anchor')
  return raw === null || raw === '' ? null : raw
}

function onWikilinkClick(event: MouseEvent): void {
  const anchor = (event.target as Element).closest('a.note-wikilink')
  if (anchor === null) {
    return
  }
  event.preventDefault()
  const noteAnchor = readAnchor(anchor)
  const sharedNoteId = anchor.getAttribute('data-shared-note-id')
  if (sharedNoteId !== null) {
    if (noteAnchor === null) {
      emit('open-shared-note', Number(sharedNoteId))
    } else {
      emit('open-shared-note', Number(sharedNoteId), noteAnchor)
    }
    return
  }
  const sharedUsername = anchor.getAttribute('data-shared-username')
  if (sharedUsername !== null) {
    emit(
      'open-shared-search',
      sharedUsername,
      attributeText(anchor.getAttribute('data-note-title')),
    )
    return
  }
  const noteId = anchor.getAttribute('data-note-id')
  if (noteId !== null) {
    if (noteAnchor === null) {
      emit('open-note', Number(noteId))
    } else {
      emit('open-note', Number(noteId), noteAnchor)
    }
    return
  }
  const title = attributeText(anchor.getAttribute('data-note-title'))
  const ids = parseNoteIdList(anchor.getAttribute('data-note-ids'))
  if (noteAnchor === null) {
    emit('ambiguous-title', title, ids)
  } else {
    emit('ambiguous-title', title, ids, noteAnchor)
  }
}

function prepareMermaidTargets(root: HTMLElement, revision: number): MermaidTarget[] {
  return [...root.querySelectorAll<HTMLElement>('pre[data-type="mermaid"]')].map((placeholder) => {
    const container = document.createElement('div')
    container.className = 'note-mermaid'
    container.dataset['type'] = 'mermaid'
    container.dataset['status'] = 'loading'
    const preview = document.createElement('div')
    preview.className = 'note-mermaid-preview'
    placeholder.classList.add('note-mermaid-source')
    container.append(preview)
    placeholder.replaceWith(container)
    container.append(placeholder)
    return {
      container,
      id: `note-preview-mermaid-${String(revision)}-${String(nextDiagramId++)}`,
      preview,
      source: placeholder.textContent.replace(/\n$/, ''),
    }
  })
}

async function renderMermaid(target: MermaidTarget, revision: number): Promise<void> {
  try {
    mermaid.initialize({ securityLevel: 'strict', startOnLoad: false })
    const { svg } = await mermaid.render(target.id, target.source)
    if (revision !== renderRevision) {
      document.getElementById(target.id)?.remove()
      return
    }
    target.preview.innerHTML = DOMPurify.sanitize(svg, {
      FORBID_TAGS: ['script', 'iframe', 'object'],
      USE_PROFILES: { svg: true, svgFilters: true },
    })
    target.container.dataset['status'] = 'ready'
  } catch (error: unknown) {
    document.getElementById(target.id)?.remove()
    if (revision !== renderRevision) {
      return
    }
    target.preview.textContent =
      error instanceof Error ? error.message : t('notes.editor.view.diagramError')
    target.container.dataset['status'] = 'error'
  }
}

function updatePreview(): void {
  const root = previewElement.value
  if (root === null) {
    return
  }
  renderRevision += 1
  const revision = renderRevision
  root.innerHTML = renderedHtml.value
  hydrateStaticPlugins(root)
  for (const target of prepareMermaidTargets(root, revision)) {
    void renderMermaid(target, revision)
  }
}

watch(renderedHtml, updatePreview, { flush: 'post' })
onMounted(updatePreview)
onBeforeUnmount(() => {
  renderRevision += 1
})
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, vuejs-accessibility/no-static-element-interactions -- 根节点用事件委托接管预览内互链点击，锚点本身已可键盘聚焦激活 -->
  <div
    ref="previewElement"
    :aria-label="t('notes.editor.view.previewLabel')"
    class="note-preview"
    data-test="note-preview"
    role="document"
    tabindex="0"
    @click="onWikilinkClick"
  />
</template>

<style scoped>
.note-preview {
  min-height: 420px;
  padding: var(--v-style-spacing-5) 0 64px;
  font-size: 16px;
  line-height: 1.75;
  overflow-wrap: anywhere;
  outline: none;

  &:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: 2px;
  }
}

/* 以下 :deep() 规则必须保持在顶层，不能写进 .note-preview 的嵌套规则里：
   Vue 的 scoped 转换不会合并嵌套父选择器，嵌套写法会多注入一层 [data-v-*]，
   导致匹配不到 v-html 渲染出的 Markdown 子节点。 */
.note-preview > :deep(*:first-child) {
  margin-top: 0;
}

.note-preview :deep(h1),
.note-preview :deep(h2),
.note-preview :deep(h3) {
  margin-block: 1.5em 0.5em;
  line-height: 1.35;
}

.note-preview :deep(p) {
  margin-block: 0.75em;
}

.note-preview :deep(ul),
.note-preview :deep(ol) {
  padding-inline-start: var(--v-style-spacing-6);
}

.note-preview :deep(blockquote) {
  padding-left: var(--v-style-spacing-4);
  border-left: 3px solid rgb(var(--v-theme-primary));
}

.note-preview :deep(pre) {
  padding: var(--v-style-spacing-3);
  overflow-x: auto;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-on-surface), 0.06);
  border-radius: var(--v-style-radius-md);
}

.note-preview :deep(img),
.note-preview :deep(svg) {
  max-width: 100%;
}

.note-preview :deep(.note-mermaid-preview) {
  margin-block: var(--v-style-spacing-3);
  overflow-x: auto;
}

.note-preview :deep(a.note-wikilink) {
  color: rgb(var(--v-theme-primary));
  text-decoration: none;
  border-bottom: 1px dashed currentcolor;
  cursor: pointer;
}

.note-preview :deep(.note-wikilink-ambiguous) {
  color: rgb(var(--v-theme-warning));
}

.note-preview :deep(span.note-wikilink-broken) {
  color: rgb(var(--v-theme-error));
  border-bottom: 1px dashed currentcolor;
}

.note-preview :deep(a.note-wikilink.note-wikilink-remote) {
  color: rgb(var(--v-theme-secondary));
}

.note-preview :deep(a.note-wikilink.note-wikilink-remote.note-wikilink-ambiguous) {
  color: rgb(var(--v-theme-warning));
}

.note-preview :deep(span.note-wikilink.note-wikilink-remote.note-wikilink-broken) {
  color: rgb(var(--v-theme-error));
  border-bottom: 1px dashed currentcolor;
}

@media (width <= 600px) {
  .note-preview {
    min-height: 360px;
    padding-bottom: var(--v-style-spacing-8);
  }
}
</style>
