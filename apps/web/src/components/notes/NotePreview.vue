<script setup lang="ts">
import DOMPurify from 'dompurify'
import katex from 'katex'
import MarkdownIt from 'markdown-it'
import mermaid from 'mermaid'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  configureBlockMarkersMarkdown,
  configureHtmlMarkdown,
  configureMathMarkdown,
  configureMermaidMarkdown,
  configureWikilinkMarkdown,
  PLUGIN_KEY_HTML_STYLE,
  PLUGIN_KEY_MATH,
  PLUGIN_KEY_MERMAID,
  sanitizeNoteHtml,
  type WikilinkResolvers,
} from '@/components/notes/extensions'
import { attributeText, parseNoteIdList } from '@/utils/noteGraph'
import { countBlockId, extractBlockContent } from '@/utils/noteBlocks'
import {
  extractMarkdownSection,
  resolveOwnTarget,
  resolveSharedTarget,
} from '@/utils/noteResolution'

import 'katex/dist/katex.min.css'

interface PreviewOwnNote {
  id: number
  title: string
  content_md: string
}

interface PreviewSharedContent {
  title: string
  content_md: string
  resolved_plugins: Record<string, boolean>
}

const props = withDefaults(
  defineProps<{
    content: string
    noteIndex?: ReadonlyMap<string, readonly number[]>
    sharedIndex?: ReadonlyMap<string, readonly number[]>
    selfIndex?: ReadonlyMap<string, readonly number[]>
    ownPathIndex?: ReadonlyMap<string, readonly number[]>
    sharedPathIndex?: ReadonlyMap<string, readonly number[]>
    ownNotes?: readonly PreviewOwnNote[]
    loadSharedContent?: ((id: number) => Promise<PreviewSharedContent>) | undefined
    sharedBlockCount?: ((id: number, blockId: string) => number | undefined) | undefined
    sourceKey?: string
    currentUsername?: string
    pluginKeys?: readonly string[]
  }>(),
  {
    noteIndex: () => new Map<string, readonly number[]>(),
    sharedIndex: () => new Map<string, readonly number[]>(),
    selfIndex: () => new Map<string, readonly number[]>(),
    ownPathIndex: () => new Map<string, readonly number[]>(),
    sharedPathIndex: () => new Map<string, readonly number[]>(),
    ownNotes: () => [],
    loadSharedContent: undefined,
    sharedBlockCount: undefined,
    sourceKey: '',
    currentUsername: '',
    pluginKeys: () => [],
  },
)

const emit = defineEmits<{
  'open-note': [id: number, anchor?: string, blockId?: string]
  'open-shared-note': [id: number, anchor?: string, blockId?: string]
  'open-shared-search': [username: string, title: string]
  'ambiguous-title': [title: string, candidates: number[], anchor?: string, blockId?: string]
}>()

const MAX_EMBED_DEPTH = 3
const EMBED_COLLAPSE_LINE_THRESHOLD = 12
let nextDiagramId = 0

interface MermaidTarget {
  container: HTMLElement
  id: string
  preview: HTMLElement
  source: string
}

interface EmbedState {
  depth: number
  path: ReadonlySet<string>
  pluginKeys: readonly string[]
}

interface EmbedRenderContext {
  state: EmbedState
  revision: number
}

interface EmbedTargetInfo {
  kind: 'own' | 'shared' | 'unresolved'
  id: number | null
  title: string
  label: string
  anchor: string | null
  blockId: string | null
  username: string | null
  reason: 'missing' | 'ambiguous' | null
}

const { t } = useI18n()
const previewElement = ref<HTMLElement | null>(null)
// 预览根在每次渲染时会被 innerHTML 重写，故在 setup 期创建并重复挂载同一个 live region 节点。
const announceRegion = document.createElement('span')
announceRegion.className = 'note-preview-announce'
announceRegion.dataset['test'] = 'note-block-announce'
announceRegion.setAttribute('aria-live', 'polite')
announceRegion.setAttribute('aria-atomic', 'true')
const embedContexts = new WeakMap<HTMLElement, EmbedRenderContext>()
let renderRevision = 0

const ownNotesById = computed(() => new Map(props.ownNotes.map((note) => [note.id, note] as const)))

const wikilinkResolvers = computed<WikilinkResolvers>(() => ({
  resolveOwn: (title) => resolveOwnTarget(title, props.noteIndex, props.ownPathIndex),
  resolveShared: (username, title) =>
    resolveSharedTarget(username, title, props.sharedIndex, props.sharedPathIndex),
  resolveSelf: (title) => resolveOwnTarget(title, props.selfIndex, props.ownPathIndex),
  currentUsername: props.currentUsername,
  checkBlock: (target, blockId) => {
    if (target.kind === 'own') {
      const note = ownNotesById.value.get(target.id)
      if (note === undefined) {
        return 'unknown'
      }
      const count = countBlockId(note.content_md, blockId)
      return count === 0 ? 'missing' : count > 1 ? 'duplicate' : 'ok'
    }
    const count = props.sharedBlockCount?.(target.id, blockId)
    if (count === undefined) {
      return 'unknown'
    }
    return count === 0 ? 'missing' : count > 1 ? 'duplicate' : 'ok'
  },
}))

function sanitizeRenderedHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    FORBID_ATTR: ['style'],
    FORBID_CONTENTS: ['script', 'iframe', 'object', 'style'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'style'],
  })
}

function renderMarkdown(content: string, pluginKeys: readonly string[]): string {
  const enabled = new Set(pluginKeys)
  const parser = new MarkdownIt({
    html: enabled.has(PLUGIN_KEY_HTML_STYLE),
    linkify: true,
  })
  configureBlockMarkersMarkdown(parser)
  configureWikilinkMarkdown(parser, wikilinkResolvers.value)
  if (enabled.has(PLUGIN_KEY_MATH)) {
    configureMathMarkdown(parser)
  }
  if (enabled.has(PLUGIN_KEY_MERMAID)) {
    configureMermaidMarkdown(parser)
  }
  if (enabled.has(PLUGIN_KEY_HTML_STYLE)) {
    configureHtmlMarkdown(parser)
  }
  return sanitizeRenderedHtml(parser.render(content))
}

const renderedHtml = computed(() => renderMarkdown(props.content, props.pluginKeys))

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

function readBlock(anchorElement: Element): string | null {
  const raw = anchorElement.getAttribute('data-note-block')
  return raw === null || raw === '' ? null : raw
}

function emitOpenNote(id: number, anchor: string | null, blockId: string | null): void {
  if (blockId === null) {
    if (anchor === null) {
      emit('open-note', id)
    } else {
      emit('open-note', id, anchor)
    }
    return
  }
  emit('open-note', id, anchor ?? undefined, blockId)
}

function emitOpenSharedNote(id: number, anchor: string | null, blockId: string | null): void {
  if (blockId === null) {
    if (anchor === null) {
      emit('open-shared-note', id)
    } else {
      emit('open-shared-note', id, anchor)
    }
    return
  }
  emit('open-shared-note', id, anchor ?? undefined, blockId)
}

function onWikilinkClick(event: MouseEvent): void {
  const anchor = (event.target as Element).closest('a.note-wikilink')
  if (anchor === null) {
    return
  }
  event.preventDefault()
  const noteAnchor = readAnchor(anchor)
  const blockId = readBlock(anchor)
  const sharedNoteId = anchor.getAttribute('data-shared-note-id')
  if (sharedNoteId !== null) {
    emitOpenSharedNote(Number(sharedNoteId), noteAnchor, blockId)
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
    emitOpenNote(Number(noteId), noteAnchor, blockId)
    return
  }
  const title = attributeText(anchor.getAttribute('data-note-title'))
  const ids = parseNoteIdList(anchor.getAttribute('data-note-ids'))
  if (blockId === null) {
    if (noteAnchor === null) {
      emit('ambiguous-title', title, ids)
    } else {
      emit('ambiguous-title', title, ids, noteAnchor)
    }
    return
  }
  emit('ambiguous-title', title, ids, noteAnchor ?? undefined, blockId)
}

function enabledPluginKeysOf(plugins: Record<string, boolean>): string[] {
  return Object.entries(plugins)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort()
}

function readEmbedInfo(figure: HTMLElement): EmbedTargetInfo {
  const rawKind = figure.dataset['embedKind']
  const kind = rawKind === 'own' || rawKind === 'shared' ? rawKind : 'unresolved'
  const rawId = kind === 'shared' ? figure.dataset['sharedNoteId'] : figure.dataset['noteId']
  const parsedId = Number(rawId ?? Number.NaN)
  const id = Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null
  const rawReason = figure.dataset['embedReason']
  const reason = rawReason === 'missing' || rawReason === 'ambiguous' ? rawReason : null
  const title = figure.dataset['embedTitle'] ?? ''
  return {
    kind,
    id,
    title,
    label: figure.dataset['embedLabel'] ?? title,
    anchor: figure.dataset['embedAnchor'] ?? null,
    blockId: figure.dataset['embedBlock'] ?? null,
    username: figure.dataset['embedUsername'] ?? null,
    reason,
  }
}

function embedTargetHref(info: EmbedTargetInfo): string {
  const idText = String(info.id)
  const base = info.kind === 'shared' ? `/notes/shared/${idText}` : `/notes?note=${idText}`
  const params: string[] = []
  if (info.anchor !== null) {
    params.push(`anchor=${encodeURIComponent(info.anchor)}`)
  }
  if (info.blockId !== null) {
    params.push(`block=${encodeURIComponent(info.blockId)}`)
  }
  if (params.length === 0) {
    return base
  }
  return `${base}${info.kind === 'shared' ? '?' : '&'}${params.join('&')}`
}

function buildEmbedHeader(info: EmbedTargetInfo): HTMLElement {
  const header = document.createElement('div')
  header.className = 'note-embed-header'
  const badge = document.createElement('span')
  badge.className = 'note-embed-badge'
  badge.setAttribute('aria-hidden', 'true')
  badge.textContent = t('notes.embed.badge')
  header.append(badge)
  const displayLabel = info.label === '' ? info.title : info.label
  if (info.kind === 'unresolved' || info.id === null) {
    const span = document.createElement('span')
    span.className = 'note-embed-title note-embed-title-broken'
    span.textContent = displayLabel
    header.append(span)
  } else {
    const link = document.createElement('a')
    link.className =
      info.kind === 'shared'
        ? 'note-embed-title note-wikilink note-wikilink-remote'
        : 'note-embed-title note-wikilink'
    link.textContent = displayLabel
    link.setAttribute('href', embedTargetHref(info))
    if (info.kind === 'shared') {
      link.setAttribute('data-shared-note-id', String(info.id))
    } else {
      link.setAttribute('data-note-id', String(info.id))
    }
    if (info.anchor !== null) {
      link.setAttribute('data-note-anchor', info.anchor)
    }
    if (info.blockId !== null) {
      link.setAttribute('data-note-block', info.blockId)
    }
    header.append(link)
  }
  if (info.username !== null) {
    const origin = document.createElement('span')
    origin.className = 'note-embed-origin'
    origin.textContent = `@${info.username}`
    header.append(origin)
  }
  return header
}

function renderEmbedFallback(
  figure: HTMLElement,
  info: EmbedTargetInfo,
  state: 'error' | 'broken' | 'cycle' | 'too-deep',
  icon: string,
  message: string,
  retry = false,
): void {
  figure.innerHTML = ''
  figure.append(buildEmbedHeader(info))
  figure.dataset['embedState'] = state
  figure.removeAttribute('aria-busy')
  const fallback = document.createElement('div')
  fallback.className = 'note-embed-fallback'
  const iconElement = document.createElement('span')
  iconElement.className = `note-embed-icon mdi ${icon}`
  iconElement.setAttribute('aria-hidden', 'true')
  const text = document.createElement('span')
  text.className = 'note-embed-fallback-text'
  text.textContent = message
  fallback.append(iconElement, text)
  if (retry) {
    const retryButton = document.createElement('button')
    retryButton.type = 'button'
    retryButton.className = 'note-embed-action'
    retryButton.dataset['embedRetry'] = 'true'
    retryButton.textContent = t('notes.embed.retry')
    fallback.append(retryButton)
  }
  figure.append(fallback)
}

function renderEmbedLoading(figure: HTMLElement, info: EmbedTargetInfo): void {
  figure.innerHTML = ''
  figure.append(buildEmbedHeader(info))
  figure.dataset['embedState'] = 'loading'
  figure.setAttribute('aria-busy', 'true')
  const skeleton = document.createElement('div')
  skeleton.className = 'note-embed-body note-embed-skeleton'
  skeleton.setAttribute('aria-hidden', 'true')
  for (const width of ['wide', 'narrow']) {
    const line = document.createElement('span')
    line.className = `note-embed-skeleton-line note-embed-skeleton-line-${width}`
    skeleton.append(line)
  }
  figure.append(skeleton)
  const status = document.createElement('span')
  status.className = 'note-embed-sr-only'
  status.setAttribute('role', 'status')
  status.textContent = t('notes.embed.loading')
  figure.append(status)
}

function setupEmbedCollapse(
  figure: HTMLElement,
  body: HTMLElement,
  content: string,
  depth: number,
): void {
  if (depth !== 1) {
    return
  }
  const lineCount = content.split('\n').filter((line) => line.trim() !== '').length
  const overflows =
    body.scrollHeight > body.clientHeight || lineCount > EMBED_COLLAPSE_LINE_THRESHOLD
  if (!overflows) {
    return
  }
  figure.dataset['embedCollapsible'] = 'true'
  figure.dataset['embedExpanded'] = 'false'
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'note-embed-toggle'
  toggle.dataset['embedToggle'] = 'true'
  toggle.setAttribute('aria-expanded', 'false')
  toggle.textContent = t('notes.embed.expand')
  figure.append(toggle)
}

function renderEmbedReady(
  figure: HTMLElement,
  info: EmbedTargetInfo,
  content: string,
  pluginKeys: readonly string[],
  state: EmbedState,
  revision: number,
): void {
  figure.innerHTML = ''
  figure.append(buildEmbedHeader(info))
  figure.dataset['embedState'] = 'ready'
  figure.dataset['embedDepth'] = String(state.depth)
  figure.removeAttribute('aria-busy')
  const body = document.createElement('div')
  body.className = 'note-embed-body'
  body.innerHTML = renderMarkdown(content, pluginKeys)
  figure.append(body)
  hydrateStaticPlugins(body)
  const mermaidTargets = prepareMermaidTargets(body, revision)
  hydrateEmbeds(
    body,
    {
      depth: state.depth + 1,
      path: new Set([...state.path, `${info.kind}-${String(info.id)}`]),
      pluginKeys,
    },
    revision,
  )
  for (const target of mermaidTargets) {
    void renderMermaid(target, revision)
  }
  setupEmbedCollapse(figure, body, content, state.depth)
}

function contentForEmbed(content: string, anchor: string | null, blockId: string | null): string {
  const scoped = anchor === null ? content : (extractMarkdownSection(content, anchor) ?? content)
  if (blockId === null) {
    return scoped
  }
  return extractBlockContent(scoped, blockId) ?? scoped
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'kind' in error &&
    (error as { kind?: unknown }).kind === 'not_found'
  )
}

function hydrateEmbed(figure: HTMLElement, state: EmbedState, revision: number): void {
  const info = readEmbedInfo(figure)
  embedContexts.set(figure, { state, revision })
  figure.setAttribute('aria-label', t('notes.embed.ariaLabel', { title: info.label || info.title }))
  if (info.kind === 'unresolved' || info.id === null) {
    figure.dataset['embedReason'] = info.reason ?? 'missing'
    renderEmbedFallback(
      figure,
      info,
      'broken',
      'mdi-link-variant-off',
      t('notes.embed.broken', { title: info.title || info.label }),
    )
    return
  }
  const targetKey = `${info.kind}-${String(info.id)}`
  if (state.path.has(targetKey)) {
    const isSelf = state.depth === 1 && props.sourceKey === targetKey
    figure.dataset['embedReason'] = isSelf ? 'self' : 'cycle'
    renderEmbedFallback(
      figure,
      info,
      'cycle',
      'mdi-sync-off',
      isSelf ? t('notes.embed.self') : t('notes.embed.cycle'),
    )
    return
  }
  if (state.depth > MAX_EMBED_DEPTH) {
    figure.dataset['embedReason'] = 'too-deep'
    renderEmbedFallback(
      figure,
      info,
      'too-deep',
      'mdi-layers-triple-outline',
      t('notes.embed.tooDeep'),
    )
    return
  }
  if (info.kind === 'own') {
    const note = ownNotesById.value.get(info.id)
    if (note === undefined) {
      renderEmbedFallback(
        figure,
        info,
        'broken',
        'mdi-link-variant-off',
        t('notes.embed.broken', { title: info.title || info.label }),
      )
      return
    }
    renderEmbedReady(
      figure,
      info,
      contentForEmbed(note.content_md, info.anchor, info.blockId),
      state.pluginKeys,
      state,
      revision,
    )
    return
  }
  const loader = props.loadSharedContent
  if (loader === undefined) {
    renderEmbedFallback(
      figure,
      info,
      'broken',
      'mdi-link-variant-off',
      t('notes.embed.broken', { title: info.title || info.label }),
    )
    return
  }
  renderEmbedLoading(figure, info)
  void loader(info.id)
    .then((detail) => {
      if (revision !== renderRevision || !figure.isConnected) {
        return
      }
      renderEmbedReady(
        figure,
        info,
        contentForEmbed(detail.content_md, info.anchor, info.blockId),
        enabledPluginKeysOf(detail.resolved_plugins),
        state,
        revision,
      )
    })
    .catch((error: unknown) => {
      if (revision !== renderRevision || !figure.isConnected) {
        return
      }
      if (isNotFoundError(error)) {
        renderEmbedFallback(
          figure,
          info,
          'broken',
          'mdi-link-variant-off',
          t('notes.embed.broken', { title: info.title || info.label }),
        )
        return
      }
      renderEmbedFallback(
        figure,
        info,
        'error',
        'mdi-link-variant-off',
        t('notes.embed.error'),
        true,
      )
    })
}

function hydrateEmbeds(root: HTMLElement, state: EmbedState, revision: number): void {
  for (const figure of [...root.querySelectorAll<HTMLElement>('[data-note-embed]')]) {
    hydrateEmbed(figure, state, revision)
  }
}

function retryEmbed(retryButton: HTMLElement): void {
  const figure = retryButton.closest<HTMLElement>('figure.note-embed')
  if (figure === null) {
    return
  }
  const context = embedContexts.get(figure)
  if (context === undefined) {
    return
  }
  hydrateEmbed(figure, context.state, context.revision)
}

function toggleEmbed(toggle: HTMLElement): void {
  const figure = toggle.closest<HTMLElement>('figure.note-embed')
  if (figure === null) {
    return
  }
  const expanded = figure.dataset['embedExpanded'] === 'true'
  figure.dataset['embedExpanded'] = expanded ? 'false' : 'true'
  toggle.setAttribute('aria-expanded', expanded ? 'false' : 'true')
  toggle.textContent = expanded ? t('notes.embed.expand') : t('notes.embed.collapse')
}

function onPreviewClick(event: MouseEvent): void {
  const target = event.target as Element
  const toggle = target.closest<HTMLElement>('[data-embed-toggle]')
  if (toggle !== null) {
    event.preventDefault()
    toggleEmbed(toggle)
    return
  }
  const retry = target.closest<HTMLElement>('[data-embed-retry]')
  if (retry !== null) {
    event.preventDefault()
    retryEmbed(retry)
    return
  }
  onWikilinkClick(event)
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
  const mermaidTargets = prepareMermaidTargets(root, revision)
  hydrateEmbeds(
    root,
    {
      depth: 1,
      path: new Set(props.sourceKey === '' ? [] : [props.sourceKey]),
      pluginKeys: props.pluginKeys,
    },
    revision,
  )
  for (const target of mermaidTargets) {
    void renderMermaid(target, revision)
  }
  root.append(announceRegion)
}

watch(
  [
    renderedHtml,
    () => props.ownNotes,
    () => props.ownPathIndex,
    () => props.sharedPathIndex,
    () => props.sourceKey,
  ],
  updatePreview,
  { flush: 'post' },
)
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
    @click="onPreviewClick"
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

.note-preview :deep(.note-block-marker) {
  display: none;
}

.note-preview :deep(a.note-wikilink:focus-visible) {
  border-radius: var(--v-style-radius-sm);
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.note-preview :deep(.note-wikilink-block-marker) {
  margin-inline-start: 2px;
  font-size: 0.72em;
  opacity: 0.75;
  vertical-align: super;
}

.note-preview :deep(.note-wikilink-block-ambiguous) {
  color: rgb(var(--v-theme-warning));
  border-bottom: 1px dashed currentcolor;
}

.note-preview :deep(.note-block-highlight) {
  background: rgb(var(--v-theme-primary), 0.06);
  border-radius: var(--v-style-radius-md);
  box-shadow: inset 2px 0 0 0 rgb(var(--v-theme-secondary));
  scroll-margin-block: var(--v-style-spacing-6);
  animation: note-block-highlight-fade 2400ms ease-out both;
}

@keyframes note-block-highlight-fade {
  0% {
    background-color: rgb(var(--v-theme-primary), 0);
  }

  8.33% {
    background-color: rgb(var(--v-theme-primary), 0.2);
  }

  75% {
    background-color: rgb(var(--v-theme-primary), 0.2);
  }

  100% {
    background-color: rgb(var(--v-theme-primary), 0.06);
  }
}

.note-preview :deep(.note-block-highlight:focus) {
  outline: none;
}

.note-preview :deep(figure.note-embed) {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-2);
  min-width: 0;
  margin: var(--v-style-spacing-4) 0;
  padding: var(--v-style-spacing-3) var(--v-style-spacing-4);
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-subtle);
  border-left: 3px solid rgb(var(--v-theme-primary), 0.35);
  border-radius: var(--v-style-radius-lg);
}

.note-preview :deep(figure.note-embed[data-embed-depth='2']) {
  padding: var(--v-style-spacing-3);
  background: rgb(var(--v-theme-surface-variant));
  border: var(--v-style-border-divider);
  border-radius: var(--v-style-radius-md);
}

.note-preview :deep(figure.note-embed[data-embed-depth='3']) {
  padding: var(--v-style-spacing-2) var(--v-style-spacing-3);
  background: transparent;
  border: var(--v-style-border-dashed);
  border-radius: var(--v-style-radius-md);
}

.note-preview :deep(figure.note-embed[data-embed-state='broken']),
.note-preview :deep(figure.note-embed[data-embed-state='error']),
.note-preview :deep(figure.note-embed[data-embed-state='cycle']),
.note-preview :deep(figure.note-embed[data-embed-state='too-deep']) {
  padding: 10px 12px;
  background: transparent;
  border: var(--v-style-border-dashed);
  border-radius: var(--v-style-radius-lg);
}

.note-preview :deep(figure.note-embed figure.note-embed[data-embed-state='broken']),
.note-preview :deep(figure.note-embed figure.note-embed[data-embed-state='error']),
.note-preview :deep(figure.note-embed figure.note-embed[data-embed-state='cycle']),
.note-preview :deep(figure.note-embed figure.note-embed[data-embed-state='too-deep']) {
  border-radius: var(--v-style-radius-md);
}

.note-preview :deep(.note-embed-header) {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-width: 0;
}

.note-preview :deep(.note-embed-badge) {
  flex: none;
  padding: 2px 6px;
  font-size: 11px;
  line-height: 1;
  color: rgb(var(--v-theme-on-surface-variant));
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-sm);
}

.note-preview :deep(figure.note-embed[data-embed-depth='2'] .note-embed-badge),
.note-preview :deep(figure.note-embed[data-embed-depth='3'] .note-embed-badge) {
  background: transparent;
  border: var(--v-style-border-subtle);
}

.note-preview :deep(.note-embed-title) {
  min-width: 0;
  overflow: hidden;
  font-size: 14px;
  font-weight: 500;
  color: rgb(var(--v-theme-primary));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-preview :deep(figure.note-embed[data-embed-depth='2'] .note-embed-title),
.note-preview :deep(figure.note-embed[data-embed-depth='3'] .note-embed-title) {
  font-size: 13px;
  font-weight: 500;
}

.note-preview :deep(a.note-embed-title) {
  text-decoration: none;
  border-bottom: none;
  cursor: pointer;
}

.note-preview :deep(.note-embed-title-broken) {
  color: rgb(var(--v-theme-error));
  border-bottom: 1px dashed currentcolor;
}

.note-preview :deep(.note-embed-origin) {
  flex: none;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-preview :deep(.note-embed-body) {
  position: relative;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 0.9375rem;
  line-height: 1.65;
}

.note-preview :deep(figure.note-embed[data-embed-depth='2'] > .note-embed-body) {
  font-size: 0.875rem;
  line-height: 1.6;
}

.note-preview :deep(figure.note-embed[data-embed-depth='3'] > .note-embed-body) {
  font-size: 0.875rem;
  line-height: 1.55;
}

.note-preview :deep(.note-embed-body > :first-child) {
  margin-top: 0;
}

.note-preview :deep(.note-embed-body > :last-child) {
  margin-bottom: 0;
}

.note-preview :deep(.note-embed-body h1),
.note-preview :deep(.note-embed-body h2),
.note-preview :deep(.note-embed-body h3),
.note-preview :deep(.note-embed-body h4),
.note-preview :deep(.note-embed-body h5),
.note-preview :deep(.note-embed-body h6) {
  margin-block: 0.75em 0.4em;
  font-size: 1.15em;
  line-height: 1.35;
}

.note-preview :deep(.note-embed-body p) {
  margin-block: 0.5em;
}

.note-preview :deep(.note-embed-body ul),
.note-preview :deep(.note-embed-body ol) {
  padding-inline-start: var(--v-style-spacing-5);
}

.note-preview :deep(.note-embed-body pre),
.note-preview :deep(.note-embed-body table) {
  max-width: 100%;
  overflow-x: auto;
}

.note-preview
  :deep(
    figure.note-embed[data-embed-collapsible='true'][data-embed-expanded='false'] .note-embed-body
  ) {
  max-height: 360px;
  overflow: hidden;
}

/* depth 2/3 仅按 max-height 截断，不提供展开按钮与渐变遮罩。 */
.note-preview
  :deep(figure.note-embed[data-embed-depth='2'][data-embed-state='ready'] .note-embed-body) {
  max-height: 240px;
  overflow: hidden;
}

.note-preview
  :deep(figure.note-embed[data-embed-depth='3'][data-embed-state='ready'] .note-embed-body) {
  max-height: 200px;
  overflow: hidden;
}

.note-preview
  :deep(
    figure.note-embed[data-embed-collapsible='true'][data-embed-expanded='false']
      .note-embed-body::after
  ) {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  height: 56px;
  pointer-events: none;
  content: '';
  background: linear-gradient(to bottom, transparent, rgb(var(--v-theme-surface)));
}

.note-preview :deep(.note-embed-toggle) {
  align-self: center;
  min-height: 40px;
  padding-inline: var(--v-style-spacing-3);
  font-size: 13px;
  color: rgb(var(--v-theme-primary));
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-sm);
}

.note-preview :deep(.note-embed-toggle:hover) {
  background: rgb(var(--v-theme-primary), 0.08);
}

.note-preview :deep(.note-embed-toggle:focus-visible),
.note-preview :deep(.note-embed-action:focus-visible) {
  border-radius: var(--v-style-radius-sm);
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.note-preview :deep(.note-embed-fallback) {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  font-size: 0.875rem;
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-preview :deep(.note-embed-icon) {
  flex: none;
  font-size: 16px;
}

.note-preview :deep(.note-embed-fallback-text) {
  flex: 1;
  min-width: 0;
}

.note-preview :deep(figure.note-embed[data-embed-state='broken'] .note-embed-icon),
.note-preview :deep(figure.note-embed[data-embed-state='error'] .note-embed-icon) {
  color: rgb(var(--v-theme-error));
}

.note-preview :deep(figure.note-embed[data-embed-state='cycle'] .note-embed-icon),
.note-preview :deep(figure.note-embed[data-embed-state='too-deep'] .note-embed-icon) {
  color: rgb(var(--v-theme-warning));
}

.note-preview :deep(.note-embed-action) {
  flex: none;
  padding: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-primary));
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-sm);
}

.note-preview :deep(.note-embed-skeleton) {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-2);
  min-height: 88px;
}

.note-preview :deep(.note-embed-skeleton-line) {
  height: 12px;
  background: rgb(var(--v-theme-on-surface), 0.08);
  border-radius: var(--v-style-radius-md);
  animation: note-embed-skeleton-pulse 1.2s ease-in-out infinite;
}

.note-preview :deep(.note-embed-skeleton-line-wide) {
  width: 80%;
}

.note-preview :deep(.note-embed-skeleton-line-narrow) {
  width: 60%;
}

.note-preview :deep(.note-embed-sr-only) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.note-preview :deep(.note-preview-announce) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@keyframes note-embed-skeleton-pulse {
  0%,
  100% {
    opacity: 0.45;
  }

  50% {
    opacity: 0.8;
  }
}

@media (prefers-reduced-motion: reduce) {
  .note-preview :deep(.note-block-highlight) {
    background: rgb(var(--v-theme-primary), 0.14);
    animation: none;
  }

  .note-preview :deep(.note-embed-skeleton-line) {
    animation: none;
  }
}

@media (width <= 600px) {
  .note-preview {
    min-height: 360px;
    padding-bottom: var(--v-style-spacing-8);
  }

  .note-preview :deep(figure.note-embed) {
    margin-block: var(--v-style-spacing-3);
    padding: var(--v-style-spacing-3);
  }

  .note-preview :deep(figure.note-embed[data-embed-depth='2']) {
    padding: var(--v-style-spacing-2);
  }

  .note-preview :deep(.note-embed-toggle) {
    align-self: stretch;
    min-height: 40px;
  }

  .note-preview
    :deep(
      figure.note-embed[data-embed-collapsible='true'][data-embed-expanded='false'] .note-embed-body
    ) {
    max-height: 300px;
  }

  .note-preview
    :deep(figure.note-embed[data-embed-depth='2'][data-embed-state='ready'] .note-embed-body) {
    max-height: 200px;
  }

  .note-preview
    :deep(figure.note-embed[data-embed-depth='3'][data-embed-state='ready'] .note-embed-body) {
    max-height: 168px;
  }
}
</style>
