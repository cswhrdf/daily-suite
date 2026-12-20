<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import { listShared, type SharedNote } from '@/api/notes'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import {
  formatNoteLink,
  isValidLinkBlockId,
  isValidLinkFolderPath,
  isValidNoteLinkTitle,
  normalizeLinkBlockId,
  normalizeLinkFolderPath,
} from '@/components/notes/noteLinkSyntax'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import { extractBlockEntries, type BlockEntry } from '@/utils/noteBlocks'
import {
  extractMarkdownHeadings,
  extractMarkdownSection,
  folderPathOf,
  parseSectionAnchor,
} from '@/utils/noteResolution'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    initialAlias?: string
  }>(),
  { initialAlias: '' },
)

const emit = defineEmits<{
  'update:modelValue': [open: boolean]
  insert: [linkText: string]
}>()

const OWN_LIMIT = 20
const SHARED_DEBOUNCE_MS = 300
const SUGGESTION_LIMIT = 8
const DEFAULT_SUGGESTION_MENU_WIDTH = 240

interface InsertLinkCandidate {
  key: string
  kind: 'own' | 'shared'
  id: number
  title: string
  subtitle: string
  username: string | null
  duplicateCount: number
}

interface AnchorSuggestion {
  key: string
  text: string
  level: number
  ordinal: number
  total: number
}

interface BlockSuggestion {
  id: string
  text: string
  count: number
}

const { t } = useI18n()
const { smAndDown } = useDisplay()
const auth = useAuthStore()
const store = useNotesStore()
const searchInput = ref<{ focus: () => void } | null>(null)
const query = ref('')
const selected = ref<InsertLinkCandidate | null>(null)
const alias = ref('')
const anchor = ref('')
const embed = ref(false)
const folderPath = ref('')
const blockId = ref('')
const sharedNotes = ref<SharedNote[]>([])
const sharedLoading = ref(false)
const sharedError = ref<ApiError | null>(null)
const sharedHasMore = ref(false)
const activeIndex = ref(-1)
const aliasTouched = ref(false)
const pathTouched = ref(false)
const pathAutoLoading = ref(false)
const pathAutoFailed = ref(false)
const selectedContent = ref('')
const contentLoading = ref(false)
const contentError = ref(false)
const anchorMenuOpen = ref(false)
const blockMenuOpen = ref(false)
const anchorActiveIndex = ref(-1)
const blockActiveIndex = ref(-1)
const anchorMenuWidth = ref(DEFAULT_SUGGESTION_MENU_WIDTH)
const blockMenuWidth = ref(DEFAULT_SUGGESTION_MENU_WIDTH)
const anchorFieldRef = ref<HTMLElement | null>(null)
const blockFieldRef = ref<HTMLElement | null>(null)
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let requestSequence = 0
let sharedAbortController: AbortController | null = null
let pathRequestToken = 0
let contentToken = 0
let autoFillingAlias = false
let autoFillingPath = false

const keyword = computed(() => query.value.trim())
const canSearchShared = computed(() => Array.from(keyword.value).length >= 2)
const normalizedPath = computed(() => normalizeLinkFolderPath(folderPath.value))
const pathInvalid = computed(
  () => normalizedPath.value !== '' && !isValidLinkFolderPath(normalizedPath.value),
)
const normalizedBlock = computed(() => normalizeLinkBlockId(blockId.value))
const blockInvalid = computed(
  () => normalizedBlock.value !== '' && !isValidLinkBlockId(normalizedBlock.value),
)
const hasValidationError = computed(() => pathInvalid.value || blockInvalid.value)

const headingSuggestions = computed<AnchorSuggestion[]>(() => {
  const headings = extractMarkdownHeadings(selectedContent.value)
  const occurrences = new Map<string, number>()
  return headings.map((heading) => {
    const ordinal = (occurrences.get(heading.text) ?? 0) + 1
    occurrences.set(heading.text, ordinal)
    return {
      key: `${heading.text}#${String(ordinal)}`,
      text: heading.text,
      level: heading.level,
      ordinal,
      total: headings.filter((item) => item.text === heading.text).length,
    }
  })
})

const anchorTarget = computed(() => anchor.value.trim().replace(/^#+/, '').trim())

interface BlockScope {
  scoped: boolean
  sectionMissing: boolean
  entries: BlockEntry[]
}

const blockScope = computed<BlockScope>(() => {
  const target = anchorTarget.value
  if (target === '') {
    return {
      scoped: false,
      sectionMissing: false,
      entries: extractBlockEntries(selectedContent.value),
    }
  }
  const section = extractMarkdownSection(selectedContent.value, target)
  if (section === null) {
    return { scoped: true, sectionMissing: true, entries: [] }
  }
  return { scoped: true, sectionMissing: false, entries: extractBlockEntries(section) }
})

const blockSuggestions = computed<BlockSuggestion[]>(() => {
  const unique = new Map<string, BlockSuggestion>()
  for (const entry of blockScope.value.entries) {
    const existing = unique.get(entry.id)
    unique.set(
      entry.id,
      existing === undefined
        ? { id: entry.id, text: entry.text, count: 1 }
        : { ...existing, count: existing.count + 1 },
    )
  }
  return [...unique.values()]
})

const anchorQuery = computed(() => {
  const parsed = parseSectionAnchor(anchorTarget.value)
  return (parsed === null ? anchorTarget.value : parsed.text).toLocaleLowerCase()
})
const blockQuery = computed(() => blockId.value.trim().replace(/^\^+/, '').toLocaleLowerCase())

const filteredAnchorSuggestions = computed<AnchorSuggestion[]>(() => {
  const query = anchorQuery.value
  return headingSuggestions.value
    .filter((option) => query === '' || option.text.toLocaleLowerCase().includes(query))
    .slice(0, SUGGESTION_LIMIT)
})

const filteredBlockSuggestions = computed<BlockSuggestion[]>(() => {
  const query = blockQuery.value
  return blockSuggestions.value
    .filter(
      (option) =>
        query === '' ||
        option.id.toLocaleLowerCase().includes(query) ||
        option.text.toLocaleLowerCase().includes(query),
    )
    .slice(0, SUGGESTION_LIMIT)
})

const anchorMenuStatus = computed(() => {
  if (contentLoading.value) {
    return t('notes.editor.insertLink.suggestLoading')
  }
  if (contentError.value) {
    return t('notes.editor.insertLink.suggestLoadError')
  }
  if (headingSuggestions.value.length === 0) {
    return t('notes.editor.insertLink.anchorEmpty')
  }
  if (filteredAnchorSuggestions.value.length === 0) {
    return t('notes.editor.insertLink.suggestNoMatch')
  }
  return ''
})

const blockScopeMessage = computed(() => {
  if (blockScope.value.scoped && blockScope.value.sectionMissing) {
    return t('notes.editor.insertLink.blockSectionMissing', { anchor: anchorTarget.value })
  }
  if (blockSuggestions.value.length === 0) {
    return blockScope.value.scoped
      ? t('notes.editor.insertLink.blockSectionEmpty')
      : t('notes.editor.insertLink.blockEmpty')
  }
  return ''
})

const blockMenuStatus = computed(() => {
  if (contentLoading.value) {
    return t('notes.editor.insertLink.suggestLoading')
  }
  if (contentError.value) {
    return t('notes.editor.insertLink.suggestLoadError')
  }
  if (blockScopeMessage.value !== '') {
    return blockScopeMessage.value
  }
  if (filteredBlockSuggestions.value.length === 0) {
    return t('notes.editor.insertLink.suggestNoMatch')
  }
  return ''
})

const pathAssistText = computed(() => {
  if (selected.value === null || pathInvalid.value || pathAutoLoading.value) {
    return ''
  }
  return pathAutoFailed.value ? t('notes.editor.insertLink.pathLoadFailed') : ''
})

const anchorAssistText = computed(() => {
  if (selected.value === null || contentLoading.value) {
    return ''
  }
  if (contentError.value) {
    return t('notes.editor.insertLink.suggestLoadError')
  }
  return headingSuggestions.value.length === 0 ? t('notes.editor.insertLink.anchorEmpty') : ''
})

const blockAssistText = computed(() => {
  if (selected.value === null || contentLoading.value || blockInvalid.value) {
    return ''
  }
  if (contentError.value) {
    return t('notes.editor.insertLink.suggestLoadError')
  }
  return blockScopeMessage.value
})

const anchorActiveDescendant = computed(() =>
  anchorMenuOpen.value && anchorActiveIndex.value >= 0
    ? `insert-link-anchor-option-${String(anchorActiveIndex.value)}`
    : undefined,
)

const blockActiveDescendant = computed(() =>
  blockMenuOpen.value && blockActiveIndex.value >= 0
    ? `insert-link-block-option-${String(blockActiveIndex.value)}`
    : undefined,
)

const matchedOwnNotes = computed(() => {
  const term = keyword.value.toLocaleLowerCase()
  return store.ordered
    .filter((note) => isValidNoteLinkTitle(note.title))
    .filter((note) => term === '' || note.title.toLocaleLowerCase().includes(term))
})

function ownDuplicateCount(title: string): number {
  return store.ordered.filter((note) => note.title.trim() === title).length
}

const ownCandidates = computed<InsertLinkCandidate[]>(() =>
  matchedOwnNotes.value.slice(0, OWN_LIMIT).map((note) => ({
    key: `own-${String(note.id)}`,
    kind: 'own',
    id: note.id,
    title: note.title.trim(),
    subtitle: note.content_text.slice(0, 80),
    username: null,
    duplicateCount: ownDuplicateCount(note.title.trim()),
  })),
)

const ownOverflow = computed(() => matchedOwnNotes.value.length > OWN_LIMIT)
function isOwnSharedCandidate(note: SharedNote): boolean {
  if (store.byId(note.id) !== undefined) {
    return true
  }
  return auth.me !== null && note.author.username === auth.me.username
}

const sharedCandidates = computed<InsertLinkCandidate[]>(() =>
  sharedNotes.value
    .filter((note) => isValidNoteLinkTitle(note.title) && !isOwnSharedCandidate(note))
    .map((note) => ({
      key: `shared-${String(note.id)}`,
      kind: 'shared',
      id: note.id,
      title: note.title.trim(),
      subtitle: `@${note.author.username} · ${note.content_text.slice(0, 80)}`,
      username: note.author.username,
      duplicateCount: 0,
    })),
)

const allCandidates = computed<InsertLinkCandidate[]>(() => [
  ...ownCandidates.value,
  ...sharedCandidates.value,
])

const cursorKey = computed(() => allCandidates.value[activeIndex.value]?.key ?? '')

const selectedHidden = computed(
  () =>
    selected.value !== null &&
    !allCandidates.value.some((candidate) => candidate.key === selected.value?.key),
)

const showEmptyState = computed(
  () =>
    canSearchShared.value &&
    !sharedLoading.value &&
    sharedError.value === null &&
    ownCandidates.value.length === 0 &&
    sharedCandidates.value.length === 0,
)

function formatSelectedLink(candidate: InsertLinkCandidate): string {
  return formatNoteLink({
    username: candidate.username,
    title: candidate.title,
    alias: alias.value,
    anchor: anchor.value,
    embed: embed.value && !isCurrentNote(candidate),
    folderPath: pathInvalid.value ? '' : normalizedPath.value,
    blockId: blockInvalid.value ? '' : normalizedBlock.value,
  })
}

function focusSearchInput(): void {
  void nextTick(() => {
    searchInput.value?.focus()
  })
}

function setAliasValue(value: string, auto: boolean): void {
  autoFillingAlias = auto
  alias.value = value
  autoFillingAlias = false
}

function setAutoFolderPath(value: string): void {
  autoFillingPath = true
  folderPath.value = value
  autoFillingPath = false
}

function closeSuggestionMenus(): void {
  anchorMenuOpen.value = false
  blockMenuOpen.value = false
  anchorActiveIndex.value = -1
  blockActiveIndex.value = -1
}

function initialAnchorActiveIndex(options: readonly AnchorSuggestion[]): number {
  if (options.length === 0) {
    return -1
  }
  const parsed = parseSectionAnchor(anchorTarget.value)
  if (parsed !== null && parsed.ordinal !== null) {
    const key = `${parsed.text}#${String(parsed.ordinal)}`
    const index = options.findIndex((option) => option.key === key)
    if (index !== -1) {
      return index
    }
  }
  return 0
}

function openSuggestionMenu(kind: 'anchor' | 'block'): void {
  if (selected.value === null) {
    return
  }
  if (kind === 'anchor') {
    anchorMenuOpen.value = true
    const anchorWidth = anchorFieldRef.value?.clientWidth ?? 0
    anchorMenuWidth.value = anchorWidth > 0 ? anchorWidth : DEFAULT_SUGGESTION_MENU_WIDTH
    anchorActiveIndex.value = initialAnchorActiveIndex(filteredAnchorSuggestions.value)
    return
  }
  blockMenuOpen.value = true
  const blockWidth = blockFieldRef.value?.clientWidth ?? 0
  blockMenuWidth.value = blockWidth > 0 ? blockWidth : DEFAULT_SUGGESTION_MENU_WIDTH
  blockActiveIndex.value = filteredBlockSuggestions.value.length > 0 ? 0 : -1
}

function closeAnchorMenu(): void {
  anchorMenuOpen.value = false
  anchorActiveIndex.value = -1
}

function closeBlockMenu(): void {
  blockMenuOpen.value = false
  blockActiveIndex.value = -1
}

function moveAnchorCursor(delta: number): void {
  if (!anchorMenuOpen.value) {
    openSuggestionMenu('anchor')
  }
  const count = filteredAnchorSuggestions.value.length
  if (count === 0) {
    anchorActiveIndex.value = -1
    return
  }
  if (anchorActiveIndex.value < 0) {
    anchorActiveIndex.value = delta > 0 ? 0 : count - 1
    return
  }
  anchorActiveIndex.value = (anchorActiveIndex.value + delta + count) % count
}

function moveBlockCursor(delta: number): void {
  if (!blockMenuOpen.value) {
    openSuggestionMenu('block')
  }
  const count = filteredBlockSuggestions.value.length
  if (count === 0) {
    blockActiveIndex.value = -1
    return
  }
  if (blockActiveIndex.value < 0) {
    blockActiveIndex.value = delta > 0 ? 0 : count - 1
    return
  }
  blockActiveIndex.value = (blockActiveIndex.value + delta + count) % count
}

function chooseAnchorSuggestion(option: AnchorSuggestion): void {
  anchor.value = option.ordinal === 1 ? option.text : `${option.text}#${String(option.ordinal)}`
  closeAnchorMenu()
}

function chooseBlockSuggestion(option: BlockSuggestion): void {
  blockId.value = option.id
  closeBlockMenu()
}

function hasInsertModifier(event: KeyboardEvent): boolean {
  return event.ctrlKey || event.metaKey
}

function hasAnyModifier(event: KeyboardEvent): boolean {
  return event.ctrlKey || event.metaKey || event.altKey
}

function selectHighlightedOption<T>(
  event: KeyboardEvent,
  menuOpen: boolean,
  activeIndex: number,
  option: T | undefined,
  choose: (value: T) => void,
): boolean {
  if (menuOpen && activeIndex >= 0 && option !== undefined) {
    event.preventDefault()
    choose(option)
    return true
  }
  return false
}

function onAnchorEnter(event: KeyboardEvent): void {
  if (hasInsertModifier(event)) {
    return
  }
  const option = filteredAnchorSuggestions.value[anchorActiveIndex.value]
  if (
    selectHighlightedOption(
      event,
      anchorMenuOpen.value,
      anchorActiveIndex.value,
      option,
      chooseAnchorSuggestion,
    )
  ) {
    return
  }
  event.preventDefault()
  insertSelected()
}

function onBlockEnter(event: KeyboardEvent): void {
  if (hasInsertModifier(event)) {
    return
  }
  const option = filteredBlockSuggestions.value[blockActiveIndex.value]
  if (
    selectHighlightedOption(
      event,
      blockMenuOpen.value,
      blockActiveIndex.value,
      option,
      chooseBlockSuggestion,
    )
  ) {
    return
  }
  event.preventDefault()
  insertSelected()
}

function onAnchorSpace(event: KeyboardEvent): void {
  if (hasAnyModifier(event)) {
    return
  }
  const option = filteredAnchorSuggestions.value[anchorActiveIndex.value]
  selectHighlightedOption(
    event,
    anchorMenuOpen.value,
    anchorActiveIndex.value,
    option,
    chooseAnchorSuggestion,
  )
}

function onBlockSpace(event: KeyboardEvent): void {
  if (hasAnyModifier(event)) {
    return
  }
  const option = filteredBlockSuggestions.value[blockActiveIndex.value]
  selectHighlightedOption(
    event,
    blockMenuOpen.value,
    blockActiveIndex.value,
    option,
    chooseBlockSuggestion,
  )
}

function onAnchorEscape(event: KeyboardEvent): void {
  if (!anchorMenuOpen.value) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  closeAnchorMenu()
}

function onBlockEscape(event: KeyboardEvent): void {
  if (!blockMenuOpen.value) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  closeBlockMenu()
}

async function loadCandidateContent(candidate: InsertLinkCandidate, token: number): Promise<void> {
  if (candidate.kind === 'own') {
    selectedContent.value = store.byId(candidate.id)?.content_md ?? ''
    contentLoading.value = false
    contentError.value = false
    return
  }
  contentLoading.value = true
  contentError.value = false
  selectedContent.value = ''
  try {
    const detail = await store.loadSharedContent(candidate.id)
    if (token !== contentToken) {
      return
    }
    selectedContent.value = detail.content_md
  } catch {
    if (token !== contentToken) {
      return
    }
    contentError.value = true
  } finally {
    if (token === contentToken) {
      contentLoading.value = false
    }
  }
}

function startCandidateContent(candidate: InsertLinkCandidate): void {
  contentToken += 1
  void loadCandidateContent(candidate, contentToken)
}

function retrySelectedContent(): void {
  if (selected.value === null) {
    return
  }
  contentToken += 1
  void loadCandidateContent(selected.value, contentToken)
}

async function loadSharedAutoPath(candidate: InsertLinkCandidate): Promise<void> {
  const token = ++pathRequestToken
  pathAutoLoading.value = true
  pathAutoFailed.value = false
  await store.fetchSharedFolders()
  if (token !== pathRequestToken || selected.value?.key !== candidate.key) {
    return
  }
  pathAutoLoading.value = false
  if (store.sharedFoldersRequest.status === 'error') {
    if (!pathTouched.value) {
      pathAutoFailed.value = true
    }
    return
  }
  if (!pathTouched.value) {
    setAutoFolderPath(store.sharedFolderPaths.get(candidate.id) ?? '')
  }
}

function autoFillCandidate(candidate: InsertLinkCandidate): void {
  pathRequestToken += 1
  pathAutoLoading.value = false
  pathAutoFailed.value = false
  pathTouched.value = false
  setAutoFolderPath('')
  if (!aliasTouched.value) {
    setAliasValue(candidate.title, true)
  }
  if (candidate.kind === 'own') {
    const note = store.byId(candidate.id)
    setAutoFolderPath(folderPathOf(note?.folder_id ?? null, store.folders))
    return
  }
  const knownPath = store.sharedFolderPaths.get(candidate.id)
  if (knownPath !== undefined) {
    setAutoFolderPath(knownPath)
    return
  }
  if (store.sharedFoldersRequest.status !== 'success') {
    void loadSharedAutoPath(candidate)
  }
}

function cancelPending(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  if (sharedAbortController !== null) {
    sharedAbortController.abort()
    sharedAbortController = null
  }
  requestSequence += 1
}

async function loadShared(
  keywordValue: string,
  sequence: number,
  signal: AbortSignal,
): Promise<void> {
  try {
    const page = await listShared({ search: keywordValue, page: 1 }, { signal })
    if (signal.aborted || sequence !== requestSequence) {
      return
    }
    sharedNotes.value = page.results
    sharedHasMore.value = page.next !== null
    sharedError.value = null
  } catch (error: unknown) {
    if (signal.aborted || sequence !== requestSequence) {
      return
    }
    sharedError.value = error as ApiError
    sharedNotes.value = []
    sharedHasMore.value = false
  } finally {
    if (sharedAbortController?.signal === signal) {
      sharedAbortController = null
    }
    if (sequence === requestSequence) {
      sharedLoading.value = false
    }
  }
}

function startSharedRequest(keywordValue: string): void {
  const sequence = requestSequence
  const controller = new AbortController()
  sharedAbortController = controller
  void loadShared(keywordValue, sequence, controller.signal)
}

function scheduleSharedSearch(): void {
  cancelPending()
  sharedError.value = null
  const keywordValue = keyword.value
  if (Array.from(keywordValue).length < 2) {
    sharedNotes.value = []
    sharedLoading.value = false
    sharedHasMore.value = false
    return
  }
  sharedLoading.value = true
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    startSharedRequest(keywordValue)
  }, SHARED_DEBOUNCE_MS)
}

function retryShared(): void {
  cancelPending()
  sharedLoading.value = true
  startSharedRequest(keyword.value)
}

function resetState(): void {
  cancelPending()
  closeSuggestionMenus()
  pathRequestToken += 1
  contentToken += 1
  pathAutoLoading.value = false
  pathAutoFailed.value = false
  pathTouched.value = false
  contentLoading.value = false
  contentError.value = false
  selectedContent.value = ''
  query.value = ''
  selected.value = null
  setAliasValue('', true)
  aliasTouched.value = false
  anchor.value = ''
  embed.value = false
  setAutoFolderPath('')
  blockId.value = ''
  sharedNotes.value = []
  sharedLoading.value = false
  sharedError.value = null
  sharedHasMore.value = false
  activeIndex.value = -1
}

watch(
  alias,
  () => {
    if (!autoFillingAlias) {
      aliasTouched.value = true
    }
  },
  { flush: 'sync' },
)
watch(
  folderPath,
  () => {
    if (!autoFillingPath) {
      pathTouched.value = true
      pathAutoFailed.value = false
    }
  },
  { flush: 'sync' },
)
watch(
  filteredAnchorSuggestions,
  (options) => {
    anchorActiveIndex.value = initialAnchorActiveIndex(options)
  },
  { flush: 'sync' },
)
watch(
  filteredBlockSuggestions,
  (options) => {
    blockActiveIndex.value = options.length > 0 ? 0 : -1
  },
  { flush: 'sync' },
)
watch(query, scheduleSharedSearch)
watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      resetState()
      const initialAlias = props.initialAlias.trim()
      if (initialAlias !== '') {
        alias.value = initialAlias
        aliasTouched.value = true
      }
      scheduleSharedSearch()
      return
    }
    resetState()
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  cancelPending()
  pathRequestToken += 1
  contentToken += 1
})

function isSelected(candidate: InsertLinkCandidate): boolean {
  return selected.value?.key === candidate.key
}

function isCurrentNote(candidate: InsertLinkCandidate): boolean {
  return candidate.kind === 'own' && candidate.id === store.activeNoteId
}

const embedDisabled = computed(() => {
  const current = selected.value
  return current === null || isCurrentNote(current)
})

function selectCandidate(candidate: InsertLinkCandidate, focusSearch = true): void {
  const changed = selected.value?.key !== candidate.key
  selected.value = candidate
  if (changed) {
    closeSuggestionMenus()
    anchor.value = ''
    blockId.value = ''
    autoFillCandidate(candidate)
    startCandidateContent(candidate)
  }
  if (isCurrentNote(candidate)) {
    embed.value = false
  }
  if (focusSearch) {
    focusSearchInput()
  }
}

function clearSelection(): void {
  closeSuggestionMenus()
  pathRequestToken += 1
  contentToken += 1
  pathAutoLoading.value = false
  pathAutoFailed.value = false
  contentLoading.value = false
  contentError.value = false
  selectedContent.value = ''
  selected.value = null
  setAliasValue('', true)
  aliasTouched.value = false
  setAutoFolderPath('')
  pathTouched.value = false
  anchor.value = ''
  blockId.value = ''
  embed.value = false
}

function chooseAndInsert(candidate: InsertLinkCandidate): void {
  selectCandidate(candidate, false)
  insertSelected()
}

function moveCursor(delta: number): void {
  const count = allCandidates.value.length
  if (count === 0) {
    return
  }
  activeIndex.value = (activeIndex.value + delta + count) % count
}

function selectActive(): void {
  const candidate = allCandidates.value[activeIndex.value]
  if (candidate !== undefined) {
    selectCandidate(candidate)
  }
}

function insertSelected(): void {
  if (selected.value === null || hasValidationError.value) {
    return
  }
  emit('insert', formatSelectedLink(selected.value))
  emit('update:modelValue', false)
}

function clearSearch(): void {
  query.value = ''
  focusSearchInput()
}
</script>

<template>
  <v-dialog
    :fullscreen="smAndDown"
    max-width="640"
    :model-value="modelValue"
    :rounded="smAndDown ? '0' : 'lg'"
    scrollable
    @after-enter="focusSearchInput"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <v-card
      class="insert-link-dialog"
      data-test="insert-link-dialog"
      :rounded="smAndDown ? '0' : 'lg'"
      @keydown.ctrl.enter.prevent="insertSelected"
      @keydown.meta.enter.prevent="insertSelected"
    >
      <v-card-item class="insert-link-heading">
        <template #prepend>
          <v-icon aria-hidden="true" icon="mdi-link-variant-plus" />
        </template>
        <v-card-title>
          <h2 class="text-h6">{{ t('notes.editor.insertLink.title') }}</h2>
        </v-card-title>
        <template #append>
          <v-btn
            :aria-label="t('notes.editor.insertLink.close')"
            icon="mdi-close"
            variant="text"
            @click="emit('update:modelValue', false)"
          />
        </template>
      </v-card-item>
      <v-divider />
      <div class="insert-link-search">
        <v-text-field
          ref="searchInput"
          v-model="query"
          clearable
          color="secondary"
          data-test="insert-link-search"
          density="compact"
          hide-details
          :label="t('notes.editor.insertLink.searchLabel')"
          :placeholder="t('notes.editor.insertLink.searchPlaceholder')"
          prepend-inner-icon="mdi-magnify"
          rounded="lg"
          variant="outlined"
          @keydown.down.prevent="moveCursor(1)"
          @keydown.enter.prevent="selectActive"
          @keydown.up.prevent="moveCursor(-1)"
        />
      </div>
      <v-progress-linear
        v-if="sharedLoading"
        color="secondary"
        data-test="insert-link-shared-loading"
        height="2"
        indeterminate
      />
      <div class="insert-link-content">
        <app-empty-state
          v-if="showEmptyState"
          data-test="insert-link-empty"
          :description="t('notes.editor.insertLink.emptyDescription', { query: keyword })"
          icon="mdi-file-search-outline"
          :title="t('notes.editor.insertLink.empty')"
        >
          <template #action>
            <v-btn color="primary" variant="tonal" @click="clearSearch">
              {{ t('notes.editor.insertLink.clearSearch') }}
            </v-btn>
          </template>
        </app-empty-state>
        <template v-else>
          <section class="insert-link-section" data-test="insert-link-own-section">
            <div class="insert-link-section-header">
              <h3>{{ t('notes.editor.insertLink.ownSection') }}</h3>
              <span>{{
                t('notes.editor.insertLink.ownCount', { count: ownCandidates.length })
              }}</span>
            </div>
            <p
              v-if="ownCandidates.length === 0"
              class="insert-link-hint"
              data-test="insert-link-own-empty"
            >
              {{ t('notes.editor.insertLink.ownEmpty') }}
            </p>
            <v-list v-else bg-color="transparent" density="comfortable">
              <v-list-item
                v-for="candidate in ownCandidates"
                :key="candidate.key"
                :active="isSelected(candidate)"
                :class="{ 'insert-link-cursor': candidate.key === cursorKey }"
                :color="isSelected(candidate) ? 'primary' : undefined"
                :data-test="`insert-link-item-own-${String(candidate.id)}`"
                rounded="lg"
                tabindex="0"
                @click="selectCandidate(candidate)"
                @dblclick="chooseAndInsert(candidate)"
                @keydown.enter.prevent="selectCandidate(candidate)"
                @keydown.space.prevent="selectCandidate(candidate)"
              >
                <v-list-item-title>{{ candidate.title }}</v-list-item-title>
                <v-list-item-subtitle>{{ candidate.subtitle }}</v-list-item-subtitle>
                <template #append>
                  <v-chip
                    v-if="isCurrentNote(candidate)"
                    color="primary"
                    size="x-small"
                    variant="tonal"
                  >
                    {{ t('notes.editor.insertLink.currentBadge') }}
                  </v-chip>
                  <v-chip
                    v-if="candidate.duplicateCount > 1"
                    color="secondary"
                    size="x-small"
                    variant="tonal"
                  >
                    {{
                      t('notes.editor.insertLink.duplicateBadge', {
                        count: candidate.duplicateCount,
                      })
                    }}
                  </v-chip>
                </template>
              </v-list-item>
            </v-list>
            <p v-if="ownOverflow" class="insert-link-hint" data-test="insert-link-own-limit">
              {{ t('notes.editor.insertLink.limitHint', { count: OWN_LIMIT }) }}
            </p>
          </section>
          <section class="insert-link-section" data-test="insert-link-shared-section">
            <div class="insert-link-section-header">
              <h3>{{ t('notes.editor.insertLink.sharedSection') }}</h3>
              <span>
                {{ t('notes.editor.insertLink.sharedCount', { count: sharedCandidates.length }) }}
              </span>
            </div>
            <p v-if="!canSearchShared" class="insert-link-hint" data-test="insert-link-minimum">
              {{ t('notes.editor.insertLink.minimum') }}
            </p>
            <p
              v-else-if="sharedLoading"
              class="insert-link-hint"
              data-test="insert-link-shared-loading-hint"
            >
              {{ t('notes.editor.insertLink.loading') }}
            </p>
            <app-inline-error
              v-else-if="sharedError !== null"
              data-test="insert-link-shared-error"
              density="compact"
              :message="sharedError.message"
              @retry="retryShared"
            />
            <p
              v-else-if="sharedCandidates.length === 0"
              class="insert-link-hint"
              data-test="insert-link-shared-empty"
            >
              {{ t('notes.editor.insertLink.sharedEmpty') }}
            </p>
            <v-list v-else bg-color="transparent" density="comfortable">
              <v-list-item
                v-for="candidate in sharedCandidates"
                :key="candidate.key"
                :active="isSelected(candidate)"
                :class="{ 'insert-link-cursor': candidate.key === cursorKey }"
                :color="isSelected(candidate) ? 'primary' : undefined"
                :data-test="`insert-link-item-shared-${String(candidate.id)}`"
                rounded="lg"
                tabindex="0"
                @click="selectCandidate(candidate)"
                @dblclick="chooseAndInsert(candidate)"
                @keydown.enter.prevent="selectCandidate(candidate)"
                @keydown.space.prevent="selectCandidate(candidate)"
              >
                <v-list-item-title>{{ candidate.title }}</v-list-item-title>
                <v-list-item-subtitle>{{ candidate.subtitle }}</v-list-item-subtitle>
              </v-list-item>
            </v-list>
            <p v-if="sharedHasMore" class="insert-link-hint" data-test="insert-link-shared-limit">
              {{ t('notes.editor.insertLink.limitHint', { count: sharedCandidates.length }) }}
            </p>
          </section>
        </template>
      </div>
      <v-divider />
      <div class="insert-link-footer">
        <div class="insert-link-selected" data-test="insert-link-selected">
          <span v-if="selected === null">{{ t('notes.editor.insertLink.selectedNone') }}</span>
          <template v-else>
            <span>{{ t('notes.editor.insertLink.selected', { title: selected.title }) }}</span>
            <span v-if="selected.username !== null">@{{ selected.username }}</span>
            <v-btn
              :aria-label="t('notes.editor.insertLink.clearSelection')"
              icon="mdi-close"
              size="x-small"
              variant="text"
              @click="clearSelection"
            />
          </template>
          <p v-if="selectedHidden" class="insert-link-hint" data-test="insert-link-hidden">
            {{ t('notes.editor.insertLink.selectedHidden') }}
          </p>
        </div>
        <p v-if="selected === null" id="insert-link-select-first" class="insert-link-hint">
          {{ t('notes.editor.insertLink.selectFirst') }}
        </p>
        <div class="insert-link-fields">
          <v-text-field
            v-model="alias"
            :aria-describedby="selected === null ? 'insert-link-select-first' : undefined"
            data-test="insert-link-alias"
            density="compact"
            :disabled="selected === null"
            hide-details
            :label="t('notes.editor.insertLink.aliasLabel')"
            :placeholder="t('notes.editor.insertLink.aliasHint')"
            variant="outlined"
            @keydown.enter.prevent="insertSelected"
          />
          <div ref="anchorFieldRef" class="insert-link-suggest-field">
            <v-text-field
              v-model="anchor"
              :aria-activedescendant="anchorActiveDescendant"
              aria-autocomplete="list"
              :aria-controls="anchorMenuOpen ? 'insert-link-anchor-menu' : undefined"
              :aria-describedby="selected === null ? 'insert-link-select-first' : undefined"
              :aria-expanded="anchorMenuOpen ? 'true' : 'false'"
              aria-haspopup="listbox"
              data-test="insert-link-anchor"
              density="compact"
              :disabled="selected === null"
              hide-details="auto"
              :hint="anchorAssistText"
              :label="t('notes.editor.insertLink.anchorLabel')"
              :persistent-hint="anchorAssistText !== ''"
              :placeholder="t('notes.editor.insertLink.anchorHint')"
              role="combobox"
              variant="outlined"
              @blur="closeAnchorMenu"
              @focus="openSuggestionMenu('anchor')"
              @keydown.down.prevent="moveAnchorCursor(1)"
              @keydown.enter="onAnchorEnter"
              @keydown.esc="onAnchorEscape"
              @keydown.space="onAnchorSpace"
              @keydown.up.prevent="moveAnchorCursor(-1)"
            >
              <template v-if="contentLoading" #append-inner>
                <v-progress-circular
                  :aria-label="t('notes.editor.insertLink.suggestLoading')"
                  color="secondary"
                  indeterminate
                  size="16"
                  width="2"
                />
              </template>
            </v-text-field>
            <v-menu
              v-model="anchorMenuOpen"
              :activator="anchorFieldRef ?? undefined"
              :close-on-content-click="false"
              location="bottom start"
              :min-width="anchorMenuWidth"
              :open-on-click="false"
              :open-on-focus="false"
            >
              <v-list
                id="insert-link-anchor-menu"
                class="insert-link-suggest-list"
                data-test="insert-link-anchor-menu"
                density="compact"
                role="listbox"
                rounded="lg"
              >
                <template v-if="filteredAnchorSuggestions.length > 0">
                  <v-list-item
                    v-for="(option, index) in filteredAnchorSuggestions"
                    :key="option.key"
                    :active="index === anchorActiveIndex"
                    :class="{ 'insert-link-cursor': index === anchorActiveIndex }"
                    :data-test="`insert-link-anchor-option-${String(index)}`"
                    role="option"
                    rounded="lg"
                    @click="chooseAnchorSuggestion(option)"
                    @mousedown.prevent
                  >
                    <template #prepend>
                      <v-chip color="secondary" size="x-small" variant="tonal">
                        {{
                          t('notes.editor.insertLink.headingLevelBadge', {
                            level: option.level,
                          })
                        }}
                      </v-chip>
                    </template>
                    <v-list-item-title>{{ option.text }}</v-list-item-title>
                    <template v-if="option.total > 1" #append>
                      <v-chip
                        :color="option.ordinal === 1 ? 'on-surface-variant' : 'warning'"
                        size="x-small"
                        variant="tonal"
                      >
                        {{
                          t('notes.editor.insertLink.suggestOccurrence', {
                            ordinal: option.ordinal,
                          })
                        }}
                      </v-chip>
                    </template>
                  </v-list-item>
                </template>
                <div
                  v-else
                  class="insert-link-suggest-state"
                  data-test="insert-link-anchor-suggest-state"
                  :role="contentError ? 'alert' : 'status'"
                >
                  <v-icon
                    aria-hidden="true"
                    :icon="contentError ? 'mdi-alert-circle-outline' : 'mdi-information-outline'"
                    size="16"
                  />
                  <span>{{ anchorMenuStatus }}</span>
                  <v-btn
                    v-if="contentError"
                    color="primary"
                    density="compact"
                    variant="text"
                    @click="retrySelectedContent"
                    @mousedown.prevent
                  >
                    {{ t('notes.editor.insertLink.retry') }}
                  </v-btn>
                </div>
              </v-list>
            </v-menu>
          </div>
        </div>
        <div class="insert-link-fields">
          <v-text-field
            v-model="folderPath"
            :aria-describedby="selected === null ? 'insert-link-select-first' : undefined"
            autocapitalize="off"
            data-test="insert-link-path"
            density="compact"
            :disabled="selected === null"
            :error="pathInvalid"
            :error-messages="pathInvalid ? t('notes.editor.insertLink.pathInvalid') : []"
            hide-details="auto"
            :hint="pathAssistText"
            :label="t('notes.editor.insertLink.pathLabel')"
            :persistent-hint="pathAssistText !== ''"
            :placeholder="t('notes.editor.insertLink.pathPlaceholder')"
            spellcheck="false"
            variant="outlined"
            @keydown.enter.prevent="insertSelected"
          >
            <template v-if="pathAutoLoading" #append-inner>
              <v-progress-circular
                :aria-label="t('notes.editor.insertLink.pathLoading')"
                color="secondary"
                indeterminate
                size="16"
                width="2"
              />
            </template>
          </v-text-field>
          <div ref="blockFieldRef" class="insert-link-suggest-field">
            <v-text-field
              v-model="blockId"
              :aria-activedescendant="blockActiveDescendant"
              aria-autocomplete="list"
              :aria-controls="blockMenuOpen ? 'insert-link-block-menu' : undefined"
              :aria-describedby="selected === null ? 'insert-link-select-first' : undefined"
              :aria-expanded="blockMenuOpen ? 'true' : 'false'"
              aria-haspopup="listbox"
              autocapitalize="off"
              data-test="insert-link-block"
              density="compact"
              :disabled="selected === null"
              :error="blockInvalid"
              :error-messages="blockInvalid ? t('notes.editor.insertLink.blockInvalid') : []"
              hide-details="auto"
              :hint="blockAssistText"
              :label="t('notes.editor.insertLink.blockLabel')"
              :persistent-hint="blockAssistText !== ''"
              :placeholder="t('notes.editor.insertLink.blockPlaceholder')"
              role="combobox"
              spellcheck="false"
              variant="outlined"
              @blur="closeBlockMenu"
              @focus="openSuggestionMenu('block')"
              @keydown.down.prevent="moveBlockCursor(1)"
              @keydown.enter="onBlockEnter"
              @keydown.esc="onBlockEscape"
              @keydown.space="onBlockSpace"
              @keydown.up.prevent="moveBlockCursor(-1)"
            >
              <template v-if="contentLoading" #append-inner>
                <v-progress-circular
                  :aria-label="t('notes.editor.insertLink.suggestLoading')"
                  color="secondary"
                  indeterminate
                  size="16"
                  width="2"
                />
              </template>
            </v-text-field>
            <v-menu
              v-model="blockMenuOpen"
              :activator="blockFieldRef ?? undefined"
              :close-on-content-click="false"
              location="bottom start"
              :min-width="blockMenuWidth"
              :open-on-click="false"
              :open-on-focus="false"
            >
              <v-list
                id="insert-link-block-menu"
                class="insert-link-suggest-list"
                data-test="insert-link-block-menu"
                density="compact"
                role="listbox"
                rounded="lg"
              >
                <template v-if="filteredBlockSuggestions.length > 0">
                  <v-list-item
                    v-for="(option, index) in filteredBlockSuggestions"
                    :key="option.id"
                    :active="index === blockActiveIndex"
                    :class="{ 'insert-link-cursor': index === blockActiveIndex }"
                    :data-test="`insert-link-block-option-${String(index)}`"
                    role="option"
                    rounded="lg"
                    @click="chooseBlockSuggestion(option)"
                    @mousedown.prevent
                  >
                    <v-list-item-title>
                      <code class="insert-link-suggest-code">^{{ option.id }}</code>
                    </v-list-item-title>
                    <v-list-item-subtitle v-if="option.text !== ''">
                      {{ option.text }}
                    </v-list-item-subtitle>
                    <template v-if="option.count > 1" #append>
                      <v-chip color="warning" size="x-small" variant="tonal">
                        {{
                          t('notes.editor.insertLink.suggestDuplicate', {
                            count: option.count,
                          })
                        }}
                      </v-chip>
                    </template>
                  </v-list-item>
                </template>
                <div
                  v-else
                  class="insert-link-suggest-state"
                  data-test="insert-link-block-suggest-state"
                  :role="contentError ? 'alert' : 'status'"
                >
                  <v-icon
                    aria-hidden="true"
                    :icon="contentError ? 'mdi-alert-circle-outline' : 'mdi-information-outline'"
                    size="16"
                  />
                  <span>{{ blockMenuStatus }}</span>
                  <v-btn
                    v-if="contentError"
                    color="primary"
                    density="compact"
                    variant="text"
                    @click="retrySelectedContent"
                    @mousedown.prevent
                  >
                    {{ t('notes.editor.insertLink.retry') }}
                  </v-btn>
                </div>
              </v-list>
            </v-menu>
          </div>
        </div>
        <div class="insert-link-advanced">
          <v-switch
            v-model="embed"
            data-test="insert-link-embed"
            density="compact"
            :disabled="embedDisabled"
            hide-details
            :label="t('notes.editor.insertLink.embedLabel')"
          />
        </div>
        <div v-if="selected !== null" class="insert-link-preview" data-test="insert-link-preview">
          <span>{{ t('notes.editor.insertLink.previewLabel') }}</span>
          <code data-test="insert-link-preview-text">{{ formatSelectedLink(selected) }}</code>
        </div>
      </div>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="emit('update:modelValue', false)">
          {{ t('notes.editor.insertLink.cancel') }}
        </v-btn>
        <v-btn
          color="primary"
          data-test="insert-link-submit"
          :disabled="selected === null || hasValidationError"
          variant="flat"
          @click="insertSelected"
        >
          {{ t('notes.editor.insertLink.insert') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.insert-link-dialog {
  display: flex;
  flex-direction: column;
  max-height: min(86vh, 760px);
}

.insert-link-heading {
  flex-shrink: 0;
}

.insert-link-search {
  flex-shrink: 0;
  padding: var(--v-style-spacing-3) var(--v-style-spacing-4) var(--v-style-spacing-2);
}

.insert-link-content {
  flex: 1;
  max-height: min(52vh, 420px);
  min-height: 0;
  padding-inline: var(--v-style-spacing-4);
  overflow-y: auto;
}

.insert-link-section {
  margin-bottom: var(--v-style-spacing-3);
}

.insert-link-section-header {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: baseline;
  justify-content: space-between;
  margin-block: var(--v-style-spacing-2) var(--v-style-spacing-1);

  h3 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: rgb(var(--v-theme-on-surface));
  }

  span {
    font-size: 12px;
    color: rgb(var(--v-theme-on-surface-variant));
  }
}

.insert-link-hint {
  margin: var(--v-style-spacing-1) 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.insert-link-cursor {
  background: rgb(var(--v-theme-surface-variant));
}

.insert-link-footer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-2);
  padding: var(--v-style-spacing-3) var(--v-style-spacing-4);
}

.insert-link-selected {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-2);
  align-items: center;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
}

.insert-link-fields {
  display: flex;
  gap: var(--v-style-spacing-3);

  > * {
    flex: 1;
  }
}

.insert-link-suggest-field {
  min-width: 0;
}

.insert-link-suggest-list {
  max-height: 240px;
  overflow-y: auto;
}

.insert-link-suggest-state {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  padding: var(--v-style-spacing-2) var(--v-style-spacing-3);
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));

  span {
    flex: 1;
  }
}

.insert-link-suggest-code {
  font-family: monospace;
}

.insert-link-advanced {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-2);
  align-items: center;
}

.insert-link-preview {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  padding: var(--v-style-spacing-2) var(--v-style-spacing-3);
  overflow: hidden;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-md);

  code {
    overflow: hidden;
    font-family: monospace;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

@media (width <= 600px) {
  .insert-link-dialog {
    max-height: none;
  }

  .insert-link-content {
    max-height: none;
  }

  .insert-link-fields {
    flex-direction: column;
    gap: var(--v-style-spacing-2);
  }

  .insert-link-suggest-list {
    max-height: 40vh;
  }
}
</style>
