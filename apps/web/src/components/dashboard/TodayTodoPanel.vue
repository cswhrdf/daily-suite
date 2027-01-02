<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Todo } from '@/api/todos'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import { formatTodoDate, isOverdue } from '@/utils/todos'

const props = defineProps<{
  date: string
  pendingIds: ReadonlySet<string>
  todos: readonly Todo[]
}>()

const emit = defineEmits<{
  toggle: [todo: Todo, completed: boolean]
  viewAll: []
}>()

const { locale, t } = useI18n()
/** 面板只渲染前 N 条以保住首屏概览；逾期项排在前面，简单截断天然优先保留它们。 */
const TODAY_TODO_LIMIT = 5
const anchorDate = computed(() => new Date(`${props.date}T00:00:00`))
// 逾期计数按全量统计，被截断的逾期项仍要体现在头部 chip 上。
const overdueCount = computed(
  () => props.todos.filter((todo) => isOverdue(todo, anchorDate.value)).length,
)
const visibleTodos = computed(() => props.todos.slice(0, TODAY_TODO_LIMIT))
const hiddenCount = computed(() => Math.max(props.todos.length - TODAY_TODO_LIMIT, 0))

function overdue(todo: Todo): boolean {
  return isOverdue(todo, anchorDate.value)
}

function dueLabel(todo: Todo): string {
  if (todo.status === 'done') {
    return t('home.todos.completed')
  }
  if (todo.due_at === null) {
    return t('home.todos.noDueDate')
  }
  const date = formatTodoDate(todo.due_at, locale.value)
  return overdue(todo) ? t('home.todos.overdueAt', { date }) : t('home.todos.dueAt', { date })
}

// 把条件放到 t() 外部：两个分支各自是字面量实参，i18n Ally 才能静态识别。
function toggleLabel(todo: Todo): string {
  return todo.status === 'done' ? t('home.todos.restore') : t('home.todos.complete')
}

function toggle(todo: Todo, value: unknown): void {
  emit('toggle', todo, value === true)
}
</script>

<template>
  <v-card class="dashboard-panel today-todo-panel" rounded="lg" variant="outlined">
    <v-card-item>
      <div class="dashboard-panel-heading">
        <div class="dashboard-panel-title-group">
          <v-icon aria-hidden="true" color="primary" icon="mdi-checkbox-marked-circle-outline" />
          <h2 class="text-h6">{{ t('home.todos.title') }}</h2>
          <v-chip v-if="overdueCount > 0" color="primary" size="small" variant="tonal">
            {{ t('home.todos.overdue', { count: overdueCount }) }}
          </v-chip>
        </div>
        <v-btn color="secondary" size="small" variant="text" @click="emit('viewAll')">
          {{ t('home.viewAll') }}
          <v-icon aria-hidden="true" end icon="mdi-arrow-right" size="16" />
        </v-btn>
      </div>
    </v-card-item>
    <v-divider />
    <app-empty-state
      v-if="todos.length === 0"
      class="dashboard-panel-empty"
      :description="t('home.todos.emptyDescription')"
      icon="mdi-check-all"
      :title="t('home.todos.empty')"
    />
    <div v-else class="today-todo-list">
      <article
        v-for="todo in visibleTodos"
        :key="todo.id"
        class="today-todo-item"
        :class="{ 'today-todo-item-done': todo.status === 'done' }"
        :data-test="`dashboard-todo-${todo.id}`"
      >
        <v-checkbox-btn
          :aria-label="toggleLabel(todo)"
          :color="todo.status === 'done' ? 'success' : 'primary'"
          :data-test="`dashboard-todo-toggle-${todo.id}`"
          :disabled="pendingIds.has(String(todo.id))"
          :model-value="todo.status === 'done'"
          @update:model-value="toggle(todo, $event)"
        />
        <div class="today-todo-copy">
          <p class="today-todo-title">{{ todo.title }}</p>
          <div v-if="todo.priority === 'high' || todo.tags.length > 0" class="today-todo-meta">
            <v-chip
              v-if="todo.priority === 'high'"
              color="secondary"
              size="x-small"
              variant="tonal"
            >
              {{ t('todos.priority.high') }}
            </v-chip>
            <v-chip
              v-for="tag in todo.tags"
              :key="tag.id"
              color="secondary"
              size="x-small"
              variant="outlined"
            >
              #{{ tag.name }}
            </v-chip>
          </div>
        </div>
        <span
          class="today-todo-due"
          :class="{ 'today-todo-due-overdue': overdue(todo) }"
          :data-test="`dashboard-todo-due-${todo.id}`"
        >
          {{ dueLabel(todo) }}
        </span>
      </article>
    </div>
    <p v-if="hiddenCount > 0" class="today-todo-more" data-test="dashboard-todo-more">
      {{ t('home.todos.more', { count: hiddenCount }) }}
    </p>
  </v-card>
</template>

<style scoped>
.today-todo-panel {
  border-inline-start: 5px solid rgb(var(--v-theme-primary));
}

.dashboard-panel-heading,
.dashboard-panel-title-group {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.dashboard-panel-heading {
  justify-content: space-between;
}

.dashboard-panel-title-group h2 {
  font-weight: 700;
}

.dashboard-panel-empty {
  padding: 24px;
}

.today-todo-list {
  padding-inline: 12px 20px;
}

/* 截断提示放在列表容器之外，避免影响 .today-todo-item:last-child 的去分隔线规则。 */
.today-todo-more {
  margin: 0;
  padding-block: var(--v-style-spacing-2);
  padding-inline: 12px 20px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.today-todo-item {
  display: flex;
  gap: 10px;
  align-items: center;
  min-height: 68px;
  border-block-end: var(--v-style-border-outline);
}

.today-todo-item:last-child {
  border-block-end: 0;
}

.today-todo-copy {
  flex: 1 1 auto;
  min-width: 0;
}

.today-todo-title {
  margin: 0;
  overflow-wrap: anywhere;
  font-weight: 600;
}

.today-todo-item-done .today-todo-title {
  color: rgb(var(--v-theme-on-surface-variant));
  text-decoration: line-through;
}

.today-todo-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-block-start: 5px;
}

.today-todo-due {
  flex: 0 0 auto;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.today-todo-due-overdue {
  color: rgb(var(--v-theme-primary));
  font-weight: 650;
}
</style>
