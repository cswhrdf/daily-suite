import { vi } from 'vitest'

import type { MarkdownEdit } from '@/components/notes/markdownCommands'
import type { NoteCodeMirrorOptions, NoteCodeMirrorView } from '@/components/notes/noteCodeMirror'

export const noteCodeMirrorMockState: {
  options: NoteCodeMirrorOptions | null
  selection: { from: number; to: number }
  view: NoteCodeMirrorView | null
} = {
  options: null,
  selection: { from: 0, to: 0 },
  view: null,
}

export function createMockNoteCodeMirror(options: NoteCodeMirrorOptions): NoteCodeMirrorView {
  let content = options.content
  noteCodeMirrorMockState.options = options
  noteCodeMirrorMockState.selection = { from: 0, to: 0 }
  const view: NoteCodeMirrorView = {
    applyEdit: vi.fn((edit: MarkdownEdit) => {
      content = `${content.slice(0, edit.from)}${edit.insert}${content.slice(edit.to)}`
      noteCodeMirrorMockState.selection = {
        from: edit.selection.anchor,
        to: edit.selection.head,
      }
      options.onChange(content)
    }),
    destroy: vi.fn(),
    focus: vi.fn(),
    getContent: vi.fn(() => content),
    getSelection: vi.fn(() => ({ ...noteCodeMirrorMockState.selection })),
    runHistory: vi.fn(),
    scrollToLine: vi.fn(),
    setContent: vi.fn((nextContent: string) => {
      content = nextContent
      options.onChange(content)
    }),
    setDisabled: vi.fn(),
  }
  noteCodeMirrorMockState.view = view
  return view
}

export function resetNoteCodeMirrorMock(): void {
  noteCodeMirrorMockState.options = null
  noteCodeMirrorMockState.selection = { from: 0, to: 0 }
  noteCodeMirrorMockState.view = null
}
