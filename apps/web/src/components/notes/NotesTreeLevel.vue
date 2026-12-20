<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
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
    folderDraftOpen?: boolean
    folderDraftParentId?: number | null
    folderDraftSaving?: boolean
    noteDraftEditing?: boolean
    noteDraftFolderId?: number | null
    noteDraftInvalid?: boolean
    noteDraftTitle?: string
    parentId: number | null
    saving: boolean
    selectedFolderId: number | null
  }>(),
  {
    folderDraftFocusToken: 0,
    folderDraftOpen: false,
    folderDraftParentId: null,
    folderDraftSaving: false,
    noteDraftEditing: false,
    noteDraftFolderId: null,
    noteDraftInvalid: false,
    noteDraftTitle: '',
  },
)

const emit = defineEmits<{
  'backlinks-note': [note: Note]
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
  'folder-draft-commit': [parentId: number | null, name: string]
  'graph-note': [note: Note]
  move: [payload: NotesTreeMove]
  'move-folder-to': [payload: NotesTreeMoveTarget]
  'move-note-to': [payload: NotesTreeMoveTarget]
  'note-draft-cancel': []
  'note-draft-commit': [title: string]
  'note-draft-edit': []
  'note-draft-input': []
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
const noteDraftLabel = computed(() =>
  props.noteDraftTitle.trim() === '' ? t('notes.editor.titlePlaceholder') : props.noteDraftTitle,
)
/** 根级草稿存在时为空根列表不渲染空拖放区，避免把草稿行挤到滚动视图最底部。 */
const rootDraftVisible = computed(
  () =>
    props.parentId === null &&
    ((props.creating && props.noteDraftFolderId === null) ||
      (props.folderDraftOpen && props.folderDraftParentId === null)),
)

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

/** 草稿行只属于目标层级：根级（parentId 为 null）与子文件夹一样允许行内创建。 */
function submitFolderDraft(name: string): void {
  emit('folder-draft-commit', props.parentId, name)
}

function forwardFolderDraftCommit(draftParentId: number | null, name: string): void {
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
    v-if="folderDraftOpen && folderDraftParentId === parentId"
    class="notes-tree-row notes-tree-draft-row"
    :class="{ 'notes-tree-folder-draft-indented': parentId !== null }"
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
    v-if="localEntries.length > 0 || !rootDraftVisible"
    v-model="localEntries"
    :animation="180"
    class="notes-tree-level"
    :class="{
      'notes-tree-level-root': parentId === null,
      'notes-tree-level-root-empty': parentId === null && localEntries.length === 0,
    }"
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
          :folder-draft-open="folderDraftOpen"
          :folder-draft-parent-id="folderDraftParentId"
          :folder-draft-saving="folderDraftSaving"
          :note-draft-editing="noteDraftEditing"
          :note-draft-folder-id="noteDraftFolderId"
          :note-draft-invalid="noteDraftInvalid"
          :note-draft-title="noteDraftTitle"
          :parent-id="entry.folder.id"
          :saving="saving"
          :selected-folder-id="selectedFolderId"
          @backlinks-note="emit('backlinks-note', $event)"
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
          @graph-note="emit('graph-note', $event)"
          @move="emit('move', $event)"
          @move-folder-to="emit('move-folder-to', $event)"
          @move-note-to="emit('move-note-to', $event)"
          @note-draft-cancel="emit('note-draft-cancel')"
          @note-draft-commit="emit('note-draft-commit', $event)"
          @note-draft-edit="emit('note-draft-edit')"
          @note-draft-input="emit('note-draft-input')"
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
        @backlinks-note="emit('backlinks-note', $event)"
        @delete-note="emit('delete-note', $event)"
        @duplicate-note="emit('duplicate-note', $event)"
        @export-note="emit('export-note', $event)"
        @graph-note="emit('graph-note', $event)"
        @move-note-to="emit('move-note-to', $event)"
        @plugins-note="emit('plugins-note', $event)"
        @rename-saved="emit('note-renamed', $event)"
        @select="emit('select-note', $event)"
      />
    </div>
  </vue-draggable>
  <div
    v-if="creating && noteDraftFolderId === parentId"
    class="notes-tree-row notes-tree-note-row notes-tree-row-selected"
    :class="{ 'notes-tree-note-draft-indented': parentId !== null }"
    data-test="note-draft-row"
  >
    <span aria-hidden="true" class="notes-tree-draft-handle-spacer" />
    <span aria-hidden="true" class="notes-tree-toggle-spacer" />
    <template v-if="noteDraftEditing">
      <v-icon
        aria-hidden="true"
        class="notes-draft-inline-icon"
        color="primary"
        icon="mdi-note-text-outline"
        size="19"
      />
      <notes-tree-inline-title
        :initial-value="noteDraftTitle"
        :invalid="noteDraftInvalid"
        :label="t('notes.inlineTitle.draftLabel')"
        :placeholder="t('notes.editor.titlePlaceholder')"
        :required-message="t('notes.editor.titleRequired')"
        test-id="note-draft-title"
        @cancel="emit('note-draft-cancel')"
        @commit="emit('note-draft-commit', $event)"
        @input="emit('note-draft-input')"
      />
    </template>
    <button
      v-else
      class="notes-tree-select"
      data-test="note-draft-select"
      type="button"
      @click="emit('note-draft-edit')"
      @dblclick="emit('note-draft-edit')"
    >
      <v-icon aria-hidden="true" icon="mdi-note-text-outline" size="19" />
      <span>{{ noteDraftLabel }}</span>
    </button>
  </div>
</template>

<style scoped lang="scss">
.notes-tree-level {
  min-height: 28px;
  padding-inline-start: var(--v-style-spacing-4);
}

.notes-tree-level-root {
  padding-inline-start: 0;
}

/* 根级只有在空列表时才占满高度作为拖放目标；有内容时按内容高度，
   让草稿行紧邻现有条目，而不是被挤到滚动视图的最底部。 */
.notes-tree-level-root-empty {
  min-height: 100%;
}

/* 草稿文件夹行与正式行同高、同内边距，仅用 primary 底色标记正在新建。 */
.notes-tree-draft-row {
  display: flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
  min-width: 0;
  min-height: 32px;
  padding-inline-end: var(--v-style-spacing-1);
  color: rgb(var(--v-theme-primary));
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
  border-radius: var(--v-style-radius-md);
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-primary));
}

/* 嵌套层的文件夹草稿行与同级子项列表的左缩进一致，草稿名对齐新建后的文件夹行；
   根级草稿行保持无左缩进，与根级文件夹行对齐。 */
.notes-tree-folder-draft-indented {
  padding-inline-start: var(--v-style-spacing-4);
}

/* 占位对齐正式行的拖拽柄与折叠按钮，保证草稿名称与已有文件夹名、笔记标题左对齐。
   笔记草稿行同样要补拖拽柄占位：正式笔记行首是 18px 的拖拽柄，缺了它草稿图标与标题
   会整体左移 22px（18px 柄 + 4px 间距），看起来像落在父文件夹层级。 */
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

/* 笔记草稿行沿用侧栏正式笔记行的行高、高亮与整行可选交互。 */
.notes-tree-row {
  display: flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
  min-width: 0;
  min-height: 32px;
  padding-inline-end: var(--v-style-spacing-1);
  border-radius: var(--v-style-radius-md);
}

/* 嵌套层的笔记草稿行与同层条目对齐，根级保持无左缩进。
   草稿行是 vue-draggable 的兄弟节点，不继承层级的 padding，
   需用外边距整体右移，让高亮框与文字一起对齐到子层级的笔记行。 */
.notes-tree-note-draft-indented {
  margin-inline-start: var(--v-style-spacing-4);
}

.notes-tree-row-selected {
  color: rgb(var(--v-theme-primary));
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-primary));
}

.notes-tree-toggle-spacer {
  flex-shrink: 0;
  width: 24px;
}

/* 草稿行编辑态图标与 28px 输入框垂直居中对齐，错误行换行时仍贴住输入框。 */
.notes-draft-inline-icon {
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

  &:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: -2px;
  }
}
</style>
