<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toValue, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import type { NoteStyle } from '@/api/styles'
import EditorLeaveDialog from '@/components/notes/EditorLeaveDialog.vue'
import StyleCssEditor from '@/components/notes/StyleCssEditor.vue'
import StylePreviewPanel from '@/components/notes/StylePreviewPanel.vue'
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useShortcut } from '@/composables/useShortcut'
import { useSnackbar } from '@/composables/useSnackbar'
import { useStyleAutosave } from '@/composables/useStyleAutosave'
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
/** 离开保护的三种触发场景：不同场景只差标题与主按钮动词。 */
type LeaveKind = 'route' | 'switch' | 'create'
/** 状态簇展示态：在调度器四态外加上新建空草稿的 idle。 */
type SaveState = 'idle' | 'saved' | 'saving' | 'unsaved' | 'offline' | 'error'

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
const leaveKind = ref<LeaveKind>('route')
const leaveBusy = ref(false)
const leaveError = ref('')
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
    ? draftName.value.trim() !== '' || draftCss.value !== ''
    : snapshotOf(draftName.value.trim(), draftCss.value) !== savedSnapshot.value,
)
const autosave = useStyleAutosave({
  getStyleId: () => (editingNew.value ? null : stylesStore.selectedId),
  getPayload: () => {
    const name = draftName.value.trim()
    return name === '' ? null : { name, css: draftCss.value }
  },
  isDirty: () => dirty.value,
  saveCreate: (input) => stylesStore.create(input),
  saveUpdate: (id, input) => stylesStore.update(id, input),
  onSaved: (style, payload, meta) => {
    savedSnapshot.value = snapshotOf(payload.name, payload.css)
    if (meta.created) {
      editingNew.value = false
      stylesStore.select(style.id)
    }
    if (meta.source === 'manual') {
      snackbar.success(
        meta.created
          ? t('notes.styles.feedback.created', { name: payload.name })
          : t('notes.styles.feedback.updated', { name: payload.name }),
      )
    }
  },
  onError: (error, source) => {
    if (source === 'manual') {
      snackbar.rollback(t('notes.styles.feedback.rollback', { message: error.message }))
    }
  },
})
const saving = computed(() => autosave.saving.value)
/** 新建空草稿展示 idle，其余直接透出调度器状态。 */
const saveState = computed<SaveState>(() =>
  editingNew.value && !dirty.value ? 'idle' : autosave.status.value,
)
const saveStatusLabel = computed(() => {
  const state = saveState.value
  if (state === 'idle') {
    return t('notes.styles.editor.status.idle')
  }
  if (state === 'error') {
    return t('notes.styles.editor.saveError', { message: autosave.errorMessage.value })
  }
  return toValue(smAndDown)
    ? t(`notes.editor.status.short.${state}`)
    : t(`notes.editor.status.${state}`)
})
/** 手动保存的禁用规则；名称为空时保存按钮仍可点，用于触发必填校验。 */
const saveDisabled = computed(() => !dirty.value || saving.value || confirmBusy.value)
const leaveNameMissing = computed(() => draftName.value.trim() === '')
/** 窄容器下切到预览段时，工具栏操作不作用于不可见的编辑器。 */
const previewingNarrow = computed(() => editorNarrow.value && editorTab.value === 'preview')
const canUndoDisabled = computed(() => !canUndo.value || previewingNarrow.value)
const canRedoDisabled = computed(() => !canRedo.value || previewingNarrow.value)
const cssLines = computed(() => (draftCss.value === '' ? 0 : draftCss.value.split('\n').length))
const cssBytes = computed(() => new TextEncoder().encode(draftCss.value).length)
const effectiveName = computed(() =>
  draftName.value.trim() === '' ? t('notes.styles.list.title') : draftName.value.trim(),
)
/** 列表占位行展示的名称：空草稿回退「未命名样式」。 */
const draftRowName = computed(() =>
  draftName.value.trim() === '' ? t('notes.styles.list.draftName') : draftName.value.trim(),
)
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
  autosave.reset()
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

async function selectStyle(id: number): Promise<void> {
  if (!editingNew.value && stylesStore.selectedId === id) {
    if (toValue(smAndDown)) {
      mobilePane.value = 'editor'
    }
    return
  }
  if (!(await ensureSaved('switch'))) {
    return
  }
  const style = stylesStore.styles.find((item) => item.id === id) ?? null
  editingNew.value = false
  stylesStore.select(style?.id ?? null)
  syncDraft(style)
  nameError.value = ''
  if (toValue(smAndDown)) {
    mobilePane.value = 'editor'
  }
}

async function startCreate(): Promise<void> {
  if (!(await ensureSaved('create'))) {
    return
  }
  editingNew.value = true
  stylesStore.select(null)
  syncDraft(null)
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
  autosave.markChanged()
}

function updateCss(value: string): void {
  draftCss.value = value
  autosave.markChanged()
}

function undo(): void {
  cssEditorRef.value?.runHistory('undo')
}

function redo(): void {
  cssEditorRef.value?.runHistory('redo')
}

async function copyCss(): Promise<void> {
  try {
    await navigator.clipboard.writeText(draftCss.value)
    snackbar.success(t('notes.styles.editor.copied'))
  } catch {
    snackbar.rollback(t('notes.styles.editor.copyFailed'))
  }
}

/** 手动保存：与快捷键共用同一 guard；名称为空时只做校验不发请求。 */
async function manualSave(): Promise<void> {
  if (saveDisabled.value) {
    return
  }
  if (leaveNameMissing.value) {
    nameError.value = t('notes.styles.editor.nameRequired')
    focusName()
    return
  }
  nameError.value = ''
  await autosave.flush('manual')
}

/** error 态重试：清零退避计数并立即重新提交同一草稿。 */
async function retrySave(): Promise<void> {
  await autosave.retry()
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

/** 打开三选离开对话框，等待用户决定是否继续当前动作。 */
function openLeaveDialog(kind: LeaveKind): Promise<boolean> {
  leaveKind.value = kind
  leaveError.value = ''
  leaveBusy.value = false
  leaveOpen.value = true
  return new Promise<boolean>((resolve) => {
    leaveResolver = resolve
  })
}

/** 关闭对话框并归还用户的决定。 */
function settleLeave(allow: boolean): void {
  leaveOpen.value = false
  leaveBusy.value = false
  leaveError.value = ''
  const resolve = leaveResolver
  leaveResolver = null
  resolve?.(allow)
}

/**
 * 覆盖草稿前的保存保护：先暂停自动保存并尝试 flush，已干净直接放行；
 * 仍脏或名称为空时弹出三选对话框等待用户决定。
 */
async function ensureSaved(kind: LeaveKind): Promise<boolean> {
  if (!isDraftDirty()) {
    return true
  }
  if (leaveOpen.value) {
    return false
  }
  autosave.suspend()
  if (leaveNameMissing.value) {
    return await openLeaveDialog(kind)
  }
  await autosave.flush('auto')
  if (!isDraftDirty()) {
    autosave.resume()
    return true
  }
  return await openLeaveDialog(kind)
}

/** 草稿是否仍与保存基线不一致；独立函数避免守卫内窄化影响 await 后的重新判定。 */
function isDraftDirty(): boolean {
  return dirty.value
}

function cancelLeave(): void {
  autosave.resume()
  settleLeave(false)
}

function discardLeave(): void {
  autosave.reset()
  settleLeave(true)
}

async function saveAndLeave(): Promise<void> {
  leaveBusy.value = true
  leaveError.value = ''
  await autosave.flush('manual')
  leaveBusy.value = false
  if (!isDraftDirty()) {
    settleLeave(true)
    return
  }
  leaveError.value = t('notes.styles.leave.saveFailed')
}

/** 脏草稿时拦截浏览器关页/刷新，由浏览器弹出原生确认。 */
function handleBeforeUnload(event: BeforeUnloadEvent): void {
  if (!dirty.value || saving.value) {
    return
  }
  event.preventDefault()
  // 旧版 Chromium 需要写入 returnValue 才会弹出离开确认。
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  event.returnValue = ''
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
    void manualSave()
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
  window.addEventListener('beforeunload', handleBeforeUnload)
  uiStore.registerShortcuts(['rename'], 'page')
  void load()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleRenameKey)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  uiStore.unregisterShortcuts(['rename'], 'page')
  stopEditorResizeObserver()
})

onBeforeRouteLeave(() => ensureSaved('route'))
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
            v-if="stylesStore.styles.length === 0 && !editingNew"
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
            <li
              v-if="editingNew"
              class="note-styles-row-item note-styles-row-draft"
              data-test="style-row-draft"
            >
              <span class="note-styles-row">
                <span class="note-styles-row-name">{{ draftRowName }}</span>
                <span class="note-styles-row-meta">{{ t('notes.styles.list.draftMeta') }}</span>
              </span>
            </li>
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
          <span
            class="note-styles-save-status"
            :class="`note-styles-save-status-${saveState}`"
            :data-state="saveState"
          >
            <span
              aria-atomic="true"
              aria-live="polite"
              class="note-styles-save-status-live"
              :data-just-saved="autosave.justSaved.value ? 'true' : undefined"
              data-test="style-save-status"
              role="status"
            >
              <span aria-hidden="true" class="note-styles-save-status-icon">
                <v-icon
                  v-if="saveState === 'saved' && autosave.justSaved.value"
                  icon="mdi-check-circle-outline"
                  size="14"
                />
                <v-icon
                  v-else-if="saveState === 'saving'"
                  class="note-styles-save-status-spin"
                  icon="mdi-progress-clock"
                  size="14"
                />
                <v-icon
                  v-else-if="saveState === 'offline'"
                  icon="mdi-cloud-off-outline"
                  size="14"
                />
                <v-icon
                  v-else-if="saveState === 'error'"
                  icon="mdi-alert-circle-outline"
                  size="14"
                />
                <span v-else class="note-styles-save-dot" />
              </span>
              <span class="note-styles-save-status-label">{{ saveStatusLabel }}</span>
            </span>
            <v-btn
              v-if="saveState === 'error'"
              :aria-label="t('notes.styles.editor.retry')"
              class="note-styles-save-retry"
              color="error"
              data-test="style-save-retry"
              icon="mdi-refresh"
              size="small"
              :title="t('notes.styles.editor.retry')"
              variant="text"
              @click="retrySave"
            />
          </span>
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
          <v-divider class="note-styles-toolbar-sep" vertical />
          <v-btn
            :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.saveNote)"
            :aria-label="t('notes.styles.editor.save')"
            class="note-styles-save-btn"
            color="primary"
            data-test="style-save"
            :disabled="saveDisabled"
            :loading="saving"
            prepend-icon="mdi-content-save-outline"
            size="small"
            :title="t('notes.styles.editor.save')"
            variant="flat"
            @click="manualSave"
          >
            <span class="note-styles-save-label">{{ t('notes.styles.editor.save') }}</span>
          </v-btn>
          <v-btn
            :aria-label="t('notes.styles.editor.delete')"
            class="note-styles-delete-btn"
            color="error"
            data-test="style-delete"
            :disabled="editingNew || selectedStyle === null || saving || confirmBusy"
            prepend-icon="mdi-trash-can-outline"
            size="small"
            :title="t('notes.styles.editor.delete')"
            variant="text"
            @click="selectedStyle !== null && requestDelete(selectedStyle)"
          >
            <span class="note-styles-delete-label">{{ t('notes.styles.editor.delete') }}</span>
          </v-btn>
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
            @save="manualSave"
            @update:css="updateCss"
          />
          <style-preview-panel class="note-styles-preview" :css="draftCss" />
        </div>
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

    <editor-leave-dialog
      :busy="leaveBusy"
      :cancel-text="t('notes.styles.leave.cancel')"
      :discard-text="t('notes.styles.leave.discard')"
      :error-message="leaveError"
      :message="t('notes.styles.leave.message')"
      :model-value="leaveOpen"
      :name-hint="leaveNameMissing ? t('notes.styles.leave.nameHint') : ''"
      :save-disabled="leaveNameMissing"
      :save-text="t(`notes.styles.leave.${leaveKind}.save`)"
      :saving-text="t('notes.styles.leave.saving')"
      test-prefix="style-leave"
      :title="t(`notes.styles.leave.${leaveKind}.title`)"
      @cancel="cancelLeave"
      @discard="discardLeave"
      @save="saveAndLeave"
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

.note-styles-row-item:has(.note-styles-row-selected) {
  background: rgb(var(--v-theme-primary-container));
}

.note-styles-row-selected {
  color: rgb(var(--v-theme-on-primary-container));
}

/* 新建占位行不可点击：仅展示草稿名称与提示，不提供开关与菜单。 */
.note-styles-row-draft .note-styles-row {
  cursor: default;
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
  flex-wrap: nowrap;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 36px;
  padding-inline: var(--v-style-spacing-5);
  border-bottom: var(--v-style-border-divider);
}

.note-styles-toolbar > * {
  flex-shrink: 0;
}

.note-styles-save-status {
  display: inline-flex;
  flex-shrink: 1;
  gap: var(--v-style-spacing-1);
  align-items: center;
  min-width: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  white-space: nowrap;
}

.note-styles-save-status-live {
  display: inline-flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
  min-width: 0;
}

.note-styles-save-status-icon {
  display: inline-flex;
  flex-shrink: 0;
  justify-content: center;
  width: 14px;
}

.note-styles-save-status-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-styles-save-dot {
  width: 6px;
  height: 6px;
  background: currentcolor;
  border-radius: var(--v-style-radius-circle);
}

.note-styles-save-status-idle,
.note-styles-save-status-saving {
  color: rgb(var(--v-theme-on-surface-variant));
}

.note-styles-save-status-saved {
  color: rgb(var(--v-theme-success));
}

.note-styles-save-status-saving .note-styles-save-status-icon {
  animation: note-styles-save-spin 1.2s linear infinite;
}

.note-styles-save-status-unsaved,
.note-styles-save-status-offline {
  color: rgb(var(--v-theme-warning));
}

.note-styles-save-status-error {
  color: rgb(var(--v-theme-error));
}

.note-styles-save-retry {
  flex-shrink: 0;
}

.note-styles-save-btn {
  flex-shrink: 0;
}

.note-styles-delete-btn {
  flex-shrink: 0;
}

.note-styles-toolbar-sep {
  flex-shrink: 0;
  height: 20px;
}

@keyframes note-styles-save-spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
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

  /* 窄容器收成仅图标：保留 aria-label / title，文字视觉隐藏。 */
  .note-styles-save-label,
  .note-styles-delete-label {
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

@media (prefers-reduced-motion: reduce) {
  .note-styles-save-status-saving .note-styles-save-status-icon {
    animation: none;
  }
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

  .note-styles-toolbar {
    gap: var(--v-style-spacing-1);
    padding-inline: var(--v-style-spacing-3);
  }

  .note-styles-toolbar-sep {
    display: none;
  }

  .note-styles-editor-global-label {
    display: none;
  }

  .note-styles-row-item {
    padding-inline: var(--v-style-spacing-3);
  }
}

/* ≤600px 时已保存/保存中只留图标，避免挤掉右侧操作按钮。 */
@media (width < 600px) {
  .note-styles-save-status-saved .note-styles-save-status-label,
  .note-styles-save-status-saving .note-styles-save-status-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

/* 极窄屏：保存失败文案也退化为图标 + 重试按钮，工具栏内边距降档。 */
@media (width <= 360px) {
  .note-styles-toolbar {
    padding-inline: var(--v-style-spacing-2);
  }

  .note-styles-save-status-error .note-styles-save-status-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}
</style>
