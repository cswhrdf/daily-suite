<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import NotesTreeInlineTitle from '@/components/notes/NotesTreeInlineTitle.vue'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useUiStore } from '@/stores/ui'
import { isFolderParentInvalid, type NotesTreeMoveTarget } from '@/utils/notes'
import {
  ariaKeyshortcuts,
  formatShortcutCompact,
  matchesPlainShortcut,
  SHORTCUTS,
} from '@/utils/shortcuts'

const props = defineProps<{
  collapsed: boolean
  folder: Folder
  selected: boolean
}>()

const emit = defineEmits<{
  'create-folder': [parentId: number | null]
  'create-note': [folderId: number]
  'delete-folder': [folder: Folder]
  'export-folder': [folder: Folder]
  'move-folder-to': [payload: NotesTreeMoveTarget]
  select: [id: number]
  'style-folder': [folder: Folder]
  toggle: [id: number]
}>()

const { t } = useI18n()
const store = useNotesStore()
const uiStore = useUiStore()
const snackbar = useSnackbar()
const editing = ref(false)
const menuOpen = ref(false)
const renaming = ref(false)
const togglingShare = ref(false)
const editorRef = ref<InstanceType<typeof NotesTreeInlineTitle> | null>(null)

const toggleLabel = computed(() =>
  props.collapsed
    ? t('notes.folders.expand', { name: props.folder.name })
    : t('notes.folders.collapse', { name: props.folder.name }),
)
const hasStyleBinding = computed(() => (props.folder.style_ids ?? []).length > 0)
const toggleActionTitle = computed(() =>
  props.collapsed ? t('notes.contextMenu.expand') : t('notes.contextMenu.collapse'),
)

/** 移动目标：根目录加文件夹树，自身与全部后代不可选。 */
const moveTargets = computed(() => [
  {
    id: null as number | null,
    title: t('notes.folders.root'),
    icon: 'mdi-file-tree-outline',
    disabled: props.folder.parent_id === null,
  },
  ...store.flatFolders.map(({ folder, depth }) => ({
    id: folder.id,
    title: `${'　'.repeat(depth)}${folder.name}`,
    icon: 'mdi-folder-outline',
    disabled: isFolderParentInvalid(store.folders, props.folder.id, folder.id),
  })),
])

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

function toggleFolder(): void {
  closeMenu()
  emit('toggle', props.folder.id)
}

/** 单击文件夹名：选中该文件夹并切换展开/折叠；双击与 F2 仍保留重命名入口。 */
function toggleOrSelect(): void {
  emit('select', props.folder.id)
  emit('toggle', props.folder.id)
}

function requestCreateFolder(): void {
  closeMenu()
  emit('create-folder', props.folder.id)
}

function requestCreateNote(): void {
  closeMenu()
  emit('create-note', props.folder.id)
}

function requestStyle(): void {
  closeMenu()
  emit('style-folder', props.folder)
}

function requestExport(): void {
  closeMenu()
  emit('export-folder', props.folder)
}

function requestDelete(): void {
  closeMenu()
  emit('delete-folder', props.folder)
}

/** 切换文件夹自身的公开状态；失败的提示与回滚由 row 统一处理。 */
async function toggleShare(): Promise<void> {
  closeMenu()
  togglingShare.value = true
  try {
    await store.updateFolder(props.folder.id, { is_public: !props.folder.is_public })
  } catch (error: unknown) {
    snackbar.rollback(t('notes.feedback.rollback', { message: (error as ApiError).message }))
  } finally {
    togglingShare.value = false
  }
}

function moveTo(parentId: number | null): void {
  closeMenu()
  emit('move-folder-to', { id: props.folder.id, parentId })
}

/** 只 PATCH 名称；失败保留编辑态与已输入内容。 */
async function commitRename(value: string): Promise<void> {
  if (renaming.value) {
    return
  }
  if (value === props.folder.name) {
    editing.value = false
    return
  }
  renaming.value = true
  let failed = false
  try {
    const updated = await store.updateFolder(props.folder.id, { name: value })
    if (updated === undefined) {
      failed = true
      return
    }
    editing.value = false
    snackbar.success(t('notes.feedback.folderUpdated'))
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

/** 页面级 F2 请求命中当前文件夹时进入行内重命名。 */
watch(
  () => uiStore.notesRenameRequest,
  (request) => {
    if (request?.type !== 'folder' || request.id !== props.folder.id) {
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
        class="notes-tree-row"
        :class="{ 'notes-tree-row-selected': selected }"
      >
        <v-icon
          aria-hidden="true"
          class="notes-tree-drag-handle"
          :data-test="`folder-drag-${folder.id}`"
          icon="mdi-drag-vertical"
          size="18"
        />
        <v-btn
          :aria-expanded="!collapsed"
          :aria-label="toggleLabel"
          class="notes-tree-toggle"
          :data-test="`folder-toggle-${folder.id}`"
          :icon="collapsed ? 'mdi-chevron-right' : 'mdi-chevron-down'"
          size="x-small"
          variant="text"
          @click.stop="emit('toggle', folder.id)"
        />
        <template v-if="editing">
          <v-icon
            aria-hidden="true"
            class="notes-tree-inline-icon"
            color="primary"
            :icon="collapsed ? 'mdi-folder-outline' : 'mdi-folder-open-outline'"
            size="19"
          />
          <notes-tree-inline-title
            ref="editorRef"
            :initial-value="folder.name"
            :label="t('notes.inlineTitle.folderLabel', { name: folder.name })"
            :placeholder="t('notes.folders.name')"
            :required-message="t('notes.folders.nameRequired')"
            :saving="renaming"
            :test-id="`folder-name-${folder.id}`"
            @cancel="cancelRename"
            @commit="commitRename"
          />
        </template>
        <button
          v-else
          :aria-keyshortcuts="ariaKeyshortcuts(SHORTCUTS.folderToggle, SHORTCUTS.rename)"
          class="notes-tree-select"
          :data-test="`folder-select-${folder.id}`"
          type="button"
          @click="toggleOrSelect"
          @dblclick="startRename"
          @keydown.f2.prevent="startRename"
        >
          <v-icon
            aria-hidden="true"
            :icon="collapsed ? 'mdi-folder-outline' : 'mdi-folder-open-outline'"
            size="19"
          />
          <span>{{ folder.name }}</span>
          <v-icon
            v-if="folder.is_public"
            aria-hidden="true"
            class="notes-tree-share-icon"
            color="success"
            icon="mdi-earth"
            size="16"
            :title="t('notes.sharing.toggle.folderPublicTitle', { name: folder.name })"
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
          <span v-if="folder.is_public" class="notes-tree-sr-only">
            {{ t('notes.styles.tree.publicTitle') }}
          </span>
          <span v-if="hasStyleBinding" class="notes-tree-sr-only">
            {{ t('notes.styles.tree.boundAria') }}
          </span>
        </button>
        <div class="notes-tree-actions">
          <v-btn
            :aria-label="t('notes.folders.createNote', { name: folder.name })"
            :data-test="`folder-create-note-${folder.id}`"
            icon="mdi-note-plus-outline"
            size="small"
            variant="text"
            @click.stop="emit('create-note', folder.id)"
          />
          <v-btn
            :aria-label="t('notes.folders.createChild', { name: folder.name })"
            :data-test="`folder-create-child-${folder.id}`"
            icon="mdi-folder-plus-outline"
            size="small"
            variant="text"
            @click.stop="emit('create-folder', folder.id)"
          />
          <v-btn
            :aria-label="t('notes.contextMenu.folderLabel', { name: folder.name })"
            :data-test="`folder-actions-${folder.id}`"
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
        :data-test="`folder-menu-toggle-${folder.id}`"
        :prepend-icon="collapsed ? 'mdi-unfold-more-horizontal' : 'mdi-unfold-less-horizontal'"
        role="menuitem"
        :title="toggleActionTitle"
        @click="toggleFolder"
      >
        <template #append>
          <span class="notes-tree-menu-shortcut">
            {{ formatShortcutCompact(SHORTCUTS.folderToggle) }}
          </span>
        </template>
      </v-list-item>
      <v-list-item
        :data-test="`folder-menu-rename-${folder.id}`"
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
        :data-test="`folder-menu-create-folder-${folder.id}`"
        prepend-icon="mdi-folder-plus-outline"
        role="menuitem"
        :title="t('notes.contextMenu.createFolder')"
        @click="requestCreateFolder"
      />
      <v-list-item
        :data-test="`folder-menu-create-note-${folder.id}`"
        prepend-icon="mdi-note-plus-outline"
        role="menuitem"
        :title="t('notes.contextMenu.createNote')"
        @click="requestCreateNote"
      >
        <template #append>
          <span class="notes-tree-menu-shortcut">
            {{ formatShortcutCompact(SHORTCUTS.notesNew) }}
          </span>
        </template>
      </v-list-item>
      <v-divider />
      <v-list-item
        append-icon="mdi-chevron-right"
        :data-test="`folder-menu-move-${folder.id}`"
        prepend-icon="mdi-folder-move-outline"
        role="menuitem"
        :title="t('notes.contextMenu.moveTo')"
      >
        <v-menu activator="parent" location="end" submenu>
          <v-list density="compact" role="menu">
            <v-list-item
              v-for="target in moveTargets"
              :key="target.id ?? 'root'"
              :data-test="
                target.id === null ? 'folder-move-to-root' : `folder-move-to-${target.id}`
              "
              :disabled="target.disabled"
              :prepend-icon="target.icon"
              role="menuitem"
              :title="target.title"
              @click="moveTo(target.id)"
            />
          </v-list>
        </v-menu>
      </v-list-item>
      <v-divider />
      <v-list-item
        :data-test="`folder-menu-style-${folder.id}`"
        prepend-icon="mdi-palette-outline"
        role="menuitem"
        :title="t('notes.contextMenu.styles')"
        @click="requestStyle"
      />
      <v-list-item
        :data-test="`folder-menu-share-${folder.id}`"
        :disabled="togglingShare"
        :prepend-icon="folder.is_public ? 'mdi-lock-outline' : 'mdi-earth'"
        role="menuitem"
        :title="
          folder.is_public
            ? t('notes.sharing.toggle.makePrivate')
            : t('notes.sharing.toggle.makePublic')
        "
        @click="toggleShare"
      >
        <template #append>
          <v-chip
            :color="folder.is_public ? 'success' : 'on-surface-variant'"
            size="x-small"
            variant="tonal"
          >
            {{
              folder.is_public
                ? t('notes.sharing.toggle.public')
                : t('notes.sharing.toggle.private')
            }}
          </v-chip>
        </template>
      </v-list-item>
      <v-list-item
        :data-test="`folder-menu-export-${folder.id}`"
        prepend-icon="mdi-folder-download-outline"
        role="menuitem"
        :title="t('notes.contextMenu.exportFolder')"
        @click="requestExport"
      />
      <v-divider />
      <v-list-item
        base-color="error"
        :data-test="`folder-menu-delete-${folder.id}`"
        prepend-icon="mdi-delete-outline"
        role="menuitem"
        :title="t('notes.contextMenu.deleteFolder')"
        @click="requestDelete"
      />
    </v-list>
  </v-menu>
</template>

<style scoped lang="scss">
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

.notes-tree-toggle {
  flex-shrink: 0;
}

/* 编辑态图标与 28px 输入框垂直居中对齐，错误行换行时仍贴住输入框。 */
.notes-tree-inline-icon {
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

  /* 文件夹行用 Space 展开/折叠时浏览器会按键盘激活加 focus-visible 边框，
     与整行选中高亮叠加显得突兀，这里去掉；选中态由行高亮体现。 */
  &:focus-visible {
    outline: none;
  }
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
