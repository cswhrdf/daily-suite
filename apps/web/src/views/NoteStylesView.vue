<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toValue, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import type { NoteStyle } from '@/api/styles'
import StyleCssEditor from '@/components/notes/StyleCssEditor.vue'
import StylePreviewPanel from '@/components/notes/StylePreviewPanel.vue'
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useShortcut } from '@/composables/useShortcut'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useStylesStore } from '@/stores/styles'
import { useUiStore } from '@/stores/ui'
import { formatDateTime } from '@/utils/format'
import {
  ariaKeyshortcuts,
  matchesPlainShortcut,
  SHORTCUTS,
  shouldIgnoreShortcut,
} from '@/utils/shortcuts'

type ConfirmKind = 'disable-global' | 'delete'
type EditorTab = 'edit' | 'preview'

const PREVIEW_VISIBLE_STORAGE_KEY = 'daily-suite.note-styles.preview-visible'
const EDITOR_NARROW_WIDTH = 720

const { t } = useI18n()
const { smAndDown } = useDisplay()
const router = useRouter()
const stylesStore = useStylesStore()
const notesStore = useNotesStore()
const uiStore = useUiStore()
const snackbar = useSnackbar()

const draftName = ref('')
const draftCss = ref('')
const savedSnapshot = ref(snapshotOf('', ''))
const editingNew = ref(false)
const saving = ref(false)
const saveError = ref('')
const nameError = ref('')
const mobilePane = ref<'list' | 'editor'>('list')
const editorTab = ref<EditorTab>('edit')
const previewVisible = ref(readPreviewVisible())
const editorNarrow = ref(false)
const canUndo = ref(false)
const canRedo = ref(false)
const cssEditorRef = ref<InstanceType<typeof StyleCssEditor> | null>(null)
const editorSectionRef = ref<HTMLElement | null>(null)
let editorResizeObserver: ResizeObserver | null = null
const confirmOpen = ref(false)
const confirmKind = ref<ConfirmKind>('delete')
const confirmTarget = ref<NoteStyle | null>(null)
const confirmBusy = ref(false)
const leaveOpen = ref(false)
let leaveResolver: ((allow: boolean) => void) | null = null

const selectedStyle = computed<NoteStyle | null>(
  () => stylesStore.styles.find((style) => style.id === stylesStore.selectedId) ?? null,
)
const hasEditor = computed(() => editingNew.value || selectedStyle.value !== null)
const initialLoading = computed(
  () =>
    stylesStore.listRequest.status === 'loading' &&
    stylesStore.listRequest.lastLoadedAt === null &&
    stylesStore.styles.length === 0,
)
const initialError = computed<ApiError | null>(() =>
  stylesStore.listRequest.status === 'error' && stylesStore.listRequest.lastLoadedAt === null
    ? stylesStore.listRequest.error
    : null,
)
const refreshError = computed<ApiError | null>(() =>
  stylesStore.listRequest.error !== null && stylesStore.listRequest.lastLoadedAt !== null
    ? stylesStore.listRequest.error
    : null,
)
const dirty = computed(() =>
  editingNew.value
    ? draftName.value !== '' || draftCss.value !== ''
    : snapshotOf(draftName.value, draftCss.value) !== savedSnapshot.value,
)
/** 窄容器下切到预览段时，工具栏操作不作用于不可见的编辑器。 */
const previewingNarrow = computed(() => editorNarrow.value && editorTab.value === 'preview')
const canUndoDisabled = computed(() => !canUndo.value || previewingNarrow.value)
const canRedoDisabled = computed(() => !canRedo.value || previewingNarrow.value)
const cssLines = computed(() => (draftCss.value === '' ? 0 : draftCss.value.split('\n').length))
const cssBytes = computed(() => new TextEncoder().encode(draftCss.value).length)
const effectiveName = computed(() =>
  draftName.value.trim() === '' ? t('notes.styles.list.title') : draftName.value.trim(),
)
const saveStatusText = computed(() => {
  if (saving.value) {
    return t('notes.styles.editor.saving')
  }
  if (saveError.value !== '') {
    return t('notes.styles.editor.saveError', { message: saveError.value })
  }
  return dirty.value ? t('notes.styles.editor.unsaved') : t('notes.styles.editor.saved')
})
const confirmTitle = computed(() => {
  const target = confirmTarget.value
  if (target === null) {
    return ''
  }
  return confirmKind.value === 'disable-global'
    ? t('notes.styles.confirm.disableGlobalTitle')
    : t('notes.styles.confirm.deleteTitle', { name: target.name })
})
const confirmMessage = computed(() => {
  const target = confirmTarget.value
  if (target === null) {
    return ''
  }
  if (confirmKind.value === 'disable-global') {
    return t('notes.styles.confirm.disableGlobalMessage', { name: target.name })
  }
  if (!isBoundAnywhere(target)) {
    return t('notes.styles.confirm.deleteMessage')
  }
  const folders = folderBindingCount(target.id)
  const notes = noteBindingCount(target.id)
  return target.is_global
    ? t('notes.styles.confirm.deleteBoundMessage', {
        name: target.name,
        folders,
        notes,
      })
    : t('notes.styles.confirm.deleteBoundMessageNoGlobal', {
        name: target.name,
        folders,
        notes,
      })
})
const confirmText = computed(() => {
  if (confirmKind.value === 'disable-global') {
    return t('notes.styles.confirm.disableGlobalConfirm')
  }
  const target = confirmTarget.value
  return target !== null && isBoundAnywhere(target)
    ? t('notes.styles.confirm.deleteBoundConfirm')
    : t('notes.styles.confirm.deleteConfirm')
})
const confirmColor = computed(() => (confirmKind.value === 'delete' ? 'error' : 'warning'))

function snapshotOf(name: string, css: string): string {
  return JSON.stringify([name, css])
}

/** 读取桌面端实时预览开关偏好；存储不可用或值非法时默认开启。 */
function readPreviewVisible(): boolean {
  try {
    return localStorage.getItem(PREVIEW_VISIBLE_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

function writePreviewVisible(visible: boolean): void {
  try {
    localStorage.setItem(PREVIEW_VISIBLE_STORAGE_KEY, visible ? '1' : '0')
  } catch {
    // 存储不可用时仅保留本次会话内的开关状态，不阻断交互。
  }
}

function togglePreview(): void {
  previewVisible.value = !previewVisible.value
  writePreviewVisible(previewVisible.value)
}

function handleHistoryChange(canUndoValue: boolean, canRedoValue: boolean): void {
  canUndo.value = canUndoValue
  canRedo.value = canRedoValue
}

function stopEditorResizeObserver(): void {
  editorResizeObserver?.disconnect()
  editorResizeObserver = null
}

/** 用容器宽度（非视口）判定是否退化为单栏分段切换，与 CSS 容器查询同阈值。 */
function observeEditorWidth(element: HTMLElement | null): void {
  stopEditorResizeObserver()
  if (element === null || typeof ResizeObserver === 'undefined') {
    editorNarrow.value = false
    return
  }
  editorResizeObserver = new ResizeObserver((entries) => {
    const entry = entries[0]
    if (entry === undefined) {
      return
    }
    editorNarrow.value = entry.contentRect.width < EDITOR_NARROW_WIDTH
  })
  editorResizeObserver.observe(element)
}

function syncDraft(style: NoteStyle | null): void {
  const css = style?.css ?? ''
  draftName.value = style?.name ?? ''
  draftCss.value = css
  savedSnapshot.value = snapshotOf(draftName.value, css)
  editorTab.value = 'edit'
  canUndo.value = false
  canRedo.value = false
}

function folderBindingCount(styleId: number): number {
  return notesStore.folders.filter((folder) => (folder.style_ids ?? []).includes(styleId)).length
}

function noteBindingCount(styleId: number): number {
  return notesStore.ordered.filter((note) => (note.style_ids ?? []).includes(styleId)).length
}

function isBoundAnywhere(style: NoteStyle): boolean {
  return style.is_global || folderBindingCount(style.id) > 0 || noteBindingCount(style.id) > 0
}

function metaText(style: NoteStyle): string {
  const parts = [t('notes.styles.list.updatedAt', { time: formatDateTime(style.updated_at) })]
  const folders = folderBindingCount(style.id)
  const notes = noteBindingCount(style.id)
  if (folders > 0) {
    parts.push(t('notes.styles.list.boundFolders', { count: folders }))
  }
  if (notes > 0) {
    parts.push(t('notes.styles.list.boundNotes', { count: notes }))
  }
  if (!style.is_global && folders === 0 && notes === 0) {
    parts.push(t('notes.styles.list.unbound'))
  }
  return parts.join(' · ')
}

function syncLoadedSelection(): void {
  const target = selectedStyle.value ?? stylesStore.styles[0] ?? null
  if (target !== null) {
    stylesStore.select(target.id)
  }
  syncDraft(target)
}

async function load(): Promise<void> {
  await Promise.allSettled([
    stylesStore.fetchStyles(),
    notesStore.fetchFolders(),
    notesStore.fetchNotes(),
  ])
  if (stylesStore.listRequest.status === 'success' && !editingNew.value && !dirty.value) {
    syncLoadedSelection()
  }
}

function selectStyle(id: number): void {
  const style = stylesStore.styles.find((item) => item.id === id) ?? null
  editingNew.value = false
  stylesStore.select(style?.id ?? null)
  syncDraft(style)
  saveError.value = ''
  nameError.value = ''
  if (toValue(smAndDown)) {
    mobilePane.value = 'editor'
  }
}

function startCreate(): void {
  editingNew.value = true
  stylesStore.select(null)
  syncDraft(null)
  saveError.value = ''
  nameError.value = ''
  mobilePane.value = 'editor'
  void nextTick(() => {
    focusName()
  })
}

function backToList(): void {
  mobilePane.value = 'list'
}

function backToNotes(): void {
  void router.push('/notes')
}

function updateName(value: string): void {
  draftName.value = value
  if (nameError.value !== '') {
    nameError.value = ''
  }
  saveError.value = ''
}

function updateCss(value: string): void {
  draftCss.value = value
  saveError.value = ''
}

function undo(): void {
  cssEditorRef.value?.runHistory('undo')
  saveError.value = ''
}

function redo(): void {
  cssEditorRef.value?.runHistory('redo')
  saveError.value = ''
}

async function copyCss(): Promise<void> {
  try {
    await navigator.clipboard.writeText(draftCss.value)
    snackbar.success(t('notes.styles.editor.copied'))
  } catch {
    snackbar.rollback(t('notes.styles.editor.copyFailed'))
  }
}

function resetDraft(): void {
  saveError.value = ''
  nameError.value = ''
  editorTab.value = 'edit'
  if (editingNew.value) {
    draftName.value = ''
    draftCss.value = ''
    canUndo.value = false
    canRedo.value = false
    return
  }
  syncDraft(selectedStyle.value)
}

async function save(): Promise<void> {
  if (saving.value) {
    return
  }
  const name = draftName.value.trim()
  if (name === '') {
    nameError.value = t('notes.styles.editor.nameRequired')
    focusName()
    return
  }
  const wasNew = editingNew.value
  const selectedId = stylesStore.selectedId
  saving.value = true
  saveError.value = ''
  nameError.value = ''
  try {
    let saved: NoteStyle | undefined
    if (wasNew) {
      saved = await stylesStore.create({ name, css: draftCss.value })
    } else if (selectedId === null) {
      return
    } else {
      saved = await stylesStore.update(selectedId, { name, css: draftCss.value })
    }
    if (saved === undefined) {
      return
    }
    editingNew.value = false
    stylesStore.select(saved.id)
    syncDraft(saved)
    snackbar.success(
      wasNew
        ? t('notes.styles.feedback.created', { name })
        : t('notes.styles.feedback.updated', { name }),
    )
  } catch (error: unknown) {
    const message = (error as ApiError).message
    saveError.value = message
    snackbar.rollback(t('notes.styles.feedback.rollback', { message }))
  } finally {
    saving.value = false
  }
}

function requestGlobalToggle(style: NoteStyle): void {
  if (stylesStore.isPending(style.id)) {
    return
  }
  if (style.is_global) {
    confirmKind.value = 'disable-global'
    confirmTarget.value = style
    confirmOpen.value = true
    return
  }
  void toggleGlobalFor(style, true)
}

async function toggleGlobalFor(style: NoteStyle, bound: boolean): Promise<void> {
  try {
    const updated = await stylesStore.toggleGlobal(style.id, bound)
    const message = bound
      ? t('notes.styles.feedback.globalEnabled', { name: style.name })
      : t('notes.styles.feedback.globalDisabled', { name: style.name })
    snackbar.undo(message, () => {
      void undoGlobalToggle(updated.id, !bound, style.name)
    })
  } catch (error: unknown) {
    snackbar.rollback(t('notes.styles.feedback.rollback', { message: (error as ApiError).message }))
  }
}

async function undoGlobalToggle(id: number, bound: boolean, name: string): Promise<void> {
  try {
    await stylesStore.toggleGlobal(id, bound)
    snackbar.info(t('notes.styles.feedback.globalUndo', { name }))
  } catch (error: unknown) {
    snackbar.rollback(t('notes.styles.feedback.rollback', { message: (error as ApiError).message }))
  }
}

function requestDelete(style: NoteStyle): void {
  confirmKind.value = 'delete'
  confirmTarget.value = style
  confirmOpen.value = true
}

function closeConfirm(): void {
  if (confirmBusy.value) {
    return
  }
  confirmOpen.value = false
  confirmTarget.value = null
}

function handleConfirmUpdate(value: boolean): void {
  if (!value) {
    closeConfirm()
  }
}

async function handleConfirm(): Promise<void> {
  const target = confirmTarget.value
  if (target === null || confirmBusy.value) {
    return
  }
  confirmBusy.value = true
  try {
    if (confirmKind.value === 'disable-global') {
      await toggleGlobalFor(target, false)
    } else {
      await performDelete(target)
    }
  } finally {
    confirmBusy.value = false
    confirmOpen.value = false
    confirmTarget.value = null
  }
}

async function performDelete(style: NoteStyle): Promise<void> {
  const wasBound = isBoundAnywhere(style)
  try {
    const removed = await stylesStore.remove(style.id)
    if (!removed) {
      return
    }
    syncDraft(selectedStyle.value)
    if (stylesStore.styles.length === 0) {
      mobilePane.value = 'list'
    }
    snackbar.success(
      wasBound
        ? t('notes.styles.feedback.deletedBound', { name: style.name })
        : t('notes.styles.feedback.deleted', { name: style.name }),
    )
  } catch (error: unknown) {
    snackbar.rollback(t('notes.styles.feedback.rollback', { message: (error as ApiError).message }))
  }
}

function handleLeaveUpdate(value: boolean): void {
  if (!value) {
    cancelLeave()
  }
}

function confirmLeave(): void {
  leaveOpen.value = false
  const resolve = leaveResolver
  leaveResolver = null
  resolve?.(true)
}

function cancelLeave(): void {
  leaveOpen.value = false
  const resolve = leaveResolver
  leaveResolver = null
  resolve?.(false)
}

function focusName(): void {
  document.querySelector<HTMLInputElement>('[data-test="style-name-input"] input')?.focus()
}

function handleRenameKey(event: KeyboardEvent): void {
  if (!hasEditor.value || event.defaultPrevented) {
    return
  }
  if (!matchesPlainShortcut(event, SHORTCUTS.rename) || shouldIgnoreShortcut(event)) {
    return
  }
  event.preventDefault()
  focusName()
}

useShortcut(
  [SHORTCUTS.saveNote],
  () => {
    void save()
  },
  { register: 'page', enabled: () => hasEditor.value },
)

watch(
  editorSectionRef,
  (element) => {
    observeEditorWidth(element)
  },
  { flush: 'post' },
)

onMounted(() => {
  syncDraft(selectedStyle.value)
  window.addEventListener('keydown', handleRenameKey)
  uiStore.registerShortcuts(['rename'], 'page')
  void load()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleRenameKey)
  uiStore.unregisterShortcuts(['rename'], 'page')
  stopEditorResizeObserver()
})

onBeforeRouteLeave(async () => {
  if (!dirty.value) {
    return true
  }
  if (leaveOpen.value) {
    return false
  }
  return await new Promise<boolean>((resolve) => {
    leaveResolver = resolve
    leaveOpen.value = true
  })
})
</script>

<template>
  <section class="note-styles-view">
    <header class="note-styles-header">
      <div class="note-styles-heading">
        <p class="note-styles-eyebrow">{{ t('notes.styles.page.eyebrow') }}</p>
        <h1 class="note-styles-title">{{ t('notes.styles.page.title') }}</h1>
        <p class="note-styles-subtitle">{{ t('notes.styles.page.subtitle') }}</p>
      </div>
      <v-spacer />
      <v-btn
        v-if="!smAndDown"
        color="primary"
        data-test="styles-back-notes"
        prepend-icon="mdi-arrow-left"
        rounded="md"
        variant="text"
        @click="backToNotes"
      >
        {{ t('notes.styles.page.backToNotes') }}
      </v-btn>
      <v-btn
        color="primary"
        data-test="style-new"
        prepend-icon="mdi-plus"
        rounded="md"
        @click="startCreate"
      >
        {{ t('notes.styles.page.new') }}
      </v-btn>
    </header>

    <v-progress-linear
      v-if="stylesStore.listRequest.status === 'refreshing'"
      :aria-label="t('notes.styles.list.loading')"
      color="primary"
      indeterminate
    />

    <app-error-state
      v-if="initialError !== null"
      data-test="styles-error-state"
      :message="initialError.message"
      @retry="load"
    />

    <div
      v-else
      class="note-styles-workspace"
      :class="{ 'note-styles-workspace-mobile': smAndDown }"
    >
      <aside
        v-if="!smAndDown || mobilePane === 'list'"
        :aria-label="t('notes.styles.list.title')"
        class="note-styles-list"
      >
        <header class="note-styles-panel-header">
          <template v-if="smAndDown">
            <v-btn
              :aria-label="t('notes.styles.page.backToNotes')"
              data-test="styles-mobile-back-notes"
              icon="mdi-arrow-left"
              size="small"
              variant="text"
              @click="backToNotes"
            />
          </template>
          <h2 class="note-styles-panel-title">{{ t('notes.styles.list.title') }}</h2>
          <v-chip rounded="pill" size="x-small">
            {{ t('notes.styles.list.count', { count: stylesStore.styles.length }) }}
          </v-chip>
        </header>
        <app-inline-error
          v-if="refreshError !== null"
          class="ma-2"
          density="compact"
          :message="refreshError.message"
          @retry="load"
        />
        <v-skeleton-loader v-if="initialLoading" aria-hidden="true" type="list-item-two-line@5" />
        <template v-else>
          <app-empty-state
            v-if="stylesStore.styles.length === 0"
            data-test="styles-empty-state"
            :description="t('notes.styles.list.emptyDescription')"
            icon="mdi-palette-outline"
            :title="t('notes.styles.list.emptyTitle')"
          >
            <template #action>
              <v-btn color="primary" data-test="styles-empty-create" @click="startCreate">
                {{ t('notes.styles.list.emptyAction') }}
              </v-btn>
            </template>
          </app-empty-state>
          <ul v-else class="note-styles-rows">
            <li v-for="style in stylesStore.styles" :key="style.id" class="note-styles-row-item">
              <button
                :aria-current="
                  !editingNew && stylesStore.selectedId === style.id ? 'true' : undefined
                "
                class="note-styles-row"
                :class="{
                  'note-styles-row-selected': !editingNew && stylesStore.selectedId === style.id,
                }"
                :data-test="`style-row-${style.id}`"
                type="button"
                @click="selectStyle(style.id)"
              >
                <span class="note-styles-row-name">{{ style.name }}</span>
                <span class="note-styles-row-meta">
                  <span
                    v-if="style.is_global"
                    class="note-styles-badge"
                    data-test="style-row-global-badge"
                  >
                    {{ t('notes.styles.list.boundGlobal') }}
                  </span>
                  <span>{{ metaText(style) }}</span>
                </span>
              </button>
              <button
                :aria-checked="style.is_global"
                :aria-label="t('notes.styles.editor.globalBindAria', { name: style.name })"
                class="note-styles-switch"
                :class="{ 'note-styles-switch-on': style.is_global }"
                :data-test="`style-global-switch-${style.id}`"
                :disabled="stylesStore.isPending(style.id)"
                role="switch"
                type="button"
                @click.stop="requestGlobalToggle(style)"
              >
                <span aria-hidden="true" class="note-styles-switch-thumb" />
              </button>
            </li>
          </ul>
        </template>
        <section class="note-styles-global-card">
          <h3 class="note-styles-card-title">{{ t('notes.styles.list.globalCardTitle') }}</h3>
          <p class="note-styles-card-text">{{ t('notes.styles.list.globalCardDescription') }}</p>
          <p class="note-styles-card-count" data-test="styles-global-count">
            {{ t('notes.styles.list.globalCardCount', { count: stylesStore.globalBindingCount }) }}
          </p>
        </section>
      </aside>

      <section
        v-if="hasEditor && (!smAndDown || mobilePane === 'editor')"
        ref="editorSectionRef"
        :aria-label="t('notes.styles.editor.nameLabel')"
        class="note-styles-editor"
      >
        <header class="note-styles-editor-header">
          <v-btn
            v-if="smAndDown"
            :aria-label="t('notes.styles.page.backToList')"
            data-test="styles-mobile-back-list"
            icon="mdi-arrow-left"
            size="small"
            variant="text"
            @click="backToList"
          />
          <v-text-field
            class="note-styles-name"
            data-test="style-name-input"
            density="comfortable"
            :error-messages="nameError !== '' ? [nameError] : []"
            hide-details="auto"
            :label="t('notes.styles.editor.nameLabel')"
            :model-value="draftName"
            :placeholder="t('notes.styles.editor.namePlaceholder')"
            rounded="md"
            variant="outlined"
            @update:model-value="updateName"
          />
          <div class="note-styles-editor-global">
            <span class="note-styles-editor-global-label">
              {{ t('notes.styles.editor.globalBind') }}
            </span>
            <button
              :aria-checked="!editingNew && selectedStyle?.is_global === true"
              :aria-label="t('notes.styles.editor.globalBindAria', { name: effectiveName })"
              class="note-styles-switch"
              :class="{
                'note-styles-switch-on': !editingNew && selectedStyle?.is_global === true,
              }"
              data-test="style-editor-global-switch"
              :disabled="
                editingNew || selectedStyle === null || stylesStore.isPending(selectedStyle.id)
              "
              role="switch"
              type="button"
              @click="selectedStyle !== null && requestGlobalToggle(selectedStyle)"
            >
              <span aria-hidden="true" class="note-styles-switch-thumb" />
            </button>
          </div>
        </header>

        <div class="note-styles-toolbar">
          <v-chip class="note-styles-toolbar-meta" rounded="pill" size="x-small">
            {{ t('notes.styles.editor.cssChip') }}
          </v-chip>
          <span class="note-styles-stats note-styles-toolbar-meta" data-test="style-css-stats">
            {{
              t('notes.styles.editor.stats', {
                lines: cssLines,
                bytes: cssBytes,
              })
            }}
          </span>
          <v-spacer />
          <v-btn
            :aria-label="t('notes.styles.preview.title')"
            :aria-pressed="previewVisible ? 'true' : 'false'"
            class="note-styles-preview-toggle"
            :color="previewVisible ? 'primary' : undefined"
            data-test="style-preview-toggle"
            :icon="previewVisible ? 'mdi-eye-outline' : 'mdi-eye-off-outline'"
            size="small"
            :title="
              previewVisible
                ? t('notes.styles.preview.toggleHide')
                : t('notes.styles.preview.toggleShow')
            "
            variant="text"
            @click="togglePreview"
          />
          <v-btn-toggle
            v-model="editorTab"
            :aria-label="t('notes.editor.view.label')"
            class="note-styles-editor-tabs"
            color="primary"
            mandatory
            role="group"
            rounded="lg"
            size="small"
            variant="text"
          >
            <v-btn
              :aria-label="t('notes.editor.view.edit')"
              :aria-pressed="editorTab === 'edit' ? 'true' : 'false'"
              data-test="style-tab-edit"
              icon="mdi-pencil-outline"
              :title="t('notes.editor.view.edit')"
              value="edit"
            />
            <v-btn
              :aria-label="t('notes.editor.view.preview')"
              :aria-pressed="editorTab === 'preview' ? 'true' : 'false'"
              data-test="style-tab-preview"
              icon="mdi-eye-outline"
              :title="t('notes.editor.view.preview')"
              value="preview"
            />
          </v-btn-toggle>
          <v-btn
            :aria-label="t('notes.styles.editor.undo')"
            data-test="style-css-undo"
            :disabled="canUndoDisabled"
            icon="mdi-undo"
            size="small"
            :title="t('notes.styles.editor.undo')"
            variant="text"
            @click="undo"
          />
          <v-btn
            :aria-label="t('notes.styles.editor.redo')"
            data-test="style-css-redo"
            :disabled="canRedoDisabled"
            icon="mdi-redo"
            size="small"
            :title="t('notes.styles.editor.redo')"
            variant="text"
            @click="redo"
          />
          <v-btn
            :aria-label="t('notes.styles.editor.copy')"
            data-test="style-css-copy"
            :disabled="previewingNarrow"
            icon="mdi-content-copy"
            size="small"
            :title="t('notes.styles.editor.copy')"
            variant="text"
            @click="copyCss"
          />
        </div>

        <div
          class="note-styles-editor-body"
          :data-editor-tab="editorTab"
          :data-preview="previewVisible ? 'on' : 'off'"
        >
          <style-css-editor
            ref="cssEditorRef"
            class="note-styles-code-editor"
            :css="draftCss"
            :label="t('notes.styles.editor.cssLabel', { name: effectiveName })"
            :placeholder="t('notes.styles.editor.cssPlaceholder')"
            @history-change="handleHistoryChange"
            @save="save"
            @update:css="updateCss"
          />
          <style-preview-panel class="note-styles-preview" :css="draftCss" />
        </div>

        <footer class="note-styles-footer">
          <span
            class="note-styles-save-status"
            :class="{
              'note-styles-save-status-dirty': dirty && !saving && saveError === '',
              'note-styles-save-status-error': saveError !== '',
            }"
            data-test="style-save-status"
            role="status"
          >
            <span aria-hidden="true" class="note-styles-save-dot" />
            {{ saveStatusText }}
          </span>
          <v-spacer />
          <v-btn
            data-test="style-reset"
            :disabled="!dirty || saving"
            variant="text"
            @click="resetDraft"
          >
            {{ t('notes.styles.editor.reset') }}
          </v-btn>
          <v-btn
            color="error"
            data-test="style-delete"
            :disabled="editingNew || selectedStyle === null || saving"
            variant="text"
            @click="selectedStyle !== null && requestDelete(selectedStyle)"
          >
            {{ t('notes.styles.editor.delete') }}
          </v-btn>
          <v-btn
            :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.saveNote)"
            color="primary"
            data-test="style-save"
            :loading="saving"
            @click="save"
          >
            {{ t('notes.styles.editor.save') }}
          </v-btn>
        </footer>
      </section>

      <section
        v-if="!hasEditor && !smAndDown"
        class="note-styles-editor note-styles-placeholder"
        data-test="styles-placeholder"
      >
        <v-icon aria-hidden="true" icon="mdi-palette-outline" size="40" />
        <h2 class="note-styles-panel-title">{{ t('notes.styles.editor.placeholderTitle') }}</h2>
        <p class="note-styles-card-text">{{ t('notes.styles.editor.placeholderDescription') }}</p>
      </section>
    </div>

    <app-confirm-dialog
      cancel-data-test="style-confirm-cancel"
      :cancel-text="t('notes.styles.confirm.cancel')"
      :confirm-color="confirmColor"
      confirm-data-test="style-confirm-submit"
      :confirm-text="confirmText"
      :loading="confirmBusy"
      :message="confirmMessage"
      :model-value="confirmOpen"
      :title="confirmTitle"
      @cancel="closeConfirm"
      @confirm="handleConfirm"
      @update:model-value="handleConfirmUpdate"
    />

    <app-confirm-dialog
      cancel-data-test="style-leave-cancel"
      :cancel-text="t('notes.styles.leave.keep')"
      confirm-color="warning"
      confirm-data-test="style-leave-discard"
      :confirm-text="t('notes.styles.leave.discard')"
      :message="t('notes.styles.leave.message')"
      :model-value="leaveOpen"
      :title="t('notes.styles.leave.title')"
      @cancel="cancelLeave"
      @confirm="confirmLeave"
      @update:model-value="handleLeaveUpdate"
    />
  </section>
</template>

<style scoped lang="scss">
.note-styles-view {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-6);
  width: 100%;
  height: calc(100dvh - 96px);
  min-height: 580px;
}

.note-styles-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-3);
  align-items: flex-end;
}

.note-styles-heading {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-1);
  min-width: 0;
}

.note-styles-eyebrow {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  letter-spacing: 2px;
}

.note-styles-title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 24px;
  font-weight: 750;
  line-height: 1.25;
}

.note-styles-subtitle {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 14px;
}

.note-styles-workspace {
  display: grid;
  flex: 1;
  grid-template-columns: clamp(320px, 22vw, 400px) minmax(0, 1fr);
  min-height: 0;
  overflow: clip;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);
}

.note-styles-workspace-mobile {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  border: 0;
  border-radius: var(--v-style-radius-none);
}

.note-styles-list {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  border-right: var(--v-style-border-divider);
}

.note-styles-workspace-mobile .note-styles-list {
  border-right: 0;
}

.note-styles-panel-header {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 40px;
  padding-inline: var(--v-style-spacing-5);
  padding-block: var(--v-style-spacing-2);
  border-bottom: var(--v-style-border-divider);
}

.note-styles-panel-title {
  flex: 1;
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 14px;
  font-weight: 600;
}

.note-styles-rows {
  display: flex;
  flex-direction: column;
  padding: 0;
  margin: 0;
  list-style: none;
}

.note-styles-row-item {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 60px;
  padding: 12px 20px;
  border-bottom: var(--v-style-border-divider);
}

.note-styles-row-item:hover {
  background: rgb(var(--v-theme-surface-variant));
}

.note-styles-row {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--v-style-spacing-1);
  min-width: 0;
  padding: 0;
  font: inherit;
  color: inherit;
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
}

.note-styles-row-selected {
  color: rgb(var(--v-theme-on-primary-container));
}

.note-styles-row-item:has(.note-styles-row-selected) {
  background: rgb(var(--v-theme-primary-container));
}

.note-styles-row-name {
  overflow: hidden;
  font-size: 14px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-styles-row-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-1);
  align-items: center;
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-styles-row-selected .note-styles-row-meta {
  color: inherit;
}

.note-styles-badge {
  padding: 0 var(--v-style-spacing-2);
  font-size: 10px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-secondary-container));
  background: rgb(var(--v-theme-secondary-container));
  border-radius: var(--v-style-radius-full);
}

.note-styles-switch {
  position: relative;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  padding: 0;
  cursor: pointer;
  background: transparent;
  border: 0;
}

.note-styles-switch::before {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 36px;
  height: 20px;
  content: '';
  background: transparent;
  border: 1px solid rgb(var(--v-theme-outline));
  border-radius: var(--v-style-radius-full);
  transform: translate(-50%, -50%);
}

.note-styles-switch-thumb {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 14px;
  height: 14px;
  background: rgb(var(--v-theme-on-surface-variant));
  border-radius: var(--v-style-radius-full);
  transform: translate(calc(-50% - 8px), -50%);
  transition: transform 120ms ease;
}

.note-styles-switch-on::before {
  background: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
}

.note-styles-switch-on .note-styles-switch-thumb {
  background: rgb(var(--v-theme-on-primary));
  transform: translate(calc(-50% + 8px), -50%);
}

.note-styles-switch:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.note-styles-switch:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.note-styles-global-card {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-1);
  padding: var(--v-style-spacing-4);
  margin: auto var(--v-style-spacing-4) var(--v-style-spacing-4);
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-md);
}

.note-styles-card-title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 13px;
  font-weight: 600;
}

.note-styles-card-text {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  line-height: 1.5;
}

.note-styles-card-count {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 12px;
  font-weight: 600;
}

.note-styles-editor {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  container-type: inline-size;
}

.note-styles-placeholder {
  gap: var(--v-style-spacing-3);
  align-items: center;
  justify-content: center;
  padding: var(--v-style-spacing-8);
  text-align: center;
  color: rgb(var(--v-theme-on-surface-variant));
  border: 1px dashed rgb(var(--v-theme-outline));
  border-radius: var(--v-style-radius-lg);
}

.note-styles-editor-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-3);
  align-items: center;
  min-height: 60px;
  padding: var(--v-style-spacing-3) var(--v-style-spacing-5);
  border-bottom: var(--v-style-border-divider);
}

.note-styles-name {
  flex: 1;
  min-width: 180px;
}

.note-styles-editor-global {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
}

.note-styles-editor-global-label {
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-styles-toolbar {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 36px;
  padding-inline: var(--v-style-spacing-5);
  border-bottom: var(--v-style-border-divider);
}

.note-styles-stats {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.note-styles-editor-body {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--v-style-spacing-4);
  min-height: 0;
  padding: var(--v-style-spacing-4) var(--v-style-spacing-5);
}

.note-styles-editor-tabs {
  display: none;
}

.note-styles-preview {
  min-width: 0;
  min-height: 0;
  padding-inline-start: var(--v-style-spacing-4);
  border-left: var(--v-style-border-divider);
}

@container (min-width: 720px) {
  /* 预览关闭时编辑器占满整行，不留占位空白。 */
  .note-styles-editor-body[data-preview='off'] {
    grid-template-columns: minmax(0, 1fr);
  }

  .note-styles-editor-body[data-preview='off'] > .note-styles-preview {
    display: none;
  }
}

@container (max-width: 719.98px) {
  .note-styles-editor-body {
    grid-template-columns: minmax(0, 1fr);
    padding: var(--v-style-spacing-3);
  }

  .note-styles-preview {
    padding-inline-start: 0;
    border-left: 0;
  }

  .note-styles-preview-toggle,
  .note-styles-toolbar-meta {
    display: none;
  }

  .note-styles-editor-tabs {
    display: inline-flex;
  }

  .note-styles-editor-body > .note-styles-code-editor,
  .note-styles-editor-body > .note-styles-preview {
    display: none;
  }

  .note-styles-editor-body[data-editor-tab='edit'] > .note-styles-code-editor {
    display: flex;
  }

  .note-styles-editor-body[data-editor-tab='preview'] > .note-styles-preview {
    display: flex;
  }
}

.note-styles-footer {
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 56px;
  padding-inline: var(--v-style-spacing-5);
  border-top: var(--v-style-border-divider);
}

.note-styles-save-status {
  display: inline-flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  font-size: 12px;
  color: rgb(var(--v-theme-success));
}

.note-styles-save-dot {
  width: 8px;
  height: 8px;
  background: currentcolor;
  border-radius: var(--v-style-radius-full);
}

.note-styles-save-status-dirty {
  color: rgb(var(--v-theme-warning));
}

.note-styles-save-status-error {
  color: rgb(var(--v-theme-error));
}

@media (width <= 600px) {
  .note-styles-view {
    gap: var(--v-style-spacing-4);
    height: calc(100dvh - 136px);
  }

  .note-styles-workspace-mobile {
    min-height: 0;
  }

  .note-styles-editor-header {
    padding-inline: var(--v-style-spacing-3);
  }

  .note-styles-toolbar,
  .note-styles-footer {
    padding-inline: var(--v-style-spacing-3);
  }
}
</style>
