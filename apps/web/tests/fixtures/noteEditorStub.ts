import { computed, defineComponent } from 'vue'
import { vi } from 'vitest'

export const noteSourceEditorRunCommand = vi.fn()

export const NoteSourceEditorStub = defineComponent({
  name: 'NoteSourceEditor',
  props: {
    content: { type: String, required: true },
    disabled: { type: Boolean, default: false },
    noteTitles: { type: Array, default: () => [] },
  },
  emits: ['save', 'update:content'],
  setup(props, { expose }) {
    expose({
      focus: vi.fn(),
      getMarkdown: () => props.content,
      isReady: computed(() => !props.disabled),
      runCommand: noteSourceEditorRunCommand,
      setContent: vi.fn(),
    })
  },
  template: '<div data-test="note-source-editor-stub" />',
})
