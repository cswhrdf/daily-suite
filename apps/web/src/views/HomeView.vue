<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import type { ApiError } from '@/api/errors'
import type { Todo } from '@/api/todos'
import DashboardHeader from '@/components/dashboard/DashboardHeader.vue'
import FutureDock from '@/components/dashboard/FutureDock.vue'
import MiniCalendar from '@/components/dashboard/MiniCalendar.vue'
import TodayEventTimeline from '@/components/dashboard/TodayEventTimeline.vue'
import TodayTodoPanel from '@/components/dashboard/TodayTodoPanel.vue'
import GlobalSearchDialog from '@/components/global/GlobalSearchDialog.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import AppSkeleton from '@/components/shared/AppSkeleton.vue'
import { useInitialStates, useSafeExecute } from '@/composables/useInitialStates'
import { useSnackbar } from '@/composables/useSnackbar'
import { useDashboardStore } from '@/stores/dashboard'
import { useTodosStore } from '@/stores/todos'
import { useUiStore } from '@/stores/ui'
import { quickAddLocation, type QuickAddType } from '@/types/globalActions'
import { localDayKey } from '@/utils/calendar'

const { t } = useI18n()
const router = useRouter()
const uiStore = useUiStore()
const dashboard = useDashboardStore()
const todosStore = useTodosStore()
const snackbar = useSnackbar()
const searchOpen = ref(false)
const currentMonth = computed(() => dashboard.miniCalendarMonth)
const { error: initialError, loading: initialLoading } = useInitialStates(
  () => dashboard.request,
  () => dashboard.hasCachedContent,
)
const { execute } = useSafeExecute()

async function loadDashboard(): Promise<void> {
  await execute(() =>
    dashboard.fetchDashboard({
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  )
}

async function toggleTodo(todo: Todo, completed: boolean): Promise<void> {
  try {
    // 完成状态属于领域实体更新，只刷新月历标记，不重取首页今日成员关系。
    await todosStore.setStatus(todo.id, completed ? 'done' : 'pending')
  } catch (error: unknown) {
    const apiError = error as ApiError
    snackbar.rollback(t('home.feedback.rollback', { message: apiError.message }))
    return
  }
  try {
    // 月历标记来自聚合接口快照，勾选后按当前月份静默重取，使其与日历视图一致。
    await dashboard.refreshMiniCalendar()
  } catch (error: unknown) {
    const apiError = error as ApiError
    snackbar.refreshFailed(t('home.feedback.calendarSyncFailed', { message: apiError.message }))
  }
}

function openQuickAdd(type: QuickAddType): void {
  if (type === 'sticky-note') {
    uiStore.openStickyNotes({ focusQuickAdd: true })
    return
  }
  void router.push(quickAddLocation(type, localDayKey(new Date())))
}

function selectDate(date: string): void {
  void router.push({ path: '/calendar', query: { date, view: 'day' } })
}

function openPage(path: '/todos' | '/calendar'): void {
  void router.push(path)
}

async function changeMonth(month: string): Promise<void> {
  try {
    await dashboard.fetchMiniCalendar(month)
  } catch (error: unknown) {
    const apiError = error as ApiError
    // 翻页失败时保留旧月份与月历标记，首页聚焦数据不受影响。
    snackbar.rollback(t('home.feedback.rollback', { message: apiError.message }))
  }
}

onMounted(() => {
  void loadDashboard()
})
</script>

<template>
  <section class="home-dashboard">
    <dashboard-header
      :date="dashboard.date"
      :event-count="dashboard.todayEvents.length"
      :todo-count="dashboard.todayTodos.filter((todo) => todo.status !== 'done').length"
      @quick-add="openQuickAdd"
      @search="searchOpen = true"
    />

    <v-progress-linear
      v-if="dashboard.request.status === 'refreshing'"
      :aria-label="t('state.loading')"
      data-test="dashboard-refreshing"
      indeterminate
    />
    <app-error-state
      v-if="initialError"
      class="home-dashboard-error"
      :message="initialError.message"
      @retry="loadDashboard()"
    />
    <app-inline-error
      v-else-if="dashboard.request.error !== null"
      class="home-dashboard-error"
      :message="dashboard.request.error.message"
      retry-color="error"
      @retry="loadDashboard()"
    />

    <v-row v-if="initialLoading" class="home-dashboard-grid" data-test="dashboard-loading">
      <v-col cols="12" lg="8" xl="9">
        <app-skeleton height="300" type="article" />
        <app-skeleton class="mt-6" height="320" type="article" />
      </v-col>
      <v-col cols="12" lg="4" xl="3">
        <app-skeleton height="286" type="article" />
        <app-skeleton class="mt-6" height="330" type="article" />
      </v-col>
    </v-row>

    <v-row v-else-if="!initialError" align="start" class="home-dashboard-grid">
      <v-col class="home-dashboard-main" cols="12" lg="8" xl="9">
        <section aria-labelledby="home-focus-title" class="home-dashboard-section">
          <div class="home-dashboard-section-heading">
            <h2 id="home-focus-title" class="text-h5">{{ t('home.sections.focus') }}</h2>
            <span>{{ t('home.sections.focusHint') }}</span>
          </div>
          <today-todo-panel
            data-test="home-panel-todos"
            :date="dashboard.date"
            :pending-ids="todosStore.mutationPendingIds"
            :todos="dashboard.todayTodos"
            @toggle="toggleTodo"
            @view-all="openPage('/todos')"
          />
          <today-event-timeline
            data-test="home-panel-events"
            :events="dashboard.todayEvents"
            @view-all="openPage('/calendar')"
          />
        </section>
      </v-col>

      <v-col class="home-dashboard-sidebar" cols="12" lg="4" xl="3">
        <section aria-labelledby="home-sidebar-title" class="home-dashboard-section">
          <div class="home-dashboard-section-heading">
            <h2 id="home-sidebar-title" class="text-h5">{{ t('home.sections.sidebar') }}</h2>
            <span>{{ t('home.sections.sidebarHint') }}</span>
          </div>
          <mini-calendar
            data-test="home-panel-calendar"
            :days="dashboard.miniCalendarDays"
            :loading="dashboard.miniCalendarRequest.status === 'loading'"
            :month="currentMonth"
            :selected-date="dashboard.date"
            @change-month="changeMonth"
            @select-date="selectDate"
          />
          <future-dock data-test="home-panel-dock" />
        </section>
      </v-col>
    </v-row>

    <global-search-dialog v-model="searchOpen" />
  </section>
</template>

<style scoped>
.home-dashboard-error {
  margin-block-start: 24px;
}

.home-dashboard-grid {
  margin-block-start: 12px;
}

.home-dashboard-section {
  display: grid;
  gap: 24px;
}

.home-dashboard-section-heading {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: baseline;
  justify-content: space-between;
}

.home-dashboard-section-heading h2 {
  font-weight: 750;
}

.home-dashboard-section-heading span {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}
</style>
