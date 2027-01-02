import { acceptCompletion, autocompletion } from '@codemirror/autocomplete'
import {
  defaultKeymap,
  history,
  historyKeymap,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from '@codemirror/commands'
import { css } from '@codemirror/lang-css'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { tags } from '@lezer/highlight'

export interface StyleCssCodeMirrorView {
  destroy: () => void
  focus: () => void
  getContent: () => string
  /** 用外部内容重置编辑器并清空撤销历史，用于切换样式等程序化同步。 */
  resetContent: (content: string) => void
  runHistory: (command: 'undo' | 'redo') => void
  setAriaLabel: (label: string) => void
  setDisabled: (disabled: boolean) => void
}

export interface StyleCssCodeMirrorOptions {
  ariaLabel: string
  content: string
  disabled: boolean
  onChange: (content: string) => void
  onHistoryChange?: ((canUndo: boolean, canRedo: boolean) => void) | undefined
  onSave: () => void
  parent: HTMLElement
  placeholder: string
}

const cssEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'rgb(var(--v-theme-on-surface))',
    backgroundColor: 'rgb(var(--v-theme-surface-variant))',
    fontSize: '16px',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-content': {
    padding: 'var(--style-css-editor-content-padding)',
    caretColor: 'rgb(var(--v-theme-on-surface))',
    fontFamily: 'monospace',
    lineHeight: '1.75',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'monospace',
    lineHeight: '1.75',
  },
  '.cm-gutters': {
    // 行号槽比正文略深，用派生色区分层次，不新增主题 token。
    backgroundColor:
      'color-mix(in srgb, rgb(var(--v-theme-surface)) 45%, rgb(var(--v-theme-surface-variant)))',
    color: 'rgb(var(--v-theme-on-surface-variant))',
    borderRight: 'var(--v-style-border-divider)',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    padding: '0 var(--v-style-spacing-2)',
    minWidth: 'var(--v-style-spacing-6)',
    textAlign: 'right',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'rgb(var(--v-theme-on-surface), 0.06)',
    color: 'rgb(var(--v-theme-on-surface))',
  },
  '.cm-cursor': {
    borderLeftColor: 'rgb(var(--v-theme-on-surface))',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'rgb(var(--v-theme-primary), 0.22)',
  },
  '.cm-activeLine': {
    backgroundColor: 'rgb(var(--v-theme-on-surface), 0.06)',
  },
  '.cm-placeholder': {
    color: 'rgb(var(--v-theme-on-surface-variant))',
  },
  // 覆盖库内硬编码的亮色基线，浮层配色统一走主题变量。
  '.cm-tooltip': {
    color: 'rgb(var(--v-theme-on-surface))',
    backgroundColor: 'rgb(var(--v-theme-surface))',
    border: 'var(--v-style-border-outline)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete': {
    color: 'rgb(var(--v-theme-on-surface))',
    backgroundColor: 'rgb(var(--v-theme-surface))',
    border: 'var(--v-style-border-outline)',
    borderRadius: 'var(--v-style-radius-md)',
    boxShadow: 'var(--v-style-shadow-floating)',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    minWidth: '220px',
    maxWidth: 'min(700px, 95vw)',
    maxHeight: 'min(10em, 40vh)',
    padding: 'var(--v-style-spacing-1) 0',
    margin: '0',
    overflow: 'hidden auto',
    fontFamily: 'monospace',
    fontSize: '13px',
    listStyle: 'none',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    padding: 'var(--v-style-spacing-1) var(--v-style-spacing-3)',
    overflow: 'hidden',
    lineHeight: '1.6',
    textOverflow: 'ellipsis',
    cursor: 'pointer',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    color: 'rgb(var(--v-theme-on-primary-container))',
    backgroundColor: 'rgb(var(--v-theme-primary-container))',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li:hover:not([aria-selected])': {
    backgroundColor: 'rgb(var(--v-theme-surface-variant))',
  },
  '.cm-tooltip.cm-tooltip-autocomplete .cm-completionMatchedText': {
    color: 'rgb(var(--v-theme-primary))',
    fontWeight: '600',
    textDecoration: 'none',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionMatchedText': {
    color: 'inherit',
    fontWeight: '700',
  },
  '.cm-tooltip.cm-tooltip-autocomplete .cm-completionDetail': {
    marginInlineStart: 'var(--v-style-spacing-2)',
    color: 'rgb(var(--v-theme-on-surface-variant))',
    fontStyle: 'normal',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail': {
    color: 'inherit',
  },
  '.cm-tooltip-autocomplete-disabled > ul > li[aria-selected]': {
    color: 'rgb(var(--v-theme-on-surface-variant))',
    backgroundColor: 'rgb(var(--v-theme-surface-variant))',
  },
  '.cm-completionListIncompleteTop::before, .cm-completionListIncompleteBottom::after': {
    color: 'rgb(var(--v-theme-on-surface-variant))',
  },
})

/**
 * CSS 语法高亮角色分配（全部引用主题变量，亮暗切换自动生效）。
 *
 * 彩色只给结构 / 选择器 / 值三类语义，属性名用中性色 + 字重区分；显式定义
 * `atom` / `unit` / `operatorKeyword` / `modifier` / `tagName` 等子 tag，
 * 避免被父级 `keyword` 规则静默吞掉。
 */
const cssHighlightStyle = HighlightStyle.define([
  { tag: tags.definitionKeyword, color: 'rgb(var(--v-theme-primary))', fontWeight: '600' },
  { tag: tags.keyword, color: 'rgb(var(--v-theme-primary))' },
  { tag: tags.modifier, color: 'rgb(var(--v-theme-primary))', fontWeight: '700' },
  { tag: tags.tagName, color: 'rgb(var(--v-theme-secondary))' },
  {
    tag: [tags.className, tags.labelName, tags.namespace],
    color: 'rgb(var(--v-theme-secondary))',
  },
  { tag: tags.constant(tags.className), color: 'rgb(var(--v-theme-secondary))' },
  { tag: tags.definitionOperator, color: 'rgb(var(--v-theme-secondary))' },
  {
    tag: tags.propertyName,
    color: 'rgb(var(--v-theme-on-surface))',
    fontWeight: '600',
  },
  { tag: tags.atom, color: 'rgb(var(--v-theme-success))' },
  { tag: tags.string, color: 'rgb(var(--v-theme-success))' },
  { tag: [tags.number, tags.unit], color: 'rgb(var(--v-theme-warning))' },
  { tag: tags.operatorKeyword, color: 'rgb(var(--v-theme-on-surface))' },
  {
    tag: tags.color,
    color: 'rgb(var(--v-theme-on-surface))',
    backgroundColor: 'rgb(var(--v-theme-on-surface), 0.08)',
    borderRadius: 'var(--v-style-radius-sm)',
  },
  {
    tag: tags.variableName,
    color: 'rgb(var(--v-theme-error))',
    textDecoration: 'underline dotted',
  },
  {
    tag: tags.blockComment,
    color: 'rgb(var(--v-theme-on-surface-variant))',
    fontStyle: 'italic',
  },
  {
    tag: [
      tags.punctuation,
      tags.separator,
      tags.bracket,
      tags.squareBracket,
      tags.paren,
      tags.brace,
    ],
    color: 'rgb(var(--v-theme-on-surface-variant))',
  },
])

function contentAttributes(label: string): Record<string, string> {
  return {
    'aria-label': label,
    'aria-multiline': 'true',
    'data-test': 'style-css-editor',
    role: 'textbox',
  }
}

/** 建立 CSS 编辑器；颜色全部引用应用主题变量，亮暗切换无需重建实例。 */
export function createStyleCssCodeMirror(
  options: StyleCssCodeMirrorOptions,
): StyleCssCodeMirrorView {
  const editable = new Compartment()
  const readOnly = new Compartment()
  const ariaLabel = new Compartment()
  let ariaLabelText = options.ariaLabel
  let disabledState = options.disabled
  let lastCanUndo = false
  let lastCanRedo = false

  function reportHistory(state: EditorState): void {
    const canUndo = undoDepth(state) > 0
    const canRedo = redoDepth(state) > 0
    if (canUndo === lastCanUndo && canRedo === lastCanRedo) {
      return
    }
    lastCanUndo = canUndo
    lastCanRedo = canRedo
    options.onHistoryChange?.(canUndo, canRedo)
  }

  function createState(content: string): EditorState {
    return EditorState.create({
      doc: content,
      extensions: [
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              options.onSave()
              return true
            },
          },
          {
            // 补全弹层打开时按 Tab 接受候选；未打开时 acceptCompletion 返回 false，
            // 事件继续交给后续键位与默认行为。
            key: 'Tab',
            run: acceptCompletion,
          },
        ]),
        history(),
        css(),
        syntaxHighlighting(cssHighlightStyle),
        autocompletion({ icons: false }),
        cssEditorTheme,
        lineNumbers(),
        EditorView.lineWrapping,
        placeholder(options.placeholder),
        ariaLabel.of(EditorView.contentAttributes.of(contentAttributes(ariaLabelText))),
        editable.of(EditorView.editable.of(!disabledState)),
        readOnly.of(EditorState.readOnly.of(disabledState)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            options.onChange(update.state.doc.toString())
          }
          reportHistory(update.state)
        }),
        keymap.of([...defaultKeymap, ...historyKeymap]),
      ],
    })
  }

  const view = new EditorView({
    parent: options.parent,
    state: createState(options.content),
  })

  return {
    destroy() {
      view.destroy()
    },
    focus() {
      view.focus()
    },
    getContent() {
      return view.state.doc.toString()
    },
    resetContent(content) {
      lastCanUndo = false
      lastCanRedo = false
      view.setState(createState(content))
      options.onHistoryChange?.(false, false)
    },
    runHistory(command) {
      if (command === 'undo') {
        undo(view)
      } else {
        redo(view)
      }
    },
    setAriaLabel(label) {
      ariaLabelText = label
      view.dispatch({
        effects: ariaLabel.reconfigure(
          EditorView.contentAttributes.of(contentAttributes(ariaLabelText)),
        ),
      })
    },
    setDisabled(disabled) {
      disabledState = disabled
      view.dispatch({
        effects: [
          editable.reconfigure(EditorView.editable.of(!disabled)),
          readOnly.reconfigure(EditorState.readOnly.of(disabled)),
        ],
      })
    },
  }
}
