<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import type { ApiError } from '@/api/errors'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useInitialStates } from '@/composables/useInitialStates'
import { useSnackbar } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import { formatDateTime } from '@/utils/format'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const store = useNotesStore()
const snackbar = useSnackbar()

function queryText(name: string): string {
  const value = route.query[name]
  return typeof value === 'string' ? value : ''
}

const search = ref(queryText('search'))
const author = ref(queryText('author'))
const filterTitle = ref(queryText('title'))
let debounceTimer: ReturnType<typeof setTimeout> | null = null

const { error: initialError, loading: initialLoading } = useInitialStates(
  () => store.sharedRequest,
  () => store.sharedNotes.length > 0,
)
const hasFilters = computed(
  () => search.value.trim() !== '' || author.value.trim() !== '' || filterTitle.value.trim() !== '',
)
const emptyTitle = computed(() =>
  hasFilters.value ? t('notes.sharing.list.filteredTitle') : t('notes.sharing.list.emptyTitle'),
)
const emptyDescription = computed(() =>
  hasFilters.value
    ? t('notes.sharing.list.filteredDescription')
    : t('notes.sharing.list.emptyDescription'),
)
const emptyIcon = computed(() => (hasFilters.value ? 'mdi-magnify' : 'mdi-share-variant-outline'))
const showRefreshing = computed(
  () => store.sharedRequest.status === 'refreshing' && store.sharedNotes.length > 0,
)
const showInlineError = computed(
  () => store.sharedRequest.error !== null && store.sharedNotes.length > 0,
)

function currentFilters(): { search: string; author: string; title: string } {
  return { search: search.value, author: author.value, title: filterTitle.value }
}

async function refresh(): Promise<void> {
  try {
    await store.fetchSharedNotes(currentFilters())
  } catch {
    // 错误由 sharedRequest 承载，首次失败走整页错误态，刷新失败走内联错误。
  }
}

function scheduleRefresh(): void {
  clearTimeout(debounceTimer ?? undefined)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void refresh()
  }, 300)
}

function clearFilters(): void {
  search.value = ''
  author.value = ''
  filterTitle.value = ''
}

async function loadMore(): Promise<void> {
  try {
    await store.loadMoreShared()
  } catch (error: unknown) {
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  }
}

function openEmptyAction(): void {
  if (hasFilters.value) {
    clearFilters()
  } else {
    void refresh()
  }
}

function isMine(authorId: number): boolean {
  return auth.me !== null && auth.me.id === authorId
}

function backToMine(): void {
  void router.push('/notes')
}

watch([search, author, filterTitle], scheduleRefresh)
onMounted(() => {
  void refresh()
})
onBeforeUnmount(() => {
  clearTimeout(debounceTimer ?? undefined)
})
</script>

<template>
  <section class="shared-notes-view">
    <header class="shared-notes-header">
      <div class="shared-notes-heading">
        <v-icon aria-hidden="true" color="primary" icon="mdi-share-variant-outline" size="24" />
        <div>
          <h1 class="shared-notes-title">{{ t('notes.sharing.list.title') }}</h1>
          <p class="shared-notes-subtitle">{{ t('notes.sharing.list.subtitle') }}</p>
        </div>
      </div>
      <v-spacer />
      <v-btn
        color="primary"
        data-test="shared-back-mine"
        prepend-icon="mdi-arrow-left"
        size="small"
        variant="text"
        @click="backToMine"
      >
        {{ t('notes.sharing.entry.backToMine') }}
      </v-btn>
      <span class="shared-notes-count" data-test="shared-notes-count">
        {{ t('notes.sharing.list.loaded', { count: store.sharedNotes.length }) }}
      </span>
      <v-btn
        :aria-label="t('notes.sharing.list.refresh')"
        data-test="shared-notes-refresh"
        icon="mdi-refresh"
        :loading="store.sharedRequest.status === 'refreshing'"
        size="small"
        :title="t('notes.sharing.list.refresh')"
        variant="text"
        @click="refresh"
      />
    </header>

    <div class="shared-notes-filters">
      <v-text-field
        v-model="search"
        class="shared-notes-filter-search"
        clearable
        data-test="shared-filter-search"
        density="compact"
        hide-details
        :label="t('notes.sharing.list.search')"
        prepend-inner-icon="mdi-magnify"
        variant="outlined"
      />
      <v-text-field
        v-model="author"
        clearable
        data-test="shared-filter-author"
        density="compact"
        hide-details
        :label="t('notes.sharing.list.author')"
        prepend-inner-icon="mdi-account-outline"
        variant="outlined"
      />
      <v-text-field
        v-model="filterTitle"
        clearable
        data-test="shared-filter-title"
        density="compact"
        hide-details
        :label="t('notes.sharing.list.filterTitle')"
        prepend-inner-icon="mdi-format-title"
        variant="outlined"
      />
      <v-btn
        v-if="hasFilters"
        data-test="shared-filter-clear"
        prepend-icon="mdi-filter-remove-outline"
        size="small"
        variant="text"
        @click="clearFilters"
      >
        {{ t('notes.sharing.list.clearFilters') }}
      </v-btn>
    </div>

    <v-progress-linear
      v-if="showRefreshing"
      aria-hidden="true"
      color="primary"
      height="2"
      indeterminate
    />
    <app-inline-error
      v-if="showInlineError && store.sharedRequest.error !== null"
      data-test="shared-inline-error"
      density="compact"
      :message="store.sharedRequest.error.message"
      @retry="refresh"
    />

    <div v-if="initialLoading" class="shared-notes-state">
      <v-progress-circular :aria-label="t('state.loading')" color="primary" indeterminate />
    </div>
    <app-error-state
      v-else-if="initialError !== null"
      class="shared-notes-state"
      data-test="shared-error-state"
      :message="initialError.message"
      @retry="refresh"
    />
    <app-empty-state
      v-else-if="store.sharedNotes.length === 0"
      class="shared-notes-state"
      data-test="shared-empty-state"
      :description="emptyDescription"
      :icon="emptyIcon"
      :title="emptyTitle"
    >
      <template #action>
        <v-btn color="primary" variant="tonal" @click="openEmptyAction">
          {{
            hasFilters
              ? t('notes.sharing.list.clearFilters')
              : t('notes.sharing.list.refreshAction')
          }}
        </v-btn>
      </template>
    </app-empty-state>
    <div v-else class="shared-notes-list">
      <v-card
        v-for="note in store.sharedNotes"
        :key="note.id"
        class="shared-note-card"
        :data-test="`shared-note-${String(note.id)}`"
        flat
        :ripple="false"
        rounded="lg"
        :to="{ name: 'notes-shared-detail', params: { id: note.id } }"
      >
        <div class="shared-note-card-title-row">
          <h2 class="shared-note-card-title">{{ note.title }}</h2>
          <v-chip v-if="isMine(note.author.id)" color="primary" size="x-small" variant="tonal">
            {{ t('notes.sharing.list.mineBadge') }}
          </v-chip>
        </div>
        <p v-if="note.content_text !== ''" class="shared-note-card-summary">
          {{ note.content_text }}
        </p>
        <p v-else class="shared-note-card-summary shared-note-card-summary-empty">
          {{ t('notes.sharing.list.noContent') }}
        </p>
        <div class="shared-note-card-meta">
          <v-icon aria-hidden="true" icon="mdi-account-outline" size="16" />
          <span data-test="shared-note-author">{{ note.author.username }}</span>
          <v-icon aria-hidden="true" icon="mdi-clock-outline" size="16" />
          <span :title="note.updated_at">{{ formatDateTime(note.updated_at) }}</span>
        </div>
      </v-card>
      <div class="shared-notes-more">
        <v-btn
          v-if="store.sharedNext !== null"
          color="primary"
          data-test="shared-load-more"
          :loading="store.sharedLoadingMore"
          prepend-icon="mdi-chevron-down"
          variant="tonal"
          @click="loadMore"
        >
          {{ t('notes.sharing.list.loadMore') }}
        </v-btn>
        <span v-else class="shared-notes-all-loaded" data-test="shared-all-loaded">
          {{ t('notes.sharing.list.allLoaded') }}
        </span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.shared-notes-view {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-4);
  width: 100%;
  max-width: 960px;
  margin-inline: auto;
}

.shared-notes-header {
  display: flex;
  gap: var(--v-style-spacing-3);
  align-items: center;
}

.shared-notes-heading {
  display: flex;
  gap: var(--v-style-spacing-3);
  align-items: center;
  min-width: 0;
}

.shared-notes-title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 20px;
  font-weight: 600;
}

.shared-notes-subtitle {
  margin: 2px 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.shared-notes-count {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  white-space: nowrap;
}

.shared-notes-filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-3);
  align-items: center;
}

.shared-notes-filter-search {
  flex: 1 1 220px;
}

.shared-notes-state {
  margin-top: var(--v-style-spacing-4);
}

.shared-notes-list {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-3);
}

.shared-note-card {
  padding: var(--v-style-spacing-4);
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-subtle);
  transition: border-color 120ms ease;

  &:hover,
  &:focus-visible {
    border-color: rgb(var(--v-theme-primary));
  }
}

.shared-note-card-title-row {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  justify-content: space-between;
}

.shared-note-card-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-size: 16px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shared-note-card-summary {
  display: -webkit-box;
  margin: var(--v-style-spacing-2) 0 0;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 14px;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.shared-note-card-summary-empty {
  opacity: 0.7;
}

.shared-note-card-meta {
  display: flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
  margin-top: var(--v-style-spacing-3);
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.shared-notes-more {
  display: flex;
  justify-content: center;
  padding-block: var(--v-style-spacing-2);
}

.shared-notes-all-loaded {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

@media (width <= 600px) {
  .shared-note-card {
    padding: var(--v-style-spacing-3);
  }
}
</style>
