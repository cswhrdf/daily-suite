<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Tag } from '@/api/tags'
import AppInlineError from '@/components/shared/AppInlineError.vue'
import TagFilterMenu from '@/components/tags/TagFilterMenu.vue'
import TagManageDialog from '@/components/tags/TagManageDialog.vue'
import { useSafeExecute } from '@/composables/useInitialStates'
import { useTagsStore } from '@/stores/tags'

const props = defineProps<{
  modelValue: Tag['id'] | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: Tag['id'] | null]
}>()

const { t } = useI18n()
const tagsStore = useTagsStore()
const { execute } = useSafeExecute()
const manageOpen = ref(false)

async function loadTags(): Promise<void> {
  await execute(() => tagsStore.fetchAll())
}

function onRemoved(id: Tag['id']): void {
  if (props.modelValue === id) {
    emit('update:modelValue', null)
  }
}

onMounted(() => {
  if (tagsStore.listRequest.status === 'idle') {
    void loadTags()
  }
})
</script>

<template>
  <div class="tag-toolbar-region">
    <section :aria-label="t('tags.toolbar.label')" class="tag-toolbar">
      <tag-filter-menu
        :disabled="tagsStore.listRequest.status === 'loading'"
        :loading="tagsStore.listRequest.status === 'loading'"
        :model-value="modelValue"
        :tags="tagsStore.ordered"
        @update:model-value="emit('update:modelValue', $event)"
      />
      <v-btn
        class="tag-toolbar-manage"
        color="primary"
        prepend-icon="mdi-tag-edit-outline"
        variant="text"
        @click="manageOpen = true"
      >
        {{ t('tags.manage.action') }}
      </v-btn>
    </section>
    <app-inline-error
      v-if="tagsStore.listRequest.error !== null"
      class="mt-3"
      density="compact"
      :message="tagsStore.listRequest.error.message"
      @retry="loadTags"
    />
    <tag-manage-dialog v-model="manageOpen" @removed="onRemoved" />
  </div>
</template>

<style scoped>
.tag-toolbar-region {
  margin-bottom: 24px;
}

.tag-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  padding: 12px;
  background: rgb(var(--v-theme-surface));
  border: var(--v-style-border-outline);
  border-radius: var(--v-style-radius-lg);
}

.tag-toolbar-manage {
  margin-inline-start: auto;
}
</style>
