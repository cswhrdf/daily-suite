<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { type DraggableEvent, VueDraggable } from 'vue-draggable-plus'
import { useI18n } from 'vue-i18n'

import type { Folder } from '@/api/folders'
import { useNotesStore } from '@/stores/notes'
import { isFolderParentInvalid, type NotesTreeEntry, type NotesTreeMove } from '@/utils/notes'

interface DragMoveEvent {
  dragged: HTMLElement
  to: HTMLElement
}

const props = defineProps<{
  activeNoteId: number | null
  collapsedFolderIds: ReadonlySet<number>
  creating: boolean
  dirty: boolean
  disabled: boolean
  dragging: boolean
  entries: readonly NotesTreeEntry[]
  parentId: number | null
  selectedFolderId: number | null
}>()

const emit = defineEmits<{
  'create-folder': [parentId: number | null]
  'delete-folder': [folder: Folder]
  'drag-end': []
  'drag-start': []
  move: [payload: NotesTreeMove]
  'plugins-folder': [folder: Folder]
  'rename-folder': [folder: Folder]
  'select-folder': [id: number]
  'select-note': [id: number]
  'toggle-folder': [id: number]
}>()

defineOptions({ name: 'NotesTreeLevel' })

const { t } = useI18n()
const store = useNotesStore()
const localEntries = ref<NotesTreeEntry[]>([])

watch(
  () => props.entries,
  (entries) => {
    localEntries.value = [...entries]
  },
  { immediate: true },
)

function folderToggleLabel(folder: Folder): string {
  if (isCollapsed(folder.id)) {
    return t('notes.folders.expand', { name: folder.name })
  }
  return t('notes.folders.collapse', { name: folder.name })
}

function isCollapsed(folderId: number): boolean {
  return props.collapsedFolderIds.has(folderId) && !props.dragging
}

function targetParent(element: HTMLElement): number | null | undefined {
  const raw = element.dataset['parentId']
  if (raw === undefined) {
    return undefined
  }
  if (raw === '') {
    return null
  }
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : undefined
}

/** 文件夹不能落入自身后代；笔记只需落在合法的根目录或文件夹容器。 */
function canMove(event: DragMoveEvent): boolean {
  if (event.dragged.dataset['nodeType'] !== 'folder') {
    return true
  }
  const folderId = Number(event.dragged.dataset['nodeId'])
  const parentId = targetParent(event.to)
  if (!Number.isInteger(folderId) || parentId === undefined) {
    return false
  }
  return !isFolderParentInvalid(store.folders, folderId, parentId)
}

/** 从目标容器真实 DOM 读取落点顺序，避免跨递归列表时误用源数组。 */
async function finishMove(event: DraggableEvent): Promise<void> {
  if (event.from === event.to && event.oldIndex === event.newIndex) {
    return
  }
  const type = event.item.dataset['nodeType']
  const id = Number(event.item.dataset['nodeId'])
  const parentId = targetParent(event.to)
  if ((type !== 'folder' && type !== 'note') || !Number.isInteger(id) || parentId === undefined) {
    return
  }
  // vue-draggable-plus 在 end 前会暂时移除拖动项，等待 localEntries 渲染出最终顺序。
  await nextTick()
  const orderedIds = Array.from(event.to.children).flatMap((child) => {
    if (!(child instanceof HTMLElement) || child.dataset['nodeType'] !== type) {
      return []
    }
    const childId = Number(child.dataset['nodeId'])
    return Number.isInteger(childId) && childId > 0 ? [childId] : []
  })
  if (!orderedIds.includes(id)) {
    return
  }
  emit('drag-end')
  emit('move', { type, id, parentId, orderedIds })
}

defineExpose({ canMove, finishMove, targetParent })
</script>

<template>
  <vue-draggable
    v-model="localEntries"
    :animation="180"
    class="notes-tree-level"
    :class="{ 'notes-tree-level-root': parentId === null }"
    :data-parent-id="parentId ?? ''"
    :data-test="parentId === null ? 'notes-tree-root' : `notes-tree-folder-${parentId}`"
    :delay="120"
    delay-on-touch-only
    :disabled="disabled"
    drag-class="notes-tree-dragging"
    ghost-class="notes-tree-ghost"
    group="notes-tree"
    handle=".notes-tree-drag-handle"
    item-key="key"
    scroll
    :scroll-sensitivity="60"
    :scroll-speed="12"
    :touch-start-threshold="6"
    @end="finishMove"
    @move="canMove"
    @start="emit('drag-start')"
  >
    <div
      v-for="entry in localEntries"
      :key="entry.key"
      class="notes-tree-node"
      :data-node-id="entry.id"
      :data-node-type="entry.type"
    >
      <template v-if="entry.type === 'folder'">
        <div
          class="notes-tree-row"
          :class="{ 'notes-tree-row-selected': selectedFolderId === entry.folder.id }"
        >
          <v-icon
            aria-hidden="true"
            class="notes-tree-drag-handle"
            :data-test="`folder-drag-${entry.folder.id}`"
            icon="mdi-drag-vertical"
            size="18"
          />
          <v-btn
            :aria-expanded="!isCollapsed(entry.folder.id)"
            :aria-label="folderToggleLabel(entry.folder)"
            class="notes-tree-toggle"
            :data-test="`folder-toggle-${entry.folder.id}`"
            :icon="isCollapsed(entry.folder.id) ? 'mdi-chevron-right' : 'mdi-chevron-down'"
            size="x-small"
            variant="text"
            @click.stop="emit('toggle-folder', entry.folder.id)"
          />
          <button
            class="notes-tree-select"
            :data-test="`folder-select-${entry.folder.id}`"
            type="button"
            @click="emit('select-folder', entry.folder.id)"
          >
            <v-icon
              aria-hidden="true"
              :icon="
                isCollapsed(entry.folder.id) ? 'mdi-folder-outline' : 'mdi-folder-open-outline'
              "
              size="19"
            />
            <span>{{ entry.folder.name }}</span>
          </button>
          <div class="notes-tree-actions">
            <v-btn
              :aria-label="t('notes.folders.createChild', { name: entry.folder.name })"
              :data-test="`folder-create-child-${entry.folder.id}`"
              icon="mdi-plus"
              size="small"
              variant="text"
              @click.stop="emit('create-folder', entry.folder.id)"
            />
            <v-menu location="bottom end">
              <template #activator="{ props: menuProps }">
                <v-btn
                  v-bind="menuProps"
                  :aria-label="t('notes.folders.more', { name: entry.folder.name })"
                  :data-test="`folder-actions-${entry.folder.id}`"
                  icon="mdi-dots-horizontal"
                  size="small"
                  variant="text"
                  @click.stop
                />
              </template>
              <v-list density="compact" role="group">
                <v-list-item
                  :data-test="`folder-edit-${entry.folder.id}`"
                  prepend-icon="mdi-pencil-outline"
                  :title="t('notes.folders.renameAction')"
                  @click="emit('rename-folder', entry.folder)"
                />
                <v-list-item
                  :data-test="`folder-plugins-${entry.folder.id}`"
                  prepend-icon="mdi-tune-variant"
                  :title="t('notes.folders.pluginsAction')"
                  @click="emit('plugins-folder', entry.folder)"
                />
                <v-list-item
                  :data-test="`folder-delete-${entry.folder.id}`"
                  prepend-icon="mdi-delete-outline"
                  :title="t('notes.folders.deleteAction')"
                  @click="emit('delete-folder', entry.folder)"
                />
              </v-list>
            </v-menu>
          </div>
        </div>
        <notes-tree-level
          v-if="!isCollapsed(entry.folder.id)"
          :active-note-id="activeNoteId"
          :collapsed-folder-ids="collapsedFolderIds"
          :creating="creating"
          :dirty="dirty"
          :disabled="disabled"
          :dragging="dragging"
          :entries="entry.folderEntries"
          :parent-id="entry.folder.id"
          :selected-folder-id="selectedFolderId"
          @create-folder="emit('create-folder', $event)"
          @delete-folder="emit('delete-folder', $event)"
          @drag-end="emit('drag-end')"
          @drag-start="emit('drag-start')"
          @move="emit('move', $event)"
          @plugins-folder="emit('plugins-folder', $event)"
          @rename-folder="emit('rename-folder', $event)"
          @select-folder="emit('select-folder', $event)"
          @select-note="emit('select-note', $event)"
          @toggle-folder="emit('toggle-folder', $event)"
        />
      </template>
      <div
        v-else
        class="notes-tree-row notes-tree-note-row"
        :class="{
          'notes-tree-row-selected': activeNoteId === entry.note.id && !creating,
        }"
      >
        <v-icon
          aria-hidden="true"
          class="notes-tree-drag-handle"
          :data-test="`note-drag-${entry.note.id}`"
          icon="mdi-drag-vertical"
          size="18"
        />
        <span aria-hidden="true" class="notes-tree-toggle-spacer" />
        <button
          class="notes-tree-select"
          :data-test="`note-select-${entry.note.id}`"
          type="button"
          @click="emit('select-note', entry.note.id)"
        >
          <v-icon aria-hidden="true" icon="mdi-note-text-outline" size="19" />
          <span>{{ entry.note.title }}</span>
        </button>
        <span
          v-if="activeNoteId === entry.note.id && !creating"
          :aria-label="dirty ? t('notes.editor.unsaved') : t('notes.editor.saved')"
          class="notes-tree-save-status"
          data-test="note-saved-indicator"
          role="img"
          :title="dirty ? t('notes.editor.unsaved') : t('notes.editor.saved')"
        >
          <v-icon
            aria-hidden="true"
            :color="dirty ? 'warning' : 'success'"
            icon="mdi-circle"
            size="10"
          />
        </span>
      </div>
    </div>
  </vue-draggable>
</template>

<style scoped lang="scss">
.notes-tree-level {
  min-height: 28px;
  padding-inline-start: var(--v-style-spacing-4);
}

.notes-tree-level-root {
  min-height: 100%;
  padding-inline-start: 0;
}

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

.notes-tree-toggle-spacer {
  flex-shrink: 0;
  width: 24px;
}

.notes-tree-save-status {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: var(--v-style-spacing-4);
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

  &:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: -2px;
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
