<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { type DraggableEvent, VueDraggable } from 'vue-draggable-plus'

import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'
import NotesTreeFolderRow from '@/components/notes/NotesTreeFolderRow.vue'
import NotesTreeInlineTitle from '@/components/notes/NotesTreeInlineTitle.vue'
import NotesTreeNoteRow from '@/components/notes/NotesTreeNoteRow.vue'
import { useNotesStore } from '@/stores/notes'
import {
  isFolderParentInvalid,
  type NotesTreeEntry,
  type NotesTreeMove,
  type NotesTreeMoveTarget,
} from '@/utils/notes'

interface DragMoveEvent {
  dragged: HTMLElement
  to: HTMLElement
}

const props = withDefaults(
  defineProps<{
    activeNoteId: number | null
    collapsedFolderIds: ReadonlySet<number>
    creating: boolean
    dirty: boolean
    disabled: boolean
    dragging: boolean
    entries: readonly NotesTreeEntry[]
    folderDraftFocusToken?: number
    folderDraftParentId?: number | null
    folderDraftSaving?: boolean
    parentId: number | null
    saving: boolean
    selectedFolderId: number | null
  }>(),
  {
    folderDraftFocusToken: 0,
    folderDraftParentId: null,
    folderDraftSaving: false,
  },
)

const emit = defineEmits<{
  'create-folder': [parentId: number | null]
  'create-note': [folderId: number]
  'delete-folder': [folder: Folder]
  'delete-note': [note: Note]
  'drag-end': []
  'drag-start': []
  'duplicate-note': [note: Note]
  'export-folder': [folder: Folder]
  'export-note': [note: Note]
  'folder-draft-cancel': []
  'folder-draft-commit': [parentId: number, name: string]
  move: [payload: NotesTreeMove]
  'move-folder-to': [payload: NotesTreeMoveTarget]
  'move-note-to': [payload: NotesTreeMoveTarget]
  'note-renamed': [note: Note]
  'plugins-folder': [folder: Folder]
  'plugins-note': [note: Note]
  'select-folder': [id: number]
  'select-note': [id: number]
  'toggle-folder': [id: number]
}>()

defineOptions({ name: 'NotesTreeLevel' })

const { t } = useI18n()
const store = useNotesStore()
const localEntries = ref<NotesTreeEntry[]>([])
const folderDraftEditorRef = ref<InstanceType<typeof NotesTreeInlineTitle> | null>(null)

watch(
  () => props.entries,
  (entries) => {
    localEntries.value = [...entries]
  },
  { immediate: true },
)

/** 提交失败后父级会推进该 token，等保存态解除再把焦点交还草稿输入框。 */
watch(
  () => props.folderDraftFocusToken,
  () => {
    void nextTick(() => {
      folderDraftEditorRef.value?.focus()
    })
  },
)

function isCollapsed(folderId: number): boolean {
  return props.collapsedFolderIds.has(folderId) && !props.dragging
}

/** 草稿行只属于某个具体文件夹层级，根层级（parentId 为 null）不允许行内创建。 */
function submitFolderDraft(name: string): void {
  if (props.parentId === null) {
    return
  }
  emit('folder-draft-commit', props.parentId, name)
}

function forwardFolderDraftCommit(draftParentId: number, name: string): void {
  emit('folder-draft-commit', draftParentId, name)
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
  <div
    v-if="folderDraftParentId !== null && folderDraftParentId === parentId"
    class="notes-tree-row notes-tree-draft-row"
    data-test="folder-draft-row"
  >
    <span aria-hidden="true" class="notes-tree-draft-handle-spacer" />
    <span aria-hidden="true" class="notes-tree-draft-toggle-spacer" />
    <v-icon
      aria-hidden="true"
      class="notes-tree-draft-icon"
      color="primary"
      icon="mdi-folder-outline"
      size="19"
    />
    <notes-tree-inline-title
      ref="folderDraftEditorRef"
      :initial-value="''"
      :label="t('notes.inlineTitle.folderDraftLabel')"
      :placeholder="t('notes.folders.name')"
      :required-message="t('notes.folders.nameRequired')"
      :saving="folderDraftSaving"
      test-id="folder-draft-title"
      @cancel="emit('folder-draft-cancel')"
      @commit="submitFolderDraft"
    />
  </div>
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
        <notes-tree-folder-row
          :collapsed="isCollapsed(entry.folder.id)"
          :folder="entry.folder"
          :selected="selectedFolderId === entry.folder.id"
          @create-folder="emit('create-folder', $event)"
          @create-note="emit('create-note', $event)"
          @delete-folder="emit('delete-folder', $event)"
          @export-folder="emit('export-folder', $event)"
          @move-folder-to="emit('move-folder-to', $event)"
          @plugins-folder="emit('plugins-folder', $event)"
          @select="emit('select-folder', $event)"
          @toggle="emit('toggle-folder', $event)"
        />
        <notes-tree-level
          v-if="!isCollapsed(entry.folder.id)"
          :active-note-id="activeNoteId"
          :collapsed-folder-ids="collapsedFolderIds"
          :creating="creating"
          :dirty="dirty"
          :disabled="disabled"
          :dragging="dragging"
          :entries="entry.folderEntries"
          :folder-draft-focus-token="folderDraftFocusToken"
          :folder-draft-parent-id="folderDraftParentId"
          :folder-draft-saving="folderDraftSaving"
          :parent-id="entry.folder.id"
          :saving="saving"
          :selected-folder-id="selectedFolderId"
          @create-folder="emit('create-folder', $event)"
          @create-note="emit('create-note', $event)"
          @delete-folder="emit('delete-folder', $event)"
          @delete-note="emit('delete-note', $event)"
          @drag-end="emit('drag-end')"
          @drag-start="emit('drag-start')"
          @duplicate-note="emit('duplicate-note', $event)"
          @export-folder="emit('export-folder', $event)"
          @export-note="emit('export-note', $event)"
          @folder-draft-cancel="emit('folder-draft-cancel')"
          @folder-draft-commit="forwardFolderDraftCommit"
          @move="emit('move', $event)"
          @move-folder-to="emit('move-folder-to', $event)"
          @move-note-to="emit('move-note-to', $event)"
          @note-renamed="emit('note-renamed', $event)"
          @plugins-folder="emit('plugins-folder', $event)"
          @plugins-note="emit('plugins-note', $event)"
          @select-folder="emit('select-folder', $event)"
          @select-note="emit('select-note', $event)"
          @toggle-folder="emit('toggle-folder', $event)"
        />
      </template>
      <notes-tree-note-row
        v-else
        :active="activeNoteId === entry.note.id && !creating"
        :dirty="dirty"
        :note="entry.note"
        :saving="saving"
        @delete-note="emit('delete-note', $event)"
        @duplicate-note="emit('duplicate-note', $event)"
        @export-note="emit('export-note', $event)"
        @move-note-to="emit('move-note-to', $event)"
        @plugins-note="emit('plugins-note', $event)"
        @rename-saved="emit('note-renamed', $event)"
        @select="emit('select-note', $event)"
      />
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

/* 草稿文件夹行与正式行同高、同内边距，仅用 primary 底色标记正在新建。 */
.notes-tree-draft-row {
  display: flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
  min-width: 0;
  min-height: 32px;

  /* 与同级子项列表的左缩进一致，草稿名对齐新建后的文件夹行。 */
  padding-inline: var(--v-style-spacing-4) var(--v-style-spacing-1);
  color: rgb(var(--v-theme-primary));
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
  border-radius: var(--v-style-radius-md);
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-primary));
}

/* 占位对齐正式行的拖拽柄与折叠按钮，保证草稿名称与已有文件夹名左对齐。 */
.notes-tree-draft-handle-spacer {
  flex-shrink: 0;
  width: 18px;
}

.notes-tree-draft-toggle-spacer {
  flex-shrink: 0;
  width: 24px;
}

.notes-tree-draft-icon {
  flex-shrink: 0;
  align-self: flex-start;
  margin-block-start: 5px;
}
</style>
