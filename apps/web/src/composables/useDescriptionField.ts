import { computed, type ComputedRef } from 'vue'
import { useDisplay } from 'vuetify'

/** 描述文本域的初始行数：空描述保持三行高度，不塌陷。 */
export const DESCRIPTION_ROWS = 3

// 上限取视口高的一定比例并封顶：既尽量一次显示完整内容，也不让弹窗被顶出视口。
const DESKTOP_MAX_HEIGHT_RATIO = 0.35
const DESKTOP_MAX_HEIGHT_LIMIT = 480
const MOBILE_MAX_HEIGHT_RATIO = 0.3
const MOBILE_MAX_HEIGHT_LIMIT = 320

/**
 * 描述文本域自动增长的最大高度（数值 px）。
 *
 * Vuetify 的 ``max-height`` 只接受数值 px，传入 CSS 表达式会被解析成 NaN 并退化为
 * 无限高，因此视口相关上限在这里按断点换算成像素；到达上限后 Vuetify 会置位
 * ``v-textarea--capped`` 转为框内滚动，弹窗高度保持不变。
 */
export function useDescriptionMaxHeight(): ComputedRef<number> {
  const { height, smAndDown } = useDisplay()
  return computed(() => {
    if (smAndDown.value) {
      return Math.round(Math.min(height.value * MOBILE_MAX_HEIGHT_RATIO, MOBILE_MAX_HEIGHT_LIMIT))
    }
    return Math.round(Math.min(height.value * DESKTOP_MAX_HEIGHT_RATIO, DESKTOP_MAX_HEIGHT_LIMIT))
  })
}
