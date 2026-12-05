<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { ELEVATION } from '@/theme/styles'

const props = withDefaults(defineProps<{ target?: HTMLElement | null; threshold?: number }>(), {
  target: null,
  threshold: 480,
})

const { t } = useI18n()
const visible = ref(false)
let listeningTarget: HTMLElement | Window | null = null

function updateVisibility(): void {
  visible.value =
    props.target === null
      ? window.scrollY > props.threshold
      : props.target.scrollTop > props.threshold
}

function scrollToTop(): void {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const target = props.target ?? window
  target.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' })
}

function stopListening(): void {
  listeningTarget?.removeEventListener('scroll', updateVisibility)
  listeningTarget = null
}

function startListening(): void {
  stopListening()
  listeningTarget = props.target ?? window
  updateVisibility()
  listeningTarget.addEventListener('scroll', updateVisibility, { passive: true })
}

watch(() => props.target, startListening, { flush: 'post' })
onMounted(startListening)
onBeforeUnmount(stopListening)
</script>

<template>
  <v-fade-transition>
    <v-btn
      v-if="visible"
      :aria-label="t('state.backToTop')"
      block
      class="app-back-to-top"
      :class="{ 'app-back-to-top-contained': target !== null }"
      color="primary"
      data-test="back-to-top"
      :elevation="ELEVATION.raised"
      prepend-icon="mdi-arrow-up"
      size="large"
      :title="t('state.backToTop')"
      @click="scrollToTop"
    >
      {{ t('state.backToTop') }}
    </v-btn>
  </v-fade-transition>
</template>

<style scoped>
.app-back-to-top {
  position: fixed;
  z-index: 20;
  inset-block-end: 80px;
  inset-inline: 16px;
  width: auto;
  min-height: 48px;
  border-radius: var(--v-style-radius-md);
}

@media (width >= 960px) {
  .app-back-to-top {
    inset-block-end: 16px;
    inset-inline: 24px;
  }
}

/* 容器模式直接位于滚动内容末尾，并吸附在对应容器底部形成通栏操作条。 */
.app-back-to-top-contained {
  position: sticky;
  inset-block-end: 0;
  inset-inline: 0;
  flex-shrink: 0;
  width: 100%;
  margin-top: 12px;
}
</style>
