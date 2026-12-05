<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import PluginConfigPanel from '@/components/plugins/PluginConfigPanel.vue'

const { t } = useI18n()
</script>

<template>
  <section class="plugin-settings-view">
    <header class="plugin-settings-header">
      <p class="plugin-settings-eyebrow">{{ t('plugins.settings.eyebrow') }}</p>
      <h1 class="text-h4">{{ t('plugins.settings.title') }}</h1>
      <p class="text-body-2 text-medium-emphasis">{{ t('plugins.settings.subtitle') }}</p>
    </header>
    <v-card max-width="960" rounded="lg">
      <v-card-text class="pa-4 pa-sm-6">
        <plugin-config-panel scope-type="user" />
      </v-card-text>
    </v-card>
  </section>
</template>

<style scoped lang="scss">
.plugin-settings-header {
  margin-bottom: 24px;

  h1 {
    font-weight: 750;
  }

  p:last-child {
    margin: 6px 0 0;
  }
}

.plugin-settings-eyebrow {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  letter-spacing: 2px;
}
</style>
