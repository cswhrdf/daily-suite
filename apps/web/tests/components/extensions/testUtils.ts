import StarterKit from '@tiptap/starter-kit'
import { Editor, type AnyExtension } from '@tiptap/vue-3'
import { Markdown, type MarkdownStorage } from 'tiptap-markdown'

const editors: Editor[] = []

interface MarkdownCommands {
  setContent: (
    content: string,
    options: { contentType: 'markdown'; emitUpdate: boolean },
  ) => boolean
}

export function createMarkdownEditor(extension: AnyExtension, html = true): Editor {
  const element = document.createElement('div')
  document.body.append(element)
  const editor = new Editor({
    content: '',
    element,
    extensions: [StarterKit, Markdown.configure({ html, linkify: true }), extension],
  })
  editors.push(editor)
  return editor
}

export function setMarkdown(editor: Editor, markdown: string): void {
  const commands = editor.commands as unknown as MarkdownCommands
  commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false })
}

export function getMarkdown(editor: Editor): string {
  const storage = editor.storage as unknown as { markdown: MarkdownStorage }
  return storage.markdown.getMarkdown()
}

export function destroyMarkdownEditors(): void {
  editors.forEach((editor) => {
    editor.destroy()
    const { element } = editor.options
    if (element instanceof Element) {
      element.remove()
    }
  })
  editors.length = 0
  document.body.replaceChildren()
}
