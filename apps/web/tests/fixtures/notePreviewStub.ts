import { defineComponent } from 'vue'

export const NotePreviewStub = defineComponent({
  name: 'NotePreview',
  props: {
    content: { type: String, required: true },
    pluginKeys: { type: Array, default: () => [] },
    resolvedStyleCssList: { type: Array, default: () => [] },
    noteIndex: { type: Map, default: () => new Map<string, readonly number[]>() },
    sharedIndex: { type: Map, default: () => new Map<string, readonly number[]>() },
    selfIndex: { type: Map, default: () => new Map<string, readonly number[]>() },
    currentUsername: { type: String, default: '' },
  },
  emits: ['open-note', 'ambiguous-title', 'open-shared-note', 'open-shared-search'],
  template: '<div data-test="note-preview-stub">{{ content }}</div>',
})
