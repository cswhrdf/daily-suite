<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps<{
  modelValue: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const { t } = useI18n()
const containerRef = ref<HTMLElement | null>(null)

function onInput(value: string | null): void {
  emit('update:modelValue', value ?? '')
}

/** 清空输入并保持焦点，供 Esc 与外部清空入口复用。 */
function clearInput(): void {
  emit('update:modelValue', '')
  focus()
}

/** 聚焦搜索框，供笔记页搜索快捷键复用。 */
function focus(): void {
  void nextTick(() => {
    containerRef.value?.querySelector('input')?.focus()
  })
}

defineExpose({ focus })
</script>

<template>
  <div ref="containerRef" class="shared-search-field">
    <v-text-field
      clearable
      data-test="shared-search-input"
      density="compact"
      hide-details
      :model-value="modelValue"
      :placeholder="t('notes.sharing.search.placeholder')"
      prepend-inner-icon="mdi-magnify"
      variant="outlined"
      @keydown.esc.prevent="clearInput"
      @update:model-value="onInput"
    >
      <template #append-inner>
        <v-menu location="bottom end">
          <template #activator="{ props: activatorProps }">
            <v-btn
              v-bind="activatorProps"
              :aria-label="t('notes.sharing.search.help')"
              data-test="shared-search-help"
              icon="mdi-help-circle-outline"
              size="small"
              :title="t('notes.sharing.search.help')"
              variant="text"
            />
          </template>
          <v-card class="shared-search-help-card" :max-width="360" rounded="lg">
            <v-card-title class="shared-search-help-title">
              {{ t('notes.sharing.search.helpTitle') }}
            </v-card-title>
            <v-card-text class="shared-search-help-body">
              <p>{{ t('notes.sharing.search.syntaxAuthor') }}</p>
              <p>{{ t('notes.sharing.search.syntaxTitle') }}</p>
              <p>{{ t('notes.sharing.search.syntaxKeyword') }}</p>
              <p class="shared-search-help-combine">
                {{ t('notes.sharing.search.syntaxCombine') }}
              </p>
            </v-card-text>
          </v-card>
        </v-menu>
      </template>
    </v-text-field>
  </div>
</template>

<style scoped>
.shared-search-field {
  flex: 1 1 280px;
  max-width: 400px;
  min-width: 0;
}

.shared-search-help-card {
  padding-block: var(--v-style-spacing-2);
}

.shared-search-help-title {
  padding-block: var(--v-style-spacing-2);
  font-size: 14px;
  font-weight: 600;
}

.shared-search-help-body {
  display: flex;
  flex-direction: column;
  gap: var(--v-style-spacing-2);
  padding-block: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.shared-search-help-body p {
  margin: 0;
}

.shared-search-help-combine {
  color: rgb(var(--v-theme-on-surface));
}

@media (width <= 600px) {
  .shared-search-field {
    max-width: 100%;
  }
}
</style>
