<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import type { Note, NoteDetail, NoteInput } from '@/api/notes'
import NoteEditor from '@/components/notes/NoteEditor.vue'
import PluginConfigPanel from '@/components/plugins/PluginConfigPanel.vue'
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useInitialStates, useSafeExecute } from '@/composables/useInitialStates'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { isFolderParentInvalid } from '@/utils/notes'

interface FolderDraft {
  id: number | null
  name: string
  parentId: number | null
}

const { t, locale } = useI18n()
const { smAndDown } = useDisplay()
const store = useNotesStore()
const snackbar = useSnackbar()
const { execute } = useSafeExecute()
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

const { error: initialError, loading: initialLoading } = useInitialStates(
  () => store.listRequest,
  () => store.visible.length > 0,
)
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
const noteFolderItems = computed(() => folderParentItems.value)
const enabledPluginKeys = computed(() =>
  Object.entries(store.activeDetail?.resolved_plugins ?? {})
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort(),
)
const editorKey = computed(() => {
  const noteKey = isCreating.value
    ? `new-${String(createRevision.value)}`
    : `note-${String(store.activeNoteId)}`
  return `${noteKey}-plugins-${enabledPluginKeys.value.join(',')}`
})
const dirty = computed(() => formSnapshot() !== savedSnapshot.value)
const selectedNoteTitle = computed(() => {
  if (isCreating.value) {
    return t('notes.editor.createTitle')
  }
  return store.activeDetail?.title ?? store.byId(store.activeNoteId ?? -1)?.title ?? ''
})
const emptyTitle = computed(() =>
  store.filters.search.trim() === '' && store.filters.folder === null
    ? t('notes.list.emptyTitle')
    : t('notes.list.filteredTitle'),
)
const emptyDescription = computed(() =>
  store.filters.search.trim() === '' && store.filters.folder === null
    ? t('notes.list.emptyDescription')
    : t('notes.list.filteredDescription'),
)

watch(folderDialogOpen, (open) => {
  if (open) {
    void nextTick(() => folderNameInput.value?.focus())
  }
})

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

function showFailure(error: unknown): void {
  snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
}

async function loadNotes(): Promise<void> {
  await execute(() => store.fetchNotes())
}

async function loadFolders(): Promise<void> {
  await execute(() => store.fetchFolders())
}

async function loadMoreNotes(): Promise<void> {
  await execute(() => store.loadMore())
}

async function loadInitial(): Promise<void> {
  await Promise.allSettled([store.fetchFolders(), store.fetchNotes()])
}

function selectFolder(id: number | null): void {
  if (store.filters.folder === id) {
    return
  }
  void execute(() => store.fetchNotes({ ...store.filters, folder: id }))
}

function updateSearch(search: string): void {
  void execute(() => store.fetchNotes({ ...store.filters, search }))
}

function clearFilters(): void {
  void execute(() => store.fetchNotes({ folder: null, search: '' }))
}

function startCreate(): void {
  store.clearDetail()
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

function formatUpdatedAt(value: string): string {
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

onMounted(() => {
  void loadInitial()
})
</script>

<template>
  <section class="notes-view">
    <header class="notes-view-header">
      <div>
        <p class="notes-view-eyebrow">{{ t('notes.page.eyebrow') }}</p>
        <h1 class="text-h4">{{ t('notes.page.title') }}</h1>
        <p class="text-body-2 text-medium-emphasis">{{ t('notes.page.subtitle') }}</p>
      </div>
      <v-btn color="primary" data-test="note-create" prepend-icon="mdi-plus" @click="startCreate">
        {{ t('notes.page.new') }}
      </v-btn>
    </header>

    <div class="notes-workspace">
      <v-card class="notes-folders-panel" rounded="lg">
        <v-card-title class="d-flex align-center ga-2">
          <v-icon aria-hidden="true" icon="mdi-folder-outline" />
          <span>{{ t('notes.folders.title') }}</span>
          <v-spacer />
          <v-btn
            :aria-label="t('notes.folders.create')"
            data-test="folder-create"
            icon="mdi-folder-plus-outline"
            size="small"
            variant="text"
            @click="openCreateFolder()"
          />
        </v-card-title>
        <v-divider />
        <v-card-text class="pa-2">
          <app-inline-error
            v-if="store.foldersRequest.error !== null"
            class="mb-2"
            density="compact"
            :message="store.foldersRequest.error.message"
            @retry="loadFolders"
          />
          <v-skeleton-loader
            v-if="store.foldersRequest.status === 'loading'"
            type="list-item-two-line@3"
          />
          <v-list v-else density="compact" nav role="group">
            <v-list-item
              :active="store.filters.folder === null"
              color="primary"
              data-test="folder-all"
              prepend-icon="mdi-note-text-outline"
              :title="t('notes.folders.all')"
              @click="selectFolder(null)"
            />
            <v-list-item
              v-for="{ folder, depth } in store.flatFolders"
              :key="folder.id"
              :active="store.filters.folder === folder.id"
              color="primary"
              :data-test="`folder-select-${folder.id}`"
              prepend-icon="mdi-folder-outline"
              :style="{ paddingInlineStart: `${String(16 + depth * 16)}px` }"
              :title="folder.name"
              @click="selectFolder(folder.id)"
            >
              <template #append>
                <div class="notes-folder-actions">
                  <v-btn
                    :aria-label="t('notes.folders.createChild', { name: folder.name })"
                    :data-test="`folder-create-child-${folder.id}`"
                    icon="mdi-plus"
                    size="x-small"
                    variant="text"
                    @click.stop="openCreateFolder(folder.id)"
                  />
                  <v-btn
                    :aria-label="t('notes.folders.rename', { name: folder.name })"
                    :data-test="`folder-edit-${folder.id}`"
                    icon="mdi-pencil-outline"
                    size="x-small"
                    variant="text"
                    @click.stop="openRenameFolder(folder)"
                  />
                  <v-btn
                    :aria-label="t('notes.folders.plugins', { name: folder.name })"
                    :data-test="`folder-plugins-${folder.id}`"
                    icon="mdi-tune-variant"
                    size="x-small"
                    variant="text"
                    @click.stop="folderPluginTarget = folder"
                  />
                  <v-btn
                    :aria-label="t('notes.folders.delete', { name: folder.name })"
                    :data-test="`folder-delete-${folder.id}`"
                    icon="mdi-delete-outline"
                    size="x-small"
                    variant="text"
                    @click.stop="folderDeleteTarget = folder"
                  />
                </div>
              </template>
            </v-list-item>
          </v-list>
          <p
            v-if="store.foldersRequest.status === 'success' && store.folders.length === 0"
            class="text-caption text-medium-emphasis px-3 py-2 mb-0"
          >
            {{ t('notes.folders.empty') }}
          </p>
        </v-card-text>
      </v-card>

      <v-card class="notes-list-panel" rounded="lg">
        <v-card-title>{{ t('notes.list.title') }}</v-card-title>
        <v-card-text class="pb-2">
          <v-text-field
            clearable
            data-test="notes-search"
            density="comfortable"
            hide-details
            :label="t('notes.list.search')"
            :model-value="store.filters.search"
            prepend-inner-icon="mdi-magnify"
            @click:clear="clearFilters"
            @update:model-value="updateSearch"
          />
        </v-card-text>
        <v-progress-linear
          v-if="store.listRequest.status === 'refreshing'"
          :aria-label="t('state.loading')"
          indeterminate
        />
        <app-inline-error
          v-if="store.listRequest.error !== null && !initialError"
          class="ma-2"
          density="compact"
          :message="store.listRequest.error.message"
          @retry="loadNotes"
        />
        <app-error-state v-if="initialError" :message="initialError.message" @retry="loadNotes" />
        <v-skeleton-loader v-else-if="initialLoading" type="list-item-two-line@5" />
        <app-empty-state
          v-else-if="store.listRequest.status === 'success' && store.visible.length === 0"
          :description="emptyDescription"
          icon="mdi-note-outline"
          :title="emptyTitle"
        >
          <template #action>
            <v-btn
              v-if="store.filters.folder !== null || store.filters.search.trim() !== ''"
              color="primary"
              variant="outlined"
              @click="clearFilters"
            >
              {{ t('notes.list.clear') }}
            </v-btn>
            <v-btn v-else color="primary" @click="startCreate">{{ t('notes.page.new') }}</v-btn>
          </template>
        </app-empty-state>
        <v-list v-else class="py-0" lines="two" role="group">
          <template v-for="note in store.visible" :key="note.id">
            <v-list-item
              :active="store.activeNoteId === note.id && !isCreating"
              color="primary"
              :data-test="`note-select-${note.id}`"
              :subtitle="note.content_text || t('notes.list.noContent')"
              :title="note.title"
              @click="selectNote(note.id)"
            >
              <template #append>
                <span class="text-caption text-medium-emphasis notes-list-date">
                  {{ formatUpdatedAt(note.updated_at) }}
                </span>
              </template>
            </v-list-item>
            <v-divider />
          </template>
        </v-list>
        <v-btn
          v-if="store.pagination.next !== null"
          block
          :loading="store.loadingMore"
          variant="text"
          @click="loadMoreNotes"
        >
          {{ t('notes.list.loadMore') }}
        </v-btn>
      </v-card>

      <v-card class="notes-editor-panel" rounded="lg">
        <template v-if="hasDraft">
          <v-card-title class="d-flex flex-wrap align-center ga-2">
            <span>{{ isCreating ? t('notes.editor.createTitle') : selectedNoteTitle }}</span>
            <v-spacer />
            <v-chip color="primary" size="small" variant="tonal">
              {{ dirty ? t('notes.editor.unsaved') : t('notes.editor.saved') }}
            </v-chip>
            <v-btn
              v-if="!isCreating && store.activeNoteId !== null"
              :aria-label="t('notes.editor.plugins')"
              data-test="note-plugins-open"
              icon="mdi-tune-variant"
              size="small"
              variant="text"
              @click="notePluginsOpen = true"
            />
          </v-card-title>
          <v-divider />
          <v-card-text>
            <app-inline-error
              v-if="store.detailRequest.error !== null"
              class="mb-4"
              density="compact"
              :message="store.detailRequest.error.message"
              @retry="retryDetail"
            />
            <v-text-field
              v-model="draftTitle"
              class="mb-4"
              data-test="note-title"
              :error-messages="
                attempted && draftTitle.trim() === '' ? [t('notes.editor.titleRequired')] : []
              "
              :label="t('notes.editor.titleField')"
            />
            <v-select
              v-model="draftFolderId"
              class="mb-4"
              data-test="note-folder"
              :items="noteFolderItems"
              :label="t('notes.editor.folder')"
            />
            <note-editor
              :key="editorKey"
              v-model:content="draftContent"
              :disabled="saving || deleting"
              :plugin-keys="enabledPluginKeys"
              @save="saveNote"
            />
          </v-card-text>
          <v-card-actions class="px-4 pb-4">
            <v-btn
              v-if="!isCreating"
              color="error"
              data-test="note-delete"
              :disabled="saving"
              prepend-icon="mdi-delete-outline"
              variant="text"
              @click="noteDeleteOpen = true"
            >
              {{ t('notes.editor.delete') }}
            </v-btn>
            <v-spacer />
            <v-btn
              color="primary"
              data-test="note-save"
              :loading="saving"
              prepend-icon="mdi-content-save-outline"
              @click="saveNote"
            >
              {{ t('notes.editor.save') }}
            </v-btn>
          </v-card-actions>
        </template>
        <v-progress-circular
          v-else-if="store.detailRequest.status === 'loading'"
          :aria-label="t('state.loading')"
          class="ma-8"
          color="primary"
          indeterminate
        />
        <app-error-state
          v-else-if="store.detailRequest.error !== null"
          :message="store.detailRequest.error.message"
          @retry="retryDetail"
        />
        <app-empty-state
          v-else
          :description="t('notes.editor.emptyDescription')"
          icon="mdi-note-edit-outline"
          :title="t('notes.editor.emptyTitle')"
        >
          <template #action>
            <v-btn color="primary" @click="startCreate">{{ t('notes.page.new') }}</v-btn>
          </template>
        </app-empty-state>
      </v-card>
    </div>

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
.notes-view-header {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 24px;

  h1 {
    font-weight: 750;
  }

  p:last-child {
    margin: 6px 0 0;
  }
}

.notes-view-eyebrow {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  letter-spacing: 2px;
}

.notes-workspace {
  display: grid;
  grid-template-columns: minmax(220px, 0.75fr) minmax(280px, 1fr) minmax(420px, 1.8fr);
  gap: 16px;
  align-items: start;
}

.notes-folders-panel,
.notes-list-panel,
.notes-editor-panel {
  min-width: 0;
}

.notes-folders-panel,
.notes-list-panel {
  max-height: calc(100vh - 220px);
  overflow-y: auto;
}

.notes-folder-actions {
  display: flex;
  flex-shrink: 0;
}

.notes-list-date {
  max-width: 96px;
  text-align: right;
}

@media (width <= 1260px) {
  .notes-workspace {
    grid-template-columns: minmax(220px, 0.8fr) minmax(300px, 1.2fr);
  }

  .notes-editor-panel {
    grid-column: 1 / -1;
  }
}

@media (width <= 760px) {
  .notes-workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .notes-folders-panel,
  .notes-list-panel {
    max-height: none;
  }

  .notes-editor-panel {
    grid-column: auto;
  }

  .notes-folder-actions {
    flex-wrap: wrap;
  }
}
</style>
