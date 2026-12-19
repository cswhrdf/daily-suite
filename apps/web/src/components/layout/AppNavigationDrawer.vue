<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

import type { NavItem } from '@/router/nav'

defineProps<{
  items: NavItem[]
}>()

const emit = defineEmits<{
  action: [action: string]
}>()

const { mdAndUp } = useDisplay()
const { t } = useI18n()
</script>

<template>
  <v-navigation-drawer v-if="mdAndUp" :aria-label="t('nav.label')" permanent width="280">
    <!--
      v-list 默认 role="list"，而带 to 的条目会被渲染为 role="link"，
      与 role="list" 的子节点要求冲突；改用 group 让链接语义保持原样。
    -->
    <v-list nav role="group">
      <template v-for="item in items" :key="item.to ?? item.action">
        <v-list-item
          v-if="item.action !== undefined"
          color="primary"
          :data-test="`nav-action-${item.action}`"
          role="button"
          tag="button"
          :title="t(item.title)"
          type="button"
          @click="emit('action', item.action)"
        />
        <v-list-item
          v-else
          color="primary"
          :title="t(item.title)"
          v-bind="item.to ? { to: item.to } : {}"
        />
      </template>
    </v-list>
  </v-navigation-drawer>
</template>
