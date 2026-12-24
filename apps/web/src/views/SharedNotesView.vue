<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toValue, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import SharedNotesBrowser from '@/components/notes/SharedNotesBrowser.vue'
import SharedNotesSearchField from '@/components/notes/SharedNotesSearchField.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import { useShortcut } from '@/composables/useShortcut'
import { useNotesStore } from '@/stores/notes'
import { useSharedNotesStore } from '@/stores/sharedNotes'
import { SHORTCUTS } from '@/utils/shortcuts'
import { parseSharedSearch } from '@/utils/sharedSearch'

const { t } = useI18n()
const { smAndDown } = useDisplay()
const route = useRoute()
const router = useRouter()
const notesStore = useNotesStore()
const treeStore = useSharedNotesStore()

const browserRef = ref<InstanceType<typeof SharedNotesBrowser> | null>(null)
const searchRef = ref<InstanceType<typeof SharedNotesSearchField> | null>(null)

function routeQueryText(name: string): string {
  const value = route.query[name]
  return typeof value === 'string' ? value : ''
}

/** 从旧版路由 query（author/title/search）还原为单搜索框文本。 */
function queryFromRoute(): string {
  const parts: string[] = []
  const author = routeQueryText('author')
  const title = routeQueryText('title')
  const search = routeQueryText('search')
  if (author !== '') {
    parts.push(`@${author}`)
  }
  if (title !== '') {
    parts.push(title.includes(' ') ? `#"${title}"` : `#${title}`)
  }
  if (search !== '') {
    parts.push(search)
  }
  return parts.join(' ')
}

const query = ref(queryFromRoute())
const parsed = computed(() => parseSharedSearch(query.value))
const hasSelection = computed(() => route.name === 'notes-shared-detail')
const selectedId = computed<number | null>(() => {
  const raw = route.params['id']
  return typeof raw === 'string' ? Number(raw) : null
})
const showDetailOnly = computed(() => toValue(smAndDown) && hasSelection.value)
const showDetailPanel = computed(() => !toValue(smAndDown) || hasSelection.value)
const refreshing = computed(
  () =>
    treeStore.authorsRequest.status === 'refreshing' ||
    (parsed.value.hasConditions && notesStore.sharedRequest.status === 'refreshing'),
)

let debounceTimer: ReturnType<typeof setTimeout> | null = null

async function runSearch(): Promise<void> {
  if (!parsed.value.hasConditions) {
    return
  }
  try {
    await notesStore.fetchSharedNotes(parsed.value.conditions)
  } catch {
    // 错误由 sharedRequest 承载，列表区展示整页或内联错误与重试入口。
  }
}

function scheduleSearch(): void {
  clearTimeout(debounceTimer ?? undefined)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void runSearch()
  }, 300)
}

async function refresh(): Promise<void> {
  treeStore.clearTreeNodes()
  browserRef.value?.reloadExpanded()
  await Promise.all([treeStore.fetchAuthors(), runSearch()])
}

function clearQuery(): void {
  query.value = ''
}

function backToMine(): void {
  void router.push('/notes')
}

function focusSearch(): void {
  searchRef.value?.focus()
}

watch(query, scheduleSearch)
watch(
  () => route.query,
  () => {
    if (route.name === 'notes-shared') {
      query.value = queryFromRoute()
    }
  },
)

useShortcut(
  [SHORTCUTS.notesSearch],
  () => {
    focusSearch()
  },
  { register: 'page' },
)

onMounted(() => {
  void treeStore.fetchAuthors()
  if (parsed.value.hasConditions) {
    void runSearch()
  }
})
onBeforeUnmount(() => {
  clearTimeout(debounceTimer ?? undefined)
})
</script>

<template>
  <section class="shared-notes-view">
    <div class="shared-notes-workspace">
      <header class="shared-notes-topbar">
        <v-btn
          v-if="!smAndDown"
          data-test="shared-back-mine"
          prepend-icon="mdi-arrow-left"
          size="small"
          variant="text"
          @click="backToMine"
        >
          {{ t('notes.sharing.entry.backToMine') }}
        </v-btn>
        <v-btn
          v-else
          :aria-label="t('notes.sharing.entry.backToMine')"
          data-test="shared-back-mine"
          icon="mdi-arrow-left"
          size="small"
          :title="t('notes.sharing.entry.backToMine')"
          variant="text"
          @click="backToMine"
        />
        <div class="shared-notes-heading">
          <v-icon aria-hidden="true" color="primary" icon="mdi-share-variant-outline" size="24" />
          <h1 class="shared-notes-title">{{ t('notes.sharing.workspace.title') }}</h1>
          <v-chip
            class="shared-notes-author-count"
            data-test="shared-author-count"
            size="small"
            variant="tonal"
          >
            {{ t('notes.sharing.workspace.authorCount', { count: treeStore.authors.length }) }}
          </v-chip>
        </div>
        <shared-notes-search-field ref="searchRef" v-model="query" />
        <v-btn
          :aria-label="t('notes.sharing.list.refresh')"
          data-test="shared-refresh"
          icon="mdi-refresh"
          :loading="refreshing"
          size="small"
          :title="t('notes.sharing.list.refresh')"
          variant="text"
          @click="refresh"
        />
      </header>

      <shared-notes-browser
        v-show="!showDetailOnly"
        ref="browserRef"
        :parsed="parsed"
        :selected-id="selectedId"
        @clear-filters="clearQuery"
      />

      <section v-show="showDetailPanel" class="shared-notes-detail">
        <router-view v-if="hasSelection" />
        <app-empty-state
          v-else
          class="shared-notes-detail-empty"
          data-test="shared-detail-empty"
          :description="t('notes.sharing.detail.emptyDescription')"
          icon="mdi-share-variant-outline"
          :title="t('notes.sharing.detail.emptyTitle')"
        />
      </section>
    </div>
  </section>
</template>

<style scoped>
.shared-notes-view {
  width: 100%;
}

.shared-notes-workspace {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: clamp(320px, 22vw, 400px) minmax(0, 1fr);
  height: calc(100dvh - 96px);
  min-height: 580px;

  /* clip 而非 hidden：保持裁剪同时不作为滚动容器，与笔记页一致。 */
  overflow: clip;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);
}

.shared-notes-topbar {
  display: flex;
  flex-shrink: 0;
  grid-column: 1 / -1;
  gap: var(--v-style-spacing-3);
  align-items: center;
  height: 56px;
  padding-inline: var(--v-style-spacing-4);
  border-bottom: var(--v-style-border-divider);
}

.shared-notes-topbar > .v-btn {
  flex-shrink: 0;
}

.shared-notes-heading {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-width: 0;
}

.shared-notes-title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 20px;
  font-weight: 600;
  white-space: nowrap;
}

.shared-notes-author-count {
  flex-shrink: 0;
}

.shared-notes-detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: rgb(var(--v-theme-surface));
}

.shared-notes-detail-empty {
  margin: auto;
}

@media (width <= 1100px) {
  .shared-notes-workspace {
    grid-template-rows: auto auto auto;
    grid-template-columns: minmax(0, 1fr);
    height: auto;
    min-height: 0;
    overflow: visible;
  }

  .shared-notes-detail {
    min-height: 620px;
  }
}

@media (width <= 600px) {
  .shared-notes-workspace {
    height: calc(100dvh - 136px);
    min-height: 520px;
    overflow: clip;
    border-inline: 0;
    border-radius: var(--v-style-radius-none);
  }

  .shared-notes-topbar {
    padding-inline: var(--v-style-spacing-3);
  }

  .shared-notes-heading {
    display: none;
  }

  .shared-notes-detail {
    min-height: 0;
  }
}
</style>
