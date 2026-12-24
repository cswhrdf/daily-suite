<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'
import NotesTreeLevel from '@/components/notes/NotesTreeLevel.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import ShortcutKeys from '@/components/shared/ShortcutKeys.vue'
import { useInitialStates, useSafeExecute } from '@/composables/useInitialStates'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useStylesStore } from '@/stores/styles'
import {
  isFolderParentInvalid,
  type FolderTreeNode,
  type NotesTreeEntry,
  type NotesTreeMove,
  type NotesTreeMoveTarget,
} from '@/utils/notes'
import { exportFolderZip, exportNoteMarkdown } from '@/utils/notesExport'
import { ariaKeyshortcuts, formatShortcut, SHORTCUTS } from '@/utils/shortcuts'

const props = defineProps<{
  creating: boolean
  dirty: boolean
  draftFolderId: number | null
  draftTitle: string
  saving: boolean
  titleEditToken: number
}>()

const emit = defineEmits<{
  'backlinks-note': [note: Note]
  'create-note': [folderId: number | null]
  'delete-folder': [folder: Folder]
  'delete-note': [note: Note]
  'draft-title-committed': [title: string]
  'graph-note': [note: Note]
  'note-moved': [note: Note]
  'note-renamed': [note: Note]
  'open-shared': []
  'open-styles': []
  'select-note': [id: number]
  'style-folder': [folder: Folder]
  'style-note': [note: Note]
  'update:draft-title': [value: string]
}>()

const { t } = useI18n()
const store = useNotesStore()
const stylesStore = useStylesStore()
/** 侧栏样式入口的可访问名称与 tooltip：存在全局绑定时附上份数。 */
const stylesEntryLabel = computed(() =>
  stylesStore.hasGlobalBinding
    ? t('notes.styles.entry.openGlobalBound', {
        count: stylesStore.globalBindingCount,
      })
    : t('notes.styles.entry.open'),
)
const snackbar = useSnackbar()
const { execute } = useSafeExecute()
const collapsedFolderIds = ref<Set<number>>(new Set())
let knownFolderIds = new Set<number>()
let foldersCollapsedSynced = false
const dragging = ref(false)
const moving = ref(false)
const treeRevision = ref(0)
const draftEditing = ref(false)
const draftInvalid = ref(false)
// 根级草稿的 parentId 为 null，与「无草稿」冲突，必须另用一个开关区分。
const folderDraftOpen = ref(false)
const folderDraftParentId = ref<number | null>(null)
const folderDraftSaving = ref(false)
const folderDraftFocusToken = ref(0)
const treeContentRef = ref<HTMLElement | null>(null)
const searchContainer = ref<HTMLElement | null>(null)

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
/** 顶部两个新建入口共用的目标文件夹：与筛选一致，落在当前选中文件夹，未选中则落在根目录。 */
const createTargetFolderId = computed(() => store.filters.folder)
const rootEntries = computed(() => rootTreeEntries())
/** 笔记或文件夹草稿行打开时不再保留空态占位，避免把草稿行挤到占位下面。 */
const draftRowOpen = computed(() => props.creating || folderDraftOpen.value)
const emptyTitle = computed(() =>
  search.value === '' ? t('notes.list.emptyTitle') : t('notes.list.filteredTitle'),
)
const emptyDescription = computed(() =>
  search.value === '' ? t('notes.list.emptyDescription') : t('notes.list.filteredDescription'),
)
/** 展开草稿目标文件夹的整条祖先链，保证新建笔记草稿行在树中可见；根目录无需展开。 */
function expandDraftFolder(): void {
  const next = new Set(collapsedFolderIds.value)
  let changed = false
  for (const folderId of folderChain(props.draftFolderId)) {
    if (next.delete(folderId)) {
      changed = true
    }
  }
  if (changed) {
    collapsedFolderIds.value = next
  }
}

/** 草稿行渲染在目标层级末尾，可能落在滚动区域外；等 DOM 就绪后滚动到可见位置。 */
function scrollDraftIntoView(): void {
  void nextTick(() => {
    treeContentRef.value
      ?.querySelector('[data-test="note-draft-row"]')
      ?.scrollIntoView({ block: 'nearest' })
  })
}

// 新建草稿出现时直接在侧栏进入标题编辑；保存被空标题拦下时重新进入并提示。
watch(
  () => props.creating,
  (creating) => {
    draftEditing.value = creating
    draftInvalid.value = false
    if (creating) {
      expandDraftFolder()
      scrollDraftIntoView()
    }
  },
  { immediate: true },
)

// 新建过程中切换目标文件夹时同样展开祖先链，避免草稿行落在折叠层级里。
watch(
  () => props.draftFolderId,
  () => {
    if (props.creating) {
      expandDraftFolder()
      scrollDraftIntoView()
    }
  },
)

watch(
  () => props.titleEditToken,
  () => {
    if (!props.creating) {
      return
    }
    draftEditing.value = true
    draftInvalid.value = true
  },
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
    // 折叠目标文件夹会让草稿行随子层级卸载，同步收起草稿避免留下不可见状态。
    if (folderDraftParentId.value === folderId && !folderDraftSaving.value) {
      folderDraftOpen.value = false
      folderDraftParentId.value = null
    }
  }
  collapsedFolderIds.value = next
}

/**
 * 折叠集合与文件夹数据对齐：首次就绪后全部折叠；之后新增默认折叠、删除清理，
 * 已手动展开的保持展开，避免每次文件夹变化都把用户状态重置。
 */
function syncCollapsedFolders(ids: readonly number[]): void {
  const current = new Set(ids)
  const next = new Set<number>()
  const firstSync = !foldersCollapsedSynced
  for (const id of current) {
    if (firstSync || !knownFolderIds.has(id) || collapsedFolderIds.value.has(id)) {
      next.add(id)
    }
  }
  foldersCollapsedSynced = true
  knownFolderIds = current
  collapsedFolderIds.value = next
}

watch(
  () =>
    store.foldersRequest.status === 'success' ? store.folders.map((folder) => folder.id) : null,
  (ids) => {
    if (ids !== null) {
      syncCollapsedFolders(ids)
    }
  },
  { immediate: true },
)

/** 沿 parent_id 上溯笔记所属文件夹链；数据缺失时提前截断，避免死循环。 */
function folderChain(folderId: number | null): number[] {
  const chain: number[] = []
  const seen = new Set<number>()
  let current = folderId
  while (current !== null && !seen.has(current)) {
    seen.add(current)
    chain.push(current)
    current = store.folders.find((folder) => folder.id === current)?.parent_id ?? null
  }
  return chain
}

// 打开笔记时展开整条祖先链，让当前笔记在树中可见；根目录笔记无需展开。
// 键里带笔记 id：同一文件夹内切换笔记也会重新展开；正文保存等不影响键的变化则不会覆盖手动折叠。
watch(
  () => {
    if (store.foldersRequest.status !== 'success') {
      return null
    }
    const id = store.activeNoteId
    const note = id === null ? undefined : store.byId(id)
    if (note === undefined || note.folder_id === null) {
      return null
    }
    return `${String(id)}:${folderChain(note.folder_id).join(',')}`
  },
  (key) => {
    if (key === null) {
      return
    }
    const chain = key.slice(key.indexOf(':') + 1)
    const next = new Set(collapsedFolderIds.value)
    let changed = false
    for (const folderId of chain.split(',').map(Number)) {
      if (next.delete(folderId)) {
        changed = true
      }
    }
    if (changed) {
      collapsedFolderIds.value = next
    }
  },
  { immediate: true },
)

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

/** 聚焦笔记搜索框并全选，供笔记页 Ctrl/Cmd+K 快捷键复用。 */
function focusSearch(): void {
  void nextTick(() => {
    const input = searchContainer.value?.querySelector('input')
    input?.focus()
    input?.select()
  })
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

/** 右键「移动到…」只给目标容器，同级顺序按现有数据补齐后复用拖拽提交路径。 */
function orderedIdsFor(
  type: NotesTreeEntry['type'],
  parentId: number | null,
  movedId: number,
): number[] {
  const siblings =
    type === 'note'
      ? store.ordered.filter((note) => note.folder_id === parentId).map((note) => note.id)
      : store.orderedFolders
          .filter((folder) => folder.parent_id === parentId)
          .map((folder) => folder.id)
  return [...siblings.filter((id) => id !== movedId), movedId]
}

function handleMoveTo(type: NotesTreeEntry['type'], payload: NotesTreeMoveTarget): void {
  void handleMove({
    type,
    id: payload.id,
    parentId: payload.parentId,
    orderedIds: orderedIdsFor(type, payload.parentId, payload.id),
  })
}

/** 复制副本：同文件夹、同正文，标题追加「副本」。 */
async function handleDuplicateNote(note: Note): Promise<void> {
  try {
    const created = await store.create({
      title: t('notes.duplicate.title', { title: note.title }),
      content_md: note.content_md,
      folder_id: note.folder_id,
    })
    if (created === undefined) {
      return
    }
    snackbar.success(t('notes.feedback.duplicated', { title: created.title }))
  } catch (error: unknown) {
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  }
}

function handleExportNote(note: Note): void {
  const fileName = exportNoteMarkdown(note)
  snackbar.success(t('notes.feedback.exportedNote', { name: fileName }))
}

function handleExportFolder(folder: Folder): void {
  const { fileName, count } = exportFolderZip(folder, store.folders, store.ordered)
  if (count === 0) {
    snackbar.info(t('notes.feedback.exportEmpty'))
    return
  }
  snackbar.success(t('notes.feedback.exportedFolder', { name: fileName, count }))
}

function commitDraftTitle(value: string): void {
  draftEditing.value = false
  draftInvalid.value = false
  emit('update:draft-title', value)
  emit('draft-title-committed', value)
}

function cancelDraftTitle(): void {
  draftEditing.value = false
  draftInvalid.value = false
}

/** 根级与子文件夹统一走行内草稿：子文件夹先展开，保证草稿行在树中可见。 */
function handleCreateFolder(parentId: number | null): void {
  if (parentId !== null) {
    const next = new Set(collapsedFolderIds.value)
    next.delete(parentId)
    collapsedFolderIds.value = next
  }
  folderDraftOpen.value = true
  folderDraftParentId.value = parentId
}

/** 供页面级新建文件夹快捷键复用按钮入口，落在当前选中文件夹。 */
function createFolder(): void {
  handleCreateFolder(createTargetFolderId.value)
}

function cancelFolderDraft(): void {
  if (folderDraftSaving.value) {
    return
  }
  folderDraftOpen.value = false
  folderDraftParentId.value = null
}

/** 行内草稿提交：成功后收起草稿行并提示，失败保留输入并把焦点交还输入框。 */
async function commitFolderDraft(parentId: number | null, name: string): Promise<void> {
  if (folderDraftSaving.value) {
    return
  }
  folderDraftSaving.value = true
  let failed = false
  try {
    const folder = await store.createFolder({ name, parent_id: parentId })
    if (folder === undefined) {
      failed = true
      return
    }
    folderDraftOpen.value = false
    folderDraftParentId.value = null
    snackbar.success(t('notes.feedback.folderCreated'))
  } catch (error: unknown) {
    failed = true
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  } finally {
    folderDraftSaving.value = false
  }
  if (failed) {
    folderDraftFocusToken.value += 1
  }
}

defineExpose({ createFolder, focusSearch })
</script>

<template>
  <section
    :aria-label="t('notes.browser.title')"
    class="notes-browser"
    :class="{ 'notes-browser-dragging': dragging }"
  >
    <header class="notes-browser-header">
      <div
        :aria-label="t('notes.browser.viewsLabel')"
        class="notes-browser-view-toggle"
        role="group"
      >
        <button
          aria-current="page"
          :aria-pressed="true"
          class="notes-browser-view-btn notes-browser-view-btn-active"
          data-test="browser-view-mine"
          type="button"
        >
          {{ t('notes.browser.mineTab') }}
        </button>
        <button
          :aria-pressed="false"
          class="notes-browser-view-btn"
          data-test="browser-view-shared"
          type="button"
          @click="emit('open-shared')"
        >
          {{ t('notes.browser.sharedTab') }}
        </button>
      </div>
      <v-tooltip location="top" open-on-focus :text="stylesEntryLabel">
        <template #activator="{ props: tooltipProps }">
          <v-btn
            v-bind="tooltipProps"
            :aria-label="stylesEntryLabel"
            class="notes-browser-styles-entry"
            :color="stylesStore.hasGlobalBinding ? 'primary' : 'on-surface-variant'"
            :data-global-bound="stylesStore.hasGlobalBinding ? 'true' : 'false'"
            data-test="browser-styles-entry"
            :icon="stylesStore.hasGlobalBinding ? 'mdi-palette' : 'mdi-palette-outline'"
            size="small"
            variant="text"
            @click="emit('open-styles')"
          />
        </template>
      </v-tooltip>
      <span class="notes-browser-count">{{
        t('notes.browser.count', { count: store.ordered.length })
      }}</span>
    </header>
    <div class="notes-browser-toolbar">
      <div class="notes-browser-search-row">
        <div ref="searchContainer" class="notes-browser-search">
          <v-text-field
            :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.notesSearch)"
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
              <span class="notes-browser-shortcut">
                {{ formatShortcut(SHORTCUTS.notesSearch) }}
              </span>
            </template>
          </v-text-field>
        </div>
      </div>
      <p v-if="search !== ''" class="notes-browser-search-hint">
        {{ t('notes.browser.searchDragDisabled') }}
      </p>
      <!-- 两个新建入口并排等宽、同高同圆角同配色，目标都落在当前选中的文件夹。 -->
      <div class="notes-browser-create-row">
        <v-tooltip location="top" open-on-focus>
          <template #activator="{ props: tooltipProps }">
            <button
              v-bind="tooltipProps"
              :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.notesNew)"
              class="notes-browser-create"
              data-test="note-create-browser"
              type="button"
              @click="emit('create-note', createTargetFolderId)"
            >
              <v-icon aria-hidden="true" icon="mdi-note-plus-outline" size="18" />
              <span class="notes-browser-create-label">{{ t('notes.browser.createNote') }}</span>
            </button>
          </template>
          <span class="notes-browser-tooltip">
            <span>{{ t('notes.browser.createNote') }}</span>
            <shortcut-keys compact :specs="[SHORTCUTS.notesNew]" />
          </span>
        </v-tooltip>
        <v-tooltip location="top" open-on-focus>
          <template #activator="{ props: tooltipProps }">
            <button
              v-bind="tooltipProps"
              :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.notesNewFolder)"
              class="notes-browser-create"
              data-test="folder-create"
              type="button"
              @click="handleCreateFolder(createTargetFolderId)"
            >
              <v-icon aria-hidden="true" icon="mdi-folder-plus-outline" size="18" />
              <span class="notes-browser-create-label">{{ t('notes.browser.createFolder') }}</span>
            </button>
          </template>
          <span class="notes-browser-tooltip">
            <span>{{ t('notes.browser.createFolder') }}</span>
            <shortcut-keys compact :specs="[SHORTCUTS.notesNewFolder]" />
          </span>
        </v-tooltip>
      </div>
    </div>
    <v-progress-linear
      v-if="store.listRequest.status === 'refreshing'"
      :aria-label="t('state.loading')"
      indeterminate
    />
    <div ref="treeContentRef" class="notes-tree-content">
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
          v-if="rootEntries.length === 0 && !draftRowOpen"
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
            <v-btn v-else color="primary" @click="emit('create-note', createTargetFolderId)">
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
          v-if="rootEntries.length > 0 || creating || folderDraftOpen"
          :key="treeRevision"
          :active-note-id="store.activeNoteId"
          :collapsed-folder-ids="collapsedFolderIds"
          :creating="creating"
          :dirty="dirty"
          :disabled="draggingDisabled"
          :dragging="dragging"
          :entries="rootEntries"
          :folder-draft-focus-token="folderDraftFocusToken"
          :folder-draft-open="folderDraftOpen"
          :folder-draft-parent-id="folderDraftParentId"
          :folder-draft-saving="folderDraftSaving"
          :note-draft-editing="draftEditing"
          :note-draft-folder-id="draftFolderId"
          :note-draft-invalid="draftInvalid"
          :note-draft-title="draftTitle"
          :parent-id="null"
          :saving="saving"
          :selected-folder-id="store.filters.folder"
          @backlinks-note="emit('backlinks-note', $event)"
          @create-folder="handleCreateFolder"
          @create-note="emit('create-note', $event)"
          @delete-folder="emit('delete-folder', $event)"
          @delete-note="emit('delete-note', $event)"
          @drag-end="dragging = false"
          @drag-start="dragging = true"
          @duplicate-note="handleDuplicateNote"
          @export-folder="handleExportFolder"
          @export-note="handleExportNote"
          @folder-draft-cancel="cancelFolderDraft"
          @folder-draft-commit="commitFolderDraft"
          @graph-note="emit('graph-note', $event)"
          @move="handleMove"
          @move-folder-to="handleMoveTo('folder', $event)"
          @move-note-to="handleMoveTo('note', $event)"
          @note-draft-cancel="cancelDraftTitle"
          @note-draft-commit="commitDraftTitle"
          @note-draft-edit="draftEditing = true"
          @note-draft-input="draftInvalid = false"
          @note-renamed="emit('note-renamed', $event)"
          @select-folder="selectFolder"
          @select-note="emit('select-note', $event)"
          @style-folder="emit('style-folder', $event)"
          @style-note="emit('style-note', $event)"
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
  align-items: center;
  padding: var(--v-style-spacing-4);
}

.notes-browser-view-toggle {
  display: flex;
  flex: 1;
  gap: var(--v-style-spacing-1);
  min-width: 0;
  padding: 2px;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-lg);
}

.notes-browser-view-btn {
  flex: 1;
  min-width: 0;
  min-height: 32px;
  padding-inline: var(--v-style-spacing-2);
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-md);
}

.notes-browser-view-btn-active {
  color: rgb(var(--v-theme-on-primary-container));
  background: rgb(var(--v-theme-primary-container));
}

.notes-browser-view-btn:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.notes-browser-styles-entry {
  flex-shrink: 0;
}

.notes-browser-count {
  flex-shrink: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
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
  white-space: nowrap;
  color: rgb(var(--v-theme-on-surface-variant));
  background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 8%, transparent);
  border-radius: var(--v-style-radius-full);
}

.notes-browser-search-hint {
  margin: 0;
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* 两个新建入口并排等宽，窄侧栏下各占一半。 */
.notes-browser-create-row {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: stretch;
}

/* 新建笔记与新建文件夹共用同一套样式：同高、同圆角、同内边距、同配色、等宽。 */
.notes-browser-create {
  display: flex;
  flex: 1;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-width: 0;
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
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notes-browser-tooltip {
  display: inline-flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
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

/* 「全部笔记」用 Space 选中时浏览器会按键盘激活加 focus-visible 边框，
   与整行选中高亮叠加显得突兀，这里去掉；选中态由整行高亮体现。 */
.notes-tree-all:focus-visible {
  outline: none;
}

.notes-tree-filter-empty {
  margin: 0;
  padding: var(--v-style-spacing-3);
  text-align: center;
}

.notes-tree-row {
  display: flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
  min-width: 0;
  min-height: 32px;
  padding-inline-end: var(--v-style-spacing-1);
  border-radius: var(--v-style-radius-md);
}

.notes-tree-row-selected {
  color: rgb(var(--v-theme-primary));
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-primary));
}

.notes-tree-toggle-spacer {
  flex-shrink: 0;
  width: 24px;
}

/* 草稿行编辑态图标与 28px 输入框垂直居中对齐，错误行换行时仍贴住输入框。 */
.notes-draft-inline-icon {
  flex-shrink: 0;
  align-self: flex-start;
  margin-block-start: 5px;
}

.notes-tree-select {
  display: flex;
  flex: 1;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-width: 0;
  min-height: 28px;
  padding: 0;
  font: inherit;
  color: inherit;
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-sm);

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: -2px;
  }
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
