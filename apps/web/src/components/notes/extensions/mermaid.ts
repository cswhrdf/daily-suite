import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { NodeView } from '@tiptap/pm/view'
import { Node, mergeAttributes, type NodeViewRenderer } from '@tiptap/vue-3'
import DOMPurify from 'dompurify'
import mermaid from 'mermaid'
import type { MarkdownNodeSpec } from 'tiptap-markdown'

import { escapeHtml, type MarkdownIt } from './markdownUtils'

const configuredParsers = new WeakSet<MarkdownIt>()
let nextDiagramId = 0

function configureMermaidMarkdown(markdownIt: MarkdownIt): void {
  // tiptap-markdown 每次解析都会调用 setup，用 WeakSet 防止重复注册规则。
  if (configuredParsers.has(markdownIt)) {
    return
  }
  configuredParsers.add(markdownIt)

  const defaultFence = markdownIt.renderer.rules.fence
  markdownIt.renderer.rules.fence = (tokens, index, options, env, renderer) => {
    const token = tokens[index]
    if (token?.info.trim().toLowerCase() !== 'mermaid') {
      return defaultFence?.(tokens, index, options, env, renderer) ?? ''
    }
    return `<pre data-type="mermaid"><code>${escapeHtml(token.content)}</code></pre>`
  }
}

function createMermaidNodeView(node: ProseMirrorNode): NodeView {
  const dom = document.createElement('div')
  dom.className = 'note-mermaid'
  dom.dataset['type'] = 'mermaid'

  const preview = document.createElement('div')
  preview.className = 'note-mermaid-preview'
  const source = document.createElement('pre')
  source.className = 'note-mermaid-source'
  const content = document.createElement('code')
  source.append(content)
  dom.append(preview, source)

  const diagramId = `note-mermaid-${String(nextDiagramId++)}`
  let currentSource = node.textContent
  let revision = 0
  let destroyed = false

  const render = async (text: string, currentRevision: number): Promise<void> => {
    try {
      mermaid.initialize({ securityLevel: 'strict', startOnLoad: false })
      const { svg } = await mermaid.render(diagramId, text)
      if (destroyed || currentRevision !== revision) {
        return
      }
      preview.innerHTML = DOMPurify.sanitize(svg, {
        FORBID_TAGS: ['script', 'iframe', 'object'],
        USE_PROFILES: { svg: true, svgFilters: true },
      })
      dom.dataset['status'] = 'ready'
    } catch (error: unknown) {
      if (destroyed || currentRevision !== revision) {
        return
      }
      preview.textContent = error instanceof Error ? error.message : '图表渲染失败。'
      dom.dataset['status'] = 'error'
    }
  }

  const scheduleRender = (text: string): void => {
    revision += 1
    const scheduledRevision = revision
    dom.dataset['status'] = 'loading'
    void render(text, scheduledRevision)
  }
  scheduleRender(currentSource)

  return {
    dom,
    contentDOM: content,
    update(updatedNode) {
      if (updatedNode.type.name !== 'mermaid') {
        return false
      }
      if (updatedNode.textContent !== currentSource) {
        currentSource = updatedNode.textContent
        scheduleRender(currentSource)
      }
      return true
    },
    ignoreMutation(mutation) {
      return !content.contains(mutation.target)
    },
    destroy() {
      destroyed = true
      revision += 1
      preview.replaceChildren()
      dom.remove()
      document.getElementById(diagramId)?.remove()
    },
  }
}

export const MermaidExtension = Node.create({
  name: 'mermaid',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,

  parseHTML() {
    return [{ tag: 'pre[data-type="mermaid"]', priority: 1000 }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['pre', mergeAttributes(HTMLAttributes, { 'data-type': 'mermaid' }), ['code', {}, 0]]
  },

  addNodeView(): NodeViewRenderer {
    return ({ node }) => createMermaidNodeView(node)
  },

  addStorage(): { markdown: MarkdownNodeSpec } {
    return {
      markdown: {
        serialize(state, node) {
          state.write('```mermaid\n')
          state.text(node.textContent, false)
          state.ensureNewLine()
          state.write('```')
          state.closeBlock(node)
        },
        parse: {
          setup: configureMermaidMarkdown,
          updateDOM(element) {
            element.querySelectorAll('pre[data-type="mermaid"] > code').forEach((code) => {
              code.textContent = code.textContent.replace(/\n$/, '')
            })
          },
        },
      },
    }
  },
})
