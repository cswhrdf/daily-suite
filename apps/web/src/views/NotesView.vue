<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toValue, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import { updateKeepalive, type Note, type NoteDetail, type NotePatch } from '@/api/notes'
import InsertNoteLinkDialog from '@/components/notes/InsertNoteLinkDialog.vue'
import NoteConflictDialog from '@/components/notes/NoteConflictDialog.vue'
import NoteDraftRecoveryBanner from '@/components/notes/NoteDraftRecoveryBanner.vue'
import NoteEditorToc from '@/components/notes/NoteEditorToc.vue'
import NoteLeaveDialog from '@/components/notes/NoteLeaveDialog.vue'
import NotePreview from '@/components/notes/NotePreview.vue'
import NoteShareToggle from '@/components/notes/NoteShareToggle.vue'
import NotesBrowser from '@/components/notes/NotesBrowser.vue'
import NoteSourceEditor from '@/components/notes/NoteSourceEditor.vue'
import StylePickerDialog from '@/components/notes/StylePickerDialog.vue'
import {
  editorToolGroups,
  insertNoteLinkTool,
  type ToolbarCommand,
} from '@/components/notes/editorToolbar'
import { createInsertEdit, type MarkdownSelection } from '@/components/notes/markdownCommands'
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useNoteAutosave, type NoteAutosaveStatus } from '@/composables/useNoteAutosave'
import { useSafeExecute } from '@/composables/useInitialStates'
import { usePreviewNavigation } from '@/composables/usePreviewNavigation'
import { useShortcut } from '@/composables/useShortcut'
import { useSnackbar } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import { useStylesStore } from '@/stores/styles'
import { useUiStore } from '@/stores/ui'
import {
  clearNoteDraft,
  readNoteDraft,
  resolveDraftRestore,
  writeNoteDraft,
  writeNoteDraftSync,
  type NoteDraft,
} from '@/utils/noteDraftStore'
import { buildTocHeadings, type TocHeading } from '@/utils/noteToc'
import {
  ariaKeyshortcuts,
  formatShortcut,
  matchesPlainShortcut,
  SHORTCUTS,
  shouldIgnoreShortcut,
} from '@/utils/shortcuts'

const NOTES_PAGE_EXTRA_SHORTCUTS = ['saveNote', 'rename', 'noteOpen', 'folderToggle'] as const

const { t } = useI18n()
const { smAndDown, xs } = useDisplay()
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const store = useNotesStore()
const stylesStore = useStylesStore()
const uiStore = useUiStore()
const snackbar = useSnackbar()
const { execute } = useSafeExecute()
const { scrollToAnchor, scrollToBlock } = usePreviewNavigation()
const browserRef = ref<InstanceType<typeof NotesBrowser> | null>(null)
const browserOpen = ref(false)
const insertDialogOpen = ref(false)
const insertSelection = ref<MarkdownSelection>({ from: 0, to: 0 })
const insertInitialAlias = ref('')
const isCreating = ref(false)
const hasDraft = ref(false)
const createRevision = ref(0)
const draftTitle = ref('')
const draftContent = ref('')
const draftFolderId = ref<number | null>(null)
const savedSnapshot = ref('')
const baseVersion = ref<number | null>(null)
const titleEditToken = ref(0)
const saving = ref(false)
const deleting = ref(false)
const noteDeleteTarget = ref<Note | null>(null)
const folderDeleteTarget = ref<Folder | null>(null)
const folderDeleting = ref(false)
const styleTarget = ref<{ type: 'folder' | 'note'; id: number } | null>(null)
const recoveryDraft = ref<NoteDraft | null>(null)
const recoveryConflictVersion = ref<number | null>(null)
const conflictDialogOpen = ref(false)
const conflictBusy = ref(false)
const conflictAction = ref<'keep' | 'load' | null>(null)
const conflictError = ref('')
const leaveDialogOpen = ref(false)
const leaveBusy = ref(false)
const leaveError = ref('')
let leaveResolver: ((allow: boolean) => void) | null = null
const editorRef = ref<InstanceType<typeof NoteSourceEditor> | null>(null)
const viewModes = [
  { value: 'edit', icon: 'mdi-pencil-outline', label: 'notes.editor.view.edit' },
  { value: 'preview', icon: 'mdi-eye-outline', label: 'notes.editor.view.preview' },
  { value: 'split', icon: 'mdi-view-split-vertical', label: 'notes.editor.view.split' },
] as const
type ViewMode = (typeof viewModes)[number]['value']
const viewMode = ref<ViewMode>('edit')
const tocOpen = ref(false)
const activeTocKey = ref<string | null>(null)
const tocRef = ref<InstanceType<typeof NoteEditorToc> | null>(null)

const enabledPluginKeys = computed(() =>
  Object.entries(store.activeDetail?.resolved_plugins ?? {})
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort(),
)
/** 当前笔记生效的绑定样式 CSS 列表，按解析顺序叠加注入预览。 */
const resolvedStyleCssList = computed(() =>
  (store.activeDetail?.resolved_styles ?? []).map((style) => style.css ?? ''),
)
const stylePickerScope = computed<{
  type: 'folder' | 'note'
  id: number
  name: string
  parentFolderId: number | null
  styleIds: number[]
} | null>(() => {
  const target = styleTarget.value
  if (target === null) {
    return null
  }
  if (target.type === 'folder') {
    const folder = store.folders.find((item) => item.id === target.id)
    return folder === undefined
      ? null
      : {
          type: 'folder',
          id: folder.id,
          name: folder.name,
          parentFolderId: folder.parent_id,
          styleIds: folder.style_ids ?? [],
        }
  }
  const note = store.byId(target.id)
  return note === undefined
    ? null
    : {
        type: 'note',
        id: note.id,
        name: note.title,
        parentFolderId: note.folder_id,
        styleIds: note.style_ids ?? [],
      }
})
/** 沿文件夹父链找出最近的公开祖先文件夹，用于推导笔记的有效公开状态。 */
function findPublicAncestorFolder(folderId: number | null): {
  inherited: boolean
  folderName: string | null
} {
  if (folderId === null) {
    return { inherited: false, folderName: null }
  }
  const foldersById = new Map(store.folders.map((folder) => [folder.id, folder]))
  const seen = new Set<number>()
  let currentId: number | null = folderId
  while (currentId !== null && !seen.has(currentId)) {
    seen.add(currentId)
    const folder = foldersById.get(currentId)
    if (folder === undefined) {
      return { inherited: false, folderName: null }
    }
    if (folder.is_public) {
      return { inherited: true, folderName: folder.name }
    }
    currentId = folder.parent_id
  }
  return { inherited: false, folderName: null }
}

const activeNoteInheritance = computed(() =>
  findPublicAncestorFolder(store.activeDetail?.folder_id ?? null),
)
const activeNoteInheritedPublic = computed(() => activeNoteInheritance.value.inherited)
const activeNoteInheritedFolderName = computed(() => activeNoteInheritance.value.folderName)
const activeNoteIsPublic = computed(
  () =>
    store.activeDetail !== null &&
    (store.activeDetail.is_public === true || activeNoteInheritedPublic.value),
)
/** 预览嵌入块的自嵌入/循环检测标识：草稿无主键时不启用。 */
const activeSourceKey = computed(() =>
  isCreating.value || store.activeNoteId === null ? '' : `own-${String(store.activeNoteId)}`,
)
const editorKey = computed(() =>
  isCreating.value ? `new-${String(createRevision.value)}` : `note-${String(store.activeNoteId)}`,
)
const editorReady = computed(() => Boolean(editorRef.value?.isReady))
const dirty = computed(() => formSnapshot() !== savedSnapshot.value)
/** 文档头面包屑只到文件夹层级：全部笔记 → 文件夹链（沿 parent_id 上溯）。 */
const breadcrumbItems = computed<string[]>(() => {
  const foldersById = new Map(store.folders.map((folder) => [folder.id, folder]))
  const chain: string[] = []
  const seen = new Set<number>()
  let currentId = draftFolderId.value
  while (currentId !== null && !seen.has(currentId)) {
    seen.add(currentId)
    const folder = foldersById.get(currentId)
    if (folder === undefined) {
      break
    }
    chain.unshift(folder.name)
    currentId = folder.parent_id
  }
  return [t('notes.folders.all'), ...chain]
})
const autosave = useNoteAutosave({
  noteId: () => (isCreating.value ? null : store.activeNoteId),
  getContent: () => draftContent.value,
  getSavedContent: savedContent,
  getBaseVersion: () => baseVersion.value,
  saveContent: (id, input) => store.update(id, input),
  onSaved: (detail, content) => {
    baseVersion.value = detail.version
    advanceBaseline({ content })
    void clearNoteDraft(detail.id)
    const draft = recoveryDraft.value
    if (draft !== null && draft.content_md === content) {
      recoveryDraft.value = null
      recoveryConflictVersion.value = null
    }
  },
})
const conflictCurrentVersion = computed(() => {
  const conflict = store.saveConflict
  return conflict !== null && conflict.noteId === store.activeNoteId
    ? conflict.currentVersion
    : autosave.conflictVersion.value
})
const saveStatus = computed<NoteAutosaveStatus>(() => {
  const state = autosave.status.value
  if (state === 'saving' || state === 'offline' || state === 'conflict') {
    return state
  }
  return dirty.value ? 'unsaved' : 'saved'
})
const saveStatusLabel = computed(() =>
  toValue(xs)
    ? t(`notes.editor.status.short.${saveStatus.value}`)
    : t(`notes.editor.status.${saveStatus.value}`),
)
const justSaved = autosave.justSaved
const draftLines = computed(() => draftContent.value.split('\n').length)
const draftChars = computed(() => draftContent.value.length)
const tocHeadings = computed(() => buildTocHeadings(draftContent.value))
const tocDisabled = computed(() => viewMode.value === 'edit')
const editorMeta = computed(() =>
  toValue(xs)
    ? t('notes.editor.footer.metaShort', { chars: draftChars.value })
    : t('notes.editor.footer.meta', { lines: draftLines.value, chars: draftChars.value }),
)
const backlinksNoteId = ref<number | null>(null)
const backlinks = computed(() => {
  const id = backlinksNoteId.value ?? store.activeNoteId
  return id === null ? [] : (store.backlinksById.get(id) ?? [])
})
const backlinkCount = computed(() => {
  const id = store.activeNoteId
  return id === null ? 0 : (store.backlinksById.get(id)?.length ?? 0)
})
/** 供编辑器 `[[` 补全的唯一标题列表；空白与重名在补全源内统一清洗。 */
const noteTitles = computed<string[]>(() => [
  ...new Set(store.ordered.map((note) => note.title.trim())),
])
/** 标题 → 正文的查找表，供 `[[标题#锚点` 与 `[[标题^块` 联想；同名标题取首篇。 */
const noteContents = computed<ReadonlyMap<string, string>>(() => {
  const contents = new Map<string, string>()
  for (const note of store.ordered) {
    const title = note.title.trim()
    if (title !== '' && !contents.has(title)) {
      contents.set(title, note.content_md)
    }
  }
  return contents
})
const backlinksOpen = ref(false)
const ambiguousTitle = ref('')
const ambiguousCandidates = ref<number[]>([])
const ambiguousAnchor = ref<string | null>(null)
const ambiguousBlock = ref<string | null>(null)
const ambiguousOpen = computed(() => ambiguousCandidates.value.length > 0)

function runToolbarCommand(command: ToolbarCommand): void {
  editorRef.value?.runCommand(command)
}

interface NoteSourceEditorHandle {
  applyEdit: (edit: ReturnType<typeof createInsertEdit>) => void
  getSelection: () => MarkdownSelection
  focus: () => void
}

function editorHandle(): NoteSourceEditorHandle | null {
  return editorRef.value as unknown as NoteSourceEditorHandle | null
}

function openInsertNoteLink(): void {
  const selection = editorHandle()?.getSelection() ?? { from: 0, to: 0 }
  insertSelection.value = selection
  const from = Math.min(selection.from, selection.to)
  const to = Math.max(selection.from, selection.to)
  insertInitialAlias.value = draftContent.value.slice(from, to).trim()
  insertDialogOpen.value = true
}

function insertNoteLink(linkText: string): void {
  editorHandle()?.applyEdit(createInsertEdit(insertSelection.value, linkText))
  insertDialogOpen.value = false
  editorHandle()?.focus()
}

function updateInsertDialogOpen(open: boolean): void {
  insertDialogOpen.value = open
  if (!open) {
    editorRef.value?.focus()
  }
}

function formSnapshot(): string {
  return JSON.stringify({
    title: draftTitle.value,
    content: draftContent.value,
    folderId: draftFolderId.value,
  })
}

function savedContent(): string {
  if (savedSnapshot.value === '') {
    return ''
  }
  return (JSON.parse(savedSnapshot.value) as SavedBaseline).content
}

function resetBaseline(): void {
  savedSnapshot.value = formSnapshot()
}

function applyNote(note: Note): void {
  draftTitle.value = note.title
  draftContent.value = note.content_md
  draftFolderId.value = note.folder_id
  baseVersion.value = note.version
  hasDraft.value = true
  resetBaseline()
  autosave.reset()
}

function applyDetail(detail: NoteDetail): void {
  applyNote(detail)
}

interface SavedBaseline {
  title: string
  content: string
  folderId: number | null
}

/** 只推进指定字段的保存基线，其余未保存状态原样保留。 */
function advanceBaseline(patch: Partial<SavedBaseline>): void {
  if (!hasDraft.value || savedSnapshot.value === '') {
    return
  }
  const baseline = JSON.parse(savedSnapshot.value) as SavedBaseline
  savedSnapshot.value = JSON.stringify({ ...baseline, ...patch })
}

function handleNoteMoved(note: Note): void {
  if (isCreating.value || !hasDraft.value || store.activeNoteId !== note.id) {
    return
  }
  draftFolderId.value = note.folder_id
  // 只推进位置基线，标题与正文的未保存状态必须原样保留。
  advanceBaseline({ folderId: note.folder_id })
}

/** 侧栏行内改名只 PATCH 标题：当前笔记同步标题并推进标题基线。 */
function handleNoteRenamed(note: Note): void {
  if (isCreating.value || !hasDraft.value || store.activeNoteId !== note.id) {
    return
  }
  draftTitle.value = note.title
  advanceBaseline({ title: note.title })
}

function showFailure(error: unknown): void {
  snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
}

async function loadInitial(): Promise<void> {
  await Promise.allSettled([
    store.fetchFolders(),
    store.fetchNotes(),
    stylesStore.fetchStyles(),
    store.fetchSharedIndex(),
    store.fetchSharedFolders(),
  ])
}

function startCreate(folderId: number | null = store.filters.folder): void {
  store.clearDetail()
  browserOpen.value = false
  styleTarget.value = null
  isCreating.value = true
  createRevision.value += 1
  draftTitle.value = ''
  draftContent.value = ''
  draftFolderId.value = folderId
  baseVersion.value = null
  recoveryDraft.value = null
  recoveryConflictVersion.value = null
  hasDraft.value = true
  resetBaseline()
  autosave.reset()
}

useShortcut(
  [SHORTCUTS.notesSearch, SHORTCUTS.notesNew, SHORTCUTS.notesNewFolder],
  (event, spec) => {
    if (shouldIgnoreShortcut(event)) {
      return
    }
    if (spec.id === SHORTCUTS.notesSearch.id) {
      browserRef.value?.focusSearch()
      return
    }
    if (spec.id === SHORTCUTS.notesNew.id) {
      startCreate()
      return
    }
    browserRef.value?.createFolder()
  },
  { register: 'page' },
)

function focusTocToggle(): void {
  document.querySelector<HTMLElement>('[data-test="note-toc-toggle"]')?.focus()
}

function closeToc(): void {
  tocOpen.value = false
  activeTocKey.value = null
  void nextTick(() => {
    focusTocToggle()
  })
}

function toggleToc(): void {
  if (tocOpen.value) {
    closeToc()
    return
  }
  tocOpen.value = true
}

function handleTocDialogUpdate(open: boolean): void {
  if (!open) {
    closeToc()
  }
}

function navigateToTocHeading(heading: TocHeading): void {
  activeTocKey.value = heading.key
  if (viewMode.value === 'split') {
    editorRef.value?.scrollToLine(heading.line)
  }
  const preview = document.querySelector('[data-test="note-preview"]')
  if (preview instanceof HTMLElement) {
    scrollToAnchor(preview, heading.anchor)
  }
  if (toValue(smAndDown)) {
    tocOpen.value = false
    activeTocKey.value = null
    void nextTick(() => {
      editorRef.value?.focus()
    })
  }
}

useShortcut(
  [SHORTCUTS.tocToggle],
  () => {
    if (tocOpen.value) {
      closeToc()
      return
    }
    tocOpen.value = true
    void nextTick(() => {
      tocRef.value?.focusFilter()
    })
  },
  {
    register: 'page',
    enabled: () => hasDraft.value && viewMode.value !== 'edit',
  },
)

/** 从焦点所在元素向上解析笔记树节点，供 F2 定位要重命名的行。 */
function renameTargetFromFocus(): { type: 'note' | 'folder'; id: number } | null {
  const active = document.activeElement
  if (!(active instanceof Element)) {
    return null
  }
  const node = active.closest<HTMLElement>('.notes-tree-node')
  const type = node?.dataset['nodeType']
  const id = Number(node?.dataset['nodeId'])
  if ((type !== 'note' && type !== 'folder') || !Number.isInteger(id) || id <= 0) {
    return null
  }
  return { type, id }
}

/** 通过一次性请求让对应行进入行内重命名，并在渲染完成后清空请求。 */
function requestRename(type: 'note' | 'folder', id: number): void {
  const token = uiStore.requestNotesRename(type, id)
  void nextTick(() => {
    uiStore.clearNotesRenameRequest(token)
  })
}

/**
 * 页面级 F2：优先重命名焦点所在行，否则重命名当前打开笔记或筛选中的文件夹。
 *
 * 光标在正文编辑器、页面空白或行内其他按钮时都可用，避免只在名称按钮聚焦时生效。
 */
function handleRenameShortcut(event: KeyboardEvent): void {
  if (
    event.defaultPrevented ||
    !matchesPlainShortcut(event, SHORTCUTS.rename) ||
    shouldIgnoreShortcut(event)
  ) {
    return
  }
  event.preventDefault()
  const focused = renameTargetFromFocus()
  if (focused !== null) {
    requestRename(focused.type, focused.id)
    return
  }
  if (!isCreating.value && store.activeNoteId !== null) {
    requestRename('note', store.activeNoteId)
    return
  }
  if (store.filters.folder !== null) {
    requestRename('folder', store.filters.folder)
  }
}

function routeAnchor(): string {
  const raw = route.query['anchor']
  const first = Array.isArray(raw) ? raw[0] : raw
  return typeof first === 'string' ? first.trim() : ''
}

function routeBlock(): string {
  const raw = route.query['block']
  const first = Array.isArray(raw) ? raw[0] : raw
  return typeof first === 'string' ? first.trim() : ''
}

function scrollToRouteTarget(): void {
  const block = routeBlock()
  const anchor = routeAnchor()
  if (block === '' && anchor === '') {
    return
  }
  void nextTick(() => {
    const preview = document.querySelector('[data-test="note-preview"]')
    if (!(preview instanceof HTMLElement)) {
      return
    }
    if (block !== '') {
      scrollToBlock(preview, block, t('notes.embed.blockLocated'))
      return
    }
    scrollToAnchor(preview, anchor)
  })
}

async function selectNote(id: number): Promise<void> {
  isCreating.value = false
  hasDraft.value = false
  browserOpen.value = false
  styleTarget.value = null
  recoveryDraft.value = null
  recoveryConflictVersion.value = null
  const detail = await execute(() => store.fetchDetail(id))
  if (detail !== undefined) {
    applyDetail(detail)
    if (routeBlock() !== '') {
      viewMode.value = 'preview'
    }
    scrollToRouteTarget()
    await checkDraftRecovery(id, detail.version)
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
    if (routeBlock() !== '') {
      viewMode.value = 'preview'
    }
    scrollToRouteTarget()
    await checkDraftRecovery(id, detail.version)
  }
}

/**
 * 深链 `?note=<id>`：只在主键是正整数且已存在于列表中时打开对应笔记，
 * 与待办 `?todo=<id>` 同款守卫，非法或不存在的 id 一律不动作。
 * 参数保留在 URL 里，深链可分享、可刷新。
 */
async function openFromQuery(): Promise<void> {
  const raw = route.query['note']
  const first = Array.isArray(raw) ? raw[0] : raw
  const id = Number(first ?? Number.NaN)
  if (Number.isInteger(id) && id > 0 && store.byId(id) !== undefined) {
    await selectNote(id)
  }
}

function currentLocalDraft(): NoteDraft {
  return {
    noteId: isCreating.value ? null : store.activeNoteId,
    title: draftTitle.value,
    content_md: draftContent.value,
    folder_id: draftFolderId.value,
    baseVersion: isCreating.value ? null : baseVersion.value,
    updatedAt: Date.now(),
  }
}

function persistLocalDraft(): void {
  if (!hasDraft.value || !dirty.value) {
    return
  }
  void writeNoteDraft(currentLocalDraft())
}

/** 页面隐藏/卸载前同步落盘本地草稿，并对已存在笔记尽力发起 keepalive PATCH。 */
function persistUnloadDraft(): void {
  if (!hasDraft.value || !dirty.value) {
    return
  }
  const draft = currentLocalDraft()
  writeNoteDraftSync(draft)
  if (draft.noteId !== null && draft.baseVersion !== null && autosave.status.value !== 'conflict') {
    updateKeepalive(draft.noteId, {
      content_md: draft.content_md,
      expected_version: draft.baseVersion,
    })
  }
}

function handleBeforeUnload(event: BeforeUnloadEvent): void {
  if (!hasDraft.value || !dirty.value || saving.value || autosave.saving.value) {
    return
  }
  event.preventDefault()
  // 旧版 Chromium 需要写入 returnValue 才会弹出离开确认。
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  event.returnValue = ''
}

function handleVisibilityChange(): void {
  if (document.visibilityState === 'hidden') {
    persistUnloadDraft()
  }
}

async function checkDraftRecovery(
  noteId: number | null,
  serverVersion: number | null,
): Promise<void> {
  const draft = await readNoteDraft(noteId)
  if (draft === null) {
    return
  }
  if (draft.noteId !== null && draft.content_md === draftContent.value) {
    await clearNoteDraft(draft.noteId)
    return
  }
  const decision = resolveDraftRestore(draft, serverVersion)
  if (decision === null) {
    await clearNoteDraft(noteId)
    return
  }
  recoveryDraft.value = decision.draft
  recoveryConflictVersion.value = decision.kind === 'conflict' ? decision.serverVersion : null
}

function restoreRecoveryDraft(): void {
  const draft = recoveryDraft.value
  if (draft === null) {
    return
  }
  const conflictVersion = recoveryConflictVersion.value
  recoveryDraft.value = null
  recoveryConflictVersion.value = null
  if (draft.noteId === null) {
    startCreate(draft.folder_id)
    draftTitle.value = draft.title
    draftContent.value = draft.content_md
    return
  }
  draftContent.value = draft.content_md
  if (conflictVersion !== null) {
    autosave.reportConflict(conflictVersion)
  }
}

async function dismissRecoveryDraft(): Promise<void> {
  const draft = recoveryDraft.value
  if (draft === null) {
    return
  }
  recoveryDraft.value = null
  recoveryConflictVersion.value = null
  await clearNoteDraft(draft.noteId)
}

function openConflictDialog(): void {
  conflictError.value = ''
  conflictDialogOpen.value = true
}

async function resolveConflictKeepMine(): Promise<void> {
  if (conflictBusy.value) {
    return
  }
  const id = store.activeNoteId
  const version = conflictCurrentVersion.value
  if (id === null || version === null) {
    return
  }
  const content = draftContent.value
  conflictBusy.value = true
  conflictAction.value = 'keep'
  conflictError.value = ''
  try {
    const detail = await store.update(id, { content_md: content, expected_version: version })
    if (detail === undefined) {
      conflictError.value = t('notes.editor.autosave.conflict.genericFailed')
      return
    }
    baseVersion.value = detail.version
    advanceBaseline({ content })
    autosave.markSaved()
    conflictDialogOpen.value = false
    await clearNoteDraft(id)
  } catch (error: unknown) {
    const apiError = error as ApiError
    conflictError.value = t('notes.editor.autosave.conflict.retryFailed', {
      message: apiError.message,
    })
  } finally {
    conflictBusy.value = false
    conflictAction.value = null
  }
}

async function resolveConflictLoadServer(): Promise<void> {
  if (conflictBusy.value) {
    return
  }
  const id = store.activeNoteId
  if (id === null) {
    return
  }
  conflictBusy.value = true
  conflictAction.value = 'load'
  conflictError.value = ''
  try {
    const detail = await store.fetchDetail(id)
    if (detail === undefined) {
      return
    }
    applyDetail(detail)
    conflictDialogOpen.value = false
    await clearNoteDraft(id)
  } catch (error: unknown) {
    const apiError = error as ApiError
    conflictError.value = t('notes.editor.autosave.conflict.retryFailed', {
      message: apiError.message,
    })
  } finally {
    conflictBusy.value = false
    conflictAction.value = null
  }
}

function settleLeave(allow: boolean): void {
  leaveDialogOpen.value = false
  leaveBusy.value = false
  leaveError.value = ''
  const resolve = leaveResolver
  leaveResolver = null
  if (!allow) {
    autosave.resume()
  }
  resolve?.(allow)
}

function cancelLeave(): void {
  if (leaveBusy.value) {
    return
  }
  settleLeave(false)
}

async function discardLeave(): Promise<void> {
  if (leaveBusy.value) {
    return
  }
  const noteId = isCreating.value ? null : store.activeNoteId
  await clearNoteDraft(noteId)
  autosave.reset()
  settleLeave(true)
}

async function saveDraftForLeave(): Promise<'saved' | 'conflict' | 'failed'> {
  if (isCreating.value) {
    return (await createNoteFromDraft(draftTitle.value)) ? 'saved' : 'failed'
  }
  const title = draftTitle.value.trim()
  if (title === '') {
    return 'failed'
  }
  const id = store.activeNoteId
  const version = baseVersion.value
  if (id === null || version === null) {
    return 'failed'
  }
  try {
    const detail = await store.update(id, {
      title,
      content_md: draftContent.value,
      folder_id: draftFolderId.value,
      expected_version: version,
    })
    if (detail === undefined) {
      return 'failed'
    }
    applyDetail(detail)
    await clearNoteDraft(id)
    return 'saved'
  } catch (error: unknown) {
    const apiError = error as ApiError
    if (apiError.kind === 'conflict') {
      autosave.reportConflict(apiError.currentVersion)
      return 'conflict'
    }
    return 'failed'
  }
}

async function saveAndLeave(): Promise<void> {
  if (leaveBusy.value) {
    return
  }
  leaveBusy.value = true
  leaveError.value = ''
  const outcome = await saveDraftForLeave()
  if (outcome === 'saved') {
    settleLeave(true)
    return
  }
  if (outcome === 'conflict') {
    settleLeave(false)
    conflictDialogOpen.value = true
    return
  }
  leaveError.value = t('notes.editor.autosave.leave.saveFailed')
  leaveBusy.value = false
}

/** 当前保存状态是否处于冲突暂停态；独立函数避免校验条件窄化影响 await 后的重新判定。 */
function isSaveConflict(): boolean {
  return saveStatus.value === 'conflict'
}

/** 草稿是否仍与保存基线不一致；独立函数避免守卫内条件窄化影响 await 后的重新判定。 */
function isDraftDirty(): boolean {
  return dirty.value
}

onBeforeRouteLeave(async () => {
  if (!hasDraft.value || !dirty.value) {
    return true
  }
  if (leaveDialogOpen.value) {
    return false
  }
  // 弹窗期间暂停防抖与重试；先有界等待在途保存，成功且已同步则直接放行。
  autosave.suspend()
  if (!isSaveConflict()) {
    await autosave.flush()
    if (!isDraftDirty()) {
      autosave.resume()
      return true
    }
    if (isSaveConflict()) {
      autosave.resume()
      return false
    }
  }
  return await new Promise<boolean>((resolve) => {
    leaveResolver = resolve
    leaveError.value = ''
    leaveDialogOpen.value = true
  })
})

/** 互链跳转：只替换 ?note= 深链，交由 watch 完成选中，不污染历史栈。 */
function openNote(id: number, anchor?: string, blockId?: string): void {
  const query: Record<string, string> = { note: String(id) }
  if (anchor !== undefined && anchor !== '') {
    query['anchor'] = anchor
  }
  if (blockId !== undefined && blockId !== '') {
    query['block'] = blockId
  }
  void router.replace({ query })
}

/** 跨用户互链跳转到共享详情。 */
function openSharedNote(id: number, anchor?: string, blockId?: string): void {
  const query: Record<string, string> = {}
  if (anchor !== undefined && anchor !== '') {
    query['anchor'] = anchor
  }
  if (blockId !== undefined && blockId !== '') {
    query['block'] = blockId
  }
  void router.push({ name: 'notes-shared-detail', params: { id }, query })
}

/** 跨用户互链歧义或未解析时跳到共享列表按作者与标题筛选。 */
function openSharedSearch(username: string, title: string): void {
  void router.push({ name: 'notes-shared', query: { author: username, title } })
}

function showAmbiguousCandidates(
  title: string,
  candidates: number[],
  anchor?: string,
  blockId?: string,
): void {
  ambiguousTitle.value = title
  ambiguousCandidates.value = candidates
  ambiguousAnchor.value = anchor ?? null
  ambiguousBlock.value = blockId ?? null
}

function pickAmbiguousCandidate(id: number): void {
  const anchor = ambiguousAnchor.value ?? undefined
  const block = ambiguousBlock.value ?? undefined
  ambiguousCandidates.value = []
  ambiguousTitle.value = ''
  ambiguousAnchor.value = null
  ambiguousBlock.value = null
  openNote(id, anchor, block)
}

function openBacklinkTarget(id: number): void {
  backlinksOpen.value = false
  openNote(id)
}

/** 跳转到关系图谱：有笔记 ID 时带焦点，否则进入全部笔记视图。 */
function openGraphFor(id: number | null): void {
  if (id !== null) {
    void router.push({ path: '/notes/graph', query: { note: String(id) } })
  } else {
    void router.push('/notes/graph')
  }
}

function openGraph(): void {
  openGraphFor(store.activeNoteId)
}

function openGraphForNote(note: Note): void {
  openGraphFor(note.id)
}

/** 打开指定笔记的反向链接列表；传 null 时由 activeNoteId 兜底。 */
function openBacklinks(noteId: number | null): void {
  backlinksNoteId.value = noteId
  backlinksOpen.value = true
}

/** 打开共享笔记子页面；移动端先关闭浏览面板再跳转。 */
function openSharedPage(): void {
  browserOpen.value = false
  void router.push({ name: 'notes-shared' })
}

/** 样式对话框关闭时清空目标；应用成功后刷新当前笔记的样式解析结果。 */
async function handleStyleApplied(): Promise<void> {
  const target = styleTarget.value
  styleTarget.value = null
  if (target?.type !== 'folder') {
    return
  }
  const id = store.activeNoteId
  if (id === null || isCreating.value) {
    return
  }
  try {
    // 文件夹绑定变更会改变其下笔记的生效样式；只刷新详情，不覆盖未保存草稿。
    await store.fetchDetail(id)
  } catch (error: unknown) {
    showFailure(error)
  }
}

function handleStyleManage(): void {
  styleTarget.value = null
  void router.push('/notes/styles')
}

/** 侧栏样式入口直达样式设计页；移动端先收起全屏浏览面板再跳转。 */
function openStyleDesign(): void {
  browserOpen.value = false
  void router.push('/notes/styles')
}

function handleStylePickerUpdate(open: boolean): void {
  if (!open) {
    styleTarget.value = null
  }
}

/** 判断新建响应回来时仍停留在发起请求的那次草稿创建态。 */
function isCurrentDraft(revision: number): boolean {
  return isCreating.value && revision === createRevision.value
}

/** 从侧栏草稿创建笔记；标题必填，正文可为空，响应期间保留发起时的修订号。 */
async function createNoteFromDraft(titleValue: string): Promise<boolean> {
  if (saving.value || !isCreating.value || !hasDraft.value) {
    return false
  }
  const title = titleValue.trim()
  if (title === '') {
    // 标题只在侧栏维护：把草稿行重新拉回编辑态并提示，不提交保存。
    titleEditToken.value += 1
    return false
  }
  const revision = createRevision.value
  saving.value = true
  try {
    const note = await store.create({
      title,
      content_md: draftContent.value,
      folder_id: draftFolderId.value,
    })
    if (note === undefined) {
      return false
    }
    snackbar.success(t('notes.feedback.created'))
    // 请求期间若已切换笔记或重新新建，只保留列表更新，不覆盖当前打开内容。
    if (!isCurrentDraft(revision)) {
      return false
    }
    isCreating.value = false
    store.activeNoteId = note.id
    store.activeDetail = null
    applyNote(note)
    await clearNoteDraft(null)
    // 新建响应没有插件解析结果；后台补取详情，不覆盖用户继续输入的草稿。
    void execute(() => store.fetchDetail(note.id))
    return true
  } catch (error: unknown) {
    showFailure(error)
    return false
  } finally {
    saving.value = false
  }
}

/** 侧栏内联标题确认即保存：完成标题创建后笔记立即落库，不要求先填正文。 */
function handleDraftTitleCommitted(title: string): void {
  draftTitle.value = title
  void createNoteFromDraft(title)
}

async function saveNote(): Promise<void> {
  if (saving.value || !hasDraft.value || (!isCreating.value && !dirty.value)) {
    return
  }
  if (isCreating.value) {
    await createNoteFromDraft(draftTitle.value)
    return
  }
  const title = draftTitle.value.trim()
  if (title === '') {
    titleEditToken.value += 1
    return
  }
  const id = store.activeNoteId
  const version = baseVersion.value
  if (id === null || version === null) {
    return
  }
  saving.value = true
  const input: NotePatch = {
    title,
    content_md: draftContent.value,
    folder_id: draftFolderId.value,
    expected_version: version,
  }
  try {
    const detail = await store.update(id, input)
    if (detail === undefined) {
      return
    }
    applyDetail(detail)
    autosave.markSaved()
    await clearNoteDraft(id)
    snackbar.success(t('notes.feedback.updated'))
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    saving.value = false
  }
}

/** 删除确认与插件面板都支持任意目标笔记，不要求它是当前激活笔记。 */
async function deleteNote(): Promise<void> {
  const target = noteDeleteTarget.value
  if (target === null || deleting.value) {
    return
  }
  const wasActive = !isCreating.value && store.activeNoteId === target.id
  deleting.value = true
  try {
    if (await store.remove(target.id)) {
      noteDeleteTarget.value = null
      await clearNoteDraft(target.id)
      // 只有删掉当前打开的笔记才清空草稿；删其他笔记时正文区保持原样。
      if (wasActive) {
        hasDraft.value = false
        isCreating.value = false
        baseVersion.value = null
        autosave.reset()
      }
      snackbar.success(t('notes.feedback.removed'))
    }
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    deleting.value = false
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
      baseVersion.value = null
      autosave.reset()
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
    void openFromQuery()
  },
)
watch(
  () => route.query['anchor'],
  () => {
    if (route.query['note'] !== undefined) {
      scrollToRouteTarget()
    }
  },
)
watch(
  () => route.query['block'],
  () => {
    if (route.query['note'] !== undefined && routeBlock() !== '') {
      viewMode.value = 'preview'
      scrollToRouteTarget()
    }
  },
)
watch([draftContent, draftTitle, draftFolderId], () => {
  autosave.markChanged()
  persistLocalDraft()
})
watch(viewMode, (mode) => {
  void autosave.flush()
  if (mode === 'edit' && tocOpen.value) {
    tocOpen.value = false
    activeTocKey.value = null
    void nextTick(() => {
      editorRef.value?.focus()
    })
  }
})
watch(hasDraft, (draft) => {
  if (!draft) {
    tocOpen.value = false
    activeTocKey.value = null
  }
})
watch(
  () => autosave.status.value,
  (state) => {
    if (state === 'conflict') {
      conflictError.value = ''
      conflictDialogOpen.value = true
    }
  },
)

function handleEditorFocusOut(): void {
  void autosave.flush()
}

onMounted(() => {
  window.addEventListener('keydown', handleRenameShortcut)
  window.addEventListener('beforeunload', handleBeforeUnload)
  window.addEventListener('pagehide', persistUnloadDraft)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  // 非 useShortcut 绑定的键（编辑器保存、页面 F2、原生 Enter/Space）显式登记到页面分组。
  uiStore.registerShortcuts(NOTES_PAGE_EXTRA_SHORTCUTS, 'page')
  // 列表就绪后再定位深链，保证 store.byId 能命中刚加载的笔记。
  void loadInitial().then(async () => {
    await openFromQuery()
    if (!hasDraft.value) {
      await checkDraftRecovery(null, null)
    }
  })
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleRenameShortcut)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  window.removeEventListener('pagehide', persistUnloadDraft)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  uiStore.unregisterShortcuts(NOTES_PAGE_EXTRA_SHORTCUTS, 'page')
})
</script>

<template>
  <section class="notes-view">
    <div class="notes-workspace">
      <notes-browser
        v-if="!smAndDown"
        ref="browserRef"
        :creating="isCreating"
        :dirty="dirty"
        :draft-folder-id="draftFolderId"
        :draft-title="draftTitle"
        :saving="saving"
        :title-edit-token="titleEditToken"
        @backlinks-note="openBacklinks($event.id)"
        @create-note="startCreate"
        @delete-folder="folderDeleteTarget = $event"
        @delete-note="noteDeleteTarget = $event"
        @draft-title-committed="handleDraftTitleCommitted"
        @graph-note="openGraphForNote"
        @note-moved="handleNoteMoved"
        @note-renamed="handleNoteRenamed"
        @open-shared="openSharedPage"
        @open-styles="openStyleDesign"
        @select-note="selectNote"
        @style-folder="styleTarget = { type: 'folder', id: $event.id }"
        @style-note="styleTarget = { type: 'note', id: $event.id }"
        @update:draft-title="draftTitle = $event"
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
            <v-btn
              v-if="backlinkCount > 0"
              :aria-label="t('notes.editor.backlinks', { count: backlinkCount })"
              color="primary"
              data-test="note-backlinks"
              prepend-icon="mdi-link-variant"
              size="small"
              :title="t('notes.editor.backlinks', { count: backlinkCount })"
              variant="text"
              @click="openBacklinks(store.activeNoteId)"
            >
              {{ t('notes.editor.backlinks', { count: backlinkCount }) }}
            </v-btn>
            <v-btn
              v-if="!isCreating && store.activeNoteId !== null"
              :aria-label="t('notes.graph.open')"
              data-test="note-graph-open"
              icon="mdi-graph-outline"
              size="small"
              :title="t('notes.graph.open')"
              variant="text"
              @click="openGraph"
            />
            <v-spacer />
            <note-share-toggle
              v-if="!isCreating && store.activeNoteId !== null && store.activeDetail !== null"
              :disabled="saving || deleting"
              :inherited-folder-name="activeNoteInheritedFolderName"
              :inherited-public="activeNoteInheritedPublic"
              :is-public="activeNoteIsPublic"
              :note-id="store.activeNoteId"
              :note-title="draftTitle"
            />
            <span
              class="notes-editor-save-status"
              :class="[
                `notes-editor-save-status-${saveStatus}`,
                { 'notes-editor-save-status-just-saved': justSaved },
              ]"
              :data-just-saved="justSaved ? 'true' : undefined"
            >
              <v-btn
                v-if="saveStatus === 'conflict'"
                :aria-label="t('notes.editor.status.reopenConflict')"
                color="error"
                data-test="note-save-conflict-open"
                icon="mdi-alert-circle-outline"
                size="small"
                variant="text"
                @click="openConflictDialog"
              />
              <span
                aria-atomic="true"
                aria-live="polite"
                class="notes-editor-save-status-live"
                :data-state="saveStatus"
                data-test="note-save-status"
                role="status"
              >
                <span
                  v-if="saveStatus !== 'conflict'"
                  aria-hidden="true"
                  class="notes-editor-save-status-icon"
                >
                  <v-icon
                    v-if="saveStatus === 'saved' && justSaved"
                    icon="mdi-check-circle-outline"
                    size="14"
                  />
                  <v-icon
                    v-else-if="saveStatus === 'saving'"
                    class="notes-editor-save-status-spin"
                    icon="mdi-progress-clock"
                    size="14"
                  />
                  <v-icon
                    v-else-if="saveStatus === 'offline'"
                    icon="mdi-cloud-off-outline"
                    size="14"
                  />
                  <span v-else class="notes-editor-save-dot" />
                </span>
                <span class="notes-editor-save-status-label">{{ saveStatusLabel }}</span>
              </span>
            </span>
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
              :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.saveNote)"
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
                {{ formatShortcut(SHORTCUTS.saveNote) }}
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
          <v-btn-group class="notes-editor-tool-group" rounded="lg" variant="text">
            <v-btn
              :aria-label="t(insertNoteLinkTool.label)"
              :data-test="insertNoteLinkTool.testId"
              :disabled="!editorReady"
              :icon="insertNoteLinkTool.icon"
              size="small"
              :title="t(insertNoteLinkTool.label)"
              variant="text"
              @click="openInsertNoteLink"
            />
          </v-btn-group>
          <v-spacer />
          <span
            class="notes-editor-toc-toggle-wrap"
            :title="tocDisabled ? t('notes.editor.toc.disabledHint') : undefined"
          >
            <v-btn
              aria-controls="notes-toc-panel"
              :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.tocToggle)"
              :aria-label="t('notes.editor.toc.toggle')"
              :aria-pressed="tocOpen"
              :color="tocOpen ? 'primary' : undefined"
              data-test="note-toc-toggle"
              :disabled="tocDisabled"
              icon="mdi-table-of-contents"
              size="small"
              :title="t('notes.editor.toc.toggle')"
              :variant="tocOpen ? 'tonal' : 'text'"
              @click="toggleToc"
            />
          </span>
        </div>
        <div v-if="!hasDraft && recoveryDraft !== null" class="notes-document-recovery">
          <note-draft-recovery-banner
            :saved-at="recoveryDraft.updatedAt"
            :stale="recoveryConflictVersion !== null"
            @discard="dismissRecoveryDraft"
            @restore="restoreRecoveryDraft"
          />
        </div>
        <template v-if="hasDraft">
          <div class="notes-editor-main">
            <div class="notes-editor-stage">
              <div class="notes-editor-scroll">
                <div v-if="recoveryDraft !== null" class="notes-document-recovery">
                  <note-draft-recovery-banner
                    :saved-at="recoveryDraft.updatedAt"
                    :stale="recoveryConflictVersion !== null"
                    @discard="dismissRecoveryDraft"
                    @restore="restoreRecoveryDraft"
                  />
                </div>
                <app-inline-error
                  v-if="store.detailRequest.error !== null"
                  class="notes-document-error"
                  density="compact"
                  :message="store.detailRequest.error.message"
                  @retry="retryDetail"
                />
                <article class="notes-document" :class="`notes-document-${viewMode}`">
                  <div
                    class="notes-editor-body"
                    :class="{
                      'notes-editor-body-split': viewMode === 'split',
                      'notes-editor-body-split-mobile': viewMode === 'split' && smAndDown,
                    }"
                    @focusout="handleEditorFocusOut"
                  >
                    <note-source-editor
                      v-if="viewMode !== 'preview'"
                      :key="editorKey"
                      ref="editorRef"
                      v-model:content="draftContent"
                      class="notes-editor-pane"
                      :disabled="saving || deleting"
                      :meta="editorMeta"
                      :note-contents="noteContents"
                      :note-titles="noteTitles"
                      @save="saveNote"
                    />
                    <note-preview
                      v-if="viewMode !== 'edit'"
                      class="notes-preview-pane"
                      :content="draftContent"
                      :current-username="auth.me?.username ?? ''"
                      :load-shared-content="store.loadSharedContent"
                      :note-index="store.titleIndex"
                      :own-notes="store.ordered"
                      :own-path-index="store.ownPathIndex"
                      :plugin-keys="enabledPluginKeys"
                      :resolved-style-css-list="resolvedStyleCssList"
                      :self-index="store.titleIndex"
                      :shared-block-count="store.cachedSharedBlockCount"
                      :shared-index="store.sharedIndex"
                      :shared-path-index="store.sharedPathIndex"
                      :source-key="activeSourceKey"
                      @ambiguous-title="showAmbiguousCandidates"
                      @open-note="openNote"
                      @open-shared-note="openSharedNote"
                      @open-shared-search="openSharedSearch"
                    />
                  </div>
                </article>
              </div>
              <note-editor-toc
                v-if="!smAndDown && tocOpen"
                ref="tocRef"
                :active-key="activeTocKey"
                :headings="tocHeadings"
                @close="closeToc"
                @select="navigateToTocHeading"
              />
            </div>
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
            <v-btn color="primary" @click="startCreate()">{{ t('notes.page.new') }}</v-btn>
            <v-btn
              v-if="!smAndDown"
              class="ml-2"
              data-test="note-graph-empty"
              prepend-icon="mdi-graph-outline"
              variant="text"
              @click="openGraph"
            >
              {{ t('notes.graph.title') }}
            </v-btn>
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
          ref="browserRef"
          class="notes-browser-mobile"
          :creating="isCreating"
          :dirty="dirty"
          :draft-folder-id="draftFolderId"
          :draft-title="draftTitle"
          :saving="saving"
          :title-edit-token="titleEditToken"
          @backlinks-note="openBacklinks($event.id)"
          @create-note="startCreate"
          @delete-folder="folderDeleteTarget = $event"
          @delete-note="noteDeleteTarget = $event"
          @draft-title-committed="handleDraftTitleCommitted"
          @graph-note="openGraphForNote"
          @note-moved="handleNoteMoved"
          @note-renamed="handleNoteRenamed"
          @open-shared="openSharedPage"
          @open-styles="openStyleDesign"
          @select-note="selectNote"
          @style-folder="styleTarget = { type: 'folder', id: $event.id }"
          @style-note="styleTarget = { type: 'note', id: $event.id }"
          @update:draft-title="draftTitle = $event"
        />
      </v-card>
    </v-dialog>

    <v-dialog
      v-if="smAndDown"
      fullscreen
      :model-value="tocOpen"
      @update:model-value="handleTocDialogUpdate"
    >
      <v-card class="notes-editor-toc-dialog-card" rounded="0">
        <note-editor-toc
          v-if="tocOpen"
          ref="tocRef"
          :active-key="activeTocKey"
          dialog
          :headings="tocHeadings"
          @close="closeToc"
          @select="navigateToTocHeading"
        />
      </v-card>
    </v-dialog>

    <insert-note-link-dialog
      :initial-alias="insertInitialAlias"
      :model-value="insertDialogOpen"
      @insert="insertNoteLink"
      @update:model-value="updateInsertDialogOpen"
    />

    <style-picker-dialog
      :current-style-ids="stylePickerScope?.styleIds ?? []"
      :model-value="stylePickerScope !== null"
      :parent-folder-id="stylePickerScope?.parentFolderId ?? null"
      :scope-name="stylePickerScope?.name ?? ''"
      :scope-type="stylePickerScope?.type ?? 'note'"
      :target-id="stylePickerScope?.id ?? null"
      @applied="handleStyleApplied"
      @manage="handleStyleManage"
      @update:model-value="handleStylePickerUpdate"
    />

    <v-dialog
      :fullscreen="smAndDown"
      max-width="480"
      :model-value="backlinksOpen"
      @update:model-value="backlinksOpen = false"
    >
      <v-card :rounded="smAndDown ? '0' : 'lg'">
        <v-card-title>{{ t('notes.editor.backlinksTitle') }}</v-card-title>
        <v-card-text>
          <v-list density="compact">
            <v-list-item
              v-for="target in backlinks"
              :key="target.id"
              :data-test="`backlink-select-${String(target.id)}`"
              :title="target.title"
              @click="openBacklinkTarget(target.id)"
            />
          </v-list>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn data-test="backlinks-close" variant="text" @click="backlinksOpen = false">
            {{ t('notes.editor.backlinksClose') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog
      :fullscreen="smAndDown"
      max-width="480"
      :model-value="ambiguousOpen"
      @update:model-value="ambiguousCandidates = []"
    >
      <v-card :rounded="smAndDown ? '0' : 'lg'">
        <v-card-title>{{
          t('notes.editor.ambiguousTitle', { title: ambiguousTitle })
        }}</v-card-title>
        <v-card-text>
          <p class="notes-editor-ambiguous-hint">{{ t('notes.editor.ambiguousHint') }}</p>
          <v-list density="compact">
            <v-list-item
              v-for="id in ambiguousCandidates"
              :key="id"
              :data-test="`ambiguous-select-${String(id)}`"
              :title="store.byId(id)?.title ?? String(id)"
              @click="pickAmbiguousCandidate(id)"
            />
          </v-list>
        </v-card-text>
      </v-card>
    </v-dialog>

    <app-confirm-dialog
      :cancel-text="t('notes.editor.deleteCancel')"
      confirm-data-test="note-delete-confirm"
      :confirm-text="t('notes.editor.deleteConfirm')"
      :loading="deleting"
      :message="
        noteDeleteTarget === null
          ? ''
          : t('notes.editor.deleteMessage', { title: noteDeleteTarget.title })
      "
      :model-value="noteDeleteTarget !== null"
      :title="t('notes.editor.deleteTitle')"
      @cancel="noteDeleteTarget = null"
      @confirm="deleteNote"
      @update:model-value="noteDeleteTarget = null"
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

    <note-conflict-dialog
      v-model="conflictDialogOpen"
      :busy="conflictBusy"
      :error-message="conflictError"
      :pending-action="conflictAction"
      @keep-mine="resolveConflictKeepMine"
      @load-server="resolveConflictLoadServer"
    />
    <note-leave-dialog
      :busy="leaveBusy"
      :error-message="leaveError"
      :model-value="leaveDialogOpen"
      @cancel="cancelLeave"
      @discard="discardLeave"
      @save="saveAndLeave"
    />
  </section>
</template>

<style scoped>
.notes-workspace {
  display: grid;
  grid-template-columns: clamp(320px, 22vw, 400px) minmax(0, 1fr);
  height: calc(100dvh - 96px);
  min-height: 580px;

  /* clip 而非 hidden：保持裁剪同时不作为滚动容器，避免 scrollIntoView 拉动整个工作区。 */
  overflow: clip;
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
  position: relative;
  display: flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-1);
  align-items: center;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}

.notes-editor-save-status-live {
  display: inline-flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
}

.notes-editor-save-status-icon {
  display: inline-flex;
  flex-shrink: 0;
  justify-content: center;
  width: 14px;
}

.notes-editor-save-status-saved {
  color: rgb(var(--v-theme-success));
}

.notes-editor-save-status-saving {
  color: rgb(var(--v-theme-on-surface-variant));
}

.notes-editor-save-status-saving .notes-editor-save-status-icon {
  color: rgb(var(--v-theme-info));
  animation: notes-editor-save-spin 1.2s linear infinite;
}

.notes-editor-save-status-unsaved,
.notes-editor-save-status-offline {
  color: rgb(var(--v-theme-warning));
}

.notes-editor-save-status-conflict {
  color: rgb(var(--v-theme-error));
}

.notes-editor-save-dot {
  width: 6px;
  height: 6px;
  background: currentcolor;
  border-radius: var(--v-style-radius-circle);
}

@keyframes notes-editor-save-spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .notes-editor-save-status-saving .notes-editor-save-status-icon {
    animation: none;
  }
}

.notes-editor-view-toggle {
  flex-shrink: 0;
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

.notes-editor-backlinks {
  flex-shrink: 0;
}

.notes-editor-ambiguous-hint {
  margin-block: 0 var(--v-style-spacing-2);
  color: rgb(var(--v-theme-on-surface-variant));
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

.notes-editor-toc-toggle-wrap {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
}

.notes-editor-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.notes-editor-stage {
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.notes-editor-scroll {
  /* 预览正文与其横幅共用同一动态上限，确保左右边缘对齐。 */
  --notes-preview-width: clamp(1024px, 56vw, 1280px);

  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
}

.notes-document-error {
  width: calc(100% - 48px);
  max-width: 780px;
  margin: var(--v-style-spacing-4) auto 0;
}

.notes-document-recovery {
  width: calc(100% - 48px);
  max-width: 900px;
  margin: var(--v-style-spacing-4) auto 0;
}

.notes-document-recovery + .notes-document-error {
  margin-block-start: var(--v-style-spacing-3);
}

.notes-editor-scroll:has(.notes-editor-body-split) .notes-document-recovery {
  max-width: none;
}

/* 横幅与正文左右边缘对齐：跟随当前视图模式的文档宽度。 */
.notes-editor-scroll:has(.notes-document-edit) .notes-document-recovery,
.notes-editor-scroll:has(.notes-document-split) .notes-document-recovery,
.notes-editor-scroll:has(.notes-document-edit) .notes-document-error,
.notes-editor-scroll:has(.notes-document-split) .notes-document-error {
  max-width: none;
}

.notes-editor-scroll:has(.notes-document-preview) .notes-document-recovery,
.notes-editor-scroll:has(.notes-document-preview) .notes-document-error {
  max-width: var(--notes-preview-width);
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

/* 视图模式宽度：编辑/分栏铺满面板，预览限制可读行宽并居中。 */
.notes-document-edit,
.notes-document-split {
  max-width: none;
}

.notes-document-preview {
  max-width: var(--notes-preview-width);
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

.notes-editor-toc-dialog-card {
  display: flex;
  flex-direction: column;
  height: 100%;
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
    overflow: clip;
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

  .notes-document-error,
  .notes-document-recovery {
    width: calc(100% - 32px);
  }
}

@media (width < 600px) {
  .notes-editor-save-status-saved .notes-editor-save-status-label,
  .notes-editor-save-status-saving .notes-editor-save-status-label {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    white-space: nowrap;
    border: 0;
    clip-path: inset(50%);
  }
}
</style>
