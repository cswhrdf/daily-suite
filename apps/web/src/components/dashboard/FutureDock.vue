<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <v-sheet class="future-dock" rounded="lg">
    <v-icon aria-hidden="true" color="primary" icon="mdi-dock-window" size="28" />
    <div>
      <p class="future-dock-title">{{ t('home.dock.title') }}</p>
      <p class="future-dock-description">{{ t('home.dock.description') }}</p>
    </div>
  </v-sheet>
</template>

<style scoped>
.future-dock {
  display: flex;
  gap: 14px;
  align-items: center;
  padding: 16px 20px;
  color: rgb(var(--v-theme-on-surface-variant));
  background: rgb(var(--v-theme-surface-variant));
  border: 1px dashed rgb(var(--v-theme-outline));
}

.future-dock-title {
  margin: 0;
  font-weight: 650;
}

.future-dock-description {
  margin: 4px 0 0;
  font-size: 13px;
}
</style>
