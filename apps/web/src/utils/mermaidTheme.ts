import { mixColors, requireToken, type ThemeColorMap } from '@/utils/noteGraphVisual'

/** Mermaid 图表标签字体栈：与正文 `$body-font-family` 保持一致。 */
export const MERMAID_FONT_FAMILY = "Roboto, 'Helvetica Neue', sans-serif"

/** Mermaid 图表标签字号；参与文本盒宽度计算，需与 `htmlLabels: false` 一并生效。 */
export const MERMAID_FONT_SIZE = '14px'

/** 分组底色按等权混出不透明色，避免半透明叠加导致亮暗两套观感不一致。 */
const CLUSTER_BKG_MIX_WEIGHT = 0.5

/** 激活底色以 primary 为主混入底色，保持强调同时不刺眼。 */
const ACTIVATION_BKG_MIX_WEIGHT = 0.55

/** Mermaid `themeVariables`：所有颜色均由运行时主题 token 计算，不写死色值。 */
export interface MermaidThemeVariables {
  background: string
  primaryColor: string
  primaryTextColor: string
  primaryBorderColor: string
  secondaryColor: string
  secondaryTextColor: string
  secondaryBorderColor: string
  tertiaryColor: string
  tertiaryTextColor: string
  tertiaryBorderColor: string
  lineColor: string
  arrowheadColor: string
  textColor: string
  mainBkg: string
  nodeBorder: string
  nodeTextColor: string
  clusterBkg: string
  clusterBorder: string
  titleColor: string
  edgeLabelBackground: string
  labelBoxBkgColor: string
  labelBoxBorderColor: string
  labelTextColor: string
  actorBkg: string
  actorBorder: string
  actorTextColor: string
  actorLineColor: string
  signalColor: string
  signalTextColor: string
  noteBkgColor: string
  noteBorderColor: string
  noteTextColor: string
  activationBkgColor: string
  activationBorderColor: string
  sequenceNumberColor: string
  fontFamily: string
  fontSize: string
}

/**
 * 由当前主题颜色生成 Mermaid `themeVariables`（配合 `theme: 'base'` 完全接管配色）。
 *
 * 线、箭头、lifeline 与信号线统一取 `on-surface-variant`：`outline` 在亮暗两套主题下
 * 对比度都过低，用作连线会在暗色模式里几乎看不见。
 */
export function resolveMermaidThemeVariables(colors: ThemeColorMap): MermaidThemeVariables {
  const primary = requireToken(colors, 'primary')
  const primaryContainer = requireToken(colors, 'primary-container')
  const onPrimaryContainer = requireToken(colors, 'on-primary-container')
  const secondary = requireToken(colors, 'secondary')
  const secondaryContainer = requireToken(colors, 'secondary-container')
  const onSecondaryContainer = requireToken(colors, 'on-secondary-container')
  const surface = requireToken(colors, 'surface')
  const surfaceVariant = requireToken(colors, 'surface-variant')
  const onSurface = requireToken(colors, 'on-surface')
  const onSurfaceVariant = requireToken(colors, 'on-surface-variant')
  const outline = requireToken(colors, 'outline')

  return {
    background: surface,
    primaryColor: primaryContainer,
    primaryTextColor: onPrimaryContainer,
    primaryBorderColor: primary,
    secondaryColor: secondaryContainer,
    secondaryTextColor: onSecondaryContainer,
    secondaryBorderColor: secondary,
    tertiaryColor: surfaceVariant,
    tertiaryTextColor: onSurfaceVariant,
    tertiaryBorderColor: onSurfaceVariant,
    lineColor: onSurfaceVariant,
    arrowheadColor: onSurfaceVariant,
    textColor: onSurface,
    mainBkg: primaryContainer,
    nodeBorder: primary,
    nodeTextColor: onPrimaryContainer,
    clusterBkg: mixColors(surfaceVariant, surface, CLUSTER_BKG_MIX_WEIGHT),
    clusterBorder: outline,
    titleColor: onSurface,
    edgeLabelBackground: surface,
    labelBoxBkgColor: surface,
    labelBoxBorderColor: onSurfaceVariant,
    labelTextColor: onSurface,
    actorBkg: primaryContainer,
    actorBorder: primary,
    actorTextColor: onPrimaryContainer,
    actorLineColor: onSurfaceVariant,
    signalColor: onSurfaceVariant,
    signalTextColor: onSurface,
    noteBkgColor: secondaryContainer,
    noteBorderColor: secondary,
    noteTextColor: onSecondaryContainer,
    activationBkgColor: mixColors(primary, surface, ACTIVATION_BKG_MIX_WEIGHT),
    activationBorderColor: primary,
    sequenceNumberColor: onSurface,
    fontFamily: MERMAID_FONT_FAMILY,
    fontSize: MERMAID_FONT_SIZE,
  }
}
