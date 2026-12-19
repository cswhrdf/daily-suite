<script setup lang="ts">
import { useI18n } from 'vue-i18n'

/**
 * 页面级内联错误提示：保留已有内容时展示错误文案与重试入口，
 * 与整页的 AppErrorState 分工，后者只在没有任何内容的首次失败时使用。
 */
withDefaults(
  defineProps<{
    message: string
    closable?: boolean
    color?: 'error' | 'warning'
    density?: 'comfortable' | 'compact' | 'default'
    retry?: boolean
    retryColor?: 'error' | 'primary' | 'warning' | undefined
  }>(),
  {
    closable: false,
    color: 'error',
    density: 'default',
    retry: true,
    retryColor: undefined,
  },
)

const emit = defineEmits<{
  close: []
  retry: []
}>()

const { t } = useI18n()
</script>

<template>
  <v-alert
    :closable="closable"
    :color="color"
    :density="density"
    :text="message"
    variant="tonal"
    @click:close="emit('close')"
  >
    <template #append>
      <v-btn
        v-if="retry"
        v-bind="retryColor ? { color: retryColor } : {}"
        size="small"
        variant="text"
        @click="emit('retry')"
      >
        {{ t('state.retry') }}
      </v-btn>
    </template>
  </v-alert>
</template>
