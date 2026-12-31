<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import type { ApiError } from '@/api/errors'
import type {
  SharedAuthorNote,
  SharedAuthorSummary,
  SharedFolderNode,
  SharedNote,
} from '@/api/notes'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useSnackbar } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import {
  sharedFolderParam,
  sharedNodeKey,
  useSharedNotesStore,
  type SharedNodeState,
} from '@/stores/sharedNotes'
import { requireElement } from '@/utils/dom'
import type { SharedSearchWarningKey, SharedSearchResult } from '@/utils/sharedSearch'

interface FolderView {
  param: string
  label: string
  aria: string
  count: number
  expanded: boolean
  notes: SharedAuthorNote[]
  notesLoading: boolean
  notesLoadingMore: boolean
  notesError: string
  notesEmpty: boolean
  notesNext: boolean
  notesLoadedMore: boolean
}

interface AuthorView {
  author: SharedAuthorSummary
  initial: string
  mine: boolean
  aria: string
  expanded: boolean
  foldersLoading: boolean
  foldersLoadingMore: boolean
  foldersError: string
  foldersEmpty: boolean
  folders: FolderView[]
  foldersNext: boolean
  foldersLoadedMore: boolean
}

interface SearchGroupView {
  username: string
  mine: boolean
  aria: string
  count: number
  notes: SharedNote[]
}

const props = defineProps<{
  parsed: SharedSearchResult
  selectedId: number | null
}>()

const emit = defineEmits<{
  'clear-filters': []
}>()

const { t } = useI18n()
const router = useRouter()
const auth = useAuthStore()
const notesStore = useNotesStore()
const treeStore = useSharedNotesStore()
const snackbar = useSnackbar()

const expandedAuthors = ref<Set<string>>(new Set())
const expandedFolders = ref<Map<string, { username: string; param: string }>>(new Map())

const searchMode = computed(() => props.parsed.hasConditions)

const scrollRef = ref<HTMLElement | null>(null)
let savedTreeScrollTop = 0

/** 记住树的滚动位置：切到搜索结果后回到树时恢复，避免列表回到顶部。 */
watch(searchMode, (isSearch) => {
  const scroller = requireElement(scrollRef.value, '.shared-notes-tree-scroll')
  if (isSearch) {
    savedTreeScrollTop = scroller.scrollTop
    return
  }
  void nextTick(() => {
    requireElement(scrollRef.value, '.shared-notes-tree-scroll').scrollTop = savedTreeScrollTop
  })
})

function isMine(authorId: number): boolean {
  return auth.me !== null && auth.me.id === authorId
}

function authorInitial(username: string): string {
  return username.slice(0, 1).toUpperCase()
}

function hasNext<T>(state: SharedNodeState<T> | undefined): boolean {
  return state !== undefined && state.next !== null
}

function isEmptySuccess<T>(state: SharedNodeState<T> | undefined): boolean {
  return state?.status === 'success' && state.items.length === 0
}

function nodeErrorText(error: ApiError | null): string {
  return error === null ? '' : t('notes.sharing.tree.loadFailed', { message: error.message })
}

function folderLabel(node: SharedFolderNode): string {
  return node.path === null ? t('notes.sharing.tree.ungrouped') : node.path.join(' / ')
}

function folderAria(node: SharedFolderNode): string {
  return node.path === null
    ? t('notes.sharing.tree.ungroupedAria', { count: node.note_count })
    : t('notes.sharing.tree.folderAria', { name: node.path.join(' / '), count: node.note_count })
}

const authorViews = computed<AuthorView[]>(() =>
  treeStore.authors.map((author) => {
    const foldersState = treeStore.authorFolders[author.username]
    const folders: FolderView[] = (foldersState?.items ?? []).map((node) => {
      const param = sharedFolderParam(node.path)
      const key = sharedNodeKey(author.username, param)
      const notesState = treeStore.folderNotes[key]
      return {
        param,
        label: folderLabel(node),
        aria: folderAria(node),
        count: node.note_count,
        expanded: expandedFolders.value.has(key),
        notes: notesState?.items ?? [],
        notesLoading: notesState?.status === 'loading',
        notesLoadingMore: notesState?.loadingMore === true,
        notesError: nodeErrorText(notesState?.error ?? null),
        notesEmpty: isEmptySuccess(notesState),
        notesNext: hasNext(notesState),
        notesLoadedMore: notesState?.loadedMore === true,
      }
    })
    return {
      author,
      initial: authorInitial(author.username),
      mine: isMine(author.id),
      aria: isMine(author.id)
        ? t('notes.sharing.tree.authorAriaMine', {
            username: author.username,
            count: author.note_count,
          })
        : t('notes.sharing.tree.authorAria', {
            username: author.username,
            count: author.note_count,
          }),
      expanded: expandedAuthors.value.has(author.username),
      foldersLoading: foldersState?.status === 'loading',
      foldersLoadingMore: foldersState?.loadingMore === true,
      foldersError: nodeErrorText(foldersState?.error ?? null),
      foldersEmpty: isEmptySuccess(foldersState),
      folders,
      foldersNext: hasNext(foldersState),
      foldersLoadedMore: foldersState?.loadedMore === true,
    }
  }),
)

const searchGroups = computed<SearchGroupView[]>(() => {
  const groups: SearchGroupView[] = []
  const byUsername = new Map<string, SearchGroupView>()
  for (const note of notesStore.sharedNotes) {
    const existing = byUsername.get(note.author.username)
    if (existing === undefined) {
      const group: SearchGroupView = {
        username: note.author.username,
        mine: isMine(note.author.id),
        aria: t('notes.sharing.search.groupAria', {
          username: note.author.username,
          count: 1,
        }),
        count: 1,
        notes: [note],
      }
      byUsername.set(note.author.username, group)
      groups.push(group)
    } else {
      existing.count += 1
      existing.notes.push(note)
      existing.aria = t('notes.sharing.search.groupAria', {
        username: existing.username,
        count: existing.count,
      })
    }
  }
  return groups
})

const modeTitle = computed(() =>
  searchMode.value ? t('notes.sharing.search.modeResults') : t('notes.sharing.search.modeTree'),
)
const modeCountText = computed(() =>
  searchMode.value
    ? t('notes.sharing.search.resultsCount', { count: notesStore.sharedNotes.length })
    : t('notes.sharing.workspace.authorCount', { count: treeStore.authors.length }),
)

const warningTexts: Record<SharedSearchWarningKey, string> = {
  warnUnclosedQuote: t('notes.sharing.search.warnUnclosedQuote'),
  warnEmptyAuthor: t('notes.sharing.search.warnEmptyAuthor'),
  warnEmptyTitle: t('notes.sharing.search.warnEmptyTitle'),
  warnDuplicateAuthor: t('notes.sharing.search.warnDuplicateAuthor'),
  warnDuplicateTitle: t('notes.sharing.search.warnDuplicateTitle'),
}

const warningText = computed(() => {
  const first = props.parsed.warnings[0]
  return first === undefined ? '' : warningTexts[first]
})
const warningFullText = computed(() =>
  props.parsed.warnings.map((key) => warningTexts[key]).join('；'),
)

const chips = computed(() => {
  const list: { key: string; icon: string; text: string }[] = []
  const { author, title, search } = props.parsed.conditions
  if (author !== '') {
    list.push({
      key: 'author',
      icon: 'mdi-account-outline',
      text: t('notes.sharing.search.chipAuthor', { value: author }),
    })
  }
  if (title !== '') {
    list.push({
      key: 'title',
      icon: 'mdi-format-title',
      text: t('notes.sharing.search.chipTitle', { value: title }),
    })
  }
  if (search !== '') {
    list.push({
      key: 'search',
      icon: 'mdi-magnify',
      text: t('notes.sharing.search.chipKeyword', { value: search }),
    })
  }
  return list
})

const authorState = computed(() => ({
  initialLoading: treeStore.authorsRequest.status === 'loading',
  refreshing: treeStore.authorsRequest.status === 'refreshing',
  failed: treeStore.authorsRequest.error !== null && treeStore.authors.length === 0,
  refreshError: treeStore.authorsRequest.error !== null && treeStore.authors.length > 0,
  message: treeStore.authorsRequest.error === null ? '' : treeStore.authorsRequest.error.message,
}))

const searchState = computed(() => ({
  initialLoading:
    notesStore.sharedRequest.status === 'loading' && notesStore.sharedNotes.length === 0,
  initialError: notesStore.sharedRequest.error !== null && notesStore.sharedNotes.length === 0,
  empty: notesStore.sharedRequest.status === 'success' && notesStore.sharedNotes.length === 0,
  refreshing: notesStore.sharedRequest.status === 'refreshing' && notesStore.sharedNotes.length > 0,
  inlineError: notesStore.sharedRequest.error !== null && notesStore.sharedNotes.length > 0,
  message: notesStore.sharedRequest.error === null ? '' : notesStore.sharedRequest.error.message,
}))

function toggleAuthor(author: SharedAuthorSummary): void {
  const username = author.username
  if (expandedAuthors.value.has(username)) {
    expandedAuthors.value.delete(username)
    return
  }
  expandedAuthors.value.add(username)
  if (treeStore.authorFolders[username] === undefined) {
    void treeStore.loadAuthorFolders(username)
  }
}

function toggleFolder(username: string, param: string): void {
  const key = sharedNodeKey(username, param)
  if (expandedFolders.value.has(key)) {
    expandedFolders.value.delete(key)
    return
  }
  expandedFolders.value.set(key, { username, param })
  if (treeStore.folderNotes[key] === undefined) {
    void treeStore.loadFolderNotes(username, param)
  }
}

function retryAuthorFolders(username: string): void {
  const state = treeStore.authorFolders[username]
  if (state !== undefined && state.items.length > 0) {
    void treeStore.loadMoreAuthorFolders(username)
    return
  }
  void treeStore.loadAuthorFolders(username)
}

function retryFolderNotes(username: string, param: string): void {
  const state = treeStore.folderNotes[sharedNodeKey(username, param)]
  if (state !== undefined && state.items.length > 0) {
    void treeStore.loadMoreFolderNotes(username, param)
    return
  }
  void treeStore.loadFolderNotes(username, param)
}

function loadMoreFolders(username: string): void {
  void treeStore.loadMoreAuthorFolders(username)
}

function loadMoreNotes(username: string, param: string): void {
  void treeStore.loadMoreFolderNotes(username, param)
}

function collapseAll(): void {
  expandedAuthors.value = new Set()
  expandedFolders.value = new Map()
}

function reloadAuthors(): void {
  void treeStore.fetchAuthors()
}

function openNote(noteId: number): void {
  void router.push({ name: 'notes-shared-detail', params: { id: noteId } })
}

function retrySearch(): void {
  void notesStore.fetchSharedNotes(props.parsed.conditions).catch(() => undefined)
}

async function loadMoreResults(): Promise<void> {
  try {
    await notesStore.loadMoreShared()
  } catch (error: unknown) {
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  }
}

function clearFilters(): void {
  emit('clear-filters')
}

/** 顶栏刷新后按当前展开态重取已展开节点，保留展开状态与子项轮廓。 */
function reloadExpanded(): void {
  for (const username of expandedAuthors.value) {
    void treeStore.loadAuthorFolders(username)
  }
  for (const node of expandedFolders.value.values()) {
    void treeStore.loadFolderNotes(node.username, node.param)
  }
}

defineExpose({ reloadExpanded })
</script>

<template>
  <aside class="shared-notes-browser">
    <header class="shared-notes-browser-header">
      <h2 class="shared-notes-browser-title" data-test="shared-mode-title">{{ modeTitle }}</h2>
      <span class="shared-notes-browser-count" data-test="shared-mode-count">
        {{ modeCountText }}
      </span>
      <v-spacer />
      <v-btn
        v-if="!searchMode"
        data-test="shared-collapse-all"
        size="small"
        variant="text"
        @click="collapseAll"
      >
        {{ t('notes.sharing.tree.collapseAll') }}
      </v-btn>
      <v-btn
        v-else
        data-test="shared-clear-filters"
        size="small"
        variant="text"
        @click="clearFilters"
      >
        {{ t('notes.sharing.list.clearFilters') }}
      </v-btn>
    </header>

    <div aria-live="polite" class="shared-notes-condition-bar" role="status">
      <template v-if="!searchMode">
        <span class="shared-notes-syntax-hint" :title="t('notes.sharing.search.hintFull')">
          {{ t('notes.sharing.search.hint') }}
        </span>
      </template>
      <template v-else>
        <span
          v-for="chip in chips"
          :key="chip.key"
          class="shared-notes-condition-chip"
          :data-test="`shared-condition-${chip.key}`"
        >
          <v-icon aria-hidden="true" :icon="chip.icon" size="14" />
          <span>{{ chip.text }}</span>
        </span>
        <span
          v-if="warningText !== ''"
          class="shared-notes-condition-warn"
          data-test="shared-search-warning"
          :title="warningFullText"
        >
          {{ warningText }}
        </span>
      </template>
    </div>

    <div
      ref="scrollRef"
      :aria-label="
        searchMode ? t('notes.sharing.search.modeResults') : t('notes.sharing.tree.ariaLabel')
      "
      class="shared-notes-tree-scroll"
      :role="searchMode ? 'list' : 'tree'"
    >
      <template v-if="!searchMode">
        <v-progress-linear
          v-if="authorState.refreshing"
          aria-hidden="true"
          color="primary"
          height="2"
          indeterminate
        />
        <app-inline-error
          v-if="authorState.refreshError"
          data-test="shared-authors-inline-error"
          density="compact"
          :message="authorState.message"
          @retry="reloadAuthors"
        />
        <div
          v-if="authorState.initialLoading"
          class="shared-notes-skeleton"
          data-test="shared-authors-loading"
        >
          <div v-for="row in 5" :key="row" class="shared-notes-skeleton-row" />
        </div>
        <app-error-state
          v-else-if="authorState.failed"
          data-test="shared-authors-error"
          :message="authorState.message"
          @retry="reloadAuthors"
        />
        <app-empty-state
          v-else-if="treeStore.authors.length === 0"
          data-test="shared-authors-empty"
          :description="t('notes.sharing.list.emptyDescription')"
          icon="mdi-share-variant-outline"
          :title="t('notes.sharing.list.emptyTitle')"
        >
          <template #action>
            <v-btn color="primary" variant="tonal" @click="reloadAuthors">
              {{ t('notes.sharing.list.refreshAction') }}
            </v-btn>
          </template>
        </app-empty-state>
        <template v-else>
          <div v-for="view in authorViews" :key="view.author.username" class="shared-notes-node">
            <button
              :aria-expanded="view.expanded"
              :aria-label="view.aria"
              :aria-level="1"
              aria-selected="false"
              class="shared-notes-row shared-notes-row-author"
              :data-test="`shared-author-${view.author.username}`"
              role="treeitem"
              type="button"
              @click="toggleAuthor(view.author)"
            >
              <v-icon
                aria-hidden="true"
                class="shared-notes-arrow"
                :icon="view.expanded ? 'mdi-chevron-down' : 'mdi-chevron-right'"
                size="18"
              />
              <span class="shared-notes-avatar" :class="{ 'shared-notes-avatar-mine': view.mine }">
                {{ view.initial }}
              </span>
              <span class="shared-notes-row-title">{{ view.author.username }}</span>
              <span v-if="view.mine" class="shared-notes-mine-chip">
                {{ t('notes.sharing.list.mineBadge') }}
              </span>
              <v-progress-circular
                v-if="view.foldersLoading"
                :aria-label="t('notes.sharing.tree.loading')"
                class="shared-notes-node-spin"
                indeterminate
                size="16"
                width="2"
              />
              <span v-else class="shared-notes-count">{{ view.author.note_count }}</span>
            </button>
            <div v-if="view.expanded" class="shared-notes-group" role="group">
              <div v-if="view.foldersLoading" aria-busy="true">
                <div v-for="row in 3" :key="row" class="shared-notes-skeleton-row" />
              </div>
              <template v-else>
                <app-inline-error
                  v-if="view.foldersError !== ''"
                  :data-test="`shared-folders-error-${view.author.username}`"
                  density="compact"
                  :message="view.foldersError"
                  @retry="retryAuthorFolders(view.author.username)"
                />
                <p
                  v-if="view.foldersEmpty"
                  class="shared-notes-empty"
                  :data-test="`shared-folders-empty-${view.author.username}`"
                >
                  {{ t('notes.sharing.tree.emptyFolders') }}
                </p>
                <template v-if="view.folders.length > 0">
                  <div v-for="folder in view.folders" :key="folder.param" class="shared-notes-node">
                    <button
                      :aria-expanded="folder.expanded"
                      :aria-label="folder.aria"
                      :aria-level="2"
                      aria-selected="false"
                      class="shared-notes-row shared-notes-row-folder"
                      :data-test="`shared-folder-${view.author.username}-${folder.param}`"
                      role="treeitem"
                      type="button"
                      @click="toggleFolder(view.author.username, folder.param)"
                    >
                      <v-icon
                        aria-hidden="true"
                        class="shared-notes-arrow"
                        :icon="folder.expanded ? 'mdi-chevron-down' : 'mdi-chevron-right'"
                        size="18"
                      />
                      <v-icon
                        aria-hidden="true"
                        class="shared-notes-node-icon"
                        :icon="folder.expanded ? 'mdi-folder-open-outline' : 'mdi-folder-outline'"
                        size="18"
                      />
                      <span class="shared-notes-row-title">{{ folder.label }}</span>
                      <v-progress-circular
                        v-if="folder.notesLoading"
                        :aria-label="t('notes.sharing.tree.loading')"
                        class="shared-notes-node-spin"
                        indeterminate
                        size="16"
                        width="2"
                      />
                      <span v-else class="shared-notes-count">{{ folder.count }}</span>
                    </button>
                    <div v-if="folder.expanded" class="shared-notes-group" role="group">
                      <div v-if="folder.notesLoading" aria-busy="true">
                        <div v-for="row in 3" :key="row" class="shared-notes-skeleton-row" />
                      </div>
                      <template v-else>
                        <app-inline-error
                          v-if="folder.notesError !== ''"
                          :data-test="`shared-notes-error-${view.author.username}-${folder.param}`"
                          density="compact"
                          :message="folder.notesError"
                          @retry="retryFolderNotes(view.author.username, folder.param)"
                        />
                        <p
                          v-if="folder.notesEmpty"
                          class="shared-notes-empty"
                          :data-test="`shared-notes-empty-${view.author.username}-${folder.param}`"
                        >
                          {{ t('notes.sharing.tree.emptyNotes') }}
                        </p>
                        <template v-if="folder.notes.length > 0">
                          <button
                            v-for="note in folder.notes"
                            :key="note.id"
                            :aria-current="note.id === selectedId ? 'true' : undefined"
                            :aria-label="t('notes.sharing.tree.noteAria', { title: note.title })"
                            :aria-level="3"
                            :aria-selected="note.id === selectedId"
                            class="shared-notes-row shared-notes-row-note"
                            :class="{ 'shared-notes-row-selected': note.id === selectedId }"
                            :data-test="`shared-note-${note.id}`"
                            role="treeitem"
                            type="button"
                            @click="openNote(note.id)"
                          >
                            <span aria-hidden="true" class="shared-notes-arrow-spacer" />
                            <v-icon
                              aria-hidden="true"
                              class="shared-notes-node-icon"
                              icon="mdi-note-text-outline"
                              size="18"
                            />
                            <span class="shared-notes-row-title">{{ note.title }}</span>
                          </button>
                          <button
                            v-if="folder.notesNext"
                            class="shared-notes-row shared-notes-row-more"
                            :data-test="`shared-notes-more-${view.author.username}-${folder.param}`"
                            :disabled="folder.notesLoadingMore"
                            type="button"
                            @click="loadMoreNotes(view.author.username, folder.param)"
                          >
                            <v-icon aria-hidden="true" icon="mdi-chevron-down" size="16" />
                            <span>{{ t('notes.sharing.list.loadMore') }}</span>
                          </button>
                          <p v-else-if="folder.notesLoadedMore" class="shared-notes-all-loaded">
                            {{ t('notes.sharing.list.allLoaded') }}
                          </p>
                        </template>
                      </template>
                    </div>
                  </div>
                  <button
                    v-if="view.foldersNext"
                    class="shared-notes-row shared-notes-row-more"
                    :data-test="`shared-folders-more-${view.author.username}`"
                    :disabled="view.foldersLoadingMore"
                    type="button"
                    @click="loadMoreFolders(view.author.username)"
                  >
                    <v-icon aria-hidden="true" icon="mdi-chevron-down" size="16" />
                    <span>{{ t('notes.sharing.list.loadMore') }}</span>
                  </button>
                  <p
                    v-else-if="view.foldersLoadedMore"
                    class="shared-notes-all-loaded"
                    :data-test="`shared-folders-all-${view.author.username}`"
                  >
                    {{ t('notes.sharing.list.allLoaded') }}
                  </p>
                </template>
              </template>
            </div>
          </div>
        </template>
      </template>
      <template v-else>
        <v-progress-linear
          v-if="searchState.refreshing"
          aria-hidden="true"
          color="primary"
          height="2"
          indeterminate
        />
        <app-inline-error
          v-if="searchState.inlineError"
          data-test="shared-search-inline-error"
          density="compact"
          :message="searchState.message"
          @retry="retrySearch"
        />
        <div
          v-if="searchState.initialLoading"
          class="shared-notes-skeleton"
          data-test="shared-search-loading"
        >
          <div v-for="row in 5" :key="row" class="shared-notes-skeleton-row" />
        </div>
        <app-error-state
          v-else-if="searchState.initialError"
          data-test="shared-search-error"
          :message="searchState.message"
          @retry="retrySearch"
        />
        <app-empty-state
          v-else-if="searchState.empty"
          data-test="shared-search-empty"
          :description="t('notes.sharing.list.filteredDescription')"
          icon="mdi-magnify"
          :title="t('notes.sharing.list.filteredTitle')"
        >
          <template #action>
            <v-btn color="primary" variant="tonal" @click="clearFilters">
              {{ t('notes.sharing.list.clearFilters') }}
            </v-btn>
          </template>
        </app-empty-state>
        <template v-else>
          <div
            v-for="group in searchGroups"
            :key="group.username"
            :aria-label="group.aria"
            class="shared-notes-search-group"
            data-test="shared-search-group"
            role="listitem"
          >
            <div class="shared-notes-row shared-notes-row-group">
              <span class="shared-notes-avatar" :class="{ 'shared-notes-avatar-mine': group.mine }">
                {{ authorInitial(group.username) }}
              </span>
              <span class="shared-notes-row-title">{{ group.username }}</span>
              <span v-if="group.mine" class="shared-notes-mine-chip">
                {{ t('notes.sharing.list.mineBadge') }}
              </span>
              <span class="shared-notes-count">
                {{ t('notes.sharing.search.groupCount', { count: group.count }) }}
              </span>
            </div>
            <button
              v-for="note in group.notes"
              :key="note.id"
              :aria-current="note.id === selectedId ? 'true' : undefined"
              :aria-label="t('notes.sharing.tree.noteAria', { title: note.title })"
              class="shared-notes-row shared-notes-row-search-note"
              :class="{ 'shared-notes-row-selected': note.id === selectedId }"
              :data-test="`shared-result-${note.id}`"
              type="button"
              @click="openNote(note.id)"
            >
              <v-icon
                aria-hidden="true"
                class="shared-notes-node-icon"
                icon="mdi-note-text-outline"
                size="18"
              />
              <span class="shared-notes-row-title">{{ note.title }}</span>
            </button>
          </div>
          <div class="shared-notes-more">
            <v-btn
              v-if="notesStore.sharedNext !== null"
              color="primary"
              data-test="shared-search-more"
              :loading="notesStore.sharedLoadingMore"
              prepend-icon="mdi-chevron-down"
              variant="tonal"
              @click="loadMoreResults"
            >
              {{ t('notes.sharing.list.loadMore') }}
            </v-btn>
            <span v-else class="shared-notes-all-loaded" data-test="shared-search-all">
              {{ t('notes.sharing.list.allLoaded') }}
            </span>
          </div>
        </template>
      </template>
    </div>

    <p class="shared-notes-browser-hint">{{ t('notes.sharing.tree.readonlyHint') }}</p>
  </aside>
</template>

<style scoped>
.shared-notes-browser {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border-right: var(--v-style-border-divider);
}

.shared-notes-browser-header {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 40px;
  padding-inline: var(--v-style-spacing-4);
}

.shared-notes-browser-title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 14px;
  font-weight: 600;
}

.shared-notes-browser-count {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  white-space: nowrap;
}

.shared-notes-condition-bar {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 28px;
  padding: var(--v-style-spacing-1) var(--v-style-spacing-4);
  overflow: hidden;
  border-bottom: var(--v-style-border-divider);
  white-space: nowrap;
}

.shared-notes-syntax-hint {
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  text-overflow: ellipsis;
}

.shared-notes-condition-chip {
  display: inline-flex;
  flex-shrink: 0;
  gap: 4px;
  align-items: center;
  height: 18px;
  padding-inline: 6px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-full);
}

.shared-notes-condition-warn {
  overflow: hidden;
  color: rgb(var(--v-theme-warning));
  font-size: 11px;
  text-overflow: ellipsis;
}

.shared-notes-tree-scroll {
  flex: 1;
  min-height: 0;
  padding: var(--v-style-spacing-1);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.shared-notes-node {
  min-width: 0;
}

.shared-notes-group {
  min-width: 0;
}

.shared-notes-row {
  display: flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
  width: 100%;
  min-height: 32px;
  padding: 0 var(--v-style-spacing-1) 0 var(--v-style-spacing-2);
  color: rgb(var(--v-theme-on-surface));
  font-size: 14px;
  text-align: start;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-md);
}

.shared-notes-row-author {
  font-weight: 500;
}

.shared-notes-row-folder {
  padding-inline-start: var(--v-style-spacing-4);
}

.shared-notes-row-note,
.shared-notes-row-more {
  padding-inline-start: calc(var(--v-style-spacing-4) * 2);
}

.shared-notes-row-more {
  color: rgb(var(--v-theme-primary));
  font-size: 12px;
}

.shared-notes-row-more:disabled {
  cursor: progress;
  opacity: 0.6;
}

.shared-notes-row-search-note {
  padding-inline-start: var(--v-style-spacing-4);
}

.shared-notes-row-group {
  font-weight: 500;
}

.shared-notes-row-selected {
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-primary));
}

.shared-notes-row:hover {
  background: color-mix(in srgb, rgb(var(--v-theme-surface-variant)) 60%, transparent);
}

.shared-notes-row:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.shared-notes-row-selected:hover {
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
}

.shared-notes-row-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shared-notes-arrow {
  flex-shrink: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.shared-notes-arrow-spacer {
  flex-shrink: 0;
  width: 18px;
}

.shared-notes-node-icon {
  flex-shrink: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.shared-notes-avatar {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: rgb(var(--v-theme-on-primary-container));
  font-size: 12px;
  font-weight: 600;
  background: rgb(var(--v-theme-primary-container));
  border-radius: var(--v-style-radius-full);
}

.shared-notes-avatar-mine {
  color: rgb(var(--v-theme-on-secondary-container));
  background: rgb(var(--v-theme-secondary-container));
}

.shared-notes-mine-chip {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  height: 18px;
  padding-inline: 6px;
  color: rgb(var(--v-theme-on-primary-container));
  font-size: 10px;
  font-weight: 600;
  background: rgb(var(--v-theme-primary-container));
  border-radius: var(--v-style-radius-full);
}

.shared-notes-count {
  flex-shrink: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.shared-notes-node-spin {
  flex-shrink: 0;
  color: rgb(var(--v-theme-primary));
}

.shared-notes-empty,
.shared-notes-all-loaded {
  margin: 0;
  padding: 4px var(--v-style-spacing-2) 4px var(--v-style-spacing-4);
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.shared-notes-all-loaded {
  padding-inline-start: calc(var(--v-style-spacing-4) * 2);
  font-size: 11px;
}

.shared-notes-skeleton-row {
  height: 20px;
  margin: 6px 8px;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-md);
}

.shared-notes-more {
  display: flex;
  justify-content: center;
  padding-block: var(--v-style-spacing-2);
}

.shared-notes-browser-hint {
  flex-shrink: 0;
  margin: 0;
  padding: 4px var(--v-style-spacing-4);
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  border-top: var(--v-style-border-divider);
}

@media (width <= 1100px) {
  .shared-notes-browser {
    height: 360px;
    border-right: 0;
    border-bottom: var(--v-style-border-divider);
  }
}

@media (width <= 600px) {
  .shared-notes-row {
    min-height: 44px;
  }

  .shared-notes-tree-scroll {
    padding-bottom: calc(var(--v-style-spacing-4) + env(safe-area-inset-bottom));
  }
}
</style>
