<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    cancelDataTest?: string | undefined
    cancelText: string
    confirmColor?: string
    confirmDataTest?: string | undefined
    confirmText: string
    loading?: boolean
    message: string
    modelValue: boolean
    title: string
  }>(),
  {
    cancelDataTest: undefined,
    confirmColor: 'error',
    confirmDataTest: undefined,
    loading: false,
  },
)

const emit = defineEmits<{
  cancel: []
  confirm: []
  'update:modelValue': [value: boolean]
}>()

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => {
    emit('update:modelValue', value)
  },
})

function cancel(): void {
  emit('cancel')
}

function confirm(): void {
  emit('confirm')
}
</script>

<template>
  <v-dialog v-model="visible" max-width="440">
    <v-card rounded="lg">
      <v-card-title>{{ title }}</v-card-title>
      <v-card-text>{{ message }}</v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn :data-test="cancelDataTest" :disabled="loading" variant="text" @click="cancel">
          {{ cancelText }}
        </v-btn>
        <v-btn
          :color="confirmColor"
          :data-test="confirmDataTest"
          :loading="loading"
          @click="confirm"
        >
          {{ confirmText }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
