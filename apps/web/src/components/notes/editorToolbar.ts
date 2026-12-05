export type ToolbarCommand =
  | 'bold'
  | 'italic'
  | 'heading'
  | 'bulletList'
  | 'orderedList'
  | 'blockquote'
  | 'codeBlock'
  | 'undo'
  | 'redo'

interface ToolbarTool {
  command: ToolbarCommand
  icon: string
  label: string
}

export const editorFormattingTools = [
  { command: 'bold', icon: 'mdi-format-bold', label: 'notes.editor.commands.bold' },
  { command: 'italic', icon: 'mdi-format-italic', label: 'notes.editor.commands.italic' },
  { command: 'heading', icon: 'mdi-format-header-2', label: 'notes.editor.commands.heading' },
  {
    command: 'bulletList',
    icon: 'mdi-format-list-bulleted',
    label: 'notes.editor.commands.bulletList',
  },
  {
    command: 'orderedList',
    icon: 'mdi-format-list-numbered',
    label: 'notes.editor.commands.orderedList',
  },
  {
    command: 'blockquote',
    icon: 'mdi-format-quote-close',
    label: 'notes.editor.commands.blockquote',
  },
  { command: 'codeBlock', icon: 'mdi-code-tags', label: 'notes.editor.commands.codeBlock' },
] as const satisfies readonly ToolbarTool[]

export const editorHistoryTools = [
  { command: 'undo', icon: 'mdi-undo', label: 'notes.editor.commands.undo' },
  { command: 'redo', icon: 'mdi-redo', label: 'notes.editor.commands.redo' },
] as const satisfies readonly ToolbarTool[]
