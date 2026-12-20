<script setup lang="ts">
import { computed } from 'vue'

import { formatShortcutCompact, shortcutModifierLabels, type ShortcutSpec } from '@/utils/shortcuts'

const props = withDefaults(
  defineProps<{
    specs: readonly ShortcutSpec[]
    compact?: boolean
  }>(),
  { compact: false },
)

const groups = computed(() =>
  props.specs.map((spec) => ({
    id: spec.id,
    modifiers: shortcutModifierLabels(spec),
    key: spec.key,
  })),
)
</script>

<template>
  <span
    aria-hidden="true"
    class="shortcut-keys"
    :class="{ 'shortcut-keys-compact': compact }"
    role="presentation"
  >
    <template v-if="compact">
      <span v-for="spec in specs" :key="spec.id" class="shortcut-key shortcut-key-compact">
        {{ formatShortcutCompact(spec) }}
      </span>
    </template>
    <template v-else>
      <span v-for="group in groups" :key="group.id" class="shortcut-keys-group">
        <kbd v-for="modifier in group.modifiers" :key="modifier" class="shortcut-key">
          {{ modifier }}
        </kbd>
        <span v-if="group.modifiers.length > 0" class="shortcut-keys-plus">+</span>
        <kbd class="shortcut-key">{{ group.key }}</kbd>
      </span>
    </template>
  </span>
</template>

<style scoped>
.shortcut-keys {
  display: inline-flex;
  flex-shrink: 0;
  gap: var(--v-style-spacing-1);
  align-items: center;
}

.shortcut-keys-group {
  display: inline-flex;
  gap: var(--v-style-spacing-1);
  align-items: center;
}

.shortcut-key {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
  background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 8%, transparent);
  border: var(--v-style-border-subtle);
  border-radius: var(--v-style-radius-sm);
}

.shortcut-keys-plus {
  font-size: 11px;
  color: rgb(var(--v-theme-on-surface-variant));
  opacity: 0.6;
}

.shortcut-key-compact {
  min-width: 0;
  height: 20px;
  font-size: 10px;
  line-height: 18px;
  white-space: nowrap;
}
</style>
