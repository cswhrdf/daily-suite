export const PLUGIN_KEY_MATH = 'math_katex'
export const PLUGIN_KEY_MERMAID = 'mermaid'
export const PLUGIN_KEY_HTML_STYLE = 'html_style'

export { configureBlockMarkersMarkdown } from './blockMarkers'
export { configureHtmlMarkdown, NOTE_ALLOWED_CLASSES, sanitizeNoteHtml } from './htmlStyle'
export { configureMathMarkdown } from './math'
export { configureMermaidMarkdown } from './mermaid'
export { configureWikilinkMarkdown, type WikilinkResolvers } from './wikilink'
