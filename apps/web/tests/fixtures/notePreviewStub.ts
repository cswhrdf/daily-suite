import { defineComponent } from 'vue'

export const NotePreviewStub = defineComponent({
  name: 'NotePreview',
  props: {
    content: { type: String, required: true },
    pluginKeys: { type: Array, default: () => [] },
  },
  template: '<div data-test="note-preview-stub">{{ content }}</div>',
})
