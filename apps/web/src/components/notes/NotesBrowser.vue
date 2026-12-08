<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'
import NotesTreeLevel from '@/components/notes/NotesTreeLevel.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useInitialStates, useSafeExecute } from '@/composables/useInitialStates'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import {
  isFolderParentInvalid,
  type FolderTreeNode,
  type NotesTreeEntry,
  type NotesTreeMove,
} from '@/utils/notes'

defineProps<{
  creating: boolean
  dirty: boolean
}>()

const emit = defineEmits<{
  'create-folder': [parentId: number | null]
  'create-note': []
  'delete-folder': [folder: Folder]
  'note-moved': [note: Note]
  'plugins-folder': [folder: Folder]
  'rename-folder': [folder: Folder]
  'select-note': [id: number]
}>()

const { t } = useI18n()
const store = useNotesStore()
const snackbar = useSnackbar()
const { execute } = useSafeExecute()
const collapsedFolderIds = ref<Set<number>>(new Set())
const dragging = ref(false)
const moving = ref(false)
const treeRevision = ref(0)

const { error: initialError, loading: initialLoading } = useInitialStates(
  () => store.listRequest,
  () => store.ordered.length > 0,
)
const search = computed(() => store.filters.search.trim().toLocaleLowerCase())
const searchedNotes = computed(() =>
  store.ordered.filter(
    (note) =>
      search.value === '' ||
      note.title.toLocaleLowerCase().includes(search.value) ||
      note.content_text.toLocaleLowerCase().includes(search.value) ||
      note.content_md.toLocaleLowerCase().includes(search.value),
  ),
)
const draggingDisabled = computed(() => moving.value || search.value !== '')
const rootEntries = computed(() => rootTreeEntries())
const emptyTitle = computed(() =>
  search.value === '' ? t('notes.list.emptyTitle') : t('notes.list.filteredTitle'),
)
const emptyDescription = computed(() =>
  search.value === '' ? t('notes.list.emptyDescription') : t('notes.list.filteredDescription'),
)

function notesIn(folderId: number | null): NotesTreeEntry[] {
  return searchedNotes.value
    .filter((note) => note.folder_id === folderId)
    .map((note) => ({ key: `note-${String(note.id)}`, type: 'note', id: note.id, note }))
}

function folderEntry(folder: FolderTreeNode): NotesTreeEntry {
  return {
    key: `folder-${String(folder.id)}`,
    type: 'folder',
    id: folder.id,
    folder,
    folderEntries: [...folder.children.map((child) => folderEntry(child)), ...notesIn(folder.id)],
  }
}

function rootTreeEntries(): NotesTreeEntry[] {
  return [...store.folderTree.map((folder) => folderEntry(folder)), ...notesIn(null)]
}

function toggleFolder(folderId: number): void {
  const next = new Set(collapsedFolderIds.value)
  if (next.has(folderId)) {
    next.delete(folderId)
  } else {
    next.add(folderId)
  }
  collapsedFolderIds.value = next
}

async function loadNotes(): Promise<void> {
  await execute(() => store.fetchNotes())
}

async function loadFolders(): Promise<void> {
  await execute(() => store.fetchFolders())
}

function selectFolder(id: number): void {
  store.filters.folder = id
}

function updateSearch(value: string | null): void {
  store.filters.search = value ?? ''
}

function clearFilters(): void {
  store.filters = { folder: null, search: '' }
}

async function handleMove(payload: NotesTreeMove): Promise<void> {
  if (moving.value) {
    return
  }
  if (
    payload.type === 'folder' &&
    isFolderParentInvalid(store.folders, payload.id, payload.parentId)
  ) {
    treeRevision.value += 1
    snackbar.rollback(t('notes.folders.cycleWarning'))
    return
  }
  moving.value = true
  try {
    if (payload.type === 'note') {
      const notes = await store.moveNote(payload.id, {
        folder_id: payload.parentId,
        ordered_ids: payload.orderedIds,
      })
      if (notes === undefined) {
        return
      }
      const moved = notes.find((note) => note.id === payload.id)
      if (moved !== undefined) {
        emit('note-moved', moved)
      }
    } else {
      const folders = await store.moveFolder(payload.id, {
        parent_id: payload.parentId,
        ordered_ids: payload.orderedIds,
      })
      if (folders === undefined) {
        return
      }
    }
    snackbar.success(t('notes.feedback.moved'))
  } catch (error: unknown) {
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  } finally {
    moving.value = false
    treeRevision.value += 1
  }
}
</script>

<template>
  <section
    :aria-label="t('notes.browser.title')"
    class="notes-browser"
    :class="{ 'notes-browser-dragging': dragging }"
  >
    <header class="notes-browser-header">
      <h2 class="notes-browser-title">{{ t('notes.browser.title') }}</h2>
      <span class="notes-browser-count">{{
        t('notes.browser.count', { count: store.ordered.length })
      }}</span>
    </header>
    <div class="notes-browser-toolbar">
      <div class="notes-browser-search-row">
        <div class="notes-browser-search">
          <v-text-field
            :aria-label="t('notes.list.search')"
            bg-color="surface"
            clearable
            data-test="notes-search"
            density="compact"
            flat
            hide-details
            :model-value="store.filters.search"
            :placeholder="t('notes.list.search')"
            prepend-inner-icon="mdi-magnify"
            rounded="md"
            variant="solo"
            @update:model-value="updateSearch"
          >
            <template #append-inner>
              <span class="notes-browser-shortcut">{{ t('notes.list.searchShortcut') }}</span>
            </template>
          </v-text-field>
        </div>
        <v-btn
          :aria-label="t('notes.folders.create')"
          color="on-surface-variant"
          data-test="folder-create"
          icon="mdi-folder-plus-outline"
          size="small"
          :title="t('notes.folders.create')"
          variant="text"
          @click="emit('create-folder', null)"
        />
      </div>
      <p v-if="search !== ''" class="notes-browser-search-hint">
        {{ t('notes.browser.searchDragDisabled') }}
      </p>
      <button
        class="notes-browser-create"
        data-test="note-create-browser"
        :title="t('notes.browser.createNote')"
        type="button"
        @click="emit('create-note')"
      >
        <v-icon aria-hidden="true" icon="mdi-plus" size="18" />
        <span class="notes-browser-create-label">{{ t('notes.browser.createNote') }}</span>
        <span class="notes-browser-shortcut">{{ t('notes.browser.newNoteShortcut') }}</span>
      </button>
    </div>
    <v-progress-linear
      v-if="store.listRequest.status === 'refreshing'"
      :aria-label="t('state.loading')"
      indeterminate
    />
    <div class="notes-tree-content">
      <app-inline-error
        v-if="store.foldersRequest.error !== null"
        class="ma-2"
        density="compact"
        :message="store.foldersRequest.error.message"
        @retry="loadFolders"
      />
      <app-inline-error
        v-if="store.listRequest.error !== null && !initialError"
        class="ma-2"
        density="compact"
        :message="store.listRequest.error.message"
        @retry="loadNotes"
      />
      <app-error-state v-if="initialError" :message="initialError.message" @retry="loadNotes" />
      <v-skeleton-loader
        v-else-if="initialLoading || store.foldersRequest.status === 'loading'"
        type="list-item-two-line@5"
      />
      <template v-else>
        <button
          class="notes-tree-all"
          :class="{ 'notes-tree-all-selected': store.filters.folder === null }"
          data-test="folder-all"
          type="button"
          @click="store.filters.folder = null"
        >
          <v-icon aria-hidden="true" icon="mdi-file-tree-outline" size="19" />
          <span>{{ t('notes.folders.all') }}</span>
        </button>
        <app-empty-state
          v-if="rootEntries.length === 0"
          :description="emptyDescription"
          icon="mdi-note-outline"
          :title="emptyTitle"
        >
          <template #action>
            <v-btn
              v-if="store.filters.folder !== null || search !== ''"
              color="primary"
              variant="outlined"
              @click="clearFilters"
            >
              {{ t('notes.list.clear') }}
            </v-btn>
            <v-btn v-else color="primary" @click="emit('create-note')">
              {{ t('notes.page.new') }}
            </v-btn>
          </template>
        </app-empty-state>
        <p
          v-if="store.ordered.length > 0 && searchedNotes.length === 0"
          class="notes-tree-filter-empty text-body-2 text-medium-emphasis"
          role="status"
        >
          {{ t('notes.list.filteredTitle') }}
        </p>
        <notes-tree-level
          v-if="rootEntries.length > 0"
          :key="treeRevision"
          :active-note-id="store.activeNoteId"
          :collapsed-folder-ids="collapsedFolderIds"
          :creating="creating"
          :dirty="dirty"
          :disabled="draggingDisabled"
          :dragging="dragging"
          :entries="rootEntries"
          :parent-id="null"
          :selected-folder-id="store.filters.folder"
          @create-folder="emit('create-folder', $event)"
          @delete-folder="emit('delete-folder', $event)"
          @drag-end="dragging = false"
          @drag-start="dragging = true"
          @move="handleMove"
          @plugins-folder="emit('plugins-folder', $event)"
          @rename-folder="emit('rename-folder', $event)"
          @select-folder="selectFolder"
          @select-note="emit('select-note', $event)"
          @toggle-folder="toggleFolder"
        />
      </template>
    </div>
    <p v-if="search === ''" class="notes-browser-hint">
      <v-icon aria-hidden="true" icon="mdi-information-outline" size="14" />
      <span>{{ t('notes.browser.dragHint') }}</span>
    </p>
  </section>
</template>

<style scoped lang="scss">
.notes-browser {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
  border-right: var(--v-style-border-divider);
}

.notes-browser-header {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-2);
  align-items: baseline;
  justify-content: space-between;
  padding: var(--v-style-spacing-4);
}

.notes-browser-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.25;
}

.notes-browser-count {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.notes-browser-toolbar {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: var(--v-style-spacing-3);
  padding: 0 var(--v-style-spacing-4) var(--v-style-spacing-4);
  border-bottom: var(--v-style-border-divider);
}

.notes-browser-search-row {
  display: flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
}

.notes-browser-search {
  flex: 1;
  min-width: 0;
  border-radius: var(--v-style-radius-md);
  box-shadow: 0 0 0 1px color-mix(in srgb, rgb(var(--v-theme-on-surface)) 16%, transparent);
  transition: box-shadow 120ms ease;
}

.notes-browser-search:focus-within {
  box-shadow: var(--v-style-ring-focus-outline);
}

.notes-browser-shortcut {
  flex-shrink: 0;
  padding: 0 var(--v-style-spacing-1);
  font-family: monospace;
  font-size: 11px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
  background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 8%, transparent);
  border-radius: var(--v-style-radius-full);
}

.notes-browser-search-hint {
  margin: 0;
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.notes-browser-create {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  width: 100%;
  min-height: 32px;
  padding-inline: var(--v-style-spacing-3);
  font: inherit;
  color: rgb(var(--v-theme-primary));
  text-align: start;
  cursor: pointer;
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 14%, transparent);
  border: 0;
  border-radius: var(--v-style-radius-md);
}

.notes-browser-create:hover {
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 20%, transparent);
}

.notes-browser-create:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.notes-browser-create-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notes-tree-content {
  flex: 1;
  min-height: 0;
  padding: var(--v-style-spacing-1);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.notes-tree-all {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  width: 100%;
  min-height: 32px;
  padding-inline: var(--v-style-spacing-3);
  margin-bottom: var(--v-style-spacing-1);
  font: inherit;
  color: inherit;
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-md);
}

.notes-tree-all-selected {
  color: rgb(var(--v-theme-primary));
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-primary));
}

.notes-tree-all:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.notes-tree-filter-empty {
  margin: 0;
  padding: var(--v-style-spacing-3);
  text-align: center;
}

.notes-browser-hint {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-1);
  align-items: center;
  padding: var(--v-style-spacing-2) var(--v-style-spacing-4);
  margin: 0;
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
  opacity: 0.5;
}

/* 拖放落点：2px primary 指示线 + 两端圆点，替代原先的虚线框。 */
:deep(.notes-tree-ghost) {
  position: relative;
}

:deep(.notes-tree-ghost .notes-tree-row) {
  opacity: 0.45;
}

:deep(.notes-tree-ghost::after) {
  position: absolute;
  inset-inline: 0;
  bottom: -3px;
  height: 6px;
  content: '';
  background:
    radial-gradient(circle closest-side, rgb(var(--v-theme-primary)) 100%, transparent) left
      center / 6px 6px no-repeat,
    radial-gradient(circle closest-side, rgb(var(--v-theme-primary)) 100%, transparent) right
      center / 6px 6px no-repeat,
    linear-gradient(rgb(var(--v-theme-primary)), rgb(var(--v-theme-primary))) center / 100% 2px
      no-repeat;
}

:deep(.notes-tree-dragging) {
  cursor: grabbing;
  box-shadow: var(--v-style-shadow-overlay);
}

.notes-browser-dragging :deep(.notes-tree-level) {
  outline: 1px dashed rgb(var(--v-theme-outline-variant));
  outline-offset: -2px;
}

.notes-browser-mobile {
  border-right: 0;
}
</style>
