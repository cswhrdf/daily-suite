<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import type { ApiError } from '@/api/errors'
import type { NoteStyle } from '@/api/styles'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useSnackbar } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useStylesStore } from '@/stores/styles'

interface InheritedState {
  kind: 'none' | 'folder' | 'global'
  folderName: string | null
  styles: NoteStyle[]
}

const props = withDefaults(
  defineProps<{
    currentStyleIds?: readonly number[]
    modelValue: boolean
    parentFolderId?: number | null
    scopeName: string
    scopeType: 'folder' | 'note'
    targetId: number | null
  }>(),
  {
    currentStyleIds: () => [],
    parentFolderId: null,
  },
)

const emit = defineEmits<{
  applied: [styleIds: number[]]
  manage: []
  'update:modelValue': [value: boolean]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
const notesStore = useNotesStore()
const stylesStore = useStylesStore()
const snackbar = useSnackbar()

const selection = ref<number[]>([])
const snapshot = ref<number[]>([])
const applying = ref(false)
const initializing = ref(false)
const applyError = ref('')

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => {
    emit('update:modelValue', value)
  },
})

const loadError = computed(() => stylesStore.listRequest.error?.message ?? '')
const scopeLabelText = computed(() =>
  props.scopeType === 'folder'
    ? t('notes.styles.picker.folderScope', { name: props.scopeName })
    : t('notes.styles.picker.noteScope', { name: props.scopeName }),
)

/** 找到上层继承来源与对应样式：最近的祖先文件夹优先，其次全局绑定。 */
const inherited = computed<InheritedState>(() => {
  const stylesById = new Map(stylesStore.styles.map((style) => [style.id, style] as const))
  const foldersById = new Map(notesStore.folders.map((folder) => [folder.id, folder] as const))
  const seen = new Set<number>()
  let currentId: number | null = props.parentFolderId
  while (currentId !== null && !seen.has(currentId)) {
    seen.add(currentId)
    const folder = foldersById.get(currentId)
    if (folder === undefined) {
      break
    }
    const ids = folder.style_ids ?? []
    if (ids.length > 0) {
      const styles = ids.flatMap((id) => {
        const style = stylesById.get(id)
        return style === undefined ? [] : [style]
      })
      if (styles.length > 0) {
        return { kind: 'folder', folderName: folder.name, styles }
      }
    }
    currentId = folder.parent_id
  }
  const globalStyles = stylesStore.styles.filter((style) => style.is_global)
  if (globalStyles.length > 0) {
    return { kind: 'global', folderName: null, styles: globalStyles }
  }
  return { kind: 'none', folderName: null, styles: [] }
})

const inheritedSourceLabel = computed(() => {
  const state = inherited.value
  if (state.kind === 'folder' && state.folderName !== null) {
    return t('notes.styles.picker.inherit.fromFolder', { name: state.folderName })
  }
  return t('notes.styles.picker.inherit.fromGlobal')
})

const selectionSet = computed(() => new Set(selection.value))
/** 本层勾选按样式列表固定顺序提交，保证同层多份样式叠加顺序稳定。 */
const orderedSelection = computed(() =>
  stylesStore.styles.filter((style) => selectionSet.value.has(style.id)).map((style) => style.id),
)
const overridden = computed(() => orderedSelection.value.length > 0)
const effectiveLayer = computed<'self' | 'folder' | 'global' | 'none'>(() => {
  if (overridden.value) {
    return 'self'
  }
  return inherited.value.kind
})
const activeChip = computed(() => {
  if (effectiveLayer.value === 'self') {
    return props.scopeType === 'note' ? 'note' : 'folder'
  }
  return effectiveLayer.value
})
const effectiveSourceText = computed(() => {
  if (overridden.value) {
    return t('notes.styles.picker.selfSource', { count: orderedSelection.value.length })
  }
  if (inherited.value.kind === 'none') {
    return t('notes.styles.picker.layerNone')
  }
  return inheritedSourceLabel.value
})
const effectiveCount = computed(() =>
  overridden.value ? orderedSelection.value.length : inherited.value.styles.length,
)
const currentEffectiveText = computed(() =>
  t('notes.styles.picker.currentEffective', {
    source: effectiveSourceText.value,
    count: effectiveCount.value,
  }),
)
const fallbackText = computed(() =>
  t('notes.styles.picker.fallback', {
    source:
      inherited.value.kind === 'none'
        ? t('notes.styles.picker.layerNone')
        : inheritedSourceLabel.value,
    count: inherited.value.styles.length,
  }),
)
const isDirty = computed(
  () =>
    orderedSelection.value.join(',') !==
    stylesStore.styles
      .filter((style) => new Set(snapshot.value).has(style.id))
      .map((style) => style.id)
      .join(','),
)
const canApply = computed(() => !applying.value && isDirty.value)
const canClear = computed(() => !applying.value && snapshot.value.length > 0)

async function prepare(): Promise<void> {
  initializing.value = true
  applyError.value = ''
  try {
    if (stylesStore.listRequest.lastLoadedAt === null) {
      await stylesStore.fetchStyles()
    }
    if (notesStore.foldersRequest.lastLoadedAt === null) {
      await notesStore.fetchFolders().catch(() => undefined)
    }
  } catch (error: unknown) {
    applyError.value = (error as ApiError).message
  } finally {
    initializing.value = false
  }
}

function resetSelection(): void {
  selection.value = [...props.currentStyleIds]
  snapshot.value = [...props.currentStyleIds]
}

watch(
  () => [props.modelValue, props.targetId] as const,
  ([open]) => {
    if (!open) {
      return
    }
    resetSelection()
    applyError.value = ''
    void prepare()
  },
  { immediate: true },
)

function toggle(id: number): void {
  if (applying.value) {
    return
  }
  selection.value = selectionSet.value.has(id)
    ? selection.value.filter((item) => item !== id)
    : [...selection.value, id]
  applyError.value = ''
}

function close(): void {
  visible.value = false
}

function goManage(): void {
  visible.value = false
  emit('manage')
}

async function apply(): Promise<void> {
  if (!canApply.value) {
    return
  }
  const styleIds = [...orderedSelection.value]
  await submit(styleIds, styleIds.length === 0)
}

async function clear(): Promise<void> {
  if (!canClear.value) {
    return
  }
  await submit([], true)
}

async function submit(styleIds: number[], clearing: boolean): Promise<void> {
  const targetId = props.targetId
  if (targetId === null) {
    return
  }
  applying.value = true
  applyError.value = ''
  try {
    if (props.scopeType === 'note') {
      const updated = await notesStore.update(targetId, { style_ids: styleIds })
      if (updated === undefined) {
        return
      }
    } else {
      const updated = await notesStore.updateFolder(targetId, { style_ids: styleIds })
      if (updated === undefined) {
        return
      }
    }
    if (clearing) {
      snackbar.success(
        t('notes.styles.picker.cleared', {
          scope: scopeLabelText.value,
          source: fallbackText.value,
          count: inherited.value.styles.length,
        }),
      )
    } else {
      snackbar.success(
        t('notes.styles.picker.applied', {
          scope: scopeLabelText.value,
          count: styleIds.length,
        }),
      )
    }
    emit('applied', styleIds)
    visible.value = false
  } catch (error: unknown) {
    const message = (error as ApiError).message
    selection.value = [...snapshot.value]
    applyError.value = message
    snackbar.rollback(t('notes.styles.picker.rollback', { message }))
  } finally {
    applying.value = false
  }
}
</script>

<template>
  <v-dialog v-model="visible" :fullscreen="smAndDown" max-width="560">
    <v-card :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title class="style-picker-title">
        <span>{{ t('notes.styles.picker.title', { scope: scopeLabelText }) }}</span>
        <v-btn
          :aria-label="t('notes.styles.picker.close')"
          data-test="style-picker-close"
          icon="mdi-close"
          size="small"
          variant="text"
          @click="close"
        />
      </v-card-title>
      <v-card-text class="style-picker-body">
        <v-progress-linear
          v-if="initializing"
          :aria-label="t('notes.styles.picker.loading')"
          color="primary"
          indeterminate
        />
        <app-inline-error
          v-if="loadError !== ''"
          data-test="style-picker-load-error"
          density="compact"
          :message="loadError"
          @retry="prepare"
        />
        <template v-else>
          <app-inline-error
            v-if="applyError !== ''"
            data-test="style-picker-apply-error"
            density="compact"
            :message="applyError"
            :retry="false"
          />
          <section class="style-picker-cascade">
            <p class="style-picker-label">{{ t('notes.styles.picker.cascadeLabel') }}</p>
            <div class="style-picker-chips">
              <span
                class="style-picker-chip"
                :class="{ 'style-picker-chip-active': activeChip === 'note' }"
              >
                {{ t('notes.styles.picker.layerNote') }}
              </span>
              <span
                class="style-picker-chip"
                :class="{ 'style-picker-chip-active': activeChip === 'folder' }"
              >
                {{ t('notes.styles.picker.layerFolder') }}
              </span>
              <span
                class="style-picker-chip"
                :class="{ 'style-picker-chip-active': activeChip === 'global' }"
              >
                {{ t('notes.styles.picker.layerGlobal') }}
              </span>
              <span
                class="style-picker-chip"
                :class="{ 'style-picker-chip-active': activeChip === 'none' }"
              >
                {{ t('notes.styles.picker.layerNone') }}
              </span>
            </div>
            <p class="style-picker-effective" data-test="style-picker-effective">
              {{ currentEffectiveText }}
            </p>
            <p class="style-picker-fallback" data-test="style-picker-fallback">
              {{ fallbackText }}
            </p>
            <p class="style-picker-hint">{{ t('notes.styles.picker.globalHint') }}</p>
          </section>

          <section
            v-if="inherited.styles.length > 0"
            :aria-label="t('notes.styles.picker.inherit.groupLabel')"
            class="style-picker-inherited"
            data-test="style-picker-inherited"
            role="group"
          >
            <h3 class="style-picker-section-title">
              {{
                overridden
                  ? t('notes.styles.picker.inherit.sectionOverridden')
                  : t('notes.styles.picker.inherit.sectionActive')
              }}
              · {{ inherited.styles.length }}
            </h3>
            <div
              v-for="style in inherited.styles"
              :key="style.id"
              :aria-label="
                t('notes.styles.picker.inherit.itemAria', {
                  name: style.name,
                  source: inheritedSourceLabel,
                })
              "
              class="style-picker-inherited-row"
              :data-test="`style-picker-inherited-${style.id}`"
            >
              <input
                aria-disabled="true"
                :aria-label="
                  t('notes.styles.picker.inherit.itemAria', {
                    name: style.name,
                    source: inheritedSourceLabel,
                  })
                "
                checked
                disabled
                type="checkbox"
              />
              <span class="style-picker-option-name">{{ style.name }}</span>
              <v-icon aria-hidden="true" icon="mdi-lock-outline" size="14" />
              <span class="style-picker-source">{{ inheritedSourceLabel }}</span>
              <span v-if="overridden" class="style-picker-overridden-tag">
                {{ t('notes.styles.picker.inherit.overriddenTag') }}
              </span>
            </div>
          </section>

          <section
            :aria-label="t('notes.styles.picker.own.groupLabel', { scope: scopeLabelText })"
            class="style-picker-own"
            role="group"
          >
            <h3 class="style-picker-section-title">{{ t('notes.styles.picker.own.section') }}</h3>
            <app-empty-state
              v-if="stylesStore.styles.length === 0"
              data-test="style-picker-empty"
              :description="t('notes.styles.picker.own.emptyDescription')"
              icon="mdi-palette-outline"
              :title="t('notes.styles.picker.own.emptyTitle')"
            >
              <template #action>
                <v-btn color="primary" data-test="style-picker-create-empty" @click="goManage">
                  {{ t('notes.styles.picker.own.create') }}
                </v-btn>
              </template>
            </app-empty-state>
            <div v-else class="style-picker-options">
              <div
                v-for="style in stylesStore.styles"
                :key="style.id"
                class="style-picker-option"
                :data-test="`style-picker-option-${style.id}`"
              >
                <input
                  :aria-label="style.name"
                  :checked="selectionSet.has(style.id)"
                  :data-test="`style-picker-check-${style.id}`"
                  :disabled="applying"
                  type="checkbox"
                  @change="toggle(style.id)"
                />
                <span class="style-picker-option-name">{{ style.name }}</span>
                <span v-if="selectionSet.has(style.id)" class="style-picker-badge">
                  {{ t('notes.styles.picker.own.currentBind') }}
                </span>
                <span v-if="style.is_global" class="style-picker-badge style-picker-badge-global">
                  {{ t('notes.styles.picker.own.globalBadge') }}
                </span>
              </div>
            </div>
            <div class="style-picker-own-footer">
              <span aria-live="polite" data-test="style-picker-count">
                {{ t('notes.styles.picker.own.count', { count: orderedSelection.length }) }}
              </span>
              <v-spacer />
              <v-btn data-test="style-picker-create" variant="text" @click="goManage">
                {{ t('notes.styles.picker.own.create') }}
              </v-btn>
            </div>
          </section>

          <span aria-live="polite" class="style-picker-sr-only">
            {{
              overridden && inherited.styles.length > 0
                ? t('notes.styles.picker.overrideAnnounce')
                : ''
            }}
          </span>
        </template>
      </v-card-text>
      <v-card-actions class="style-picker-actions">
        <v-btn data-test="style-picker-clear" :disabled="!canClear" variant="text" @click="clear">
          {{ t('notes.styles.picker.actions.clear') }}
        </v-btn>
        <v-btn color="primary" data-test="style-picker-manage" variant="text" @click="goManage">
          {{ t('notes.styles.picker.actions.manage') }}
        </v-btn>
        <v-spacer />
        <v-btn data-test="style-picker-cancel" variant="text" @click="close">
          {{ t('notes.styles.picker.actions.cancel') }}
        </v-btn>
        <v-btn
          color="primary"
          data-test="style-picker-apply"
          :disabled="!canApply"
          :loading="applying"
          @click="apply"
        >
          {{ t('notes.styles.picker.actions.apply') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.style-picker-title {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  justify-content: space-between;
  min-height: 56px;
  font-size: 17px;
  font-weight: 600;
}

.style-picker-body {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-3);
  padding-block: var(--v-style-spacing-3);
}

.style-picker-cascade {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-2);
  padding: var(--v-style-spacing-3);
  background: rgb(var(--v-theme-surface-variant));
  border-radius: var(--v-style-radius-md);
}

.style-picker-label,
.style-picker-hint {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.style-picker-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--v-style-spacing-3);
  align-items: center;
}

.style-picker-chip {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  padding-inline: var(--v-style-spacing-3);
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface));
  border: 1px solid rgb(var(--v-theme-outline));
  border-radius: var(--v-style-radius-full);
}

.style-picker-chip-active {
  color: rgb(var(--v-theme-on-primary-container));
  background: rgb(var(--v-theme-primary-container));
  border-color: transparent;
}

.style-picker-effective,
.style-picker-fallback {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface));
}

.style-picker-section-title {
  margin: 0 0 var(--v-style-spacing-2);
  color: rgb(var(--v-theme-on-surface));
  font-size: 13px;
  font-weight: 600;
}

.style-picker-inherited-row,
.style-picker-option {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  min-height: 44px;
  padding-inline: var(--v-style-spacing-3);
  border-radius: var(--v-style-radius-md);
}

.style-picker-inherited-row {
  color: rgb(var(--v-theme-on-surface-variant));
  background: rgb(var(--v-theme-surface-variant));
}

.style-picker-option {
  cursor: pointer;
}

.style-picker-option:hover {
  background: rgb(var(--v-theme-surface-variant));
}

.style-picker-option-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.style-picker-source {
  font-size: 11px;
  white-space: nowrap;
}

.style-picker-overridden-tag,
.style-picker-badge {
  padding: 0 var(--v-style-spacing-2);
  font-size: 11px;
  line-height: 18px;
  white-space: nowrap;
  border-radius: var(--v-style-radius-full);
}

.style-picker-badge {
  color: rgb(var(--v-theme-on-primary-container));
  background: rgb(var(--v-theme-primary-container));
}

.style-picker-badge-global {
  color: rgb(var(--v-theme-on-secondary-container));
  background: rgb(var(--v-theme-secondary-container));
}

.style-picker-overridden-tag {
  color: rgb(var(--v-theme-on-secondary-container));
  background: rgb(var(--v-theme-secondary-container));
}

.style-picker-options {
  max-height: 176px;
  overflow-y: auto;
}

.style-picker-own-footer {
  display: flex;
  gap: var(--v-style-spacing-2);
  align-items: center;
  margin-top: var(--v-style-spacing-2);
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.style-picker-actions {
  min-height: 56px;
  padding-inline: var(--v-style-spacing-4);
  border-top: var(--v-style-border-divider);
}

.style-picker-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@media (width <= 600px) {
  .style-picker-chips {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
