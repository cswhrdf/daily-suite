<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { PLUGIN_KEY_HTML_STYLE, sanitizeNoteCss } from '@/components/notes/extensions'
import NotePreview from '@/components/notes/NotePreview.vue'

const props = defineProps<{ css: string }>()
const { t } = useI18n()

const PREVIEW_DEBOUNCE_MS = 300

/** 内置示例 Markdown：覆盖常见正文块与受控 class 结构化 HTML，仅用于预览样式效果。 */
const SAMPLE_MARKDOWN = [
  '# 一级标题 H1',
  '## 二级标题 H2',
  '### 三级标题 H3',
  '#### 四级标题 H4',
  '##### 五级标题 H5',
  '###### 六级标题 H6',
  '',
  '段落正文：用于预览样式效果的中文段落，包含 **加粗**、*斜体*、~~删除线~~、`行内代码` 与 [外部链接](https://example.com)。',
  '',
  '- 无序列表项一',
  '- 无序列表项二',
  '  - 嵌套列表项',
  '',
  '1. 有序列表项一',
  '2. 有序列表项二',
  '',
  '> 引用：这是一段引用文字，用于检查引用块样式。',
  '',
  '```css',
  '.note-info { padding: 12px; }',
  '```',
  '',
  '| 表头一 | 表头二 |',
  '| --- | --- |',
  '| 单元格 A | 单元格 B |',
  '',
  '---',
  '',
  '<section class="note-info">',
  '<div>受控 class 结构化 HTML · note-info</div>',
  '</section>',
  '',
  '<div class="note-warning">note-warning 提示块</div>',
  '',
  '<div class="note-error">note-error 提示块</div>',
  '',
  '<div class="note-success">note-success 提示块</div>',
  '',
  '段落内 <span class="note-highlight">高亮片段</span> 与 <span class="note-muted">弱化片段</span>。',
].join('\n')

const SAMPLE_PLUGIN_KEYS: readonly string[] = [PLUGIN_KEY_HTML_STYLE]

const debouncedCss = ref(props.css)
let debounceTimer: ReturnType<typeof setTimeout> | null = null

const styleCssList = computed<readonly string[]>(() => [debouncedCss.value])

const statusKind = computed<'empty' | 'sanitized' | 'ready'>(() => {
  if (debouncedCss.value.trim() === '') {
    return 'empty'
  }
  return sanitizeNoteCss(debouncedCss.value) === '' ? 'sanitized' : 'ready'
})

const statusText = computed(() => {
  if (statusKind.value === 'empty') {
    return t('notes.styles.preview.emptyCss')
  }
  if (statusKind.value === 'sanitized') {
    return t('notes.styles.preview.sanitizedEmpty')
  }
  return t('notes.styles.preview.sampleHint')
})

function clearDebounce(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
}

watch(
  () => props.css,
  (css) => {
    clearDebounce()
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      debouncedCss.value = css
    }, PREVIEW_DEBOUNCE_MS)
  },
)

onBeforeUnmount(clearDebounce)
</script>

<template>
  <section
    :aria-label="t('notes.styles.preview.ariaLabel')"
    class="style-preview"
    data-test="style-preview"
  >
    <header class="style-preview-header">
      <h2 class="style-preview-title">{{ t('notes.styles.preview.title') }}</h2>
      <v-chip
        color="secondary"
        data-test="style-preview-sample-badge"
        rounded="pill"
        size="x-small"
        variant="tonal"
      >
        {{ t('notes.styles.preview.sampleBadge') }}
      </v-chip>
    </header>
    <p
      class="style-preview-status"
      :class="{ 'style-preview-status-warning': statusKind === 'sanitized' }"
      data-test="style-preview-status"
      role="status"
    >
      <v-icon
        v-if="statusKind === 'sanitized'"
        aria-hidden="true"
        icon="mdi-alert-circle-outline"
        size="14"
      />
      {{ statusText }}
    </p>
    <div class="style-preview-body">
      <note-preview
        :content="SAMPLE_MARKDOWN"
        :plugin-keys="SAMPLE_PLUGIN_KEYS"
        :resolved-style-css-list="styleCssList"
      />
    </div>
  </section>
</template>

<style scoped>
.style-preview {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 280px;
  overflow: hidden;
}

.style-preview-header {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 36px;
  padding-inline: var(--v-style-spacing-5);
  border-bottom: var(--v-style-border-divider);
}

.style-preview-title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 14px;
  font-weight: 600;
}

.style-preview-status {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-1);
  align-items: center;
  padding: var(--v-style-spacing-2) var(--v-style-spacing-5);
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.style-preview-status-warning {
  color: rgb(var(--v-theme-warning));
}

.style-preview-body {
  flex: 1;
  min-height: 0;
  padding: var(--v-style-spacing-4) var(--v-style-spacing-5);
  overflow: auto;
}

/* 预览正文的高度与内边距由面板容器接管，其余排版沿用真实笔记预览。 */
.style-preview-body :deep(.note-preview) {
  min-height: 0;
  padding: 0;
}

@media (width <= 600px) {
  .style-preview {
    min-height: 240px;
  }

  .style-preview-header,
  .style-preview-status,
  .style-preview-body {
    padding-inline: var(--v-style-spacing-3);
  }
}
</style>
