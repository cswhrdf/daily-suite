<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import { search, type SearchResponse } from '@/api/search'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import { useUiStore } from '@/stores/ui'
import { formatCalendarDateTime, localDayKey } from '@/utils/calendar'
import { formatTodoDate } from '@/utils/todos'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [open: boolean]
}>()

interface SearchResultItem {
  key: string
  icon: string
  title: string
  subtitle: string
  location?: RouteLocationRaw
  stickyNoteSearch?: string
}

const { locale, t } = useI18n()
const { smAndDown } = useDisplay()
const router = useRouter()
const uiStore = useUiStore()
const query = ref('')
const searchInput = ref<{ focus: () => void } | null>(null)
const results = ref<SearchResponse>(emptyResults())
const loading = ref(false)
const requestError = ref<ApiError | null>(null)
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let abortController: AbortController | null = null
let requestSequence = 0

function emptyResults(): SearchResponse {
  return {
    sticky_notes: { items: [], total: 0 },
    todos: { items: [], total: 0 },
    events: { items: [], total: 0 },
    notes: { items: [], total: 0 },
  }
}

function noteSearch(note: SearchResponse['sticky_notes']['items'][number]): string {
  // 采用关键字定位而非直接编辑，让用户先看到便签上下文，再决定是否修改。
  return (note.title.trim() || note.content.trim() || query.value.trim()).slice(0, 80)
}

const groups = computed(() => [
  {
    key: 'sticky_notes',
    title: t('globalSearch.groups.memos'),
    items: results.value.sticky_notes.items.map((note) => ({
      key: `note-${String(note.id)}`,
      icon: 'mdi-note-text-outline',
      title: note.title.trim() || t('stickyNotes.card.untitled'),
      subtitle: note.content,
      stickyNoteSearch: noteSearch(note),
    })),
    total: results.value.sticky_notes.total,
  },
  {
    key: 'notes',
    title: t('globalSearch.groups.notes'),
    items: results.value.notes.items.map((note) => ({
      key: `md-note-${String(note.id)}`,
      icon: 'mdi-notebook-outline',
      title: note.title.trim(),
      // 纯文本索引即正文摘要，截断到一行可读长度，完整内容在笔记页查看。
      subtitle: note.content_text.slice(0, 80),
      location: { path: '/notes', query: { note: String(note.id) } },
    })),
    total: results.value.notes.total,
  },
  {
    key: 'todos',
    title: t('globalSearch.groups.todos'),
    items: results.value.todos.items.map((todo) => ({
      key: `todo-${String(todo.id)}`,
      icon: 'mdi-checkbox-marked-circle-outline',
      title: todo.title,
      subtitle:
        todo.due_at === null
          ? t(`todos.status.${todo.status}`)
          : `${t(`todos.status.${todo.status}`)} · ${formatTodoDate(todo.due_at, locale.value)}`,
      location: { path: '/todos', query: { todo: String(todo.id) } },
    })),
    total: results.value.todos.total,
  },
  {
    key: 'events',
    title: t('globalSearch.groups.events'),
    items: results.value.events.items.map((event) => ({
      key: `event-${String(event.id)}`,
      icon: 'mdi-calendar-outline',
      title: event.title,
      subtitle: formatCalendarDateTime(event.starts_at, event.all_day, locale.value),
      // 日历已有日期深链，落在日程开始日并使用日视图，避免伪造不存在的主键详情路由。
      location: {
        path: '/calendar',
        query: { date: localDayKey(event.starts_at), view: 'day' },
      },
    })),
    total: results.value.events.total,
  },
])
const hasResults = computed(() => groups.value.some((group) => group.items.length > 0))
const needsMoreCharacters = computed(() => Array.from(query.value.trim()).length < 2)

function focusSearchInput(): void {
  void nextTick(() => {
    searchInput.value?.focus()
  })
}

function cancelPending(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  abortController?.abort()
  abortController = null
}

async function executeSearch(keyword: string, sequence: number): Promise<void> {
  const controller = new AbortController()
  abortController = controller
  try {
    const response = await search({ q: keyword }, controller.signal)
    if (sequence === requestSequence) {
      results.value = response
    }
  } catch (error: unknown) {
    if (sequence === requestSequence) {
      requestError.value = error as ApiError
    }
  } finally {
    if (sequence === requestSequence) {
      loading.value = false
      abortController = null
    }
  }
}

function scheduleSearch(): void {
  cancelPending()
  const sequence = ++requestSequence
  const keyword = query.value.trim()
  requestError.value = null
  results.value = emptyResults()
  if (Array.from(keyword).length < 2) {
    loading.value = false
    return
  }
  loading.value = true
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void executeSearch(keyword, sequence)
  }, 300)
}

function retry(): void {
  cancelPending()
  const keyword = query.value.trim()
  if (Array.from(keyword).length < 2) {
    return
  }
  requestError.value = null
  loading.value = true
  void executeSearch(keyword, ++requestSequence)
}

function selectResult(item: SearchResultItem): void {
  emit('update:modelValue', false)
  if (item.stickyNoteSearch !== undefined) {
    uiStore.openStickyNotes({ search: item.stickyNoteSearch })
    return
  }
  if (item.location !== undefined) {
    void router.push(item.location)
  }
}

watch(query, scheduleSearch)
watch(
  () => props.modelValue,
  (open) => {
    cancelPending()
    requestSequence += 1
    loading.value = false
    requestError.value = null
    results.value = emptyResults()
    if (open) {
      query.value = ''
    }
  },
)
onBeforeUnmount(() => {
  cancelPending()
  requestSequence += 1
})
</script>

<template>
  <v-dialog
    :fullscreen="smAndDown"
    max-width="760"
    :model-value="modelValue"
    :rounded="smAndDown ? '0' : 'lg'"
    scrollable
    @after-enter="focusSearchInput"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <v-card class="global-search-dialog" :rounded="smAndDown ? '0' : 'lg'">
      <v-card-item class="global-search-heading">
        <div>
          <p class="global-search-eyebrow">DAILY-SUITE · SEARCH</p>
          <h2 class="text-h5">{{ t('globalSearch.title') }}</h2>
        </div>
        <v-btn
          :aria-label="t('globalSearch.close')"
          icon="mdi-close"
          variant="text"
          @click="emit('update:modelValue', false)"
        />
      </v-card-item>
      <v-divider />
      <div class="global-search-input">
        <v-text-field
          ref="searchInput"
          v-model="query"
          clearable
          color="secondary"
          data-test="global-search-input"
          hide-details
          :label="t('globalSearch.label')"
          :placeholder="t('globalSearch.placeholder')"
          prepend-inner-icon="mdi-magnify"
          rounded="lg"
          variant="outlined"
        />
      </div>
      <v-progress-linear
        v-if="loading"
        :aria-label="t('globalSearch.loading')"
        color="secondary"
        indeterminate
      />
      <v-card-text class="global-search-results">
        <app-error-state
          v-if="requestError !== null"
          :message="requestError.message"
          @retry="retry"
        />
        <app-empty-state
          v-else-if="needsMoreCharacters"
          :description="t('globalSearch.minimumDescription')"
          icon="mdi-magnify"
          :title="t('globalSearch.minimum')"
        />
        <app-empty-state
          v-else-if="!loading && !hasResults"
          :description="t('globalSearch.emptyDescription', { query: query.trim() })"
          icon="mdi-file-search-outline"
          :title="t('globalSearch.empty')"
        />
        <div v-else class="global-search-groups">
          <section v-for="group in groups" :key="group.key" class="global-search-group">
            <header v-if="group.items.length > 0" class="global-search-group-heading">
              <h3>{{ group.title }}</h3>
              <span>{{ t('globalSearch.resultCount', { count: group.total }) }}</span>
            </header>
            <v-list v-if="group.items.length > 0" bg-color="transparent" density="comfortable">
              <v-list-item
                v-for="item in group.items"
                :key="item.key"
                class="global-search-result"
                :data-test="`search-result-${item.key}`"
                :prepend-icon="item.icon"
                rounded="lg"
                :subtitle="item.subtitle"
                :title="item.title"
                @click="selectResult(item)"
              >
                <template #append>
                  <v-icon aria-hidden="true" color="secondary" icon="mdi-arrow-top-right" />
                </template>
              </v-list-item>
            </v-list>
          </section>
        </div>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.global-search-dialog {
  min-height: min(640px, 80vh);
  background: rgb(var(--v-theme-surface));
}

.global-search-heading {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
}

.global-search-eyebrow {
  margin-block-end: 4px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  letter-spacing: 2px;
}

.global-search-input {
  padding: 20px 24px;
}

.global-search-results {
  min-height: 320px;
  padding-block-start: 8px;
}

.global-search-groups,
.global-search-group {
  display: grid;
  gap: 12px;
}

.global-search-groups {
  gap: 24px;
}

.global-search-group-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-inline: 8px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.global-search-group-heading h3 {
  color: rgb(var(--v-theme-on-surface));
  font-size: 15px;
}

.global-search-result {
  border: var(--v-style-border-transparent);
}

.global-search-result:hover,
.global-search-result:focus-visible {
  background: rgb(var(--v-theme-secondary-container));
  border-color: rgb(var(--v-theme-secondary));
}
</style>
