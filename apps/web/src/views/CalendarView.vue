<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import type { EventInput } from '@/api/events'
import CalendarDayView from '@/components/calendar/CalendarDayView.vue'
import CalendarMonthView from '@/components/calendar/CalendarMonthView.vue'
import CalendarSidebar from '@/components/calendar/CalendarSidebar.vue'
import CalendarToolbar from '@/components/calendar/CalendarToolbar.vue'
import CalendarWeekView from '@/components/calendar/CalendarWeekView.vue'
import EventEditDialog from '@/components/calendar/EventEditDialog.vue'
import RescheduleConfirmDialog from '@/components/calendar/RescheduleConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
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
const todoLoadError = ref<ApiError | null>(null)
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
const recentItems = computed(() => {
  const now = Date.now()
  return items.value.filter((item) => {
    if (item.kind === 'todo') {
      return item.overdue || new Date(item.start).getTime() >= now
    }
    return new Date(item.end ?? item.start).getTime() >= now
  })
})
const editingEvent = computed(() =>
  eventsStore.editingId === null ? null : (eventsStore.byId(eventsStore.editingId) ?? null),
)
const initialError = computed(() =>
  currentRequest.value?.error !== null &&
  currentRequest.value?.error !== undefined &&
  eventsStore.inRange.length === 0
    ? currentRequest.value.error
    : null,
)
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

function openItem(item: CalendarItem): void {
  if (item.kind === 'todo') {
    // 待办在日历中完全只读，唯一动作是跳到待办页并定位原实体。
    void router.push({ path: '/todos', query: { todo: String(item.sourceId) } })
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
    snackbar.success(t(id === null ? 'calendar.feedback.created' : 'calendar.feedback.updated'))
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
  try {
    await tagsStore.fetchAll()
  } catch {
    // 标签加载失败不阻断日历，筛选按钮保留错误状态与重试能力。
  }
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
    <header class="calendar-view-header">
      <div>
        <p class="calendar-view-eyebrow">{{ t('calendar.page.eyebrow') }}</p>
        <h1 class="text-h4">{{ t('calendar.page.title') }}</h1>
        <p class="text-body-2 text-medium-emphasis">{{ t('calendar.page.subtitle') }}</p>
      </div>
      <div class="calendar-view-header-actions">
        <span v-if="!smAndDown" class="text-caption text-medium-emphasis">
          {{ t('calendar.page.preferences') }}
        </span>
        <v-btn
          color="primary"
          data-test="calendar-create"
          prepend-icon="mdi-plus"
          @click="openCreate()"
        >
          {{ t('calendar.page.new') }}
        </v-btn>
      </div>
    </header>

    <calendar-toolbar
      :selected-tag="eventsStore.filters.tag"
      :tags="tagsStore.ordered"
      :tags-loading="tagsStore.listRequest.status === 'loading'"
      :title="title"
      :view="currentView"
      @next="navigate(1)"
      @previous="navigate(-1)"
      @today="goToday"
      @update:selected-tag="eventsStore.filters.tag = $event"
      @update:view="changeView"
    />
    <p class="calendar-view-timezone text-body-2 text-medium-emphasis">
      {{ t('calendar.description') }}
    </p>

    <v-alert
      v-if="todoLoadError"
      class="mb-4"
      closable
      color="warning"
      density="compact"
      :text="todoLoadError.message"
      variant="tonal"
      @click:close="todoLoadError = null"
    >
      <template #append>
        <v-btn color="warning" size="small" variant="text" @click="loadRange">
          {{ t('state.retry') }}
        </v-btn>
      </template>
    </v-alert>
    <v-alert
      v-if="currentRequest?.error && !initialError"
      class="mb-4"
      color="error"
      density="compact"
      :text="currentRequest.error.message"
      variant="tonal"
    >
      <template #append>
        <v-btn color="error" size="small" variant="text" @click="loadRange">
          {{ t('state.retry') }}
        </v-btn>
      </template>
    </v-alert>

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
            :description="
              t(filteredEmpty ? 'calendar.empty.filteredDescription' : 'calendar.empty.description')
            "
            icon="mdi-calendar-blank-outline"
            :title="t(filteredEmpty ? 'calendar.empty.filteredTitle' : 'calendar.empty.title')"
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
  </section>
</template>

<style scoped>
.calendar-view-header {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: flex-start;
  justify-content: space-between;
  margin-block-end: 24px;
}

.calendar-view-header h1 {
  font-weight: 750;
}

.calendar-view-header p:last-child {
  margin: 6px 0 0;
}

.calendar-view-eyebrow {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  letter-spacing: 2px;
}

.calendar-view-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}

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
  border-radius: 14px 14px 0 0;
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
