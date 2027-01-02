export type ToolbarCommand =
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'heading'
  | 'bulletList'
  | 'orderedList'
  | 'blockquote'
  | 'codeBlock'
  | 'undo'
  | 'redo'

/** 格式工具栏的语义分组；视图必须按 history → inline → list → block 的顺序渲染。 */
export type ToolbarGroup = 'history' | 'inline' | 'list' | 'block'

export interface ToolbarTool {
  command: ToolbarCommand
  icon: string
  label: string
  group: ToolbarGroup
}

export interface ToolbarToolGroup {
  group: ToolbarGroup
  tools: readonly ToolbarTool[]
}

/** 独立于 Markdown 文本命令的「插入笔记链接」快捷栏按钮。 */
export interface InsertNoteLinkTool {
  icon: string
  label: string
  testId: string
}

export const insertNoteLinkTool: InsertNoteLinkTool = {
  icon: 'mdi-link-variant-plus',
  label: 'notes.editor.insertLink.button',
  testId: 'note-toolbar-insert-note-link',
}

/**
 * 格式工具栏的分组结构：每组渲染为独立胶囊底，组内与组间用留白区分语义。
 *
 * 历史组（撤销 / 重做）固定排在最左第一组；其余三组按「字符 → 列表 → 块级」排列。
 */
export const editorToolGroups: readonly ToolbarToolGroup[] = [
  {
    group: 'history',
    tools: [
      { command: 'undo', icon: 'mdi-undo', label: 'notes.editor.commands.undo', group: 'history' },
      { command: 'redo', icon: 'mdi-redo', label: 'notes.editor.commands.redo', group: 'history' },
    ],
  },
  {
    group: 'inline',
    tools: [
      {
        command: 'bold',
        icon: 'mdi-format-bold',
        label: 'notes.editor.commands.bold',
        group: 'inline',
      },
      {
        command: 'italic',
        icon: 'mdi-format-italic',
        label: 'notes.editor.commands.italic',
        group: 'inline',
      },
      {
        command: 'strikethrough',
        icon: 'mdi-format-strikethrough-variant',
        label: 'notes.editor.commands.strikethrough',
        group: 'inline',
      },
      {
        command: 'heading',
        icon: 'mdi-format-header-2',
        label: 'notes.editor.commands.heading',
        group: 'inline',
      },
    ],
  },
  {
    group: 'list',
    tools: [
      {
        command: 'bulletList',
        icon: 'mdi-format-list-bulleted',
        label: 'notes.editor.commands.bulletList',
        group: 'list',
      },
      {
        command: 'orderedList',
        icon: 'mdi-format-list-numbered',
        label: 'notes.editor.commands.orderedList',
        group: 'list',
      },
    ],
  },
  {
    group: 'block',
    tools: [
      {
        command: 'blockquote',
        icon: 'mdi-format-quote-close',
        label: 'notes.editor.commands.blockquote',
        group: 'block',
      },
      {
        command: 'codeBlock',
        icon: 'mdi-code-tags',
        label: 'notes.editor.commands.codeBlock',
        group: 'block',
      },
    ],
  },
]
