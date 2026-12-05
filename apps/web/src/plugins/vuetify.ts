import { createVuetify } from 'vuetify'
import { en as vuetifyEn, zhHans } from 'vuetify/locale'

import { DEFAULT_LOCALE, toVuetifyLocale } from '@/i18n'
import { THEME_COLORS } from '@/theme/colors'
import { ELEVATION, RADIUS, THEME_STYLE_VARIABLES } from '@/theme/styles'

const vuetify = createVuetify({
  // 只设置不会改变组件变体语义的默认值。VBtn 的 icon、VTextField 的 filled／underlined、
  // VCard 的 outlined 与 elevated 均由框架按变体控制圆角／阴影，不能用全局值覆盖。
  // VDialog／VMenu 不支持 rounded／elevation 属性：菜单只设置内容类，
  // 对话框由内部 VCard 继承 lg；全屏对话框仍在卡片上显式覆盖为 0。
  defaults: {
    VCard: { rounded: RADIUS.lg },
    VSheet: { elevation: ELEVATION.flat, rounded: RADIUS.lg },
    VList: { elevation: ELEVATION.flat, rounded: RADIUS.none },
    VMenu: { contentClass: `rounded-${RADIUS.lg}` },
    // 不设置 elevation，避免覆盖临时抽屉自带的 elevation 4。
    VNavigationDrawer: { rounded: RADIUS.none },
  },
  // Vuetify 内置组件文案（分页、日期选择器、v-select 空态等）。
  // 初始值跟随 vue-i18n 的默认 locale，运行时由 main.ts 的 watch 保持同步；
  // Vuetify 使用 BCP 47 标识（zh-Hans / en），与 vue-i18n 的 zh-CN / en 不同。
  locale: {
    locale: toVuetifyLocale(DEFAULT_LOCALE),
    fallback: 'en',
    messages: {
      'zh-Hans': zhHans,
      en: vuetifyEn,
    },
  },
  theme: {
    defaultTheme: 'light',
    themes: {
      light: {
        dark: false,
        colors: { ...THEME_COLORS.light },
        variables: {
          ...THEME_STYLE_VARIABLES,
          /* 默认 0.6 会让次要文字对浅色底只有约 4.1:1，提高到 0.75 后稳定满足 4.5:1。 */
          'medium-emphasis-opacity': 0.75,
        },
      },
      dark: {
        dark: true,
        colors: { ...THEME_COLORS.dark },
        variables: { ...THEME_STYLE_VARIABLES },
      },
    },
  },
})

export default vuetify
