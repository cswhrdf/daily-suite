<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { useI18n } from 'vue-i18n'

import { TODO_STATUSES, type Todo, type TodoStatus } from '@/api/todos'
import AppBackToTop from '@/components/shared/AppBackToTop.vue'
import AppSkeleton from '@/components/shared/AppSkeleton.vue'
import TodoListItem from '@/components/todos/TodoListItem.vue'
import type { TodoMovePayload } from '@/types/todo'

const props = withDefaults(
  defineProps<{
    disabled?: boolean
    hasMore: boolean
    items: readonly Todo[]
    loading?: boolean
    loadingMore: boolean
    loadMore: (status: TodoStatus) => Promise<void>
    pendingIds: ReadonlySet<string>
    status: TodoStatus
    subtasksOf: (parentId: number) => readonly Todo[]
  }>(),
  {
    disabled: false,
    loading: false,
  },
)

const emit = defineEmits<{
  create: [status: TodoStatus]
  dragEnd: [payload: TodoMovePayload]
  edit: [todo: Todo]
  status: [id: number, status: TodoStatus]
  'update:items': [items: Todo[]]
}>()

interface DragEndEvent {
  item: HTMLElement
  to: HTMLElement
}

const { t } = useI18n()
const draggableItems = ref<Todo[]>([])
const scrollContainer = ref<HTMLElement | null>(null)
const infiniteKey = ref(0)
const draggableDisabled = computed(
  () =>
    props.disabled ||
    props.loading ||
    props.pendingIds.has('move') ||
    props.items.some((todo) => props.pendingIds.has(String(todo.id))),
)
const hintKey = computed(
  () =>
    ({
      pending: 'pendingHint',
      in_progress: 'progressHint',
      done: 'doneHint',
    })[props.status],
)

interface InfiniteScrollLoadEvent {
  done: (status: 'error' | 'loading' | 'empty' | 'ok') => void
}

/**
 * 本地时间视图可能过滤掉整页结果；空列持续跟随本状态游标，直至出现可见项或数据耗尽。
 */
async function loadNext({ done }: InfiniteScrollLoadEvent): Promise<void> {
  try {
    if (props.loadingMore) {
      done('loading')
      return
    }
    if (props.items.length > 0) {
      if (props.hasMore) {
        await props.loadMore(props.status)
      }
    } else {
      while (props.hasMore && props.items.length === 0) {
        await props.loadMore(props.status)
      }
    }
    done(props.hasMore ? 'ok' : 'empty')
  } catch {
    done('error')
  }
}

function updateItems(items: Todo[]): void {
  draggableItems.value = items
  emit('update:items', items)
}

/**
 * 按本列最新数据收集完整待办 id。
 *
 * 受控模式下同列拖拽时 `@end` 触发时 DOM 可能还没按新顺序重渲染，
 * 读 DOM 会拿到拖动前的旧顺序；而 `@update:model-value` 已先于 `@end`
 * 把新顺序写入 `draggableItems`，因此这里以组件状态为准。
 * 若拖入项尚未出现在本列数据中，则补到末尾，保证不会漏项。
 */
function finishMove(event: DragEndEvent): void {
  const todoId = Number(event.item.dataset['todoId'])
  const rawStatus = event.to.dataset['status']
  const targetStatus = TODO_STATUSES.includes(rawStatus as TodoStatus)
    ? (rawStatus as TodoStatus)
    : null
  if (!Number.isInteger(todoId) || todoId <= 0 || targetStatus === null) {
    return
  }
  const orderedIds = draggableItems.value.map((todo) => todo.id)
  if (!orderedIds.includes(todoId)) {
    orderedIds.push(todoId)
  }
  emit('dragEnd', { todoId, targetStatus, orderedIds })
}

function forwardStatus(id: number, status: TodoStatus): void {
  emit('status', id, status)
}

watch(
  () => props.items,
  (items) => {
    draggableItems.value = [...items]
  },
  { immediate: true },
)
watch(
  () => props.items.length === 0 && props.hasMore,
  (emptyWithMore, wasEmptyWithMore) => {
    if (emptyWithMore && !wasEmptyWithMore) {
      // 删除或状态变更导致列重新为空时，重建探测点以恢复自动续页。
      infiniteKey.value += 1
    }
  },
)

defineExpose({ draggableDisabled, finishMove, loadNext, updateItems })
</script>

<template>
  <section
    class="todo-board-column"
    :class="`todo-board-column-${status}`"
    :data-test="`todo-board-column-${status}`"
  >
    <header class="todo-board-column-header">
      <div class="todo-board-column-title">
        <v-icon
          aria-hidden="true"
          :icon="
            status === 'done'
              ? 'mdi-check-circle'
              : status === 'in_progress'
                ? 'mdi-play-circle'
                : 'mdi-circle'
          "
          size="18"
        />
        <h2 class="text-h6">{{ t(`todos.status.${status}`) }}</h2>
        <v-chip size="small" variant="tonal">
          {{ t('todos.board.count', { count: items.length }) }}
        </v-chip>
      </div>
      <v-btn
        :aria-label="t('todos.board.newInColumn', { status: t(`todos.status.${status}`) })"
        :data-test="`todo-create-${status}`"
        icon="mdi-plus"
        size="small"
        variant="text"
        @click="emit('create', status)"
      />
      <p class="text-caption text-medium-emphasis todo-board-column-hint">
        {{ t(`todos.board.${hintKey}`) }}
      </p>
    </header>

    <!--
      看板不启用虚拟滚动：vue-draggable 依赖真实 DOM 节点测量拖拽位置，
      滚动时卸载节点会让跨列落点、受控数组与 DOM 顺序失同步。这里优先保证
      同列 / 跨列拖拽正确性，通过分页降低首屏节点数；大数据量虚拟化由列表视图承担。
    -->
    <div
      ref="scrollContainer"
      :aria-busy="loadingMore"
      class="todo-board-column-scroll"
      :data-test="`todo-scroll-${status}`"
    >
      <v-infinite-scroll
        :key="infiniteKey"
        class="todo-board-column-infinite"
        :load-more-text="t('todos.load.more')"
        :margin="160"
        @load="loadNext"
      >
        <vue-draggable
          :animation="300"
          class="todo-board-column-dropzone"
          :data-status="status"
          :data-test="`todo-draggable-${status}`"
          :disabled="draggableDisabled"
          drag-class="todo-board-dragging"
          ghost-class="todo-board-ghost"
          group="todos"
          handle=".todo-board-drag-handle"
          item-key="id"
          :model-value="draggableItems"
          scroll
          :scroll-sensitivity="80"
          :scroll-speed="14"
          @end="finishMove"
          @update:model-value="updateItems"
        >
          <template v-if="loading">
            <app-skeleton v-for="index in 2" :key="index" height="132" type="article" />
          </template>
          <todo-list-item
            v-for="todo in draggableItems"
            v-else
            :key="todo.id"
            :busy="pendingIds.has(String(todo.id)) || pendingIds.has('move')"
            draggable
            :subtasks="subtasksOf(todo.id)"
            :todo="todo"
            @edit="emit('edit', $event)"
            @status="forwardStatus"
          />
        </vue-draggable>
        <button
          v-if="!loading && draggableItems.length === 0"
          class="todo-board-column-empty"
          :data-test="`todo-empty-${status}`"
          type="button"
          @click="emit('create', status)"
        >
          <v-icon aria-hidden="true" icon="mdi-plus-circle-outline" />
          {{ t(status === 'done' ? 'todos.board.dropDone' : 'todos.board.empty') }}
        </button>
        <template #error="{ props: retryProps }">
          <v-btn
            v-bind="retryProps"
            :data-test="`todo-load-more-retry-${status}`"
            variant="outlined"
          >
            {{ t('state.retry') }}
          </v-btn>
        </template>
        <template #empty>
          <p v-if="draggableItems.length > 0" class="todo-board-column-complete">
            {{ t('todos.load.complete') }}
          </p>
        </template>
      </v-infinite-scroll>
      <app-back-to-top :target="scrollContainer" />
    </div>
  </section>
</template>

<style scoped>
.todo-board-column {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  min-height: 0;
  padding: 16px;
  background: rgb(var(--v-theme-surface-variant));
  border: 1px solid rgb(var(--v-theme-outline));
  border-radius: 15px;
}

.todo-board-column-in-progress {
  background: color-mix(in srgb, rgb(var(--v-theme-secondary)) 5%, rgb(var(--v-theme-surface)));
}

.todo-board-column-done {
  background: color-mix(in srgb, rgb(var(--v-theme-success)) 5%, rgb(var(--v-theme-surface)));
}

.todo-board-column-header {
  margin-bottom: 14px;
}

.todo-board-column-title {
  display: inline-flex;
  gap: 8px;
  align-items: center;
}

.todo-board-column-title h2 {
  font-weight: 700;
}

.todo-board-column-header > .v-btn {
  float: right;
  margin-top: -4px;
}

.todo-board-column-hint {
  margin: 6px 0 0;
  clear: both;
}

.todo-board-column-dropzone {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 88px;
}

.todo-board-column-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.todo-board-column-infinite {
  overflow-y: visible;
}

.todo-board-column-empty {
  display: flex;
  flex: 1;
  gap: 8px;
  align-items: center;
  justify-content: center;
  min-height: 88px;
  margin-top: 10px;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
  background: transparent;
  border: 1px dashed rgb(var(--v-theme-outline));
  border-radius: 10px;
}

.todo-board-column-empty:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.todo-board-column-complete {
  margin: 0;
}

:deep(.todo-board-ghost) {
  opacity: 0.45;
  outline: 2px dashed rgb(var(--v-theme-secondary));
  outline-offset: -4px;
}

:deep(.todo-board-dragging) {
  cursor: grabbing;
  box-shadow: 0 12px 28px rgb(32 36 43 / 18%);
}
</style>
