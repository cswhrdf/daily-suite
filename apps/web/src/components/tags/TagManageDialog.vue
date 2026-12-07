<script setup lang="ts">
import { computed, ref } from 'vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

import type { Tag } from '@/api/tags'
import TagManagePanel from '@/components/tags/TagManagePanel.vue'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  created: [tag: Tag]
  updated: [tag: Tag]
  removed: [id: Tag['id']]
}>()

const { t } = useI18n()
const { smAndDown } = useDisplay()
const panel = ref<InstanceType<typeof TagManagePanel> | null>(null)
// 提交或删除进行中时不允许关闭，避免请求返回后界面已被卸载。
const busy = computed(() => Boolean(panel.value?.isBusy()))

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => {
    if (!busy.value) {
      emit('update:modelValue', value)
    }
  },
})

function close(): void {
  visible.value = false
}
</script>

<template>
  <v-dialog
    v-model="visible"
    class="tag-manage-dialog"
    :fullscreen="smAndDown"
    max-width="640"
    :persistent="busy"
    scrollable
  >
    <v-card :rounded="smAndDown ? '0' : 'lg'">
      <v-card-title class="tag-manage-dialog-header">
        <span>{{ t('tags.manage.title') }}</span>
        <v-btn
          :aria-label="t('tags.manage.close')"
          :disabled="busy"
          icon="mdi-close"
          variant="text"
          @click="close"
        />
      </v-card-title>
      <v-divider />
      <v-card-text class="tag-manage-dialog-body">
        <tag-manage-panel
          ref="panel"
          :open="visible"
          @created="emit('created', $event)"
          @removed="emit('removed', $event)"
          @updated="emit('updated', $event)"
        />
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.tag-manage-dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 12px 16px 24px;
}

.tag-manage-dialog-body {
  padding: 24px;
}
</style>
