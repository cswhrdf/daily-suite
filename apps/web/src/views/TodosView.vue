<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  useRoute,
  useRouter,
  type LocationQuery,
  type LocationQueryRaw,
  type LocationQueryValue,
} from 'vue-router'

import type { ApiError } from '@/api/errors'
import {
  TODO_PRIORITIES,
  TODO_STATUSES,
  type Todo,
  type TodoInput,
  type TodoPriority,
  type TodoStatus,
} from '@/api/todos'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import TagManageDialog from '@/components/tags/TagManageDialog.vue'
import TodoBoardView from '@/components/todos/TodoBoardView.vue'
import TodoEditPanel from '@/components/todos/TodoEditPanel.vue'
import TodoListView from '@/components/todos/TodoListView.vue'
import TodoToolbar from '@/components/todos/TodoToolbar.vue'
import { useInitialStates, useSafeExecute } from '@/composables/useInitialStates'
import { useSnackbar } from '@/composables/useSnackbar'
import { DEFAULT_TODO_FILTERS, useTodosStore, type TodoFilters } from '@/stores/todos'
import { useTagsStore } from '@/stores/tags'
import type { TodoMovePayload, TodoTimeGroup, TodoTimeView, TodoViewMode } from '@/types/todo'
import { todoGroupsForView } from '@/utils/todos'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useTodosStore()
const tagsStore = useTagsStore()
const snackbar = useSnackbar()
const panelOpen = ref(false)
const saving = ref(false)
const deleting = ref(false)
const manageTagsOpen = ref(false)
const defaultStatus = ref<TodoStatus>('pending')
const editingTodo = computed(() =>
  store.editingId === null ? null : (store.byId(store.editingId) ?? null),
)
const panelSubtasks = computed(() =>
  editingTodo.value === null ? [] : store.subtasksOf(editingTodo.value.id),
)
const panelSiblings = computed(() => {
  const todo = editingTodo.value
  if (todo === null) {
    return []
  }
  return todo.parent_id === null
    ? store.ordered.filter((item) => item.status === todo.status)
    : store.subtasksOf(todo.parent_id)
})
const { error: initialError, loading: initialLoading } = useInitialStates(
  () => store.listRequest,
  () => store.allOrdered.length > 0,
)
const { execute } = useSafeExecute()
const hasFilters = computed(
  () =>
    store.filters.view !== 'all' ||
    store.filters.status !== null ||
    store.filters.priority !== null ||
    store.filters.tag !== null ||
    store.filters.search !== '',
)
// 空状态文案按「是否有筛选」切换：条件放在 t() 外部，两个分支各自是字面量 key。
const emptyTitle = computed(() =>
  hasFilters.value ? t('todos.empty.filteredTitle') : t('todos.empty.title'),
)
const emptyDescription = computed(() =>
  hasFilters.value ? t('todos.empty.filtered') : t('todos.empty.description'),
)
const visibleListGroups = computed(() => todoGroupsForView(store.filters.view))
const listCounts = computed<Record<TodoTimeGroup, number>>(() => ({
  today: store.listPagination.today.count,
  week: store.listPagination.week.count,
  inbox: store.listPagination.inbox.count,
  later: store.listPagination.later.count,
}))
const listEmpty = computed(() =>
  visibleListGroups.value.every(
    (group) => store.byListGroup[group].length === 0 && !store.hasListMore(group),
  ),
)
const boardEmpty = computed(
  () => store.visible.length === 0 && !TODO_STATUSES.some((status) => store.hasMore(status)),
)
// 列表显示当前筛选下各桶的服务端总数；看板只能统计已加载部分。
const subtitleCounts = computed(() =>
  store.viewMode === 'list'
    ? listCounts.value
    : {
        today: store.today.length,
        week: store.thisWeek.length,
        inbox: store.inbox.length,
        later: 0,
      },
)

function firstQueryValue(
  value: LocationQueryValue | LocationQueryValue[] | undefined,
): LocationQueryValue {
  return (Array.isArray(value) ? value[0] : value) ?? null
}

function filtersFromQuery(query: LocationQuery): TodoFilters {
  const rawView = firstQueryValue(query['view'])
  const rawStatus = firstQueryValue(query['status'])
  const rawPriority = firstQueryValue(query['priority'])
  const rawTag = firstQueryValue(query['tag'])
  const parsedTag = rawTag === null ? Number.NaN : Number(rawTag)
  const views: TodoTimeView[] = ['all', 'today', 'week', 'inbox']
  return {
    view: views.includes(rawView as TodoTimeView)
      ? (rawView as TodoTimeView)
      : DEFAULT_TODO_FILTERS.view,
    status: TODO_STATUSES.includes(rawStatus as TodoStatus)
      ? (rawStatus as TodoStatus)
      : DEFAULT_TODO_FILTERS.status,
    priority: TODO_PRIORITIES.includes(rawPriority as TodoPriority)
      ? (rawPriority as TodoPriority)
      : DEFAULT_TODO_FILTERS.priority,
    tag: Number.isInteger(parsedTag) && parsedTag > 0 ? parsedTag : null,
    search: firstQueryValue(query['search']) ?? '',
    parent_id: null,
    ordering: 'position',
  }
}

function queryFromFilters(filters: TodoFilters): LocationQueryRaw {
  return {
    ...(filters.view === 'all' ? {} : { view: filters.view }),
    ...(filters.status === null ? {} : { status: filters.status }),
    ...(filters.priority === null ? {} : { priority: filters.priority }),
    ...(filters.tag === null ? {} : { tag: String(filters.tag) }),
    ...(filters.search === '' ? {} : { search: filters.search }),
  }
}

function openFromQuery(): void {
  const rawId = firstQueryValue(route.query['todo'])
  const id = rawId === null ? Number.NaN : Number(rawId)
  if (Number.isInteger(id) && id > 0 && store.byId(id) !== undefined) {
    store.editingId = id
    panelOpen.value = true
  }
  if (firstQueryValue(route.query['create']) === '1') {
    openCreate()
  }
}

async function loadFromRoute(): Promise<void> {
  await execute(async () => {
    await store.fetchList(filtersFromQuery(route.query))
    openFromQuery()
  })
}

function updateFilters(patch: Partial<TodoFilters>): void {
  const nextFilters = { ...store.filters, ...patch }
  void router.replace({ query: queryFromFilters(nextFilters) })
}

function clearFilters(): void {
  updateFilters({ ...DEFAULT_TODO_FILTERS })
}

function updateViewMode(mode: TodoViewMode): void {
  if (store.viewMode === mode) {
    return
  }
  store.setViewMode(mode)
  void loadFromRoute()
}

function showFailure(error: unknown): void {
  const apiError = error as ApiError
  snackbar.rollback(t('todos.feedback.rollback', { message: apiError.message }))
}

async function runMutation(action: () => Promise<unknown>): Promise<void> {
  try {
    await action()
  } catch (error: unknown) {
    showFailure(error)
  }
}

function openCreate(status: TodoStatus = 'pending'): void {
  store.editingId = null
  defaultStatus.value = status
  panelOpen.value = true
}

function openEdit(todo: Todo): void {
  store.editingId = todo.id
  panelOpen.value = true
}

function closePanel(): void {
  panelOpen.value = false
  store.editingId = null
  if (route.query['todo'] !== undefined || route.query['create'] !== undefined) {
    const query = { ...route.query }
    delete query['todo']
    delete query['create']
    void router.replace({ query })
  }
}

function handlePanelVisibility(open: boolean): void {
  if (!open) {
    closePanel()
  }
}

async function saveTodo(id: number | null, input: TodoInput): Promise<void> {
  if (saving.value) {
    return
  }
  saving.value = true
  try {
    const todo = id === null ? await store.create(input) : await store.update(id, input)
    if (todo === undefined) {
      return
    }
    closePanel()
    snackbar.success(id === null ? t('todos.feedback.created') : t('todos.feedback.updated'))
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    saving.value = false
  }
}

async function deleteTodo(id: number, closeAfter = true): Promise<void> {
  if (deleting.value) {
    return
  }
  deleting.value = true
  try {
    if (await store.remove(id)) {
      if (closeAfter) {
        closePanel()
      }
      snackbar.success(t('todos.feedback.removed'))
    }
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    deleting.value = false
  }
}

function deleteSubtask(id: number): void {
  void deleteTodo(id, false)
}

function changeStatus(id: number, status: TodoStatus): void {
  void runMutation(() => store.setStatus(id, status))
}

function moveTodo(payload: TodoMovePayload): void {
  void runMutation(() => store.reorder(payload.todoId, payload.targetStatus, payload.orderedIds))
}

function reschedule(id: number, dueAt: string | null): void {
  void runMutation(() => store.reschedule(id, dueAt))
}

function createSubtask(parentId: number, title: string): void {
  void runMutation(() => store.create({ title, parent_id: parentId }))
}

/**
 * 子任务列表同时展示 pending/done，后端排序范围是「状态 + 父任务」分组。
 *
 * 若直接把混合状态的整表顺序交给一次移动请求，目标组的期望集合只包含
 * 首个状态下的子任务，其余状态的主键会让集合校验失败。这里按每个子任务
 * 自身的状态拆组，只提交出现过位置变化的组，并逐组串行执行，保证每次
 * 请求的 ``ordered_ids`` 恰好是同一状态组的完整顺序。
 */
function reorderSubtasks(parentId: number, orderedIds: number[]): void {
  const groups = new Map<TodoStatus, [number, ...number[]]>()
  for (const id of orderedIds) {
    const todo = store.byId(id)
    if (todo?.parent_id !== parentId) {
      continue
    }
    const group = groups.get(todo.status)
    if (group === undefined) {
      groups.set(todo.status, [id])
    } else {
      group.push(id)
    }
  }
  // 列表可能只加载部分时间桶，单项组也交给 Store 补齐；看板仅在有续页时补齐。
  const moves = [...groups.entries()].filter(
    ([status, ids]) => store.viewMode === 'list' || ids.length > 1 || store.hasMore(status),
  )
  if (moves.length === 0) {
    return
  }
  void (async (): Promise<void> => {
    for (const [status, ids] of moves) {
      await store.reorder(ids[0], status, ids)
    }
  })().catch(showFailure)
}

async function loadTags(): Promise<void> {
  try {
    await tagsStore.fetchAll()
  } catch {
    // 标签请求失败不阻断待办主列表。
  }
}

watch(
  () => route.query,
  () => {
    void loadFromRoute()
  },
  { immediate: true },
)
onMounted(() => {
  if (tagsStore.listRequest.status === 'idle') {
    void loadTags()
  }
})
</script>

<template>
  <section class="todos-view">
    <header class="todos-view-header">
      <div>
        <p class="todos-view-eyebrow">{{ t('todos.page.eyebrow') }}</p>
        <h1 class="text-h4">{{ t('todos.page.title') }}</h1>
        <p class="text-body-2 text-medium-emphasis">
          {{
            t('todos.page.subtitle', {
              today: subtitleCounts.today,
              week: subtitleCounts.week,
              inbox: subtitleCounts.inbox,
            })
          }}
        </p>
      </div>
      <div class="todos-view-actions">
        <span class="text-caption text-medium-emphasis">{{ t('todos.page.preferences') }}</span>
        <v-btn prepend-icon="mdi-tag-edit-outline" variant="text" @click="manageTagsOpen = true">
          {{ t('tags.manage.action') }}
        </v-btn>
        <v-btn
          color="primary"
          data-test="todo-create"
          prepend-icon="mdi-plus"
          @click="openCreate()"
        >
          {{ t('todos.page.new') }}
        </v-btn>
      </div>
    </header>

    <todo-toolbar
      :priority="store.filters.priority"
      :search="store.filters.search"
      :selected-tag="store.filters.tag"
      :status="store.filters.status"
      :tags="tagsStore.ordered"
      :tags-loading="tagsStore.listRequest.status === 'loading'"
      :view="store.filters.view"
      :view-mode="store.viewMode"
      @clear="clearFilters"
      @update:priority="updateFilters({ priority: $event })"
      @update:search="updateFilters({ search: $event })"
      @update:selected-tag="updateFilters({ tag: $event })"
      @update:status="updateFilters({ status: $event })"
      @update:view="updateFilters({ view: $event })"
      @update:view-mode="updateViewMode"
    />

    <v-progress-linear
      v-if="store.listRequest.status === 'refreshing'"
      :aria-label="t('state.loading')"
      class="mb-4"
      data-test="todos-refreshing"
      indeterminate
    />
    <app-inline-error
      v-if="store.listRequest.error !== null && !initialError"
      class="mb-4"
      closable
      :message="store.listRequest.error.message"
      retry-color="error"
      @retry="loadFromRoute"
    />
    <app-error-state v-if="initialError" :message="initialError.message" @retry="loadFromRoute" />
    <template v-else-if="initialLoading">
      <todo-board-view
        v-if="store.viewMode === 'board'"
        :has-more="store.hasMore"
        :load-more="store.loadMore"
        loading
        :loading-more="store.boardLoadingMore"
        :pending-ids="store.mutationPendingIds"
        :subtasks-of="store.subtasksOf"
        :todos="store.visible"
        @create="openCreate"
        @edit="openEdit"
        @move="moveTodo"
        @status="changeStatus"
      />
      <todo-list-view
        v-else
        :counts="listCounts"
        :groups="visibleListGroups"
        :has-more="store.hasListMore"
        :load-more="store.loadListGroup"
        loading
        :loading-more="store.listLoadingMore"
        :pending-ids="store.mutationPendingIds"
        :subtasks-of="store.subtasksOf"
        :todos="store.byListGroup"
        @edit="openEdit"
        @status="changeStatus"
      />
    </template>
    <todo-board-view
      v-else-if="store.viewMode === 'board' && !boardEmpty"
      :key="store.listRevision"
      :has-more="store.hasMore"
      :load-more="store.loadMore"
      :loading-more="store.boardLoadingMore"
      :pending-ids="store.mutationPendingIds"
      :subtasks-of="store.subtasksOf"
      :todos="store.visible"
      @create="openCreate"
      @edit="openEdit"
      @move="moveTodo"
      @status="changeStatus"
    />
    <template v-else>
      <app-empty-state
        v-if="store.viewMode === 'board' ? boardEmpty : listEmpty"
        :description="emptyDescription"
        icon="mdi-checkbox-marked-circle-outline"
        :title="emptyTitle"
      >
        <template #action>
          <v-btn v-if="hasFilters" color="primary" variant="outlined" @click="clearFilters">
            {{ t('todos.toolbar.clear') }}
          </v-btn>
          <v-btn v-else color="primary" prepend-icon="mdi-plus" @click="openCreate()">
            {{ t('todos.page.new') }}
          </v-btn>
        </template>
      </app-empty-state>
      <todo-list-view
        v-else
        :key="store.listRevision"
        :counts="listCounts"
        :groups="visibleListGroups"
        :has-more="store.hasListMore"
        :load-more="store.loadListGroup"
        :loading-more="store.listLoadingMore"
        :pending-ids="store.mutationPendingIds"
        :subtasks-of="store.subtasksOf"
        :todos="store.byListGroup"
        @edit="openEdit"
        @status="changeStatus"
      />
    </template>

    <todo-edit-panel
      v-if="panelOpen"
      :default-status="defaultStatus"
      :deleting="deleting"
      :model-value="panelOpen"
      :pending-ids="store.mutationPendingIds"
      :saving="saving"
      :siblings="panelSiblings"
      :subtasks="panelSubtasks"
      :tags="tagsStore.ordered"
      :todo="editingTodo"
      @remove="deleteTodo"
      @reorder="moveTodo"
      @reschedule="reschedule"
      @save="saveTodo"
      @subtask-create="createSubtask"
      @subtask-remove="deleteSubtask"
      @subtask-reorder="reorderSubtasks"
      @subtask-status="changeStatus"
      @update:model-value="handlePanelVisibility"
    />
    <tag-manage-dialog v-model="manageTagsOpen" />
  </section>
</template>

<style scoped>
.todos-view-header {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 24px;
}

.todos-view-header h1 {
  font-weight: 750;
}

.todos-view-header p:last-child {
  margin: 6px 0 0;
}

.todos-view-eyebrow {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  letter-spacing: 2px;
}

.todos-view-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
</style>
