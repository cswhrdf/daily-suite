import { computed, defineComponent } from 'vue'
import { vi } from 'vitest'

export const noteSourceEditorRunCommand = vi.fn()
export const noteSourceEditorGetSelection = vi.fn(() => ({ from: 0, to: 0 }))
export const noteSourceEditorApplyEdit = vi.fn()
export const noteSourceEditorFocus = vi.fn()
export const noteSourceEditorScrollToLine = vi.fn()

export const NoteSourceEditorStub = defineComponent({
  name: 'NoteSourceEditor',
  props: {
    content: { type: String, required: true },
    disabled: { type: Boolean, default: false },
    meta: { type: String, default: '' },
    noteContents: { type: Map, default: () => new Map() },
    noteTitles: { type: Array, default: () => [] },
  },
  emits: ['save', 'update:content'],
  setup(props, { expose }) {
    expose({
      applyEdit: noteSourceEditorApplyEdit,
      focus: noteSourceEditorFocus,
      getMarkdown: () => props.content,
      getSelection: noteSourceEditorGetSelection,
      isReady: computed(() => !props.disabled),
      runCommand: noteSourceEditorRunCommand,
      scrollToLine: noteSourceEditorScrollToLine,
      setContent: vi.fn(),
    })
  },
  template: '<div data-test="note-source-editor-stub" />',
})
