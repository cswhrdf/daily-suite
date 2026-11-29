/** allure-vitest 3.x 注入的全局 `allure` 标签 API 的最小类型声明。 */

declare global {
  var allure: {
    epic: (name: string) => Promise<void>
    feature: (name: string) => Promise<void>
    story: (name: string) => Promise<void>
    suite: (name: string) => Promise<void>
    layer: (name: string) => Promise<void>
    severity: (name: string) => Promise<void>
    label: (name: string, value: string) => Promise<void>
    tag: (name: string) => Promise<void>
  }
}

export {}
