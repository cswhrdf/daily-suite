<script setup lang="ts" generic="Value extends ChipSelectValue">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ChipSelectItem, ChipSelectValue } from '@/types/chipSelect'

const props = withDefaults(
  defineProps<{
    clearable?: boolean
    dataTest?: string | undefined
    disabled?: boolean
    items: readonly ChipSelectItem<Value>[]
    label: string
    maxVisible?: number
    modelValue: readonly Value[]
  }>(),
  {
    clearable: false,
    dataTest: undefined,
    disabled: false,
    maxVisible: 3,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: Value[]]
}>()

const { t } = useI18n()
const selection = computed<Value[]>({
  get: () => [...props.modelValue],
  set: (value: Value[]) => {
    emit('update:modelValue', value)
  },
})
const selectedItems = computed(() =>
  props.items.filter((item) => props.modelValue.includes(item.value)),
)
const overflowCount = computed(() => Math.max(0, selectedItems.value.length - props.maxVisible))
const hiddenSelectionText = computed(() =>
  selectedItems.value
    .slice(props.maxVisible)
    .map((item) => item.title)
    .join(t('common.collapsedChips.separator')),
)
</script>

<template>
  <v-select
    v-model="selection"
    :clearable="clearable"
    :data-test="dataTest"
    :disabled="disabled"
    :items="items"
    :label="label"
    multiple
    variant="outlined"
  >
    <template #selection="{ index }">
      <v-chip
        v-if="index < maxVisible"
        color="primary"
        data-test="collapsed-chips-select-chip"
        size="small"
        variant="tonal"
      >
        {{ selectedItems[index]?.title }}
      </v-chip>
      <v-tooltip v-else-if="index === maxVisible" location="top" :text="hiddenSelectionText">
        <template #activator="{ props: tooltipProps }">
          <v-chip
            v-bind="tooltipProps"
            :aria-label="t('common.collapsedChips.moreSelected', { count: overflowCount })"
            color="secondary"
            data-test="collapsed-chips-select-overflow"
            size="small"
            tabindex="0"
            variant="tonal"
          >
            +{{ overflowCount }}
          </v-chip>
        </template>
      </v-tooltip>
    </template>
  </v-select>
</template>
