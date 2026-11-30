<script setup lang="ts">
import { useI18n } from 'vue-i18n'

withDefaults(
  defineProps<{
    height?: string | number
    type?: string
  }>(),
  {
    height: 160,
    type: 'image',
  },
)

const { t } = useI18n()
</script>

<template>
  <v-skeleton-loader
    :aria-label="t('state.loading')"
    :height="height"
    role="progressbar"
    :type="type"
  />
</template>
