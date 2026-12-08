<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import type { Note, NoteDetail, NoteInput } from '@/api/notes'
import NotePreview from '@/components/notes/NotePreview.vue'
import NotesBrowser from '@/components/notes/NotesBrowser.vue'
import NoteSourceEditor from '@/components/notes/NoteSourceEditor.vue'
import { editorToolGroups, type ToolbarCommand } from '@/components/notes/editorToolbar'
import PluginConfigPanel from '@/components/plugins/PluginConfigPanel.vue'
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useSafeExecute } from '@/composables/useInitialStates'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { isFolderParentInvalid } from '@/utils/notes'

interface FolderDraft {
  id: number | null
  name: string
  parentId: number | null
}

const { t } = useI18n()
const { smAndDown } = useDisplay()
const route = useRoute()
const store = useNotesStore()
const snackbar = useSnackbar()
const { execute } = useSafeExecute()
const browserOpen = ref(false)
const isCreating = ref(false)
const hasDraft = ref(false)
const createRevision = ref(0)
const draftTitle = ref('')
const draftContent = ref('')
const draftFolderId = ref<number | null>(null)
const savedSnapshot = ref('')
const attempted = ref(false)
const saving = ref(false)
const deleting = ref(false)
const noteDeleteOpen = ref(false)
const folderDraft = ref<FolderDraft | null>(null)
const folderAttempted = ref(false)
const folderCycleWarning = ref(false)
const folderSaving = ref(false)
const folderDeleteTarget = ref<Folder | null>(null)
const folderDeleting = ref(false)
const folderNameInput = ref<{ focus: () => void } | null>(null)
const folderPluginTarget = ref<Folder | null>(null)
const notePluginsOpen = ref(false)
const editorRef = ref<InstanceType<typeof NoteSourceEditor> | null>(null)
const viewModes = [
  { value: 'edit', icon: 'mdi-pencil-outline', label: 'notes.editor.view.edit' },
  { value: 'preview', icon: 'mdi-eye-outline', label: 'notes.editor.view.preview' },
  { value: 'split', icon: 'mdi-view-split-vertical', label: 'notes.editor.view.split' },
] as const
type ViewMode = (typeof viewModes)[number]['value']
const viewMode = ref<ViewMode>('edit')

const folderDialogOpen = computed({
  get: () => folderDraft.value !== null,
  set: (open: boolean) => {
    if (!open && !folderSaving.value) {
      folderDraft.value = null
    }
  },
})
const folderDialogTitle = computed(() =>
  folderDraft.value?.id === null || folderDraft.value?.id === undefined
    ? t('notes.folders.createTitle')
    : t('notes.folders.editTitle'),
)
const folderParentItems = computed(() => [
  { title: t('notes.folders.root'), value: null },
  ...store.flatFolders.map(({ folder, depth }) => ({
    title: `${'　'.repeat(depth)}${folder.name}`,
    value: folder.id,
  })),
])
const enabledPluginKeys = computed(() =>
  Object.entries(store.activeDetail?.resolved_plugins ?? {})
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort(),
)
const editorKey = computed(() =>
  isCreating.value ? `new-${String(createRevision.value)}` : `note-${String(store.activeNoteId)}`,
)
const editorReady = computed(() => Boolean(editorRef.value?.isReady))
const dirty = computed(() => formSnapshot() !== savedSnapshot.value)
const selectedNoteTitle = computed(() => {
  if (isCreating.value) {
    return t('notes.editor.createTitle')
  }
  return store.activeDetail?.title ?? store.byId(store.activeNoteId ?? -1)?.title ?? ''
})
/** 文档头面包屑：全部笔记 → 文件夹链（沿 parent_id 上溯）→ 当前笔记名。 */
const breadcrumbItems = computed<string[]>(() => {
  const foldersById = new Map(store.folders.map((folder) => [folder.id, folder]))
  const chain: string[] = []
  let currentId = draftFolderId.value
  while (currentId !== null) {
    const folder = foldersById.get(currentId)
    if (folder === undefined) {
      break
    }
    chain.unshift(folder.name)
    currentId = folder.parent_id
  }
  return [t('notes.folders.all'), ...chain, selectedNoteTitle.value]
})
const saveStatusLabel = computed(() =>
  dirty.value ? t('notes.editor.status.unsaved') : t('notes.editor.status.saved'),
)
const draftLines = computed(() => draftContent.value.split('\n').length)
const draftChars = computed(() => draftContent.value.length)

watch(folderDialogOpen, (open) => {
  if (open) {
    void nextTick(() => folderNameInput.value?.focus())
  }
})

function runToolbarCommand(command: ToolbarCommand): void {
  editorRef.value?.runCommand(command)
}

/** 菜单项的 disabled 只影响样式，点击仍会触发；保存中不允许打开删除确认。 */
function requestDeleteNote(): void {
  noteDeleteOpen.value = !saving.value
}

function formSnapshot(): string {
  return JSON.stringify({
    title: draftTitle.value,
    content: draftContent.value,
    folderId: draftFolderId.value,
  })
}

function resetBaseline(): void {
  savedSnapshot.value = formSnapshot()
  attempted.value = false
}

function applyNote(note: Note): void {
  draftTitle.value = note.title
  draftContent.value = note.content_md
  draftFolderId.value = note.folder_id
  hasDraft.value = true
  resetBaseline()
}

function applyDetail(detail: NoteDetail): void {
  applyNote(detail)
}

function handleNoteMoved(note: Note): void {
  if (isCreating.value || !hasDraft.value || store.activeNoteId !== note.id) {
    return
  }
  draftFolderId.value = note.folder_id
  // 只推进位置基线，标题与正文的未保存状态必须原样保留。
  const baseline = JSON.parse(savedSnapshot.value) as {
    title: string
    content: string
    folderId: number | null
  }
  savedSnapshot.value = JSON.stringify({ ...baseline, folderId: note.folder_id })
}

function showFailure(error: unknown): void {
  snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
}

async function loadInitial(): Promise<void> {
  await Promise.allSettled([store.fetchFolders(), store.fetchNotes()])
}

function startCreate(): void {
  store.clearDetail()
  browserOpen.value = false
  notePluginsOpen.value = false
  isCreating.value = true
  createRevision.value += 1
  draftTitle.value = ''
  draftContent.value = ''
  draftFolderId.value = store.filters.folder
  hasDraft.value = true
  resetBaseline()
}

async function selectNote(id: number): Promise<void> {
  isCreating.value = false
  hasDraft.value = false
  browserOpen.value = false
  notePluginsOpen.value = false
  const detail = await execute(() => store.fetchDetail(id))
  if (detail !== undefined) {
    applyDetail(detail)
  }
}

async function retryDetail(): Promise<void> {
  const id = store.activeNoteId
  if (id === null) {
    return
  }
  const preserveDraft = hasDraft.value
  const detail = await execute(() => store.fetchDetail(id))
  if (detail !== undefined && !preserveDraft) {
    applyDetail(detail)
  }
}

/**
 * 深链 `?note=<id>`：只在主键是正整数且已存在于列表中时打开对应笔记，
 * 与待办 `?todo=<id>` 同款守卫，非法或不存在的 id 一律不动作。
 * 参数保留在 URL 里，深链可分享、可刷新。
 */
function openFromQuery(): void {
  const raw = route.query['note']
  const first = Array.isArray(raw) ? raw[0] : raw
  const id = Number(first ?? Number.NaN)
  if (Number.isInteger(id) && id > 0 && store.byId(id) !== undefined) {
    void selectNote(id)
  }
}

async function handlePluginsSaved(): Promise<void> {
  folderPluginTarget.value = null
  notePluginsOpen.value = false
  const id = store.activeNoteId
  if (id === null) {
    return
  }
  try {
    // 配置接口不返回解析结果；只刷新详情，不用响应覆盖当前未保存草稿。
    await store.fetchDetail(id)
  } catch (error: unknown) {
    showFailure(error)
  }
}

async function saveNote(): Promise<void> {
  if (saving.value || !hasDraft.value || (!isCreating.value && !dirty.value)) {
    return
  }
  attempted.value = true
  const title = draftTitle.value.trim()
  if (title === '') {
    return
  }
  const id = store.activeNoteId
  if (!isCreating.value && id === null) {
    return
  }
  saving.value = true
  const input: NoteInput = {
    title,
    content_md: draftContent.value,
    folder_id: draftFolderId.value,
  }
  try {
    if (isCreating.value) {
      const note = await store.create(input)
      if (note === undefined) {
        return
      }
      isCreating.value = false
      store.activeNoteId = note.id
      store.activeDetail = null
      applyNote(note)
      snackbar.success(t('notes.feedback.created'))
      // 新建响应没有插件解析结果；后台补取详情，不覆盖用户继续输入的草稿。
      void execute(() => store.fetchDetail(note.id))
    } else if (id !== null) {
      const detail = await store.update(id, input)
      if (detail === undefined) {
        return
      }
      applyDetail(detail)
      snackbar.success(t('notes.feedback.updated'))
    }
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    saving.value = false
  }
}

async function deleteNote(): Promise<void> {
  const id = store.activeNoteId
  if (id === null || deleting.value) {
    return
  }
  deleting.value = true
  try {
    if (await store.remove(id)) {
      noteDeleteOpen.value = false
      hasDraft.value = false
      isCreating.value = false
      snackbar.success(t('notes.feedback.removed'))
    }
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    deleting.value = false
  }
}

function openCreateFolder(parentId: number | null = null): void {
  folderDraft.value = { id: null, name: '', parentId }
  folderAttempted.value = false
  folderCycleWarning.value = false
}

function openRenameFolder(folder: Folder): void {
  folderDraft.value = { id: folder.id, name: folder.name, parentId: folder.parent_id }
  folderAttempted.value = false
  folderCycleWarning.value = false
}

function setFolderParent(parentId: number | null): void {
  const draft = folderDraft.value
  if (draft === null) {
    return
  }
  draft.parentId = parentId
  folderCycleWarning.value = isFolderParentInvalid(store.folders, draft.id, parentId)
}

async function saveFolder(): Promise<void> {
  const draft = folderDraft.value
  if (draft === null || folderSaving.value) {
    return
  }
  folderAttempted.value = true
  const name = draft.name.trim()
  if (name === '') {
    return
  }
  folderCycleWarning.value = isFolderParentInvalid(store.folders, draft.id, draft.parentId)
  if (folderCycleWarning.value) {
    return
  }
  folderSaving.value = true
  const input = { name, parent_id: draft.parentId }
  try {
    const folder =
      draft.id === null
        ? await store.createFolder(input)
        : await store.updateFolder(draft.id, input)
    if (folder === undefined) {
      return
    }
    folderDraft.value = null
    snackbar.success(
      draft.id === null ? t('notes.feedback.folderCreated') : t('notes.feedback.folderUpdated'),
    )
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    folderSaving.value = false
  }
}

async function deleteFolder(): Promise<void> {
  const target = folderDeleteTarget.value
  if (target === null || folderDeleting.value) {
    return
  }
  const targetId = target.id
  const parentId = target.parent_id
  folderDeleting.value = true
  try {
    if (!(await store.removeFolder(targetId))) {
      return
    }
    folderDeleteTarget.value = null
    if (store.filters.folder === targetId) {
      store.filters.folder = parentId
    }
    if (draftFolderId.value === targetId) {
      draftFolderId.value = parentId
    }
    if (store.activeDetail?.folder_id === targetId) {
      store.clearDetail()
      hasDraft.value = false
    }
    await Promise.allSettled([store.fetchFolders(), store.fetchNotes({ ...store.filters })])
    snackbar.success(t('notes.feedback.folderRemoved'))
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    folderDeleting.value = false
  }
}

// 已在笔记页时从全局搜索点选另一篇笔记，只改 query 不重新挂载，靠 watch 跟进。
watch(
  () => route.query['note'],
  () => {
    openFromQuery()
  },
)
onMounted(() => {
  // 列表就绪后再定位深链，保证 store.byId 能命中刚加载的笔记。
  void loadInitial().then(() => {
    openFromQuery()
  })
})
</script>

<template>
  <section class="notes-view">
    <div class="notes-workspace">
      <notes-browser
        v-if="!smAndDown"
        :creating="isCreating"
        :dirty="dirty"
        @create-folder="openCreateFolder"
        @create-note="startCreate"
        @delete-folder="folderDeleteTarget = $event"
        @note-moved="handleNoteMoved"
        @plugins-folder="folderPluginTarget = $event"
        @rename-folder="openRenameFolder"
        @select-note="selectNote"
      />
      <v-sheet class="notes-editor-panel" flat :rounded="smAndDown ? '0' : 'lg'">
        <!-- 文档头在移动端常驻，保证无草稿（空态/加载/错误）时也能打开笔记浏览面板。 -->
        <div v-if="hasDraft || smAndDown" class="notes-editor-doc-header">
          <v-btn
            v-if="smAndDown"
            :aria-label="t('notes.browser.open')"
            data-test="notes-browser-open"
            icon="mdi-menu"
            size="small"
            :title="t('notes.browser.open')"
            variant="text"
            @click="browserOpen = true"
          />
          <template v-if="hasDraft">
            <div class="notes-editor-breadcrumb" data-test="note-breadcrumb">
              <template v-for="(item, index) in breadcrumbItems" :key="index">
                <span v-if="index > 0" aria-hidden="true" class="notes-editor-crumb-sep">/</span>
                <span class="notes-editor-crumb">{{ item }}</span>
              </template>
            </div>
            <v-spacer />
            <span
              class="notes-editor-save-status"
              :class="{ 'notes-editor-save-status-unsaved': dirty }"
              data-test="note-save-status"
              role="status"
            >
              <span aria-hidden="true" class="notes-editor-save-dot" />
              {{ saveStatusLabel }}
            </span>
            <v-menu location="bottom end">
              <template #activator="{ props: menuProps }">
                <v-btn
                  v-bind="menuProps"
                  :aria-label="t('notes.editor.more')"
                  data-test="note-more-menu"
                  icon="mdi-dots-horizontal"
                  size="small"
                  :title="t('notes.editor.more')"
                  variant="text"
                />
              </template>
              <v-list density="compact">
                <v-list-item
                  v-if="!isCreating && store.activeNoteId !== null"
                  :aria-label="t('notes.editor.plugins')"
                  class="notes-editor-menu-item"
                  data-test="note-plugins-open"
                  prepend-icon="mdi-tune-variant"
                  :title="t('notes.editor.plugins')"
                  @click="notePluginsOpen = true"
                />
                <v-list-item
                  v-if="!isCreating"
                  :aria-label="t('notes.editor.delete')"
                  base-color="error"
                  class="notes-editor-menu-item"
                  data-test="note-delete"
                  :disabled="saving"
                  prepend-icon="mdi-delete-outline"
                  :title="t('notes.editor.delete')"
                  @click="requestDeleteNote"
                />
              </v-list>
            </v-menu>
            <v-btn-toggle
              v-model="viewMode"
              :aria-label="t('notes.editor.view.label')"
              class="notes-editor-view-toggle"
              color="primary"
              mandatory
              rounded="lg"
              size="small"
              variant="text"
            >
              <v-btn
                v-for="mode in viewModes"
                :key="mode.value"
                :aria-label="t(mode.label)"
                :data-test="`note-view-${mode.value}`"
                :icon="mode.icon"
                :title="t(mode.label)"
                :value="mode.value"
              />
            </v-btn-toggle>
            <v-btn
              :aria-label="t('notes.editor.save')"
              color="primary"
              data-test="note-save"
              :loading="saving"
              prepend-icon="mdi-content-save-outline"
              size="small"
              :title="t('notes.editor.save')"
              variant="flat"
              @click="saveNote"
            >
              <span class="notes-editor-save-label">{{ t('notes.editor.save') }}</span>
              <span aria-hidden="true" class="notes-editor-save-shortcut">
                {{ t('notes.editor.shortcutSave') }}
              </span>
            </v-btn>
          </template>
        </div>
        <div
          v-if="hasDraft"
          :aria-label="t('notes.editor.toolbar')"
          class="notes-editor-format-bar"
          role="toolbar"
        >
          <v-btn-group
            v-for="group in editorToolGroups"
            :key="group.group"
            class="notes-editor-tool-group"
            rounded="lg"
            variant="text"
          >
            <v-btn
              v-for="tool in group.tools"
              :key="tool.command"
              :aria-label="t(tool.label)"
              :data-test="`note-toolbar-${tool.command}`"
              :disabled="!editorReady"
              :icon="tool.icon"
              size="small"
              :title="t(tool.label)"
              variant="text"
              @click="runToolbarCommand(tool.command)"
            />
          </v-btn-group>
          <v-spacer />
          <span class="notes-editor-meta">{{
            t('notes.editor.meta', { lines: draftLines, chars: draftChars })
          }}</span>
        </div>
        <template v-if="hasDraft">
          <div class="notes-editor-scroll">
            <app-inline-error
              v-if="store.detailRequest.error !== null"
              class="notes-document-error"
              density="compact"
              :message="store.detailRequest.error.message"
              @retry="retryDetail"
            />
            <article class="notes-document">
              <div class="notes-title-field">
                <input
                  v-model="draftTitle"
                  :aria-describedby="
                    attempted && draftTitle.trim() === '' ? 'note-title-error' : undefined
                  "
                  :aria-invalid="attempted && draftTitle.trim() === ''"
                  :aria-label="t('notes.editor.titleField')"
                  class="notes-title-input"
                  data-test="note-title"
                  :placeholder="t('notes.editor.titlePlaceholder')"
                  type="text"
                />
                <p
                  v-if="attempted && draftTitle.trim() === ''"
                  id="note-title-error"
                  class="notes-title-error"
                  role="alert"
                >
                  {{ t('notes.editor.titleRequired') }}
                </p>
              </div>
              <div
                class="notes-editor-body"
                :class="{
                  'notes-editor-body-split': viewMode === 'split',
                  'notes-editor-body-split-mobile': viewMode === 'split' && smAndDown,
                }"
              >
                <note-source-editor
                  v-if="viewMode !== 'preview'"
                  :key="editorKey"
                  ref="editorRef"
                  v-model:content="draftContent"
                  class="notes-editor-pane"
                  :disabled="saving || deleting"
                  @save="saveNote"
                />
                <note-preview
                  v-if="viewMode !== 'edit'"
                  class="notes-preview-pane"
                  :content="draftContent"
                  :plugin-keys="enabledPluginKeys"
                />
              </div>
            </article>
          </div>
        </template>
        <div v-else-if="store.detailRequest.status === 'loading'" class="notes-editor-state">
          <v-progress-circular :aria-label="t('state.loading')" color="primary" indeterminate />
        </div>
        <app-error-state
          v-else-if="store.detailRequest.error !== null"
          class="notes-editor-state"
          :message="store.detailRequest.error.message"
          @retry="retryDetail"
        />
        <app-empty-state
          v-else
          class="notes-editor-state"
          :description="t('notes.editor.emptyDescription')"
          icon="mdi-note-edit-outline"
          :title="t('notes.editor.emptyTitle')"
        >
          <template #action>
            <v-btn color="primary" @click="startCreate">{{ t('notes.page.new') }}</v-btn>
          </template>
        </app-empty-state>
      </v-sheet>
    </div>

    <v-dialog v-model="browserOpen" fullscreen>
      <v-card class="notes-browser-dialog" rounded="0">
        <v-card-title class="d-flex align-center ga-2">
          <v-icon aria-hidden="true" icon="mdi-notebook-outline" />
          <span>{{ t('notes.browser.title') }}</span>
          <v-spacer />
          <v-btn
            :aria-label="t('notes.browser.close')"
            data-test="notes-browser-close"
            icon="mdi-close"
            variant="text"
            @click="browserOpen = false"
          />
        </v-card-title>
        <v-divider />
        <notes-browser
          v-if="browserOpen"
          class="notes-browser-mobile"
          :creating="isCreating"
          :dirty="dirty"
          @create-folder="openCreateFolder"
          @create-note="startCreate"
          @delete-folder="folderDeleteTarget = $event"
          @note-moved="handleNoteMoved"
          @plugins-folder="folderPluginTarget = $event"
          @rename-folder="openRenameFolder"
          @select-note="selectNote"
        />
      </v-card>
    </v-dialog>

    <v-dialog v-model="folderDialogOpen" max-width="520">
      <v-card rounded="lg">
        <v-card-title>{{ folderDialogTitle }}</v-card-title>
        <v-form @submit.prevent="saveFolder">
          <v-card-text>
            <v-text-field
              v-if="folderDraft !== null"
              ref="folderNameInput"
              v-model="folderDraft.name"
              data-test="folder-name"
              :error-messages="
                folderAttempted && folderDraft.name.trim() === ''
                  ? [t('notes.folders.nameRequired')]
                  : []
              "
              :label="t('notes.folders.name')"
            />
            <v-select
              v-if="folderDraft !== null"
              data-test="folder-parent"
              :items="folderParentItems"
              :label="t('notes.folders.parent')"
              :model-value="folderDraft.parentId"
              @update:model-value="setFolderParent"
            />
            <v-alert
              v-if="folderCycleWarning"
              class="mb-4"
              color="warning"
              data-test="folder-cycle-warning"
              density="compact"
              variant="tonal"
            >
              {{ t('notes.folders.cycleWarning') }}
            </v-alert>
            <p class="text-caption text-medium-emphasis mb-0">{{ t('notes.folders.cycleHint') }}</p>
          </v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn :disabled="folderSaving" variant="text" @click="folderDialogOpen = false">
              {{ t('notes.folders.cancel') }}
            </v-btn>
            <v-btn color="primary" :loading="folderSaving" type="submit">
              {{ t('notes.folders.save') }}
            </v-btn>
          </v-card-actions>
        </v-form>
      </v-card>
    </v-dialog>

    <v-dialog
      :fullscreen="smAndDown"
      max-width="720"
      :model-value="folderPluginTarget !== null"
      @update:model-value="folderPluginTarget = null"
    >
      <v-card v-if="folderPluginTarget !== null" :rounded="smAndDown ? '0' : 'lg'">
        <v-card-title>
          {{ t('plugins.folderTitle', { name: folderPluginTarget.name }) }}
        </v-card-title>
        <v-card-text>
          <plugin-config-panel
            :scope-id="folderPluginTarget.id"
            scope-type="folder"
            @saved="handlePluginsSaved"
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="folderPluginTarget = null">
            {{ t('plugins.close') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="notePluginsOpen" :fullscreen="smAndDown" max-width="720">
      <v-card v-if="store.activeNoteId !== null" :rounded="smAndDown ? '0' : 'lg'">
        <v-card-title>{{ t('plugins.noteTitle', { title: selectedNoteTitle }) }}</v-card-title>
        <v-card-text>
          <plugin-config-panel
            :scope-id="store.activeNoteId"
            scope-type="note"
            @saved="handlePluginsSaved"
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="notePluginsOpen = false">
            {{ t('plugins.close') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <app-confirm-dialog
      v-model="noteDeleteOpen"
      :cancel-text="t('notes.editor.deleteCancel')"
      confirm-data-test="note-delete-confirm"
      :confirm-text="t('notes.editor.deleteConfirm')"
      :loading="deleting"
      :message="t('notes.editor.deleteMessage', { title: selectedNoteTitle })"
      :title="t('notes.editor.deleteTitle')"
      @confirm="deleteNote"
    />
    <app-confirm-dialog
      :cancel-text="t('notes.folders.deleteCancel')"
      confirm-data-test="folder-delete-confirm"
      :confirm-text="t('notes.folders.deleteConfirm')"
      :loading="folderDeleting"
      :message="
        folderDeleteTarget === null
          ? ''
          : t('notes.folders.deleteMessage', { name: folderDeleteTarget.name })
      "
      :model-value="folderDeleteTarget !== null"
      :title="t('notes.folders.deleteTitle')"
      @cancel="folderDeleteTarget = null"
      @confirm="deleteFolder"
      @update:model-value="folderDeleteTarget = null"
    />
  </section>
</template>

<style scoped lang="scss">
.notes-workspace {
  display: grid;
  grid-template-columns: minmax(320px, 400px) minmax(0, 1fr);
  height: calc(100dvh - 96px);
  min-height: 580px;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);
}

.notes-editor-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: rgb(var(--v-theme-surface));
}

.notes-editor-doc-header {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 56px;
  padding-inline: var(--v-style-spacing-4);
  background: rgb(var(--v-theme-surface));
  border-bottom: var(--v-style-border-divider);
}

.notes-editor-breadcrumb {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.notes-editor-crumb {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notes-editor-crumb:last-child {
  color: rgb(var(--v-theme-on-surface));
}

.notes-editor-crumb-sep {
  flex-shrink: 0;
  opacity: 0.5;
}

.notes-editor-save-status {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-1);
  align-items: center;
  font-size: 12px;
  color: rgb(var(--v-theme-success));
}

.notes-editor-save-status-unsaved {
  color: rgb(var(--v-theme-warning));
}

.notes-editor-save-dot {
  width: 6px;
  height: 6px;
  background: rgb(var(--v-theme-success));
  border-radius: var(--v-style-radius-circle);
}

.notes-editor-save-status-unsaved .notes-editor-save-dot {
  background: rgb(var(--v-theme-warning));
}

.notes-editor-view-toggle {
  flex-shrink: 0;
}

/* 菜单项不用 link，以保留 Vuetify 的 Enter / 空格激活；指针样式在此补齐。 */
.notes-editor-menu-item {
  cursor: pointer;
}

.notes-editor-save-label {
  font-weight: 500;
}

.notes-editor-save-shortcut {
  margin-inline-start: var(--v-style-spacing-2);
  font-family: monospace;
  font-size: 11px;
  opacity: 0.75;
}

.notes-editor-format-bar {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-3);
  align-items: center;
  min-height: 48px;
  padding-inline: var(--v-style-spacing-4);
  background: color-mix(in srgb, rgb(var(--v-theme-surface-variant)) 40%, transparent);
  border-bottom: var(--v-style-border-divider);
}

.notes-editor-tool-group {
  flex-shrink: 0;
  gap: var(--v-style-spacing-1);
  background: rgb(var(--v-theme-surface-variant));
}

.notes-editor-meta {
  flex-shrink: 0;
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}

.notes-editor-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.notes-document-error {
  width: calc(100% - 48px);
  max-width: 780px;
  margin: var(--v-style-spacing-4) auto 0;
}

.notes-document {
  width: calc(100% - 48px);
  max-width: 900px;
  margin-inline: auto;
  padding-block: var(--v-style-spacing-8) 64px;
}

.notes-document:has(.notes-editor-body-split) {
  max-width: none;
}

.notes-editor-body-split {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--v-style-spacing-4);

  .notes-preview-pane {
    min-width: 0;
    padding-inline-start: var(--v-style-spacing-4);
    border-left: var(--v-style-border-divider);
  }
}

.notes-editor-body-split-mobile {
  grid-template-columns: minmax(0, 1fr);

  .notes-preview-pane {
    padding-block-start: var(--v-style-spacing-4);
    padding-inline-start: 0;
    border-top: var(--v-style-border-divider);
    border-left: 0;
  }
}

.notes-title-field {
  margin-bottom: var(--v-style-spacing-3);
}

.notes-title-input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 56px;
  padding: 0;
  overflow: hidden;
  font-family: inherit;
  font-size: 38px;
  font-weight: 720;
  line-height: 1.25;
  color: rgb(var(--v-theme-on-surface));
  text-overflow: ellipsis;
  background: transparent;
  border: 0;
  border-radius: var(--v-style-radius-sm);
  outline: 2px solid transparent;
  outline-offset: 2px;

  &:focus-visible {
    outline-color: rgb(var(--v-theme-primary));
  }

  &[aria-invalid='true'] {
    color: rgb(var(--v-theme-error));
  }
}

.notes-title-error {
  margin: var(--v-style-spacing-1) 0 0;
  font-size: 12px;
  color: rgb(var(--v-theme-error));
}

.notes-editor-state {
  display: grid;
  flex: 1;
  place-items: center;
  width: 100%;
  min-height: 320px;
  margin: auto;
  background: transparent;
}

.notes-browser-dialog {
  display: flex;
  flex-direction: column;
  height: 100%;

  .notes-browser-mobile {
    flex: 1;
  }
}

@media (width <= 1100px) {
  .notes-workspace {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
    overflow: visible;
  }

  .notes-browser {
    height: 360px;
    border-bottom: var(--v-style-border-divider);
  }

  .notes-editor-panel {
    min-height: 620px;
  }
}

@media (width <= 600px) {
  .notes-workspace {
    height: calc(100dvh - 136px);
    min-height: 520px;
    overflow: hidden;
    border-inline: 0;
    border-radius: var(--v-style-radius-none);
  }

  .notes-editor-doc-header,
  .notes-editor-format-bar {
    padding-block: var(--v-style-spacing-1);
    padding-inline: var(--v-style-spacing-2);
  }

  .notes-document {
    width: calc(100% - 32px);
    padding-block: var(--v-style-spacing-6) var(--v-style-spacing-8);
  }

  .notes-document-error {
    width: calc(100% - 32px);
  }

  .notes-title-input {
    font-size: 30px;
  }
}
</style>
