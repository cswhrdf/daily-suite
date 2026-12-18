<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'

import NotesGraphCanvas from '@/components/notes/NotesGraphCanvas.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import AppSkeleton from '@/components/shared/AppSkeleton.vue'
import { useNotesStore } from '@/stores/notes'
import { buildGraph, hopsFrom, type NoteGraphNode } from '@/utils/noteGraph'
import { classifyRelations } from '@/utils/noteGraphology'

type GraphScope = 'local' | 'all'

const { t } = useI18n()
const { smAndDown } = useDisplay()
const route = useRoute()
const router = useRouter()
const store = useNotesStore()
// 从笔记页进入图谱时默认展示全部笔记，避免把局部图谱误认为全局视图。
const scope = ref<GraphScope>('all')

const loading = computed(
  () => store.listRequest.status === 'loading' && store.listRequest.lastLoadedAt === null,
)
const hasNotes = computed(() => store.ordered.length > 0)
const listError = computed(() => store.listRequest.error)
const foldersError = computed(() => store.foldersRequest.error)

/** 当前焦点笔记：仅在 ?note= 深链有效时确定焦点；未选中笔记时保持无焦点。 */
const focusId = computed(() => {
  const raw = route.query['note']
  if (raw === undefined) {
    return null
  }
  const first = Array.isArray(raw) ? raw[0] : raw
  let id = Number.NaN
  if (typeof first === 'string') {
    id = Number(first)
  }
  if (Number.isInteger(id) && id > 0 && store.byId(id) !== undefined) {
    return id
  }
  return store.ordered[0]?.id ?? null
})

const focusTitle = computed(() => {
  const id = focusId.value
  const note = id === null ? undefined : store.byId(id)
  return note?.title ?? ''
})

const graph = computed(() => {
  if (scope.value === 'local' && focusId.value !== null) {
    return buildGraph(store.ordered, { type: 'focus', focusId: focusId.value, hops: 2 })
  }
  return buildGraph(store.ordered, { type: 'all' })
})

const nodeById = computed(() => new Map(graph.value.nodes.map((node) => [node.id, node])))

/** 节点相对焦点的关系分类，复用 graphology 适配层的纯函数。 */
const relationById = computed(() => classifyRelations(graph.value, focusId.value))

/** 反向链接：目标为焦点笔记的边来源。 */
const backlinkNodes = computed<NoteGraphNode[]>(() => {
  if (focusId.value === null) {
    return []
  }
  return graph.value.edges
    .filter((edge) => edge.target === focusId.value)
    .map((edge) => nodeById.value.get(edge.source))
    .filter((node): node is NoteGraphNode => node !== undefined)
})

/** 出链：焦点笔记作为来源的边目标。 */
const outlinkNodes = computed<NoteGraphNode[]>(() => {
  if (focusId.value === null) {
    return []
  }
  return graph.value.edges
    .filter((edge) => edge.source === focusId.value)
    .map((edge) => nodeById.value.get(edge.target))
    .filter((node): node is NoteGraphNode => node !== undefined)
})

/** 2 跳及以上邻居：按无向 BFS 跳数计算，不包含焦点、直接邻居与不可达节点。 */
const indirectNodes = computed<NoteGraphNode[]>(() => {
  const focus = focusId.value
  if (focus === null) {
    return []
  }
  const hops = hopsFrom(graph.value, focus)
  return graph.value.nodes.filter((node) => {
    const distance = hops.get(node.id)
    return distance !== undefined && distance >= 2
  })
})

/** 未选中笔记时键盘可达清单列出全部节点，保证无焦点也能浏览与跳转。 */
const plainNodes = computed<NoteGraphNode[]>(() =>
  focusId.value === null ? graph.value.nodes : [],
)

const subtitle = computed(() =>
  scope.value === 'local'
    ? t('notes.graph.subtitleLocal', {
        nodes: graph.value.nodes.length,
        edges: graph.value.edges.length,
      })
    : t('notes.graph.subtitleAll', {
        nodes: graph.value.nodes.length,
        edges: graph.value.edges.length,
      }),
)

const ariaLabel = computed(() => {
  const nodes = graph.value.nodes.length
  const edges = graph.value.edges.length
  if (scope.value === 'all' || focusId.value === null) {
    return t('notes.graph.ariaLabelAll', { nodes, edges })
  }
  return t('notes.graph.ariaLabelLocal', {
    title: focusTitle.value,
    backlinks: backlinkNodes.value.length,
    outlinks: outlinkNodes.value.length,
    indirect: indirectNodes.value.length,
    nodes,
    edges,
  })
})

function openNote(id: number): void {
  void router.push({ path: '/notes', query: { note: String(id) } })
}

function goToNotes(): void {
  void router.push('/notes')
}

function retry(): void {
  void loadInitial()
}

async function loadInitial(): Promise<void> {
  await Promise.allSettled([store.fetchFolders(), store.fetchNotes()])
}

onMounted(() => {
  void loadInitial()
})
</script>

<template>
  <section class="notes-graph-view">
    <div v-if="loading" class="notes-graph-state">
      <app-skeleton :height="160" />
    </div>

    <app-error-state
      v-else-if="(listError !== null || foldersError !== null) && !hasNotes"
      class="notes-graph-state"
      :message="t('notes.graph.errorMessage')"
      @retry="retry"
    />

    <app-empty-state
      v-else-if="!hasNotes"
      class="notes-graph-state"
      :description="t('notes.graph.emptyDescription')"
      icon="mdi-graph-outline"
      :title="t('notes.graph.emptyTitle')"
    >
      <template #action>
        <v-btn color="primary" data-test="notes-graph-create" @click="goToNotes">
          {{ t('notes.graph.emptyAction') }}
        </v-btn>
      </template>
    </app-empty-state>

    <v-sheet v-else class="notes-graph-panel" :rounded="smAndDown ? '0' : 'lg'">
      <div class="notes-graph-toolbar">
        <v-btn
          :aria-label="t('notes.graph.back')"
          data-test="notes-graph-back"
          icon="mdi-arrow-left"
          size="small"
          :title="t('notes.graph.back')"
          variant="text"
          @click="goToNotes"
        />
        <div class="notes-graph-heading">
          <h2>{{ t('notes.graph.title') }}</h2>
          <p data-test="notes-graph-subtitle">{{ subtitle }}</p>
        </div>
        <v-btn-toggle
          v-if="!smAndDown"
          v-model="scope"
          :aria-label="t('notes.graph.scopeLabel')"
          class="notes-graph-scope"
          color="primary"
          mandatory
          rounded="lg"
          variant="text"
        >
          <v-btn data-test="notes-graph-scope-local" :disabled="focusId === null" :value="'local'">
            {{ t('notes.graph.scopeLocal') }}
          </v-btn>
          <v-btn data-test="notes-graph-scope-all" :value="'all'">
            {{ t('notes.graph.scopeAll') }}
          </v-btn>
        </v-btn-toggle>
        <ul v-if="!smAndDown" class="notes-graph-legend">
          <li>
            <svg aria-hidden="true" height="14" viewBox="0 0 16 14" width="16">
              <circle
                cx="8"
                cy="7"
                fill="rgb(var(--v-theme-primary-container))"
                r="5"
                stroke="rgb(var(--v-theme-primary))"
                stroke-width="2"
              />
            </svg>
            {{ t('notes.graph.legendCurrent') }}
          </li>
          <li>
            <svg aria-hidden="true" height="12" viewBox="0 0 34 12" width="34">
              <circle cx="5" cy="6" fill="rgb(var(--v-theme-secondary))" r="4" />
              <path
                d="M11 6H26"
                fill="none"
                stroke="rgb(var(--v-theme-secondary))"
                stroke-width="1.5"
              />
              <path d="M26 2.5 33 6 26 9.5Z" fill="rgb(var(--v-theme-secondary))" />
            </svg>
            {{ t('notes.graph.legendBacklink') }}
          </li>
          <li>
            <svg aria-hidden="true" height="12" viewBox="0 0 34 12" width="34">
              <circle cx="5" cy="6" fill="rgb(var(--v-theme-primary))" r="4" />
              <path
                d="M11 6H26"
                fill="none"
                stroke="rgb(var(--v-theme-primary))"
                stroke-width="1.5"
              />
              <path d="M26 2.5 33 6 26 9.5Z" fill="rgb(var(--v-theme-primary))" />
            </svg>
            {{ t('notes.graph.legendOutlink') }}
          </li>
          <li>
            <svg aria-hidden="true" height="14" viewBox="0 0 34 14" width="34">
              <circle
                cx="5"
                cy="7"
                fill="rgb(var(--v-theme-on-surface-variant))"
                fill-opacity="0.6"
                r="3"
              />
              <path
                d="M10 7H26"
                fill="none"
                stroke="rgb(var(--v-theme-on-surface-variant))"
                stroke-opacity="0.45"
                stroke-width="1"
              />
              <path
                d="M26 4.5 33 7 26 9.5Z"
                fill="rgb(var(--v-theme-on-surface-variant))"
                fill-opacity="0.45"
              />
            </svg>
            {{ t('notes.graph.legendIndirect') }}
          </li>
          <li>
            <svg aria-hidden="true" height="14" viewBox="0 0 34 14" width="34">
              <circle
                cx="6"
                cy="7"
                fill="none"
                r="4"
                stroke="rgb(var(--v-theme-success))"
                stroke-width="1.5"
              />
              <circle
                cx="17"
                cy="7"
                fill="none"
                r="4"
                stroke="rgb(var(--v-theme-warning))"
                stroke-width="1.5"
              />
              <circle
                cx="28"
                cy="7"
                fill="none"
                r="4"
                stroke="rgb(var(--v-theme-error))"
                stroke-width="1.5"
              />
            </svg>
            {{ t('notes.graph.legendCommunity') }}
          </li>
        </ul>
      </div>

      <app-inline-error
        v-if="listError !== null"
        class="notes-graph-inline-error"
        density="compact"
        :message="t('notes.graph.refreshError')"
        @retry="retry"
      />

      <div v-if="!smAndDown" class="notes-graph-canvas-shell">
        <notes-graph-canvas
          v-bind="{ ariaLabel: ariaLabel }"
          :focus-id="focusId"
          :graph="graph"
          :scope="scope"
          @open-note="openNote"
        />
      </div>

      <div v-else class="notes-graph-mobile">
        <v-card v-if="focusId !== null" class="notes-graph-mobile-current" rounded="lg">
          <v-card-title class="d-flex align-center ga-2">
            <v-icon aria-hidden="true" icon="mdi-note-outline" />
            <span>{{ focusTitle }}</span>
            <v-chip color="primary" size="x-small">{{ t('notes.graph.currentBadge') }}</v-chip>
          </v-card-title>
        </v-card>

        <v-card class="notes-graph-mobile-list" rounded="lg">
          <v-card-title class="text-body-2">
            {{ t('notes.graph.bypassBacklinks') }}
            <v-chip color="secondary" size="x-small">{{ backlinkNodes.length }}</v-chip>
          </v-card-title>
          <v-list density="compact">
            <v-list-item
              v-for="node in backlinkNodes"
              :key="node.id"
              :data-test="`graph-mobile-backlink-${String(node.id)}`"
              :title="node.title"
              @click="openNote(node.id)"
            />
          </v-list>
        </v-card>

        <v-card class="notes-graph-mobile-list" rounded="lg">
          <v-card-title class="text-body-2">
            {{ t('notes.graph.bypassOutlinks') }}
            <v-chip color="primary" size="x-small">{{ outlinkNodes.length }}</v-chip>
          </v-card-title>
          <v-list density="compact">
            <v-list-item
              v-for="node in outlinkNodes"
              :key="node.id"
              :data-test="`graph-mobile-outlink-${String(node.id)}`"
              :title="node.title"
              @click="openNote(node.id)"
            />
          </v-list>
        </v-card>
      </div>

      <div class="notes-graph-bypass">
        <div class="notes-graph-bypass-head">
          <h3>{{ t('notes.graph.bypassTitle') }}</h3>
          <p>{{ t('notes.graph.bypassHint') }}</p>
        </div>
        <div class="notes-graph-bypass-grid">
          <div v-if="backlinkNodes.length > 0" class="notes-graph-bypass-group">
            <h4>{{ t('notes.graph.bypassBacklinks') }}</h4>
            <ul class="notes-graph-bypass-list">
              <li v-for="node in backlinkNodes" :key="node.id">
                <a
                  class="notes-graph-bypass-item"
                  :data-relation="relationById.get(node.id)"
                  :data-test="`graph-bypass-${String(node.id)}`"
                  :href="`/notes?note=${String(node.id)}`"
                  @click.prevent="openNote(node.id)"
                >
                  <span class="notes-graph-bypass-dot notes-graph-bypass-dot-back" />
                  <span class="notes-graph-bypass-title">{{ node.title }}</span>
                </a>
              </li>
            </ul>
          </div>
          <div v-if="outlinkNodes.length > 0" class="notes-graph-bypass-group">
            <h4>{{ t('notes.graph.bypassOutlinks') }}</h4>
            <ul class="notes-graph-bypass-list">
              <li v-for="node in outlinkNodes" :key="node.id">
                <a
                  class="notes-graph-bypass-item"
                  :data-relation="relationById.get(node.id)"
                  :data-test="`graph-bypass-${String(node.id)}`"
                  :href="`/notes?note=${String(node.id)}`"
                  @click.prevent="openNote(node.id)"
                >
                  <span class="notes-graph-bypass-dot notes-graph-bypass-dot-out" />
                  <span class="notes-graph-bypass-title">{{ node.title }}</span>
                </a>
              </li>
            </ul>
          </div>
          <div v-if="plainNodes.length > 0" class="notes-graph-bypass-group">
            <h4>{{ t('notes.graph.scopeAll') }}</h4>
            <ul class="notes-graph-bypass-list">
              <li v-for="node in plainNodes" :key="node.id">
                <a
                  class="notes-graph-bypass-item"
                  :data-relation="relationById.get(node.id)"
                  :data-test="`graph-bypass-${String(node.id)}`"
                  :href="`/notes?note=${String(node.id)}`"
                  @click.prevent="openNote(node.id)"
                >
                  <span class="notes-graph-bypass-dot notes-graph-bypass-dot-indirect" />
                  <span class="notes-graph-bypass-title">{{ node.title }}</span>
                </a>
              </li>
            </ul>
          </div>
          <div v-if="indirectNodes.length > 0" class="notes-graph-bypass-group">
            <h4>{{ t('notes.graph.bypassIndirect') }}</h4>
            <ul class="notes-graph-bypass-list">
              <li v-for="node in indirectNodes" :key="node.id">
                <a
                  class="notes-graph-bypass-item"
                  :data-relation="relationById.get(node.id)"
                  :data-test="`graph-bypass-${String(node.id)}`"
                  :href="`/notes?note=${String(node.id)}`"
                  @click.prevent="openNote(node.id)"
                >
                  <span class="notes-graph-bypass-dot notes-graph-bypass-dot-indirect" />
                  <span class="notes-graph-bypass-title">{{ node.title }}</span>
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </v-sheet>
  </section>
</template>

<style scoped>
.notes-graph-view {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-4);
}

.notes-graph-state {
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-lg);
}

.notes-graph-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
}

.notes-graph-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-3) var(--v-style-spacing-4);
  align-items: center;
  padding: var(--v-style-spacing-4) var(--v-style-spacing-5);
  border-bottom: var(--v-style-border-divider);
}

.notes-graph-heading {
  min-width: 0;
}

.notes-graph-heading h2 {
  font-size: 20px;
  font-weight: 500;
  line-height: 1.4;
}

.notes-graph-heading p {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.notes-graph-scope {
  flex-shrink: 0;
}

.notes-graph-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-2) var(--v-style-spacing-4);
  align-items: center;
  margin: 0 0 0 auto;
  padding: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  list-style: none;
}

.notes-graph-legend li {
  display: inline-flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
}

.notes-graph-inline-error {
  margin: var(--v-style-spacing-3) var(--v-style-spacing-5) 0;
}

.notes-graph-canvas-shell {
  padding: var(--v-style-spacing-5);
}

.notes-graph-mobile {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-3);
  padding: var(--v-style-spacing-3);
}

.notes-graph-bypass {
  padding: var(--v-style-spacing-4) var(--v-style-spacing-5) var(--v-style-spacing-5);
  border-top: var(--v-style-border-divider);
}

.notes-graph-bypass-head h3 {
  font-size: 14px;
  font-weight: 500;
}

.notes-graph-bypass-head p {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.notes-graph-bypass-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--v-style-spacing-4);
}

.notes-graph-bypass-group h4 {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  font-weight: 500;
}

.notes-graph-bypass-list {
  overflow: hidden;
  padding: 0;
  margin: 0;
  border: var(--v-style-border-outline);
  border-radius: var(--v-style-radius-md);
  list-style: none;
}

.notes-graph-bypass-list li + li {
  border-top: var(--v-style-border-divider);
}

.notes-graph-bypass-item {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 36px;
  padding: var(--v-style-spacing-2) var(--v-style-spacing-3);
  color: rgb(var(--v-theme-on-surface));
  font-size: 13px;
  text-decoration: none;

  &:hover {
    background: rgb(var(--v-theme-surface-variant));
  }

  &:focus-visible {
    outline: 2px solid rgb(var(--v-theme-secondary));
    outline-offset: -2px;
  }
}

.notes-graph-bypass-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: var(--v-style-radius-circle);
}

.notes-graph-bypass-dot-back {
  background: rgb(var(--v-theme-secondary));
}

.notes-graph-bypass-dot-out {
  background: rgb(var(--v-theme-primary));
}

.notes-graph-bypass-dot-indirect {
  background: rgb(var(--v-theme-on-surface-variant));
}

.notes-graph-bypass-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
