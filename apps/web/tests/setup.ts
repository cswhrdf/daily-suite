import { config } from '@vue/test-utils'

import i18n from '@/i18n'
import vuetify from '@/plugins/vuetify'

// happy-dom 未实现 visualViewport，Vuetify 的 VOverlay 位置策略会读取并抛 ReferenceError。
if (typeof globalThis.visualViewport === 'undefined') {
  Object.defineProperty(globalThis, 'visualViewport', {
    configurable: true,
    value: {
      offsetLeft: 0,
      offsetTop: 0,
      pageLeft: 0,
      pageTop: 0,
      width: 0,
      height: 0,
      scale: 1,
      onscroll: null,
      onresize: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
  })
}

// happy-dom 未实现 elementsFromPoint，Vuetify 的滚动定位策略会读取它；
// 返回空结果即可回退到默认滚动容器，避免浮层打开时的未处理异常。
if (typeof document.elementsFromPoint !== 'function') {
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    writable: true,
    value: () => [],
  })
}

// sigma 在模块加载阶段读取 WebGL2RenderingContext 常量构造属性尺寸表；
// happy-dom 未实现 WebGL2，这里提供最小常量占位避免懒加载路由时导入失败。
if (typeof globalThis.WebGL2RenderingContext === 'undefined') {
  Object.defineProperty(globalThis, 'WebGL2RenderingContext', {
    configurable: true,
    value: {
      BOOL: 0x8b56,
      BYTE: 0x1400,
      FLOAT: 0x1406,
      FUNC_ADD: 0x8006,
      INT: 0x1404,
      ONE: 1,
      SHORT: 0x1402,
      TEXTURE0: 0x84c0,
      UNSIGNED_BYTE: 0x1401,
      UNSIGNED_INT: 0x1405,
      UNSIGNED_SHORT: 0x1403,
      ZERO: 0,
    },
  })
}

// 组件测试统一使用应用级 Vuetify 与 i18n，具体测试仅补充 Pinia、Router 等依赖。
config.global.plugins = [vuetify, i18n]
