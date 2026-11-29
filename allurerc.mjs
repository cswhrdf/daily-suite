/** @file Allure 3 报告配置（唯一真相）。仓库根执行 `npx allure@3 generate ...` 时自动读取。 */

export default {
  /** 报告标题。 */
  name: 'Daily Suite',

  /**
   * 失败归类（只影响呈现，不影响质量门禁）。
   * 每条规则按顺序匹配：name 为分类名，matchedStatuses 为命中状态；
   * 可选 messageRegex / traceRegex 按失败信息细分（后端 Python 栈、前端 JS 报错等）。
   * 未命中任何规则的失败落回默认分类。
   */
  categories: [
    { name: '断言失败', matchedStatuses: ['failed'] },
    { name: '执行损坏', matchedStatuses: ['broken'] },
    { name: '用例跳过', matchedStatuses: ['skipped'] },
  ],

  /** 报告顶部稳定事实：只写跨运行不变的阈值与约定。 */
  variables: {
    '后端覆盖率门槛': '100%（行 + 分支）',
    '前端覆盖率门槛': '100%（语句/分支/函数/行）',
    '标签层级': 'epic → feature → layer；severity 默认 normal，认证类 critical',
  },
};
