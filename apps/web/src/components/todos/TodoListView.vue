<script setup lang="ts">
import { ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Todo, TodoStatus } from '@/api/todos'
import AppBackToTop from '@/components/shared/AppBackToTop.vue'
import AppSkeleton from '@/components/shared/AppSkeleton.vue'
import TodoListItem from '@/components/todos/TodoListItem.vue'
import type { TodoTimeGroup } from '@/types/todo'

const props = withDefaults(
  defineProps<{
    counts: Readonly<Record<TodoTimeGroup, number>>
    groups: readonly TodoTimeGroup[]
    hasMore: (group: TodoTimeGroup) => boolean
    loading?: boolean
    loadingMore: Readonly<Record<TodoTimeGroup, boolean>>
    loadMore: (group: TodoTimeGroup) => Promise<void>
    pendingIds: ReadonlySet<string>
    subtasksOf: (parentId: number) => readonly Todo[]
    todos: Readonly<Record<TodoTimeGroup, readonly Todo[]>>
  }>(),
  { loading: false },
)

const emit = defineEmits<{
  edit: [todo: Todo]
  status: [id: number, status: TodoStatus]
}>()

interface InfiniteScrollLoadEvent {
  done: (status: 'error' | 'loading' | 'empty' | 'ok') => void
}

const { t } = useI18n()
// v-for 中的对象 ref 会被 Vue 收集为数组，每组只取自己的首个滚动容器。
const scrollContainers: Record<TodoTimeGroup, Ref<HTMLElement[]>> = {
  today: ref<HTMLElement[]>([]),
  week: ref<HTMLElement[]>([]),
  inbox: ref<HTMLElement[]>([]),
  later: ref<HTMLElement[]>([]),
}

function scrollTarget(group: TodoTimeGroup): HTMLElement | null {
  return scrollContainers[group].value[0] ?? null
}

/** 空分组持续跟随自己的游标，直至出现顶层待办或该分组数据耗尽。 */
async function loadNext(group: TodoTimeGroup, { done }: InfiniteScrollLoadEvent): Promise<void> {
  try {
    if (props.loadingMore[group]) {
      done('ok')
      return
    }
    if (props.todos[group].length > 0) {
      if (props.hasMore(group)) {
        await props.loadMore(group)
      }
    } else {
      while (props.hasMore(group) && props.todos[group].length === 0) {
        await props.loadMore(group)
      }
    }
    done(props.hasMore(group) ? 'ok' : 'empty')
  } catch {
    done('error')
  }
}

function forwardStatus(id: number, status: TodoStatus): void {
  emit('status', id, status)
}

defineExpose({ loadNext, scrollTarget })
</script>

<template>
  <div
    :aria-busy="loading"
    :aria-label="t('todos.list.label')"
    class="todo-list-view"
    :class="{
      'todo-list-view-compact': groups.length <= 2,
      'todo-list-view-single': groups.length === 1,
    }"
    data-test="todo-virtual-scroll"
  >
    <section
      v-for="group in groups"
      :key="group"
      class="todo-list-group"
      :data-test="`todo-group-${group}`"
    >
      <header class="todo-list-group-header">
        <div class="todo-list-group-heading">
          <h2 class="text-h6">{{ t(`todos.list.${group}`) }}</h2>
          <p
            v-if="group === 'inbox'"
            class="text-caption text-medium-emphasis todo-list-group-hint"
          >
            {{ t('todos.list.inboxHint') }}
          </p>
        </div>
        <v-chip size="small" variant="tonal">
          {{ t('todos.list.count', { count: counts[group] }) }}
        </v-chip>
      </header>

      <!--
        每组保留 renderless 虚拟滚动，直接以本组容器为滚动父级。
        VInfiniteScroll 只承担底部探测，不包裹虚拟列表，避免两者争抢滚动容器。
      -->
      <div
        :ref="scrollContainers[group]"
        :aria-busy="loadingMore[group]"
        class="todo-list-group-scroll"
        :data-test="`todo-list-scroll-${group}`"
      >
        <v-virtual-scroll
          v-if="!loading && todos[group].length > 0"
          :item-height="150"
          item-key="id"
          :items="todos[group]"
          renderless
        >
          <template #default="{ item: todo, itemRef }">
            <div :ref="itemRef" class="todo-list-row">
              <todo-list-item
                :busy="pendingIds.has(String(todo.id)) || pendingIds.has('move')"
                :subtasks="subtasksOf(todo.id)"
                :todo="todo"
                @edit="emit('edit', $event)"
                @status="forwardStatus"
              />
            </div>
          </template>
        </v-virtual-scroll>
        <div v-else-if="loading" class="todo-list-group-items" data-test="todo-list-loading">
          <app-skeleton v-for="index in 2" :key="index" height="120" type="article" />
        </div>
        <p v-else class="text-body-2 text-medium-emphasis todo-list-group-empty">
          {{ t('todos.list.empty') }}
        </p>

        <v-infinite-scroll
          class="todo-list-group-infinite"
          :load-more-text="t('todos.load.more')"
          :margin="160"
          @load="loadNext(group, $event)"
        >
          <template #loading>
            <div
              v-if="todos[group].length > 0 && hasMore(group)"
              aria-live="polite"
              class="todo-list-group-loading"
              :data-test="`todo-list-loading-more-${group}`"
              role="status"
            >
              <v-progress-circular
                :aria-label="t('todos.load.more')"
                indeterminate
                size="24"
                width="2"
              />
              <span class="text-body-2 text-medium-emphasis">
                {{ t('todos.load.more') }}
              </span>
            </div>
          </template>
          <template #error="{ props: retryProps }">
            <v-btn
              v-bind="retryProps"
              :data-test="`todo-load-more-retry-${group}`"
              variant="outlined"
            >
              {{ t('state.retry') }}
            </v-btn>
          </template>
          <template #empty>
            <p
              v-if="todos[group].length > 0"
              class="text-body-2 text-medium-emphasis todo-list-group-complete"
            >
              {{ t('todos.load.complete') }}
            </p>
          </template>
        </v-infinite-scroll>
        <app-back-to-top :target="scrollTarget(group)" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.todo-list-view {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  min-width: 0;
}

.todo-list-view-single {
  grid-template-columns: minmax(0, 1fr);
}

.todo-list-group {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: max(300px, calc((100dvh - 460px) / 2));
  min-height: 300px;
  padding: 16px;
  background: rgb(var(--v-theme-surface-variant));
  border: var(--v-style-border-outline);
  border-radius: var(--v-style-radius-lg);
}

.todo-list-view-compact .todo-list-group {
  height: max(360px, calc(100dvh - 424px));
}

.todo-list-group-header {
  display: flex;
  flex-shrink: 0;
  gap: 12px;
  align-items: center;
  margin-bottom: 12px;
}

.todo-list-group-header h2 {
  font-weight: 700;
}

.todo-list-group-heading {
  min-width: 0;
}

.todo-list-group-hint {
  margin: 2px 0 0;
}

.todo-list-group-scroll {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.todo-list-group-infinite {
  overflow-y: visible;
}

.todo-list-group-loading {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  padding: 8px 0;
}

.todo-list-row {
  min-width: 0;
  margin-bottom: 12px;
}

.todo-list-group-items {
  position: relative;
}

.todo-list-group-empty {
  padding: 20px;
  margin: 0;
  text-align: center;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-dashed);
  border-radius: var(--v-style-radius-lg);
}

.todo-list-group-complete {
  margin: 0;
  text-align: center;
}

@media (width < 960px) {
  .todo-list-view {
    grid-template-columns: minmax(0, 1fr);
  }

  .todo-list-group,
  .todo-list-view-compact .todo-list-group {
    height: max(320px, 60dvh);
  }
}
</style>
