# 主题样式

本文档记录 daily-suite 前端的颜色、圆角、层级、阴影、边框与间距约定。唯一事实来源是 [`apps/web/src/theme/colors.ts](../../apps/web/src/theme/colors.ts) 与 [`apps/web/src/theme/styles.ts`](../../apps/web/src/theme/styles.ts)；本文与速查图只负责解释和索引，不另立一套 token。

**可视化速查图见 [`docs/design/theme-styles.svg`](./theme-styles.svg)。** 图中并列展示亮暗色板与各样式档，帮助开发者直观选取颜色与样式，并直接抄用对应的 TS 常量或 CSS 变量。

![主题样式可视化速查图](./theme-styles.svg)

Vuetify 在 [`apps/web/src/plugins/vuetify.ts`](../../apps/web/src/plugins/vuetify.ts) 中注入 `THEME_COLORS` 与 `THEME_STYLE_VARIABLES`：颜色生成 `--v-theme-*`，形状、阴影、边框和间距生成 `--v-style-*`。组件中优先使用这些既有 token，不另建同名变量。

## 1. 颜色

### Token 表

下表的 TS 取值分别来自 `THEME_COLORS.light` 与 `THEME_COLORS.dark`；CSS 一栏是组件中可直接使用的写法。

| Token | Light | Dark | CSS 用法 |
| --- | --- | --- | --- |
| `primary` | `#1867C0` | `#FF9B66` | `rgb(var(--v-theme-primary))` |
| `on-primary` | `#FFFFFF` | `#351505` | `rgb(var(--v-theme-on-primary))` |
| `secondary` | `#C2410C` | `#8AB8FF` | `rgb(var(--v-theme-secondary))` |
| `on-secondary` | `#FFFFFF` | `#082B4C` | `rgb(var(--v-theme-on-secondary))` |
| `background` | `#FFF8F2` | `#111418` | `rgb(var(--v-theme-background))` |
| `surface` | `#FFFFFF` | `#1B1E23` | `rgb(var(--v-theme-surface))` |
| `surface-variant` | `#F3F0ED` | `#2A2E35` | `rgb(var(--v-theme-surface-variant))` |
| `on-background` | `#20242B` | `#F4F5F7` | `rgb(var(--v-theme-on-background))` |
| `on-surface` | `#20242B` | `#F4F5F7` | `rgb(var(--v-theme-on-surface))` |
| `on-surface-variant` | `#5D6470` | `#BBC2CC` | `rgb(var(--v-theme-on-surface-variant))` |
| `outline` | `#D8D4D0` | `#4A515B` | `rgb(var(--v-theme-outline))` |
| `primary-container` | `#DCEAFF` | `#5B2A12` | `rgb(var(--v-theme-primary-container))` |
| `on-primary-container` | `#0C2D4D` | `#FFE8DB` | `rgb(var(--v-theme-on-primary-container))` |
| `secondary-container` | `#FFE7D6` | `#173C63` | `rgb(var(--v-theme-secondary-container))` |
| `on-secondary-container` | `#571E04` | `#DCEAFF` | `rgb(var(--v-theme-on-secondary-container))` |
| `error` | `#BA1A1A` | `#FFB4AB` | `rgb(var(--v-theme-error))` |
| `on-error` | `#FFFFFF` | `#690005` | `rgb(var(--v-theme-on-error))` |
| `warning` | `#8A5A00` | `#F4C860` | `rgb(var(--v-theme-warning))` |
| `on-warning` | `#FFFFFF` | `#3F2E00` | `rgb(var(--v-theme-on-warning))` |
| `success` | `#217A46` | `#8FD5A6` | `rgb(var(--v-theme-success))` |
| `on-success` | `#FFFFFF` | `#00391B` | `rgb(var(--v-theme-on-success))` |
| `info` | `#1867C0` | `#8AB8FF` | `rgb(var(--v-theme-info))` |
| `on-info` | `#FFFFFF` | `#082B4C` | `rgb(var(--v-theme-on-info))` |

TS 中访问带连字符的键时使用括号写法，例如 `THEME_COLORS.light['on-primary']`。

### 使用规则

- 页面底色使用 `background`，卡片与面板使用 `surface`，次级区域使用 `surface-variant`。
- 背景与文字成对选择：`background` 配 `on-background`，`surface` 配 `on-surface`，各类 `*-container` 配对应的 `on-*-container`。
- 主操作使用 `primary`，强调与状态环使用 `secondary`；错误、警告、成功、信息分别使用 `error`、`warning`、`success`、`info`，并搭配对应的 `on-*` 前景色。
- 不在组件、视图或普通样式中写新的 hex 色值，也不在 `styles.ts` 中重复定义颜色。

## 2. 圆角

`RADIUS` 供 Vuetify 的 `rounded` 属性与 defaults 使用，`RADIUS_CSS` 是实际 CSS 尺寸。Sass 侧的 Vuetify 工具类映射见 [`apps/web/src/styles/settings.scss`](../../apps/web/src/styles/settings.scss)。

| 档位 | Vuetify TS 常量 | CSS TS 常量与数值 | CSS 变量 | 用途 |
| --- | --- | --- | --- | --- |
| none | `RADIUS.none = '0'` | `RADIUS_CSS.none = '0px'` | `var(--v-style-radius-none)` | 无圆角、移动端全屏面板 |
| sm | `RADIUS.sm = 'sm'` | `RADIUS_CSS.sm = '4px'` | `var(--v-style-radius-sm)` | 小控件、小标签 |
| md | `RADIUS.md = 'md'` | `RADIUS_CSS.md = '8px'` | `var(--v-style-radius-md)` | 普通控件与局部区域 |
| lg | `RADIUS.lg = 'lg'` | `RADIUS_CSS.lg = '12px'` | `var(--v-style-radius-lg)` | 卡片与对话框 |
| full | `RADIUS.full = 'pill'` | `RADIUS_CSS.full = '999px'` | `var(--v-style-radius-full)` | 胶囊形 |
| circle | `RADIUS` 无此档 | `RADIUS_CSS.circle = '50%'` | `var(--v-style-radius-circle)` | 正圆 |

### 使用规则

- 卡片与对话框固定使用 `lg`，移动端全屏面板固定使用 `0`；禁止引入 `xl`、`xxl` 等过大圆角。
- `full` 只表达胶囊形，`circle` 只表达正圆，二者不混用。
- Vuetify 组件传 `rounded` 时使用 `RADIUS`；局部 CSS 使用 `var(--v-style-radius-*)`，不要凭像素值另起档位。

## 3. 层级与阴影

### ELEVATION

`ELEVATION` 是传给 Vuetify `elevation` 属性的语义档，保持组件既有视觉层级；它仅用于组件属性，局部 CSS 阴影使用下文列出的变量。

| 语义 | 数值 | 使用位置 |
| --- | --- | --- |
| `ELEVATION.flat` | `0` | 平面容器、列表等不需要浮起的区域 |
| `ELEVATION.card` | `1` | 普通卡片 |
| `ELEVATION.control` | `1` | 需要轻微层级的控件 |
| `ELEVATION.raised` | `4` | 抬升内容 |
| `ELEVATION.drawerTemporary` | `4` | 临时抽屉 |
| `ELEVATION.overlay` | `6` | 覆盖层 |

### SHADOWS

局部 CSS 使用下表变量；完整阴影串由 `THEME_STYLE_VARIABLES` 注入主题。

| TS 常量 | CSS 变量 | 完整值 |
| --- | --- | --- |
| `SHADOWS.raised` | `var(--v-style-shadow-raised)` | `0 2px 8px rgb(var(--v-theme-on-surface) / 4%)` |
| `SHADOWS.floating` | `var(--v-style-shadow-floating)` | `0 2px 8px rgb(var(--v-theme-on-surface) / 12%)` |
| `SHADOWS.overlay` | `var(--v-style-shadow-overlay)` | `0 12px 28px rgb(var(--v-theme-on-surface) / 18%)` |
| `SHADOWS.focusInset` | `var(--v-style-ring-focus-inset)` | `inset 0 0 0 1px rgb(var(--v-theme-secondary))` |
| `SHADOWS.focusOutline` | `var(--v-style-ring-focus-outline)` | `0 0 0 2px rgb(var(--v-theme-secondary))` |

### 使用规则

- 组件层级优先通过 Vuetify 的 `elevation` 与 `ELEVATION` 表达，不用局部阴影模拟另一套层级。
- `raised`、`floating`、`overlay` 只用于确有需要的局部 CSS 浮层。
- `focusInset` 与 `focusOutline` 是焦点状态环，不等同于 Vuetify 的 elevation，也不应用于普通卡片。

## 4. 边框

### 基础常量

| 常量 | 值 | 说明 |
| --- | --- | --- |
| `BORDER_WIDTH.thin` | `'1px'` | 唯一常规边框宽度；对应 `var(--v-style-border-width)` |
| `BORDER_STYLE.solid` | `'solid'` | 实线 |
| `BORDER_STYLE.dashed` | `'dashed'` | 虚线 |
| `BORDER_COLOR.outline` | `rgb(var(--v-theme-outline))` | 常规轮廓色 |
| `BORDER_COLOR.subtle` | `rgb(var(--v-theme-on-surface), 0.16)` | 弱边框色 |
| `BORDER_COLOR.divider` | `rgb(var(--v-theme-on-surface), 0.12)` | 分隔线色 |
| `BORDER_COLOR.transparent` | `transparent` | 透明边框 |

`BORDER_COLOR` 是组合 `BORDERS` 的 TS 中间常量，CSS 中不直接消费这些中间常量，而是使用下面的完整边框变量。

### 完整组合

| TS 常量 | CSS 变量 | 完整值 |
| --- | --- | --- |
| `BORDERS.outline` | `var(--v-style-border-outline)` | `1px solid rgb(var(--v-theme-outline))` |
| `BORDERS.dashed` | `var(--v-style-border-dashed)` | `1px dashed rgb(var(--v-theme-outline))` |
| `BORDERS.subtle` | `var(--v-style-border-subtle)` | `1px solid rgb(var(--v-theme-on-surface), 0.16)` |
| `BORDERS.divider` | `var(--v-style-border-divider)` | `1px solid rgb(var(--v-theme-on-surface), 0.12)` |
| `BORDERS.transparent` | `var(--v-style-border-transparent)` | `1px solid transparent` |

### 使用规则

- 常规轮廓、虚线、弱分隔与透明占位分别选用对应档，不在组件中重新拼接颜色与透明度。
- 方向性边框可沿用同一变量再覆盖方向。
- `3px`、`4px`、`5px` 等装饰性强调线不属于常规边框档，不应扩张成新的常规 token。

## 5. 间距

间距采用 `4px` 基准。数字是 TS 对象的键，因此使用 `SPACING[1]` 这样的括号写法。

| TS 常量 | 值 | CSS 变量 |
| --- | --- | --- |
| `SPACING[0]` | `'0px'` | `var(--v-style-spacing-0)` |
| `SPACING[1]` | `'4px'` | `var(--v-style-spacing-1)` |
| `SPACING[2]` | `'8px'` | `var(--v-style-spacing-2)` |
| `SPACING[3]` | `'12px'` | `var(--v-style-spacing-3)` |
| `SPACING[4]` | `'16px'` | `var(--v-style-spacing-4)` |
| `SPACING[5]` | `'20px'` | `var(--v-style-spacing-5)` |
| `SPACING[6]` | `'24px'` | `var(--v-style-spacing-6)` |
| `SPACING[8]` | `'32px'` | `var(--v-style-spacing-8)` |

组件内优先使用 Vuetify 的 padding、margin、gap 工具类；局部 CSS 确需显式尺寸时，使用对应的 `--v-style-spacing-*`，不要新增零散间距档。

## 6. 防回潮

约束同时落实在源码与 lint 配置中，不能只依赖 reviewer 记忆：

- [`apps/web/eslint.config.js`](../../apps/web/eslint.config.js) 的 `no-restricted-syntax` 拦截静态 `rounded="xl"`、`rounded="xxl"`，并限制生产源码中的硬编码 hex 颜色字面量；主题与受控色板目录按配置豁免。
- [`apps/web/.stylelintrc.json`](../../apps/web/.stylelintrc.json) 的 `declaration-property-value-allowed-list` 限制 `border-radius` 只能使用既有 `--v-style-radius-*` 变量及规则明确允许的 `0`、`50%`、`999px`、`inherit`，从样式侧拦截其他魔法圆角。
- 同一 Stylelint 配置启用 `color-no-hex`，拦截 CSS、SCSS 与 Vue 样式块中的 hex 色值；颜色统一回到 `THEME_COLORS` 和 `--v-theme-*`。
- 修改 token 时只改 `colors.ts` 或 `styles.ts`，再同步更新本文与 `theme-styles.svg`；图和文档不是新增数值的来源。
