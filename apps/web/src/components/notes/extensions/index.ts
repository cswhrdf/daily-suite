import type { AnyExtension } from '@tiptap/vue-3'

import { HtmlStyleExtension } from './htmlStyle'
import { MathExtension } from './math'
import { MermaidExtension } from './mermaid'

export const PLUGIN_KEY_MATH = 'math_katex'
export const PLUGIN_KEY_MERMAID = 'mermaid'
export const PLUGIN_KEY_HTML_STYLE = 'html_style'

export { HtmlStyleExtension, NOTE_ALLOWED_CLASSES, sanitizeNoteHtml } from './htmlStyle'
export { MathBlock, MathExtension, MathInline } from './math'
export { MermaidExtension } from './mermaid'

export function resolveExtensions(enabled: ReadonlySet<string>): AnyExtension[] {
  const extensions: AnyExtension[] = []
  if (enabled.has(PLUGIN_KEY_MATH)) {
    extensions.push(MathExtension)
  }
  if (enabled.has(PLUGIN_KEY_MERMAID)) {
    extensions.push(MermaidExtension)
  }
  if (enabled.has(PLUGIN_KEY_HTML_STYLE)) {
    extensions.push(HtmlStyleExtension)
  }
  return extensions
}
