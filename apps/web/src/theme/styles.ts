/**
 * 全局形状、层级、边框与间距的唯一来源。
 *
 * TS 常量供 Vuetify defaults 与组件属性使用；THEME_STYLE_VARIABLES 由
 * src/plugins/vuetify.ts 注入主题，CSS 中统一使用对应的 --v-style-* 变量。
 * 颜色值仍由 colors.ts 决定，这里只引用既有主题色，不定义新颜色。
 */

/** Vuetify rounded 属性档位；卡片与对话框固定 lg，移动端全屏面板固定 none。 */
export const RADIUS = {
  none: '0',
  sm: 'sm',
  md: 'md',
  lg: 'lg',
  full: 'pill',
} as const

/** CSS 圆角档位；circle 仅用于正圆，full 用于胶囊形。 */
export const RADIUS_CSS = {
  none: '0px',
  sm: '4px',
  md: '8px',
  lg: '12px',
  full: '999px',
  circle: '50%',
} as const

/** Vuetify elevation 语义档；数值沿用组件当前层级，避免改变既有视觉。 */
export const ELEVATION = {
  flat: 0,
  card: 1,
  control: 1,
  raised: 4,
  drawerTemporary: 4,
  overlay: 6,
} as const

/**
 * 局部 CSS 阴影与环形效果。
 * raised／floating／overlay 保留既有视觉参数；focusInset／focusOutline 是状态环，
 * 不等同于 Vuetify 的 elevation 数值，也不应用于普通卡片。
 */
export const SHADOWS = {
  raised: '0 2px 8px rgb(var(--v-theme-on-surface) / 4%)',
  floating: '0 2px 8px rgb(var(--v-theme-on-surface) / 12%)',
  overlay: '0 12px 28px rgb(var(--v-theme-on-surface) / 18%)',
  focusInset: 'inset 0 0 0 1px rgb(var(--v-theme-secondary))',
  focusOutline: '0 0 0 2px rgb(var(--v-theme-secondary))',
} as const

/** 常规边框宽度；3px／4px／5px 等装饰性强调线不属于常规边框档。 */
export const BORDER_WIDTH = {
  thin: '1px',
} as const

export const BORDER_STYLE = {
  solid: 'solid',
  dashed: 'dashed',
} as const

/** 边框颜色只引用现有主题色；divider 与 subtle 的透明度保持原样。 */
export const BORDER_COLOR = {
  outline: 'rgb(var(--v-theme-outline))',
  subtle: 'rgb(var(--v-theme-on-surface), 0.16)',
  divider: 'rgb(var(--v-theme-on-surface), 0.12)',
  transparent: 'transparent',
} as const

/** 可直接用于 border 的完整组合；方向性边框可使用同一变量再覆盖方向。 */
export const BORDERS = {
  outline: `${BORDER_WIDTH.thin} ${BORDER_STYLE.solid} ${BORDER_COLOR.outline}`,
  dashed: `${BORDER_WIDTH.thin} ${BORDER_STYLE.dashed} ${BORDER_COLOR.outline}`,
  subtle: `${BORDER_WIDTH.thin} ${BORDER_STYLE.solid} ${BORDER_COLOR.subtle}`,
  divider: `${BORDER_WIDTH.thin} ${BORDER_STYLE.solid} ${BORDER_COLOR.divider}`,
  transparent: `${BORDER_WIDTH.thin} ${BORDER_STYLE.solid} ${BORDER_COLOR.transparent}`,
} as const

/** 4px 基准间距；组件内优先使用 Vuetify 的 padding、margin、gap 工具类。 */
export const SPACING = {
  0: '0px',
  1: '4px',
  2: '8px',
  3: '12px',
  4: '16px',
  5: '20px',
  6: '24px',
  8: '32px',
} as const

/** 注入 Vuetify 后生成 --v-style-* CSS 变量；不要在组件中另建同名变量。 */
export const THEME_STYLE_VARIABLES: Record<string, string> = {
  'style-radius-none': RADIUS_CSS.none,
  'style-radius-sm': RADIUS_CSS.sm,
  'style-radius-md': RADIUS_CSS.md,
  'style-radius-lg': RADIUS_CSS.lg,
  'style-radius-full': RADIUS_CSS.full,
  'style-radius-circle': RADIUS_CSS.circle,
  'style-shadow-raised': SHADOWS.raised,
  'style-shadow-floating': SHADOWS.floating,
  'style-shadow-overlay': SHADOWS.overlay,
  'style-ring-focus-inset': SHADOWS.focusInset,
  'style-ring-focus-outline': SHADOWS.focusOutline,
  'style-border-width': BORDER_WIDTH.thin,
  'style-border-outline': BORDERS.outline,
  'style-border-dashed': BORDERS.dashed,
  'style-border-subtle': BORDERS.subtle,
  'style-border-divider': BORDERS.divider,
  'style-border-transparent': BORDERS.transparent,
  'style-spacing-0': SPACING[0],
  'style-spacing-1': SPACING[1],
  'style-spacing-2': SPACING[2],
  'style-spacing-3': SPACING[3],
  'style-spacing-4': SPACING[4],
  'style-spacing-5': SPACING[5],
  'style-spacing-6': SPACING[6],
  'style-spacing-8': SPACING[8],
}
