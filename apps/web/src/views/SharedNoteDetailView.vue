<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import NotePreview from '@/components/notes/NotePreview.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import { usePreviewNavigation } from '@/composables/usePreviewNavigation'
import { useSnackbar } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import { formatDateTime } from '@/utils/format'

const { t } = useI18n()
const { smAndDown } = useDisplay()
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const store = useNotesStore()
const snackbar = useSnackbar()
const { scrollToAnchor, scrollToBlock } = usePreviewNavigation()
const copying = ref(false)

const noteId = computed(() => Number(route.params['id']))
const detail = computed(() => store.sharedDetail)
const isMine = computed(
  () => detail.value !== null && auth.me !== null && auth.me.id === detail.value.author.id,
)
function enabledPluginKeysOf(plugins: Record<string, boolean>): string[] {
  return Object.entries(plugins)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort()
}
const noteIndex = computed(() =>
  isMine.value ? store.titleIndex : new Map<string, readonly number[]>(),
)
const sourceKey = computed(() =>
  isMine.value ? `own-${String(noteId.value)}` : `shared-${String(noteId.value)}`,
)
const notFound = computed(() => store.sharedDetailRequest.error?.kind === 'not_found')
const showLoading = computed(
  () => detail.value === null && store.sharedDetailRequest.status === 'loading',
)
const showError = computed(
  () => detail.value === null && store.sharedDetailRequest.error !== null && !notFound.value,
)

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

async function loadDetail(): Promise<void> {
  void store.fetchSharedIndex()
  void store.fetchSharedFolders()
  void store.fetchFolders().catch(() => {
    // 自己的文件夹路径索引仅用于解析本人路径引用，加载失败时保持失效降级。
  })
  void store.fetchNotes().catch(() => {
    // 自己的标题索引仅用于解析本人跨用户引用，加载失败时保持既有失效降级。
  })
  try {
    await store.fetchSharedDetail(noteId.value)
    scrollToRouteTarget()
  } catch {
    // 错误由 sharedDetailRequest 承载，404 走已不再公开的空态，其余走错误态。
  }
}

function authorInitial(name: string): string {
  return name.slice(0, 1).toUpperCase()
}

function backToList(): void {
  void router.push({ name: 'notes-shared' })
}

function backToMine(): void {
  void router.push('/notes')
}

function openMine(): void {
  void router.push({ path: '/notes', query: { note: String(noteId.value) } })
}

function openOwnNote(id: number, anchor?: string, blockId?: string): void {
  const query: Record<string, string> = { note: String(id) }
  if (anchor !== undefined && anchor !== '') {
    query['anchor'] = anchor
  }
  if (blockId !== undefined && blockId !== '') {
    query['block'] = blockId
  }
  void router.push({ path: '/notes', query })
}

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

function openSharedSearch(username: string, title: string): void {
  void router.push({ name: 'notes-shared', query: { author: username, title } })
}

async function copyNote(): Promise<void> {
  copying.value = true
  try {
    const note = await store.copySharedNote(noteId.value)
    snackbar.successAction(
      t('notes.sharing.feedback.copied', { title: note.title }),
      t('notes.sharing.feedback.copiedAction'),
      () => {
        void router.push({ path: '/notes', query: { note: String(note.id) } })
      },
    )
  } catch (error: unknown) {
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  } finally {
    copying.value = false
  }
}

watch(
  noteId,
  () => {
    void loadDetail()
  },
  { immediate: true },
)
watch(
  () => route.query['anchor'],
  () => {
    scrollToRouteTarget()
  },
)
watch(
  () => route.query['block'],
  () => {
    scrollToRouteTarget()
  },
)
</script>

<template>
  <section class="shared-note-detail-view">
    <div v-if="showLoading" class="shared-note-state">
      <v-progress-circular :aria-label="t('state.loading')" color="primary" indeterminate />
    </div>
    <app-empty-state
      v-else-if="notFound"
      class="shared-note-state"
      data-test="shared-detail-unavailable"
      :description="t('notes.sharing.detail.unavailableDescription')"
      icon="mdi-eye-off-outline"
      :title="t('notes.sharing.detail.unavailableTitle')"
    >
      <template #action>
        <v-btn color="primary" variant="tonal" @click="backToList">
          {{ t('notes.sharing.detail.backToList') }}
        </v-btn>
      </template>
    </app-empty-state>
    <app-error-state
      v-else-if="showError && store.sharedDetailRequest.error !== null"
      class="shared-note-state"
      data-test="shared-detail-error"
      :message="store.sharedDetailRequest.error.message"
      @retry="loadDetail"
    />
    <v-sheet
      v-else-if="detail !== null"
      class="shared-note-panel"
      flat
      :rounded="smAndDown ? '0' : 'lg'"
    >
      <div class="shared-note-header">
        <v-btn
          :aria-label="t('notes.sharing.detail.back')"
          data-test="shared-detail-back"
          icon="mdi-arrow-left"
          size="small"
          :title="t('notes.sharing.detail.back')"
          variant="text"
          @click="backToList"
        />
        <h1 class="shared-note-title" data-test="shared-detail-title">{{ detail.title }}</h1>
        <v-chip
          color="info"
          data-test="shared-detail-readonly"
          prepend-icon="mdi-eye-outline"
          size="small"
          variant="tonal"
        >
          {{ t('notes.sharing.detail.readonly') }}
        </v-chip>
        <v-spacer />
        <v-btn
          color="primary"
          data-test="shared-detail-back-mine"
          prepend-icon="mdi-arrow-left"
          size="small"
          variant="text"
          @click="backToMine"
        >
          {{ t('notes.sharing.entry.backToMine') }}
        </v-btn>
        <v-btn
          v-if="isMine"
          data-test="shared-detail-open-mine"
          prepend-icon="mdi-notebook-outline"
          size="small"
          variant="text"
          @click="openMine"
        >
          {{ t('notes.sharing.detail.openMine') }}
        </v-btn>
        <v-btn
          v-if="!isMine"
          color="primary"
          data-test="shared-detail-copy"
          :loading="copying"
          prepend-icon="mdi-content-copy"
          variant="flat"
          @click="copyNote"
        >
          {{ t('notes.sharing.detail.copy') }}
        </v-btn>
      </div>
      <div class="shared-note-author-row" data-test="shared-detail-author">
        <v-avatar color="primary-container" size="28">
          <span class="shared-note-avatar-text">{{ authorInitial(detail.author.username) }}</span>
        </v-avatar>
        <span class="shared-note-author-name">{{ detail.author.username }}</span>
        <v-chip v-if="isMine" color="primary" size="x-small" variant="tonal">
          {{ t('notes.sharing.list.mineBadge') }}
        </v-chip>
        <span class="shared-note-updated" :title="detail.updated_at">
          {{
            t('notes.sharing.detail.updatedAt', {
              time: formatDateTime(detail.updated_at),
            })
          }}
        </span>
      </div>
      <div class="shared-note-body">
        <note-preview
          :content="detail.content_md"
          :current-username="auth.me?.username ?? ''"
          :load-shared-content="store.loadSharedContent"
          :note-index="noteIndex"
          :own-notes="store.ordered"
          :own-path-index="store.ownPathIndex"
          :plugin-keys="enabledPluginKeysOf(detail.resolved_plugins)"
          :resolved-style-css-list="detail.resolved_styles"
          :self-index="store.titleIndex"
          :shared-block-count="store.cachedSharedBlockCount"
          :shared-index="store.sharedIndex"
          :shared-path-index="store.sharedPathIndex"
          :source-key="sourceKey"
          @open-note="openOwnNote"
          @open-shared-note="openSharedNote"
          @open-shared-search="openSharedSearch"
        />
      </div>
    </v-sheet>
  </section>
</template>

<style scoped>
.shared-note-detail-view {
  width: 100%;
  max-width: 1080px;
  margin-inline: auto;
}

.shared-note-state {
  margin-top: var(--v-style-spacing-4);
}

.shared-note-panel {
  display: flex;
  flex-direction: column;
  min-height: calc(100dvh - 160px);
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);
}

.shared-note-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 56px;
  padding-inline: var(--v-style-spacing-4);
  border-bottom: var(--v-style-border-divider);
}

.shared-note-title {
  margin: 0;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-size: 16px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shared-note-author-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 48px;
  padding-inline: var(--v-style-spacing-4);
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  border-bottom: var(--v-style-border-divider);
}

.shared-note-avatar-text {
  color: rgb(var(--v-theme-on-primary-container));
  font-size: 12px;
  font-weight: 600;
}

.shared-note-author-name {
  color: rgb(var(--v-theme-on-surface));
  font-weight: 500;
}

.shared-note-updated {
  font-size: 12px;
}

.shared-note-body {
  padding: var(--v-style-spacing-3) var(--v-style-spacing-5);
}

@media (width <= 600px) {
  .shared-note-panel {
    border-radius: var(--v-style-radius-none);
  }

  .shared-note-body {
    padding-inline: var(--v-style-spacing-4);
  }
}
</style>
