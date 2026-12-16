import { defineComponent } from 'vue'

export const NotePreviewStub = defineComponent({
  name: 'NotePreview',
  props: {
    content: { type: String, required: true },
    pluginKeys: { type: Array, default: () => [] },
    noteIndex: { type: Map, default: () => new Map<string, readonly number[]>() },
  },
  emits: ['open-note', 'ambiguous-title'],
  template: '<div data-test="note-preview-stub">{{ content }}</div>',
})
