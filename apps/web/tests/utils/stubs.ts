import { defineComponent, h } from 'vue'

// VVirtualScroll 的最小桩：只渲染一个可定位的根节点，用于覆盖“无嵌套滚动节点”分支。
export const PlainVirtualScrollStub = defineComponent({
  name: 'VVirtualScroll',
  setup: () => () => h('div', { class: 'plain-virtual-root' }),
})
