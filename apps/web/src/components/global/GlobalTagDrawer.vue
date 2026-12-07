<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import TagManagePanel from '@/components/tags/TagManagePanel.vue'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const { smAndDown } = useDisplay()
const uiStore = useUiStore()
const panel = ref<InstanceType<typeof TagManagePanel> | null>(null)
// 与对话框共用同一份标签管理实现：提交或删除进行中时不允许关闭抽屉。
const busy = computed(() => Boolean(panel.value?.isBusy()))
</script>

<template>
  <v-navigation-drawer
    :aria-label="t('tags.manage.title')"
    class="global-tag-drawer"
    location="end"
    :model-value="uiStore.tagDrawerOpen"
    temporary
    :width="smAndDown ? '100%' : 440"
    @update:model-value="!$event && !busy && uiStore.closeTags()"
  >
    <div class="global-tag-drawer-layout">
      <header class="global-tag-drawer-header">
        <h2 class="text-h5">{{ t('tags.manage.title') }}</h2>
        <v-btn
          :aria-label="t('tags.manage.close')"
          data-test="tag-drawer-close"
          :disabled="busy"
          icon="mdi-close"
          variant="text"
          @click="uiStore.closeTags()"
        />
      </header>
      <v-divider />
      <div class="global-tag-drawer-content">
        <tag-manage-panel ref="panel" :open="uiStore.tagDrawerOpen" />
      </div>
    </div>
  </v-navigation-drawer>
</template>

<style scoped>
.global-tag-drawer-layout {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: rgb(var(--v-theme-background));
}

.global-tag-drawer-header {
  display: flex;
  flex-shrink: 0;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 12px 12px 20px;
}

.global-tag-drawer-header h2 {
  font-weight: 750;
}

.global-tag-drawer-content {
  flex: 1 1 0%;
  min-height: 0;
  padding: 20px;
  overflow-y: auto;
}
</style>
