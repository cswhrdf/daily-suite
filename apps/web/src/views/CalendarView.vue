<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import type { EventInput } from '@/api/events'
import type { TodoStatus } from '@/api/todos'
import CalendarDayView from '@/components/calendar/CalendarDayView.vue'
import CalendarMonthView from '@/components/calendar/CalendarMonthView.vue'
import CalendarSidebar from '@/components/calendar/CalendarSidebar.vue'
import CalendarTodoDialog from '@/components/calendar/CalendarTodoDialog.vue'
import CalendarToolbar from '@/components/calendar/CalendarToolbar.vue'
import CalendarWeekView from '@/components/calendar/CalendarWeekView.vue'
import EventEditDialog from '@/components/calendar/EventEditDialog.vue'
import RescheduleConfirmDialog from '@/components/calendar/RescheduleConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useInitialStates, useSafeExecute } from '@/composables/useInitialStates'
import { useSnackbar } from '@/composables/useSnackbar'
import { rangeKey, useEventsStore } from '@/stores/events'
import { useTagsStore } from '@/stores/tags'
import { useTodosStore } from '@/stores/todos'
import type {
  CalendarDrop,
  CalendarItem,
  CalendarView,
  EventReschedulePayload,
} from '@/types/calendar'
import {
  calendarRange,
  createReschedulePayload,
  eventIntersectsRange,
  formatCalendarTitle,
  localDayKey,
  resolveCalendarQuery,
  shiftCalendarDate,
  toCalendarItems,
} from '@/utils/calendar'

const { t, locale } = useI18n()
const { smAndDown } = useDisplay()
const route = useRoute()
const router = useRouter()
const eventsStore = useEventsStore()
const todosStore = useTodosStore()
const tagsStore = useTagsStore()
const snackbar = useSnackbar()
const currentView = ref<CalendarView>('month')
const currentDate = ref(localDayKey(new Date()))
const editorOpen = ref(false)
const editorInitialDate = ref(currentDate.value)
const saving = ref(false)
const deleting = ref(false)
const rescheduleOpen = ref(false)
const reschedulePending = ref(false)
const reschedulePayload = ref<EventReschedulePayload | null>(null)
const selectedTodoId = ref<number | null>(null)
const todoToggling = ref(false)
const todoLoadError = ref<ApiError | null>(null)
/** 打开弹层前的焦点元素，关闭后归还；跳转待办页时不再归还。 */
let previousFocus: HTMLElement | null = null
let loadSequence = 0

const range = computed(() => calendarRange(currentDate.value, currentView.value))
const currentRequest = computed(() => eventsStore.rangeRequests[rangeKey(range.value)] ?? null)
const title = computed(() =>
  formatCalendarTitle(currentDate.value, currentView.value, locale.value),
)
const projectedTodos = computed(() => {
  const start = new Date(range.value.start).getTime()
  const end = new Date(range.value.end).getTime()
  const now = Date.now()
  return todosStore.allOrdered.filter((todo) => {
    if (todo.due_at === null) {
      return false
    }
    const due = new Date(todo.due_at).getTime()
    return (due >= start && due < end) || (todo.status !== 'done' && due < now && due < start)
  })
})
const items = computed<CalendarItem[]>(() =>
  toCalendarItems(eventsStore.inRange, projectedTodos.value, eventsStore.filters.tag),
)
const unfilteredItems = computed<CalendarItem[]>(() =>
  toCalendarItems(
    eventsStore.ordered.filter((event) => eventIntersectsRange(event, range.value)),
    projectedTodos.value,
    null,
  ),
)
const showEmpty = computed(() => {
  const loadedAt = currentRequest.value?.lastLoadedAt
  return loadedAt !== null && loadedAt !== undefined && items.value.length === 0
})
const filteredEmpty = computed(
  () => showEmpty.value && eventsStore.filters.tag !== null && unfilteredItems.value.length > 0,
)
// 空状态文案按「是否有标签筛选」切换：条件放在 t() 外部，两个分支各自是字面量 key。
const emptyTitle = computed(() =>
  filteredEmpty.value ? t('calendar.empty.filteredTitle') : t('calendar.empty.title'),
)
const emptyDescription = computed(() =>
  filteredEmpty.value ? t('calendar.empty.filteredDescription') : t('calendar.empty.description'),
)
const recentItems = computed(() => {
  const now = Date.now()
  return items.value.filter((item) => {
    if (item.kind === 'todo') {
      return item.overdue || new Date(item.start).getTime() >= now
    }
    return new Date(item.end).getTime() >= now
  })
})
const editingEvent = computed(() =>
  eventsStore.editingId === null ? null : (eventsStore.byId(eventsStore.editingId) ?? null),
)
// 待办详情从规范化仓库实时读取，完成/恢复后弹层与日历块同时刷新。
const selectedTodo = computed(() =>
  selectedTodoId.value === null ? null : (todosStore.byId(selectedTodoId.value) ?? null),
)
const { error: initialError } = useInitialStates(
  currentRequest,
  () => eventsStore.inRange.length > 0,
)
const { execute } = useSafeExecute()
const refreshing = computed(
  () => currentRequest.value?.status === 'loading' || currentRequest.value?.status === 'refreshing',
)

function syncFromRoute(): void {
  const fallbackView = eventsStore.hasViewPreference
    ? eventsStore.viewMode
    : smAndDown.value
      ? 'day'
      : 'month'
  const resolved = resolveCalendarQuery(route.query, fallbackView)
  currentView.value = resolved.view
  currentDate.value = resolved.date
  eventsStore.viewMode = resolved.view
  if (route.query['create'] === '1') {
    openCreate(currentDate.value)
  }
}

function updateRoute(view: CalendarView, date: string): void {
  void router.replace({ query: { ...route.query, view, date } })
}

function changeView(view: CalendarView): void {
  eventsStore.setViewMode(view)
  updateRoute(view, currentDate.value)
}

function navigate(amount: number): void {
  updateRoute(currentView.value, shiftCalendarDate(currentDate.value, currentView.value, amount))
}

function goToday(): void {
  updateRoute(currentView.value, localDayKey(new Date()))
}

async function loadRange(): Promise<void> {
  const sequence = ++loadSequence
  const requestedRange = range.value
  todoLoadError.value = null
  // 日程、范围内待办与逾期未完成待办并行加载；两类待办由 Store 合并去重。
  const results = await Promise.allSettled([
    eventsStore.fetchRange(requestedRange.start, requestedRange.end),
    todosStore.fetchRange({
      due_after: requestedRange.start,
      due_before: requestedRange.end,
      ordering: 'due_at',
    }),
    todosStore.fetchRange({ overdue: true, ordering: 'due_at' }),
  ])
  if (sequence !== loadSequence) {
    return
  }
  const rangeTodoResult = results[1]
  const overdueTodoResult = results[2]
  const failedTodoResult =
    rangeTodoResult.status === 'rejected'
      ? rangeTodoResult
      : overdueTodoResult.status === 'rejected'
        ? overdueTodoResult
        : null
  if (failedTodoResult !== null) {
    todoLoadError.value = failedTodoResult.reason as ApiError
  }
}

function openCreate(date = currentDate.value): void {
  eventsStore.editingId = null
  editorInitialDate.value = date
  editorOpen.value = true
}

function openTodoDialog(id: number): void {
  const active = document.activeElement
  previousFocus = active instanceof HTMLElement ? active : null
  selectedTodoId.value = id
}

/** 关闭待办详情并归还焦点；触发元素已不在文档内时放弃，避免聚焦游离节点。 */
function closeTodoDialog(): void {
  const target = previousFocus
  previousFocus = null
  selectedTodoId.value = null
  if (target === null) {
    return
  }
  void nextTick(() => {
    if (target.isConnected) {
      target.focus()
    }
  })
}

async function toggleTodoStatus(id: number, status: TodoStatus): Promise<void> {
  if (todoToggling.value) {
    return
  }
  todoToggling.value = true
  try {
    await todosStore.setStatus(id, status)
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    todoToggling.value = false
  }
}

function openInTodos(id: number): void {
  // 跳转后由待办页接管焦点与返回入口，这里不再归还焦点。
  previousFocus = null
  selectedTodoId.value = null
  void router.push({
    path: '/todos',
    query: {
      todo: String(id),
      from: 'calendar',
      calendar_view: currentView.value,
      calendar_date: currentDate.value,
    },
  })
}

function openItem(item: CalendarItem): void {
  if (item.kind === 'todo') {
    // 待办在日历中只读：原地弹出详情，可完成/恢复或显式前往待办页。
    openTodoDialog(item.sourceId)
    return
  }
  eventsStore.editingId = item.sourceId
  editorInitialDate.value = localDayKey(item.start)
  editorOpen.value = true
}

function closeEditor(): void {
  editorOpen.value = false
  eventsStore.editingId = null
  if (route.query['create'] !== undefined) {
    const query = { ...route.query }
    delete query['create']
    void router.replace({ query })
  }
}

function showFailure(error: unknown): void {
  const apiError = error as ApiError
  snackbar.rollback(t('calendar.feedback.rollback', { message: apiError.message }))
}

async function saveEvent(id: number | null, input: EventInput): Promise<void> {
  if (saving.value) {
    return
  }
  saving.value = true
  try {
    const event =
      id === null ? await eventsStore.create(input) : await eventsStore.update(id, input)
    if (event === undefined) {
      return
    }
    closeEditor()
    snackbar.success(id === null ? t('calendar.feedback.created') : t('calendar.feedback.updated'))
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    saving.value = false
  }
}

async function deleteEvent(id: number): Promise<void> {
  if (deleting.value) {
    return
  }
  deleting.value = true
  try {
    if (await eventsStore.remove(id)) {
      closeEditor()
      snackbar.success(t('calendar.feedback.removed'))
    }
  } catch (error: unknown) {
    showFailure(error)
  } finally {
    deleting.value = false
  }
}

function requestReschedule(drop: CalendarDrop): void {
  if (drop.item.kind !== 'event') {
    return
  }
  const event = eventsStore.byId(drop.item.sourceId)
  if (event === undefined) {
    return
  }
  reschedulePayload.value = createReschedulePayload(event, drop)
  rescheduleOpen.value = true
}

function undoReschedule(payload: EventReschedulePayload): void {
  void (async (): Promise<void> => {
    // 全天互转可能被服务端规范化，撤销必须提交完整原始快照而非依赖当前时长。
    const restored = await eventsStore.update(payload.id, {
      starts_at: payload.previousStartsAt,
      ends_at: payload.previousEndsAt,
      all_day: payload.previousAllDay,
    })
    if (restored !== undefined) {
      snackbar.success(t('calendar.feedback.undone'))
    }
  })().catch(showFailure)
}

async function confirmReschedule(payload: EventReschedulePayload): Promise<void> {
  if (reschedulePending.value) {
    return
  }
  reschedulePending.value = true
  try {
    const event = await eventsStore.reschedule(payload.id, payload.startsAt, payload.allDay)
    if (event === undefined) {
      return
    }
    rescheduleOpen.value = false
    reschedulePayload.value = null
    snackbar.undo(t('calendar.feedback.rescheduled'), () => {
      undoReschedule(payload)
    })
  } catch (error: unknown) {
    // FullCalendar 已在提交前回到原位置，Store 同时恢复实体快照。
    showFailure(error)
  } finally {
    reschedulePending.value = false
  }
}

function cancelReschedule(): void {
  rescheduleOpen.value = false
  reschedulePayload.value = null
}

async function loadTags(): Promise<void> {
  await execute(() => tagsStore.fetchAll())
}

watch([() => route.query, smAndDown], syncFromRoute, { immediate: true })
watch(
  () => [currentView.value, currentDate.value] as const,
  () => {
    void loadRange()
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
  <section class="calendar-view">
    <calendar-toolbar
      :selected-tag="eventsStore.filters.tag"
      :tags="tagsStore.ordered"
      :tags-loading="tagsStore.listRequest.status === 'loading'"
      :title="title"
      :view="currentView"
      @create="openCreate()"
      @next="navigate(1)"
      @previous="navigate(-1)"
      @today="goToday"
      @update:selected-tag="eventsStore.filters.tag = $event"
      @update:view="changeView"
    />
    <p class="calendar-view-timezone text-body-2 text-medium-emphasis">
      {{ t('calendar.description') }}
    </p>

    <app-inline-error
      v-if="todoLoadError"
      class="mb-4"
      closable
      color="warning"
      density="compact"
      :message="todoLoadError.message"
      retry-color="warning"
      @close="todoLoadError = null"
      @retry="loadRange"
    />
    <app-inline-error
      v-if="currentRequest?.error && !initialError"
      class="mb-4"
      density="compact"
      :message="currentRequest.error.message"
      retry-color="error"
      @retry="loadRange"
    />

    <app-error-state v-if="initialError" :message="initialError.message" @retry="loadRange" />
    <div v-else class="calendar-view-stage">
      <v-progress-linear
        v-if="refreshing"
        :aria-label="t('calendar.state.loading')"
        class="calendar-view-progress"
        color="primary"
        indeterminate
      />
      <div class="calendar-workspace" :class="{ 'calendar-workspace-mobile': smAndDown }">
        <div class="calendar-main-panel">
          <app-empty-state
            v-if="showEmpty"
            class="calendar-view-empty"
            :description="emptyDescription"
            icon="mdi-calendar-blank-outline"
            :title="emptyTitle"
          >
            <template #action>
              <v-btn
                v-if="filteredEmpty"
                color="primary"
                variant="outlined"
                @click="eventsStore.filters.tag = null"
              >
                {{ t('tags.filter.clear') }}
              </v-btn>
              <v-btn v-else color="primary" prepend-icon="mdi-plus" @click="openCreate()">
                {{ t('calendar.page.new') }}
              </v-btn>
            </template>
          </app-empty-state>
          <calendar-month-view
            v-if="currentView === 'month'"
            :date="currentDate"
            :items="items"
            @create="openCreate"
            @drop="requestReschedule"
            @open="openItem"
          />
          <calendar-week-view
            v-else-if="currentView === 'week'"
            :date="currentDate"
            :items="items"
            @create="openCreate"
            @drop="requestReschedule"
            @open="openItem"
          />
          <calendar-day-view
            v-else
            :date="currentDate"
            :items="items"
            @create="openCreate"
            @drop="requestReschedule"
            @open="openItem"
          />
        </div>
        <calendar-sidebar
          v-if="currentView !== 'day'"
          :date="currentDate"
          :items="recentItems"
          :title="t('calendar.sidebar.recent')"
          @open="openItem"
        />
      </div>
    </div>

    <event-edit-dialog
      v-if="editorOpen"
      :deleting="deleting"
      :event="editingEvent"
      :initial-date="editorInitialDate"
      :model-value="editorOpen"
      :saving="saving"
      :tags="tagsStore.ordered"
      @remove="deleteEvent"
      @save="saveEvent"
      @update:model-value="!$event && closeEditor()"
    />
    <reschedule-confirm-dialog
      :model-value="rescheduleOpen"
      :payload="reschedulePayload"
      :pending="reschedulePending"
      @cancel="cancelReschedule"
      @confirm="confirmReschedule"
      @update:model-value="!$event && cancelReschedule()"
    />
    <calendar-todo-dialog
      v-if="selectedTodo !== null"
      model-value
      :pending="todoToggling"
      :subtasks="todosStore.subtasksOf(selectedTodo.id)"
      :todo="selectedTodo"
      @open-in-todos="openInTodos"
      @toggle-status="toggleTodoStatus"
      @update:model-value="closeTodoDialog"
    />
  </section>
</template>

<style scoped>
.calendar-view-timezone {
  margin: 0 0 20px;
}

.calendar-view-stage {
  position: relative;
}

.calendar-view-progress {
  position: absolute;
  z-index: 4;
  inset: 0 0 auto;
  border-radius: var(--v-style-radius-lg) var(--v-style-radius-lg) 0 0;
}

.calendar-workspace {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr);
  gap: 24px;
  align-items: start;
}

.calendar-workspace-mobile {
  grid-template-columns: minmax(0, 1fr);
}

.calendar-main-panel {
  min-width: 0;
}

.calendar-view-empty {
  margin-block-end: 16px;
}
</style>
