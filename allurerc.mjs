/** @file Allure 3 报告配置（唯一真相）。仓库根执行 `npx allure@3 generate ...` 时自动读取。 */

export default {
  /** 报告标题。 */
  name: 'Daily Suite',

  /**
   * 跨运行趋势历史：生成时从 historyPath 读/追加，报告据此显示历史记录。
   * 实测 Allure 3 把该值当作**文件路径**：在仓库根生成名为 history 的 JSONL
   * （每次生成追加一条记录，最多保留 historyLimit 条）；CI 直接上传这个文件。
   */
  historyPath: 'history',
  appendHistory: true,
  historyLimit: 20,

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

  /**
   * 原生质量门禁：`allure generate` 会在写完报告后按此判定，未通过即以非零码退出
   * （报告文件仍会生成，CI 侧靠 `if: always()` 继续上传）。
   *
   * 实际 schema 是 `rules`（规则集）+ `use`（规则实现清单），不是早期文档里的
   * `checks` / `kinds` / `max`。注意 `use` 一旦声明就会**替换**内置默认清单，
   * 因此用到的内置规则也要逐个列出，再补一条「不许 unknown」的自定义规则。
   *
   * 判定口径：
   * - `minTestsCount: 1`：至少 1 条结果，避免空结果目录空转通过；
   * - `maxFailures: 0`：内置规则统计 failed + broken，任意一条即失败；
   * - `noUnknown: true`：结果损坏或缺少状态（unknown）同样判失败；
   * - skipped 不视为失败（显式跳过属于预期行为）。
   * 覆盖率 100% 不在配置里直接比较数值：前/后端把覆盖率写成 framework=gate 的
   * 门禁结果，未达标即 status=failed，由 `maxFailures` 统一兜住。
   */
  qualityGate: {
    use: [
      {
        rule: 'maxFailures',
        message: ({ actual, expected }) =>
          `质量门禁未通过：失败或损坏用例 ${actual} 条，超过允许上限 ${expected} 条`,
      },
      {
        rule: 'minTestsCount',
        message: ({ actual, expected }) =>
          `质量门禁未通过：结果条数 ${actual} 少于要求的 ${expected} 条`,
      },
      {
        rule: 'noUnknown',
        message: ({ actual }) =>
          `质量门禁未通过：存在 ${actual} 条 unknown 状态的结果（结果损坏或缺少状态）`,
        validate: async ({ trs }) => {
          const unknown = trs.filter((tr) => tr.status === 'unknown');
          return {
            success: unknown.length === 0,
            actual: unknown.length,
            testResults: unknown.map((tr) => tr.id),
          };
        },
      },
    ],
    rules: [
      {
        minTestsCount: 1,
        maxFailures: 0,
        noUnknown: true,
      },
    ],
  },

  /** 报告顶部稳定事实：只写跨运行不变的阈值与约定。 */
  variables: {
    '后端覆盖率门槛': '100%（行 + 分支）',
    '前端覆盖率门槛': '100%（语句/分支/函数/行）',
    '质量门禁': '无 failed/broken/unknown；覆盖率 100%（由覆盖率门禁结果体现）',
    '标签层级': 'epic → feature → layer；severity 默认 normal，认证类 critical',
    '报告顶级分类': '后端 / 前端单测 / 前端 E2E / 质量门禁（按 framework 自动划分）',
  },
};
