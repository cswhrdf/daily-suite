<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ApiError } from '@/api/errors'
import {
  listConfigs,
  listDefinitions,
  PLUGIN_CONFIG_STATES,
  updateConfigs,
  type PluginConfig,
  type PluginConfigQuery,
  type PluginConfigScope,
  type PluginConfigState,
  type PluginDefinition,
} from '@/api/plugins'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import { useSnackbar } from '@/composables/useSnackbar'

const props = withDefaults(
  defineProps<{
    scopeType: PluginConfigScope
    scopeId?: number | null
  }>(),
  { scopeId: null },
)

const emit = defineEmits<{
  saved: [configs: PluginConfig[]]
}>()

const { t } = useI18n()
const snackbar = useSnackbar()
const definitions = ref<PluginDefinition[]>([])
const states = ref<Record<string, PluginConfigState>>({})
const loading = ref(true)
const saving = ref(false)
const loadError = ref('')
const saveError = ref('')
let loadSequence = 0

const stateItems = computed(() =>
  PLUGIN_CONFIG_STATES.map((state) => ({
    title: t(`plugins.states.${state}`),
    value: state,
  })),
)
const scopeHint = computed(() => t(`plugins.scopes.${props.scopeType}`))

function defaultHint(definition: PluginDefinition): string {
  return definition.default_enabled ? t('plugins.defaults.enabled') : t('plugins.defaults.disabled')
}

function setState(pluginKey: string, state: PluginConfigState): void {
  states.value[pluginKey] = state
  saveError.value = ''
}

async function load(): Promise<void> {
  const sequence = ++loadSequence
  loading.value = true
  loadError.value = ''
  saveError.value = ''
  const query: PluginConfigQuery = { scope_type: props.scopeType }
  if (props.scopeId !== null) {
    query.scope_id = props.scopeId
  }
  try {
    const [nextDefinitions, configs] = await Promise.all([listDefinitions(), listConfigs(query)])
    if (sequence !== loadSequence) {
      return
    }
    const configuredStates = new Map(configs.map((config) => [config.plugin_key, config.state]))
    definitions.value = nextDefinitions
    states.value = Object.fromEntries(
      nextDefinitions.map((definition) => [
        definition.key,
        configuredStates.get(definition.key) ?? 'inherit',
      ]),
    )
  } catch (error: unknown) {
    if (sequence === loadSequence) {
      loadError.value = (error as ApiError).message
    }
  } finally {
    if (sequence === loadSequence) {
      loading.value = false
    }
  }
}

async function save(): Promise<void> {
  if (saving.value || loading.value || loadError.value !== '') {
    return
  }
  saving.value = true
  saveError.value = ''
  try {
    const configs = await updateConfigs({
      scope_type: props.scopeType,
      scope_id: props.scopeId,
      configs: definitions.value.map((definition) => ({
        plugin_key: definition.key,
        state: states.value[definition.key] ?? 'inherit',
      })),
    })
    const configuredStates = new Map(configs.map((config) => [config.plugin_key, config.state]))
    states.value = Object.fromEntries(
      definitions.value.map((definition) => [
        definition.key,
        configuredStates.get(definition.key) ?? 'inherit',
      ]),
    )
    snackbar.success(t('plugins.feedback.updated'))
    emit('saved', configs)
  } catch (error: unknown) {
    saveError.value = (error as ApiError).message
  } finally {
    saving.value = false
  }
}

watch(
  () => [props.scopeType, props.scopeId] as const,
  () => void load(),
  { immediate: true },
)
</script>

<template>
  <div class="plugin-config-panel">
    <p class="text-body-2 text-medium-emphasis">{{ scopeHint }}</p>
    <app-inline-error
      v-if="loadError !== ''"
      class="mb-4"
      density="compact"
      :message="loadError"
      @retry="load"
    />
    <v-progress-linear
      v-if="loading"
      :aria-label="t('state.loading')"
      class="mb-4"
      color="primary"
      indeterminate
    />
    <template v-else-if="loadError === ''">
      <app-inline-error
        v-if="saveError !== ''"
        class="mb-4"
        density="compact"
        :message="saveError"
        :retry="false"
      />
      <div v-if="definitions.length === 0" class="text-body-2 text-medium-emphasis py-4">
        {{ t('plugins.empty') }}
      </div>
      <div
        v-for="definition in definitions"
        :key="definition.key"
        class="plugin-config-item"
        :data-test="`plugin-config-${scopeType}-${definition.key}`"
      >
        <div class="plugin-config-description">
          <div class="text-subtitle-2">{{ definition.name }}</div>
          <p class="text-body-2 text-medium-emphasis mb-1">{{ definition.description }}</p>
          <p class="text-caption text-medium-emphasis mb-0">{{ defaultHint(definition) }}</p>
        </div>
        <v-select
          class="plugin-config-state"
          :data-test="`plugin-state-${scopeType}-${definition.key}`"
          density="comfortable"
          hide-details
          :items="stateItems"
          :label="t('plugins.stateLabel')"
          :model-value="states[definition.key] ?? 'inherit'"
          @update:model-value="setState(definition.key, $event)"
        />
      </div>
      <div class="d-flex justify-end mt-4">
        <v-btn
          color="primary"
          :data-test="`plugin-config-save-${scopeType}`"
          :loading="saving"
          prepend-icon="mdi-content-save-outline"
          @click="save"
        >
          {{ t('plugins.save') }}
        </v-btn>
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.plugin-config-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(180px, 240px);
  gap: 24px;
  align-items: center;
  padding-block: 16px;
  border-bottom: 1px solid rgb(var(--v-theme-on-surface), 0.12);
}

.plugin-config-description {
  min-width: 0;
}

.plugin-config-state {
  min-width: 0;
}

@media (width <= 600px) {
  .plugin-config-item {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
}
</style>
