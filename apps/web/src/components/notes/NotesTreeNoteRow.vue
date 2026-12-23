<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ApiError } from '@/api/errors'
import type { Note } from '@/api/notes'
import NotesTreeInlineTitle from '@/components/notes/NotesTreeInlineTitle.vue'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useUiStore } from '@/stores/ui'
import type { NotesTreeMoveTarget } from '@/utils/notes'
import {
  ariaKeyshortcuts,
  formatShortcutCompact,
  matchesPlainShortcut,
  SHORTCUTS,
} from '@/utils/shortcuts'

const props = defineProps<{
  active: boolean
  dirty: boolean
  note: Note
  saving: boolean
}>()

const emit = defineEmits<{
  'backlinks-note': [note: Note]
  'delete-note': [note: Note]
  'duplicate-note': [note: Note]
  'export-note': [note: Note]
  'graph-note': [note: Note]
  'move-note-to': [payload: NotesTreeMoveTarget]
  'rename-saved': [note: Note]
  select: [id: number]
  'style-note': [note: Note]
}>()

const { t } = useI18n()
const store = useNotesStore()
const uiStore = useUiStore()
const snackbar = useSnackbar()
const editing = ref(false)
const menuOpen = ref(false)
const renaming = ref(false)
const editorRef = ref<InstanceType<typeof NotesTreeInlineTitle> | null>(null)
const hasStyleBinding = computed(() => (props.note.style_ids ?? []).length > 0)

/** 移动目标：根目录加文件夹树，当前所在文件夹不可再选。 */
const moveTargets = computed(() => [
  {
    id: null as number | null,
    title: t('notes.folders.root'),
    icon: 'mdi-file-tree-outline',
    disabled: props.note.folder_id === null,
  },
  ...store.flatFolders.map(({ folder, depth }) => ({
    id: folder.id,
    title: `${'　'.repeat(depth)}${folder.name}`,
    icon: 'mdi-folder-outline',
    disabled: folder.id === props.note.folder_id,
  })),
])

const saveStatusLabel = computed(() =>
  props.dirty ? t('notes.editor.unsaved') : t('notes.editor.saved'),
)

function closeMenu(): void {
  menuOpen.value = false
}

function startRename(): void {
  if (editing.value || renaming.value) {
    return
  }
  closeMenu()
  editing.value = true
}

function cancelRename(): void {
  editing.value = false
}

function openNote(): void {
  closeMenu()
  emit('select', props.note.id)
}

function requestStyle(): void {
  closeMenu()
  emit('style-note', props.note)
}

function requestBacklinks(): void {
  closeMenu()
  emit('backlinks-note', props.note)
}

function requestGraph(): void {
  closeMenu()
  emit('graph-note', props.note)
}

function requestDuplicate(): void {
  closeMenu()
  emit('duplicate-note', props.note)
}

function requestExport(): void {
  closeMenu()
  emit('export-note', props.note)
}

function requestDelete(): void {
  closeMenu()
  emit('delete-note', props.note)
}

function moveTo(parentId: number | null): void {
  closeMenu()
  emit('move-note-to', { id: props.note.id, parentId })
}

/** 只 PATCH 标题，正文草稿不受影响；失败保留编辑态与已输入内容。 */
async function commitRename(value: string): Promise<void> {
  if (renaming.value) {
    return
  }
  if (value === props.note.title) {
    editing.value = false
    return
  }
  renaming.value = true
  let failed = false
  try {
    const detail = await store.update(props.note.id, { title: value })
    if (detail === undefined) {
      failed = true
      return
    }
    editing.value = false
    snackbar.success(t('notes.feedback.updated'))
    emit('rename-saved', detail)
  } catch (error: unknown) {
    failed = true
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  } finally {
    renaming.value = false
    // 输入框在保存中被禁用，必须等禁用解除后再把焦点交还，避免失败后焦点丢失。
    if (failed) {
      void nextTick(() => {
        editorRef.value?.focus()
      })
    }
  }
}

/** 页面级 F2 请求命中当前笔记时进入行内重命名。 */
watch(
  () => uiStore.notesRenameRequest,
  (request) => {
    if (request?.type !== 'note' || request.id !== props.note.id) {
      return
    }
    startRename()
  },
)

/** 菜单打开期间焦点在菜单内容上，单独承接 F2 让菜单里的快捷键提示可兑现。 */
function handleMenuKeydown(event: KeyboardEvent): void {
  if (!matchesPlainShortcut(event, SHORTCUTS.rename)) {
    return
  }
  event.preventDefault()
  startRename()
}

watch(menuOpen, (open) => {
  if (open) {
    window.addEventListener('keydown', handleMenuKeydown)
  } else {
    window.removeEventListener('keydown', handleMenuKeydown)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleMenuKeydown)
})
</script>

<template>
  <v-menu v-model="menuOpen" :close-on-content-click="false" context-menu location="bottom start">
    <template #activator="{ props: menuProps }">
      <div
        v-bind="menuProps"
        class="notes-tree-row notes-tree-note-row"
        :class="{ 'notes-tree-row-selected': active }"
      >
        <v-icon
          aria-hidden="true"
          class="notes-tree-drag-handle"
          :data-test="`note-drag-${note.id}`"
          icon="mdi-drag-vertical"
          size="18"
        />
        <span aria-hidden="true" class="notes-tree-toggle-spacer" />
        <template v-if="editing">
          <v-icon
            aria-hidden="true"
            class="notes-tree-inline-icon"
            color="primary"
            icon="mdi-note-text-outline"
            size="19"
          />
          <notes-tree-inline-title
            ref="editorRef"
            :initial-value="note.title"
            :label="t('notes.inlineTitle.noteLabel', { title: note.title })"
            :placeholder="t('notes.editor.titlePlaceholder')"
            :required-message="t('notes.editor.titleRequired')"
            :saving="renaming"
            :test-id="`note-title-${note.id}`"
            @cancel="cancelRename"
            @commit="commitRename"
          />
        </template>
        <button
          v-else
          :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.noteOpen, SHORTCUTS.rename)"
          class="notes-tree-select"
          :data-test="`note-select-${note.id}`"
          type="button"
          @click="emit('select', note.id)"
          @dblclick="startRename"
          @keydown.f2.prevent="startRename"
        >
          <v-icon aria-hidden="true" icon="mdi-note-text-outline" size="19" />
          <span>{{ note.title }}</span>
          <v-icon
            v-if="note.is_public"
            aria-hidden="true"
            class="notes-tree-share-icon"
            color="success"
            icon="mdi-earth"
            size="16"
            :title="t('notes.sharing.toggle.notePublicTitle', { title: note.title })"
          />
          <v-icon
            v-if="hasStyleBinding"
            aria-hidden="true"
            class="notes-tree-style-icon"
            color="primary"
            icon="mdi-palette"
            size="16"
            :title="t('notes.styles.tree.boundTitle')"
          />
          <span v-if="note.is_public" class="notes-tree-sr-only">
            {{ t('notes.styles.tree.publicTitle') }}
          </span>
          <span v-if="hasStyleBinding" class="notes-tree-sr-only">
            {{ t('notes.styles.tree.boundAria') }}
          </span>
        </button>
        <span
          v-if="active"
          :aria-label="saveStatusLabel"
          class="notes-tree-save-status"
          data-test="note-saved-indicator"
          role="img"
          :title="saveStatusLabel"
        >
          <v-icon
            aria-hidden="true"
            :color="dirty ? 'warning' : 'success'"
            icon="mdi-circle"
            size="10"
          />
        </span>
        <div class="notes-tree-actions">
          <v-btn
            :aria-label="t('notes.contextMenu.noteLabel', { title: note.title })"
            :data-test="`note-actions-${note.id}`"
            icon="mdi-dots-horizontal"
            size="small"
            variant="text"
            @click.stop="menuOpen = true"
          />
        </div>
      </div>
    </template>
    <v-list class="notes-tree-menu" density="compact" role="menu">
      <v-list-item
        :data-test="`note-menu-open-${note.id}`"
        prepend-icon="mdi-open-in-app"
        role="menuitem"
        :title="t('notes.contextMenu.open')"
        @click="openNote"
      >
        <template #append>
          <span class="notes-tree-menu-shortcut">
            {{ formatShortcutCompact(SHORTCUTS.noteOpen) }}
          </span>
        </template>
      </v-list-item>
      <v-list-item
        :data-test="`note-menu-rename-${note.id}`"
        prepend-icon="mdi-pencil-outline"
        role="menuitem"
        :title="t('notes.contextMenu.rename')"
        @click="startRename"
      >
        <template #append>
          <span class="notes-tree-menu-shortcut">
            {{ formatShortcutCompact(SHORTCUTS.rename) }}
          </span>
        </template>
      </v-list-item>
      <v-divider />
      <v-list-item
        :data-test="`note-menu-backlinks-${note.id}`"
        prepend-icon="mdi-link-variant"
        role="menuitem"
        :title="t('notes.contextMenu.backlinks')"
        @click="requestBacklinks"
      />
      <v-list-item
        :data-test="`note-menu-graph-${note.id}`"
        prepend-icon="mdi-graph-outline"
        role="menuitem"
        :title="t('notes.contextMenu.openGraph')"
        @click="requestGraph"
      />
      <v-list-item
        append-icon="mdi-chevron-right"
        :data-test="`note-menu-move-${note.id}`"
        prepend-icon="mdi-folder-move-outline"
        role="menuitem"
        :title="t('notes.contextMenu.moveTo')"
      >
        <v-menu activator="parent" location="end" submenu>
          <v-list density="compact" role="menu">
            <v-list-item
              v-for="target in moveTargets"
              :key="target.id ?? 'root'"
              :data-test="target.id === null ? 'note-move-to-root' : `note-move-to-${target.id}`"
              :disabled="target.disabled"
              :prepend-icon="target.icon"
              role="menuitem"
              :title="target.title"
              @click="moveTo(target.id)"
            />
          </v-list>
        </v-menu>
      </v-list-item>
      <v-list-item
        :data-test="`note-menu-duplicate-${note.id}`"
        prepend-icon="mdi-content-copy"
        role="menuitem"
        :title="t('notes.contextMenu.duplicate')"
        @click="requestDuplicate"
      />
      <v-divider />
      <v-list-item
        :data-test="`note-menu-style-${note.id}`"
        prepend-icon="mdi-palette-outline"
        role="menuitem"
        :title="t('notes.contextMenu.styles')"
        @click="requestStyle"
      />
      <v-list-item
        :data-test="`note-menu-export-${note.id}`"
        prepend-icon="mdi-download-outline"
        role="menuitem"
        :title="t('notes.contextMenu.exportMarkdown')"
        @click="requestExport"
      />
      <v-divider />
      <v-list-item
        base-color="error"
        :data-test="`note-menu-delete-${note.id}`"
        :disabled="saving"
        prepend-icon="mdi-delete-outline"
        role="menuitem"
        :title="t('notes.contextMenu.deleteNote')"
        @click="requestDelete"
      />
    </v-list>
  </v-menu>
</template>

<style scoped>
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

.notes-tree-drag-handle {
  flex-shrink: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: grab;
  touch-action: none;
  opacity: 0;
  transition: opacity 120ms ease;
}

.notes-tree-row:hover .notes-tree-drag-handle,
.notes-tree-row:focus-within .notes-tree-drag-handle {
  opacity: 1;
}

.notes-tree-toggle-spacer {
  flex-shrink: 0;
  width: 24px;
}

/* 编辑态图标与 28px 输入框垂直居中对齐，错误行换行时仍贴住输入框。 */
.notes-tree-inline-icon {
  flex-shrink: 0;
  align-self: flex-start;
  margin-block-start: 5px;
}

.notes-tree-save-status {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: var(--v-style-spacing-4);
}

.notes-tree-share-icon,
.notes-tree-style-icon {
  flex-shrink: 0;
}

.notes-tree-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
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

  /* 笔记行用 Space 打开时浏览器会按键盘激活加 focus-visible 边框，
     与整行选中高亮叠加显得突兀，这里去掉；选中态由行高亮体现。 */
  &:focus-visible {
    outline: none;
  }
}

.notes-tree-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  opacity: 0;
  transition: opacity 120ms ease;
}

.notes-tree-row:hover .notes-tree-actions,
.notes-tree-row:focus-within .notes-tree-actions {
  opacity: 1;
}

.notes-tree-menu {
  min-width: 240px;
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);
  box-shadow: var(--v-style-shadow-overlay);
}

.notes-tree-menu-shortcut {
  font-family: monospace;
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
}

@media (hover: none) {
  .notes-tree-actions,
  .notes-tree-drag-handle {
    opacity: 1;
  }

  .notes-tree-row {
    min-height: 44px;
  }
}
</style>
