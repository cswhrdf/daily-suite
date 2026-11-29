<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'
import { VVirtualScroll } from 'vuetify/components'

import type { ApiError } from '@/api/errors'
import type {
  ConvertStickyNoteInput,
  StickyNote,
  StickyNoteFilters,
  StickyNoteInput,
} from '@/api/stickyNotes'
import AppBackToTop from '@/components/shared/AppBackToTop.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppSkeleton from '@/components/shared/AppSkeleton.vue'
import ConvertStickyNoteDialog from '@/components/sticky-notes/ConvertStickyNoteDialog.vue'
import StickyNoteDrawerItem from '@/components/sticky-notes/StickyNoteDrawerItem.vue'
import StickyNoteEditDialog from '@/components/sticky-notes/StickyNoteEditDialog.vue'
import StickyNoteQuickAdd from '@/components/sticky-notes/StickyNoteQuickAdd.vue'
import StickyNoteToolbar from '@/components/sticky-notes/StickyNoteToolbar.vue'
import TagManageDialog from '@/components/tags/TagManageDialog.vue'
import { useSnackbar } from '@/composables/useSnackbar'
import { DEFAULT_STICKY_NOTE_FILTERS, useStickyNotesStore } from '@/stores/stickyNotes'
import { useTagsStore } from '@/stores/tags'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const { smAndDown } = useDisplay()
const router = useRouter()
const store = useStickyNotesStore()
const tagsStore = useTagsStore()
const uiStore = useUiStore()
const snackbar = useSnackbar()
const quickAdd = ref<InstanceType<typeof StickyNoteQuickAdd> | null>(null)
const listRegion = ref<HTMLElement | null>(null)
const virtualScroll = ref<InstanceType<typeof VVirtualScroll> | null>(null)
const scrollTarget = ref<HTMLElement | null>(null)
const listHeight = ref(400)
const creating = ref(false)
const savingEdit = ref(false)
const converting = ref(false)
const editOpen = ref(false)
const convertOpen = ref(false)
const manageTagsOpen = ref(false)
let listeningTarget: HTMLElement | null = null
let resizeObserver: ResizeObserver | null = null
const convertSource = ref<StickyNote | null>(null)
const editingNote = computed(() =>
  store.editingId === null ? undefined : store.byId(store.editingId),
)
const initialLoading = computed(
  () => store.listRequest.status === 'loading' && store.ordered.length === 0,
)
const initialError = computed(() => store.listRequest.error !== null && store.ordered.length === 0)
const visibleCount = computed(() =>
  store.filters.tag === null && store.filters.search.trim() === ''
    ? store.pagination.count
    : store.visible.length,
)
const archivedCount = computed(() =>
  store.filters.is_archived ? store.pagination.count : store.archived.length,
)

function focusQuickAdd(): void {
  void nextTick(() => {
    quickAdd.value?.focusTitle()
  })
}

async function loadNotes(filters: StickyNoteFilters = store.filters): Promise<void> {
  try {
    await store.fetchList(filters)
  } catch {
    // 请求错误由抽屉错误态和重试按钮呈现。
  }
}

async function loadTags(): Promise<void> {
  try {
    await tagsStore.fetchAll()
  } catch {
    // 标签请求失败不阻塞便签主列表。
  }
}

function openDrawer(): void {
  const intent = uiStore.stickyNoteIntent
  uiStore.clearStickyNoteIntent()
  const search = intent?.search?.trim() ?? ''
  if (search !== '') {
    void loadNotes({ ...store.filters, search })
  } else if (store.listRequest.status === 'idle') {
    void loadNotes()
  }
  if (tagsStore.ordered.length === 0 && tagsStore.listRequest.status !== 'loading') {
    void loadTags()
  }
  if (intent?.focusQuickAdd === true) {
    focusQuickAdd()
  }
}

function updateFilters(patch: Partial<StickyNoteFilters>): void {
  void loadNotes({ ...store.filters, ...patch })
}

function clearFilters(): void {
  void loadNotes({ ...DEFAULT_STICKY_NOTE_FILTERS })
}

function showFailure(error: unknown): void {
  const apiError = error as ApiError
  snackbar.rollback(t('stickyNotes.feedback.rollback', { message: apiError.message }))
}

async function createNote(input: StickyNoteInput): Promise<void> {
  if (creating.value) {
    return
  }
  creating.value = true
  try {
    const note = await store.create(input)
    if (note !== undefined) {
      quickAdd.value?.reset()
      snackbar.success(t('stickyNotes.feedback.created'))
    }
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    creating.value = false
  }
}

function openEdit(note: StickyNote): void {
  store.editingId = note.id
  editOpen.value = true
}

async function saveEdit(id: number, input: StickyNoteInput): Promise<void> {
  if (savingEdit.value) {
    return
  }
  savingEdit.value = true
  try {
    const note = await store.update(id, input)
    if (note !== undefined) {
      editOpen.value = false
      store.editingId = null
      snackbar.success(t('stickyNotes.feedback.updated'))
    }
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    savingEdit.value = false
  }
}

async function runCardMutation(action: () => Promise<unknown>): Promise<void> {
  try {
    await action()
  } catch (error: unknown) {
    showFailure(error)
  }
}

async function loadMoreNotes(): Promise<void> {
  try {
    await store.loadMore()
  } catch (error: unknown) {
    showFailure(error)
  }
}

function stopScrollListening(): void {
  listeningTarget?.removeEventListener('scroll', handleScroll)
  listeningTarget = null
  scrollTarget.value = null
}

function handleScroll(): void {
  const target = listeningTarget
  if (
    target === null ||
    !store.hasMore ||
    store.loadingMore ||
    target.scrollTop + target.clientHeight < target.scrollHeight - 80
  ) {
    return
  }
  void loadMoreNotes()
}

/** 非 renderless 的虚拟列表根节点就是带 overflow 的实际滚动元素。 */
function syncScrollTarget(): void {
  stopScrollListening()
  if (!uiStore.stickyNoteDrawerOpen) {
    return
  }
  const root: unknown = virtualScroll.value?.$el
  if (!(root instanceof HTMLElement)) {
    return
  }
  const target = root.classList.contains('v-virtual-scroll')
    ? root
    : root.querySelector<HTMLElement>('.v-virtual-scroll')
  if (target === null) {
    return
  }
  listeningTarget = target
  scrollTarget.value = target
  target.addEventListener('scroll', handleScroll, { passive: true })
}

function moveNote(id: number, direction: -1 | 1): void {
  const orderedIds = store.visible.map((note) => note.id)
  const from = orderedIds.indexOf(id)
  const to = from + direction
  if (from < 0 || to < 0 || to >= orderedIds.length) {
    return
  }
  orderedIds.splice(from, 1)
  orderedIds.splice(to, 0, id)
  void runCardMutation(() => store.reorder(orderedIds))
}

function openConvert(note: StickyNote): void {
  convertSource.value = note
  convertOpen.value = true
}

async function convertNote(id: number, input: ConvertStickyNoteInput): Promise<void> {
  if (converting.value) {
    return
  }
  converting.value = true
  try {
    const result = await store.convertToTodo(id, input)
    if (result !== undefined) {
      convertOpen.value = false
      convertSource.value = null
      snackbar.successAction(
        t('stickyNotes.feedback.converted'),
        t('stickyNotes.feedback.viewTodo'),
        () => {
          void router.push({ path: '/todos', query: { todo: String(result.todo.id) } })
        },
      )
    }
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    converting.value = false
  }
}

watch(
  () => uiStore.stickyNoteDrawerOpen,
  (open) => {
    if (open) {
      openDrawer()
    }
  },
  { immediate: true },
)

watch([virtualScroll, () => uiStore.stickyNoteDrawerOpen], syncScrollTarget, {
  flush: 'post',
  immediate: true,
})

onMounted(() => {
  if (listRegion.value === null) {
    return
  }
  resizeObserver = new ResizeObserver((entries) => {
    const entry = entries[0]
    if (entry !== undefined) {
      listHeight.value = entry.contentRect.height
    }
  })
  resizeObserver.observe(listRegion.value)
})

onBeforeUnmount(() => {
  stopScrollListening()
  resizeObserver?.disconnect()
})
</script>

<template>
  <v-navigation-drawer
    :aria-label="t('stickyNotes.drawer.title')"
    class="global-sticky-note-drawer"
    location="end"
    :model-value="uiStore.stickyNoteDrawerOpen"
    temporary
    :width="smAndDown ? '100%' : 440"
    @update:model-value="!$event && uiStore.closeStickyNotes()"
  >
    <div class="global-sticky-note-drawer-layout">
      <header class="global-sticky-note-drawer-header">
        <h2 class="text-h5">{{ t('stickyNotes.drawer.title') }}</h2>
        <v-btn
          :aria-label="t('stickyNotes.drawer.close')"
          data-test="sticky-note-drawer-close"
          icon="mdi-close"
          variant="text"
          @click="uiStore.closeStickyNotes()"
        />
      </header>
      <v-divider />
      <div class="global-sticky-note-drawer-content">
        <sticky-note-quick-add
          ref="quickAdd"
          class="global-sticky-note-drawer-quick-add"
          compact
          :saving="creating"
          :tags="tagsStore.ordered"
          @submit="createNote"
        />

        <div class="global-sticky-note-drawer-filter-heading">
          <sticky-note-toolbar
            :archived="store.filters.is_archived"
            :archived-count="archivedCount"
            compact
            :count="visibleCount"
            :pinned-first="store.filters.ordering === '-is_pinned,position'"
            :search="store.filters.search"
            :selected-tag="store.filters.tag"
            :tags="tagsStore.ordered"
            :tags-loading="tagsStore.listRequest.status === 'loading'"
            @clear="clearFilters"
            @update:archived="updateFilters({ is_archived: $event })"
            @update:pinned-first="
              updateFilters({ ordering: $event ? '-is_pinned,position' : 'position' })
            "
            @update:search="updateFilters({ search: $event })"
            @update:selected-tag="updateFilters({ tag: $event })"
          />
          <v-btn
            :aria-label="t('tags.manage.action')"
            icon="mdi-tag-edit-outline"
            variant="text"
            @click="manageTagsOpen = true"
          />
        </div>

        <v-progress-linear
          v-if="store.listRequest.status === 'refreshing'"
          :aria-label="t('state.loading')"
          data-test="sticky-notes-refreshing"
          indeterminate
        />
        <v-alert
          v-if="store.listRequest.error !== null && !initialError"
          color="error"
          density="compact"
          :text="store.listRequest.error.message"
          variant="tonal"
        >
          <template #append>
            <v-btn color="error" size="small" variant="text" @click="loadNotes()">
              {{ t('state.retry') }}
            </v-btn>
          </template>
        </v-alert>

        <div
          ref="listRegion"
          class="global-sticky-note-drawer-list-region"
          data-test="sticky-note-drawer-list-region"
        >
          <div
            v-if="initialLoading"
            class="global-sticky-note-drawer-list-state"
            data-test="sticky-notes-loading"
          >
            <app-skeleton v-for="index in 3" :key="index" height="112" type="article" />
          </div>
          <app-error-state
            v-else-if="store.listRequest.error !== null && store.ordered.length === 0"
            class="global-sticky-note-drawer-list-state"
            :message="store.listRequest.error.message"
            @retry="loadNotes()"
          />
          <app-empty-state
            v-else-if="store.visible.length === 0 && !store.hasMore"
            class="global-sticky-note-drawer-list-state"
            :description="
              store.ordered.length === 0
                ? t('stickyNotes.empty.description')
                : t('stickyNotes.empty.filtered')
            "
            icon="mdi-note-text-outline"
            :title="
              store.ordered.length === 0
                ? t('stickyNotes.empty.title')
                : t('stickyNotes.empty.filteredTitle')
            "
          >
            <template #action>
              <v-btn
                v-if="store.ordered.length === 0"
                color="primary"
                data-test="sticky-note-empty-create"
                @click="focusQuickAdd"
              >
                {{ t('stickyNotes.drawer.create') }}
              </v-btn>
              <v-btn v-else color="primary" variant="outlined" @click="clearFilters">
                {{ t('stickyNotes.toolbar.clear') }}
              </v-btn>
            </template>
          </app-empty-state>
          <!-- 虚拟滚动根节点是普通 div，必须补上 role 才能合法携带 aria-label。 -->
          <v-virtual-scroll
            v-else
            ref="virtualScroll"
            :aria-label="t('stickyNotes.drawer.listLabel')"
            class="global-sticky-note-drawer-list"
            data-test="sticky-note-drawer-wall"
            :height="listHeight"
            :item-height="112"
            item-key="id"
            :items="store.visible"
            role="group"
          >
            <template #default="{ item: note, index }">
              <sticky-note-drawer-item
                :busy="
                  store.mutationPendingIds.has(String(note.id)) ||
                  store.mutationPendingIds.has('reorder')
                "
                :index="index"
                :note="note"
                :total="store.visible.length"
                @archive="runCardMutation(() => store.archive(note.id))"
                @convert="openConvert"
                @edit="openEdit"
                @move="moveNote"
                @restore="runCardMutation(() => store.restore(note.id))"
                @toggle-pin="runCardMutation(() => store.togglePin(note.id))"
              />
            </template>
          </v-virtual-scroll>

          <div
            v-if="store.loadingMore"
            :aria-label="t('stickyNotes.load.more')"
            aria-live="polite"
            class="global-sticky-note-drawer-loading-more"
            data-test="sticky-note-loading-more"
            role="status"
          >
            <v-progress-circular
              :aria-label="t('stickyNotes.load.more')"
              indeterminate
              size="24"
              width="2"
            />
          </div>
          <div v-if="scrollTarget !== null" class="global-sticky-note-drawer-back-to-top">
            <app-back-to-top :target="scrollTarget" />
          </div>
        </div>
      </div>
    </div>

    <sticky-note-edit-dialog
      v-if="editingNote !== undefined"
      v-model="editOpen"
      :note="editingNote"
      :saving="savingEdit"
      :tags="tagsStore.ordered"
      @save="saveEdit"
    />
    <convert-sticky-note-dialog
      v-if="convertSource !== null"
      v-model="convertOpen"
      :note="convertSource"
      :saving="converting"
      @confirm="convertNote"
    />
    <tag-manage-dialog v-model="manageTagsOpen" />
  </v-navigation-drawer>
</template>

<style scoped>
.global-sticky-note-drawer-layout {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: rgb(var(--v-theme-background));
}

.global-sticky-note-drawer-header {
  display: flex;
  flex-shrink: 0;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 12px 12px 20px;
}

.global-sticky-note-drawer-header h2 {
  font-weight: 750;
}

.global-sticky-note-drawer-content {
  display: flex;
  flex: 1 1 0%;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  padding: 20px;
  overflow: hidden;
}

.global-sticky-note-drawer-quick-add {
  flex-shrink: 0;
  margin-bottom: 0;
}

.global-sticky-note-drawer-filter-heading {
  display: flex;
  flex-shrink: 0;
  gap: 8px;
  align-items: flex-start;
}

.global-sticky-note-drawer-filter-heading > :first-child {
  flex: 1;
  min-width: 0;
}

.global-sticky-note-drawer-list-region {
  position: relative;
  flex: 1 1 0%;
  min-height: 0;
  overflow: hidden;
}

.global-sticky-note-drawer-list {
  width: 100%;
  overscroll-behavior: contain;
}

.global-sticky-note-drawer-list-state {
  display: grid;
  gap: 12px;
  align-content: start;
  height: 100%;
  overflow-y: auto;
}

.global-sticky-note-drawer-loading-more {
  position: absolute;
  z-index: 3;
  inset-block-end: 12px;
  inset-inline-start: 50%;
  display: grid;
  width: 36px;
  height: 36px;
  pointer-events: none;
  background: rgb(var(--v-theme-surface) / 90%);
  border-radius: 50%;
  box-shadow: 0 2px 8px rgb(32 36 43 / 12%);
  place-items: center;
  transform: translateX(-50%);
}

.global-sticky-note-drawer-back-to-top {
  position: absolute;
  z-index: 4;
  inset-block-end: 12px;
  inset-inline-end: 12px;
}

.global-sticky-note-drawer-back-to-top :deep(.app-back-to-top-contained) {
  position: static;
  width: auto;
  min-height: 40px;
  margin-top: 0;
}
</style>
