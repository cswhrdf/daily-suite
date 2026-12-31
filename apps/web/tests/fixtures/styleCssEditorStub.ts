import { vi } from 'vitest'
import { defineComponent } from 'vue'

export const styleCssEditorRunHistory = vi.fn<(command: 'undo' | 'redo') => void>()

export const StyleCssEditorStub = defineComponent({
  name: 'StyleCssEditor',
  props: {
    css: { type: String, default: '' },
    label: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    placeholder: { type: String, default: '' },
  },
  emits: ['update:css', 'save', 'history-change'],
  methods: {
    runHistory(command: 'undo' | 'redo') {
      styleCssEditorRunHistory(command)
    },
  },
  template: '<div data-test="style-css-editor-stub" />',
})
