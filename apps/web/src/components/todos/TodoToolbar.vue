<script setup lang="ts">
import { computed } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import type { Tag } from '@/api/tags'
import { TODO_PRIORITIES, TODO_STATUSES, type TodoPriority, type TodoStatus } from '@/api/todos'
import TagFilterMenu from '@/components/tags/TagFilterMenu.vue'
import type { TodoTimeView, TodoViewMode } from '@/types/todo'

const props = withDefaults(
  defineProps<{
    priority: TodoPriority | null
    search: string
    selectedTag: number | null
    status: TodoStatus | null
    tags: readonly Tag[]
    tagsLoading?: boolean
    view: TodoTimeView
    viewMode: TodoViewMode
  }>(),
  { tagsLoading: false },
)

const emit = defineEmits<{
  clear: []
  create: []
  'update:priority': [value: TodoPriority | null]
  'update:search': [value: string]
  'update:selectedTag': [value: number | null]
  'update:status': [value: TodoStatus | null]
  'update:view': [value: TodoTimeView]
  'update:viewMode': [value: TodoViewMode]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
const timeViews: TodoTimeView[] = ['all', 'today', 'week', 'inbox']
const statusItems = computed(() => [
  { title: t('todos.toolbar.statusAll'), value: null },
  ...TODO_STATUSES.map((status) => ({ title: t(`todos.status.${status}`), value: status })),
])
const priorityItems = computed(() => [
  { title: t('todos.toolbar.priorityAll'), value: null },
  ...TODO_PRIORITIES.map((priority) => ({
    title: t(`todos.priority.${priority}`),
    value: priority,
  })),
])
const hasFilters = computed(
  () =>
    props.view !== 'all' ||
    props.status !== null ||
    props.priority !== null ||
    props.selectedTag !== null ||
    props.search !== '',
)

function selectStatus(value: unknown): void {
  emit('update:status', TODO_STATUSES.includes(value as TodoStatus) ? (value as TodoStatus) : null)
}

function selectPriority(value: unknown): void {
  emit(
    'update:priority',
    TODO_PRIORITIES.includes(value as TodoPriority) ? (value as TodoPriority) : null,
  )
}
</script>

<template>
  <section
    :aria-label="t('todos.toolbar.label')"
    class="todo-toolbar"
    :class="{ 'todo-toolbar-mobile': smAndDown }"
  >
    <div class="todo-toolbar-main">
      <div class="todo-toolbar-times" role="group">
        <v-btn
          v-for="timeView in timeViews"
          :key="timeView"
          :aria-pressed="view === timeView"
          :color="view === timeView ? 'primary' : undefined"
          :data-test="`todo-view-${timeView}`"
          :variant="view === timeView ? 'tonal' : 'text'"
          @click="emit('update:view', timeView)"
        >
          {{ t(`todos.toolbar.${timeView}`) }}
        </v-btn>
      </div>
      <v-divider vertical />
      <v-select
        class="todo-toolbar-select"
        density="comfortable"
        hide-details
        :items="statusItems"
        :label="t('todos.toolbar.statusAll')"
        :model-value="status"
        variant="outlined"
        @update:model-value="selectStatus"
      />
      <v-select
        class="todo-toolbar-select"
        density="comfortable"
        hide-details
        :items="priorityItems"
        :label="t('todos.toolbar.priorityAll')"
        :model-value="priority"
        variant="outlined"
        @update:model-value="selectPriority"
      />
      <tag-filter-menu
        :disabled="tagsLoading"
        :loading="tagsLoading"
        :model-value="selectedTag"
        :tags="tags"
        @update:model-value="emit('update:selectedTag', $event)"
      />
      <v-text-field
        class="todo-toolbar-search"
        clearable
        data-test="todo-search"
        density="comfortable"
        hide-details
        :label="t('todos.toolbar.search')"
        :model-value="search"
        prepend-inner-icon="mdi-magnify"
        variant="outlined"
        @update:model-value="emit('update:search', String($event ?? ''))"
      />
    </div>
    <div class="todo-toolbar-bottom">
      <div class="todo-toolbar-controls">
        <v-btn
          v-if="hasFilters"
          :aria-label="t('todos.toolbar.clear')"
          data-test="todo-clear-filters"
          icon="mdi-filter-off-outline"
          :title="t('todos.toolbar.clear')"
          variant="text"
          @click="emit('clear')"
        />
        <p class="text-body-2 text-medium-emphasis todo-toolbar-hint">
          {{ t('todos.toolbar.alternative') }}
        </p>
        <div :aria-label="t('todos.toolbar.viewMode')" class="todo-toolbar-view-mode" role="group">
          <v-btn
            :aria-pressed="viewMode === 'list'"
            :color="viewMode === 'list' ? 'primary' : undefined"
            data-test="todo-mode-list"
            prepend-icon="mdi-format-list-checkbox"
            :variant="viewMode === 'list' ? 'flat' : 'text'"
            @click="emit('update:viewMode', 'list')"
          >
            {{ t('todos.toolbar.list') }}
          </v-btn>
          <v-btn
            :aria-pressed="viewMode === 'board'"
            :color="viewMode === 'board' ? 'primary' : undefined"
            data-test="todo-mode-board"
            prepend-icon="mdi-view-column-outline"
            :variant="viewMode === 'board' ? 'flat' : 'text'"
            @click="emit('update:viewMode', 'board')"
          >
            {{ t('todos.toolbar.board') }}
          </v-btn>
        </div>
        <v-btn
          color="primary"
          data-test="todo-create"
          prepend-icon="mdi-plus"
          @click="emit('create')"
        >
          {{ t('todos.page.new') }}
        </v-btn>
      </div>
    </div>
  </section>
</template>

<style scoped>
.todo-toolbar {
  padding: 14px 16px;
  margin-bottom: 24px;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-outline);
  border-radius: var(--v-style-radius-lg);
}

.todo-toolbar-main,
.todo-toolbar-bottom,
.todo-toolbar-controls,
.todo-toolbar-times,
.todo-toolbar-view-mode {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.todo-toolbar-main {
  margin-bottom: 12px;
}

.todo-toolbar-bottom {
  justify-content: space-between;
}

.todo-toolbar-controls {
  flex-shrink: 0;
  margin-left: auto;
}

.todo-toolbar-view-mode {
  padding: 3px;
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-md);
}

.todo-toolbar-select {
  flex: 0 1 148px;
  min-width: 132px;
}

.todo-toolbar-search {
  flex: 1 1 240px;
  min-width: 200px;
}

.todo-toolbar-hint {
  margin: 0;
}

.todo-toolbar-mobile .todo-toolbar-main > * {
  flex: 1 1 100%;
  min-width: 0;
}

.todo-toolbar-mobile .todo-toolbar-main :deep(.v-divider) {
  display: none;
}

.todo-toolbar-mobile .todo-toolbar-times {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.todo-toolbar-mobile .todo-toolbar-controls {
  margin-left: 0;
}
</style>
