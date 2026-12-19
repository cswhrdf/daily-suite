---
description: 'daily-suite 的 Allure 报告约定：标签四层模型与闭集、前后端各自怎么写、allurerc.mjs 的作用、CI 数据流与"改一处要同步哪几处"'
applyTo: '**/allurerc.js, **/allurerc.mjs, **/allurerc.ts, **/allurerc.mts, **/allurerc.cts, **/conftest.py, **/pytest.ini, **/pyproject.toml, **/tests/**/*.py, **/tests/**/*.ts, **/e2e/**/*.ts, **/vite.config.ts, **/playwright.config.ts, **/.github/workflows/*.yml, **/.github/workflows/*.yaml'
---

# Allure 报告约定（daily-suite）

本仓库用 Allure 3 汇总后端（pytest）、前端单测（vitest）与前端 E2E（playwright）
三类结果，生成一份报告。本文只写本仓库适用的约定：标签怎么打、`allurerc.mjs` 里有什么、
CI 数据流怎么走、改一处要同步改哪几处。

## 1. 标签四层模型（闭集）

每个测试模块都要声明**四层标签 + 一个严重等级**。缺一层、多一个等级都会让报告
出现 `no_severity` 桶或畸形分类，新增用例时照抄同目录现有文件的写法即可。

- **epic（业务域，闭集）**：`待办`、`便签`、`日程`、`标签`、`认证`、`聚合与搜索`、
  `基础设施`、`可访问性`。**不得新增**；新业务域要先改本文件闭集，再同步所有相关用例。
- **feature（与生产模块一一对应）**：
  - 后端：按行为面命名，如 `登录/刷新/登出`、`CRUD 与筛选`、`首页聚合与全局搜索`；
  - 前端：用被测生产模块路径，如 `api/todos`、`stores/todos`、`components/TodoList`、
    `views/TodosView`、`utils/todos`；
  - 前端 E2E：用 `e2e/<文件名去 .spec.ts>`，如 `e2e/calendar`、`e2e/todos`。
- **story（可选，更细粒度）**：本仓库暂不强制，按 `describe` 块或行为分组补充。
- **layer（闭集）**：`unit` / `integration` / `e2e` / `performance` / `security`。
  - 后端 DRF 接口测试一律 `integration`；
  - 前端 vitest 测试一律 `unit`；
  - 前端 playwright 测试手写 `layer('e2e')`（写法见第 4 节）。
- **severity（闭集，恰好一个）**：`blocker` / `critical` / `normal` / `minor` / `trivial`。
  - 认证类用例（后端 `test_auth*.py`、前端 `views/login`、`stores/auth`、`router/guard`、
    E2E `e2e/session`）用 `critical`；
  - 其余一律 `normal`。

### 1.1 报告顶层分类（平台维度，与四层模型正交）

Allure 的 Suites 树顶层**不是**由 `epic` 决定的。结果里的 `parentSuite` / `package`
标签由各框架自动写入（后端常为 `tests`，前端为 `@daily-suite/web.tests.…`），无法区分
平台，E2E 还会混在前端里；而且 Allure 3 对带 `titlePath` 的结果会优先按 `titlePath`
建树，vitest 与 playwright 都会写这个字段，顶层因此常显示项目名 `@daily-suite/web`。

因此 CI 在合并前后端结果之后、`allure generate` 之前跑
`scripts/relabel-allure-results.mjs`，按 `framework` 标签把 `parentSuite`、`package`
以及 `titlePath`（收敛为 `[顶层名, suite]`）统一重写成固定顶层名：

| framework | 顶层分类 |
| --- | --- |
| `pytest` | 后端 |
| `vitest` | 前端单测 |
| `playwright` | 前端 E2E |
| `gate` | 质量门禁 |

**CI 门禁结果**（覆盖率、依赖审计）不是测试用例，CI 在门禁步骤之后调用
`scripts/write-allure-gate-result.mjs`（前端）或 `scripts/write_allure_gate_result.py`
（后端）生成一条 `framework=gate` 的结果文件，并把原始报告作为附件复制进结果目录：
后端是 `coverage.json`（覆盖率）与 `pip-audit` 的 `requirements.ci.txt` / 审计输出，
前端是 pnpm audit 的 JSON 与 vitest 的 `coverage-summary.json` / `lcov.info`，
因此同样随 artifact 上传、被重写脚本归入「质量门禁」顶层。

**顶层顺序**：Allure 3 的 Suites 树按结果 `start` 升序排列顶层节点；`start` 完全
相同时顺序由报告内部的分组与哈希决定，**既不按文件名字典序、也不按文件读取顺序**，
因此实现必须保证时间戳严格递增。`relabel-allure-results.mjs` 会把 `gate` 结果的
`start` / `stop` 统一挪到所有非 gate 结果之后（取非 gate 最大 `start`，再按原有先后
给 gate 分配 `最大 start + 1000 × 序号`，并保留原时长），使「质量门禁」固定排在
「后端 / 前端单测 / 前端 E2E」之后，且重复执行得到相同时间戳（幂等）。

**门禁描述**：两个门禁脚本按附件文件名（basename）识别 `coverage-summary.json`
（vitest json-summary）、`audit-report.json`（pnpm audit --json）与 `coverage.json`
（pytest-cov json），把统计结果转成 Markdown 写入结果的 `description`；其他附件或
解析失败时不生成描述、保持原状。

这一层只是「平台/层级」维度，与第 1 节的四层闭集（epic/feature/layer/severity）
**正交、互不影响**：脚本不改 `suite`、`epic`、`feature`、`layer`、`severity`，第二层
仍是原有 `suite`（如 `test_auth`、`todos store`、E2E spec 名）。四层闭集不变，
`framework` 标签也不是需要手写的标签。

## 2. 后端怎么写（allure-pytest）

每个测试模块顶部加 `import allure`，并在 import 区之后声明 `pytestmark`：

```python
import allure
import pytest

pytestmark = [
    allure.epic("待办"),
    allure.feature("CRUD 与子任务"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.NORMAL),
]
```

注意：`layer` 必须用 `allure.label("layer", ...)`——allure-pytest 没有 `allure.layer`
装饰器；`allure.severity` 用 `allure.severity_level.*` 枚举。

`pytestmark` 里这些装饰器本质是 `pytest.mark.allure_label(*values, label_type=...)`，
已实测能写进结果 JSON（`epic` / `feature` / `layer` / `severity` 各成一条 label）。

## 3. 前端怎么写（allure-vitest）

vitest 的 reporter 会在 `beforeEach` 注入全局 `allure` 对象（`tests/allure.d.ts` 已声明其
类型），在 `it` 或 `beforeEach` 内直接调用即可。方法返回 `Promise`，必须用 `void` 前缀
或 `await`，否则 `no-floating-promises` 门禁会红：

```ts
import { beforeEach, describe, expect, it } from 'vitest'

describe('api/todos', () => {
  beforeEach(() => {
    void allure.epic('待办')
    void allure.feature('api/todos')
    void allure.layer('unit')
    void allure.severity('normal')
  })
  // ...
})
```

新增 spec 文件时，按被测模块所属业务域选 epic、按生产模块路径写 feature、`layer` 写
`unit`、认证相关写 `severity('critical')` 否则 `severity('normal')`。

## 4. 前端 E2E 怎么写（allure-playwright + allure-js-commons）

E2E 用例（`apps/web/e2e/*.spec.ts`）用 `allure-js-commons` 的现代 API 打标——**不要
用 `allure-playwright` 导出的 legacy `allure` 对象**，它已标记 `@deprecated`，会被
`no-deprecated` 门禁拦下。`allure-js-commons` 是直接 devDependency，版本必须与
`allure-vitest` / `allure-playwright` 同为 3.15.0。

每个 spec 文件顶部 import 后加一个顶层 `test.beforeEach`；函数返回 `PromiseLike`，
必须 `await`：

```ts
import { expect, test } from '@playwright/test'
import { epic, feature, layer, severity } from 'allure-js-commons'

test.beforeEach(async () => {
  await epic('日程')
  await feature('e2e/calendar')
  await layer('e2e')
  await severity('normal')
})
```

新增 e2e 文件时：epic 按业务域闭集选、feature 写 `e2e/<文件名去 .spec.ts>`、layer 恒为
`e2e`、认证会话类写 `severity('critical')` 否则 `severity('normal')`。

## 5. allurerc.mjs（仓库根，配置唯一真相）

仓库根的 `allurerc.mjs` 是 Allure 3 配置唯一来源，CI 与本地都只跑
`npx allure@3 generate <结果目录> --output <报告目录> --clean`，CLI 从 cwd 读它；
**换目录执行会静默退回默认配置**，所以要么在仓库根执行，要么显式 `--config allurerc.mjs`。

- `name`：报告标题 `Daily Suite`；
- `categories`：失败归类（只影响呈现，不影响门禁）。本仓库只按状态分三桶
  （断言失败 / 执行损坏 / 用例跳过）；要按后端/前端细分时用 `messageRegex` / `traceRegex`
  匹配失败栈，**不要**新增 `labels` 字段——当前 Allure 3 的 `Category` 结构没有该字段；
- `variables`：报告顶部稳定事实，只写跨运行不变的阈值（后端 100%、前端 100%）。
- **单平台**：本仓库只有一个环境，**不声明** `environments` / `allowedEnvironments`，
  结果全落 `default`，照样能看用例；也**不设** `qualityGate.environmentsTested`。
- **`qualityGate`（已启用）**：本仓库**使用** `qualityGate`，但只有 `enabled` /
  `rules` / `use` 三个字段——**没有** `checks` / `kinds` / `max` / 顶层 `message`
  （这是早期文档的写法，Allure 3 实测不生效）。`rules` 里用 `minTestsCount: 1`
  （至少 1 条结果）与 `maxFailures: 0`（内置规则统计 failed + broken），再补一条
  自定义 `noUnknown` 规则（unknown 也判失败）；注意 `use` 一旦声明会**替换**内置
  默认清单，所以用到的内置规则要逐个列出。覆盖率 100% 不直接比较数值：前后端把
  覆盖率写成 `framework=gate` 的门禁结果（未达标即 `failed`），由 `maxFailures`
  统一判定。`generate` 写完报告后执行该门禁，未通过时打印各规则消息并以非零码退出。

## 6. CI 数据流（结果怎么产出、怎么合并）

- `backend.yml`：`uv run pytest --alluredir=allure-results --clean-alluredir`；覆盖率与
  `pip-audit` 两个门禁步骤再各调一次 `scripts/write_allure_gate_result.py` 追加
  `framework=gate` 结果并附带原始报告；`backend-allure-results` 产物在**作业末尾**上传
  （带 `if: always()`），确保两个门禁结果都进同一份产物——顺序不能改回 pytest 之后就传，
  否则 `pip-audit` 失败不会出现在报告里。
- `frontend.yml`：vitest 经 `vite.config.ts` 里注册的 `allure-vitest/reporter` 写
  `apps/web/allure-results`；playwright 经 `playwright.config.ts` 里注册的
  `allure-playwright` 写同一目录；覆盖率与 `pnpm audit` 两个门禁步骤再各调一次
  `scripts/write-allure-gate-result.mjs` 追加 `framework=gate` 结果并附带原始报告；
  合并后上传 `frontend-allure-results` 产物。
- `report.yml`：下载两份产物 → 合并到 `merged/` → 跑
  `node scripts/relabel-allure-results.mjs merged` 重写顶级分类（并把 `gate` 结果的
  时间戳挪到最后，使「质量门禁」在 Suites 树中固定排末位）→ `npx --yes allure@3
  generate merged --config allurerc.mjs --clean --output allure-report` → 上传
  `allure-report` 产物。`generate` 会执行 `qualityGate`，门禁失败时作业以非零码失败；
  历史与报告两个上传步骤都带 `if: always()`（历史额外限定 main push），保证失败报告
  仍可下载。
- 三类结果靠各自自动写的 `framework` 标签区分：`pytest`（后端）、`vitest`（前端单测）、
  `playwright`（前端 E2E）；重写脚本正是按这个标签决定顶层分类（见第 1.1 节）。
- 重写脚本零依赖、幂等，可重复执行；遇到 `framework` 缺失或不在映射内的结果文件会跳过
  并打印警告，不中断合并。

## 7. 改一处要同步改哪几处

- **改 epic 闭集**：改本文件第 1 节闭集 + 改所有用到该 epic 的测试文件（前端 53 个 spec、
  后端 9 个 test 文件、E2E 8 个 spec 按 feature 映射定位）+ 改 `allurerc.mjs` 的
  `variables` 说明。
- **改覆盖率阈值**：改项目配置里的 `fail_under` / coverage 阈值 → 同步 `allurerc.mjs`
  的 `variables` → 同步本文件里的阈值描述。
- **新增一个 `generate` 调用点**：那个作业要先装 Node 与 CLI、在仓库根执行、**一律带
  `--clean`**；结果目录要先跑 `scripts/relabel-allure-results.mjs`，否则顶层分类又会
  退回 `tests` / `@daily-suite/web…`。
- **改分类规则**：只动 `allurerc.mjs` 的 `categories`，并同步本文件第 5 节的说明。
- **新增或改动 `scripts/relabel-allure-results.mjs`**：同步本文件第 1.1 节与第 6 节的
  说明，并同步 `allurerc.mjs` 的 `variables` 里「报告顶级分类」条目；改映射时同时确认
  四类框架名（`pytest` / `vitest` / `playwright` / `gate`）仍与各来源实际写入的
  `framework` 值一致。
- **新增或改动 `scripts/write-allure-gate-result.mjs`**：同步第 1.1 节与第 6 节，并确认
  `relabel-allure-results.mjs` 的 `FRAMEWORK_TO_TOP_LEVEL` 仍把 `gate` 映射到「质量门禁」。
- **新增或改动门禁结果脚本（`scripts/write-allure-gate-result.mjs`、
  `scripts/write_allure_gate_result.py`）或 `qualityGate` 的 `rules` / `use`**：同步本节与
  第 5、6 节，并同步 `allurerc.mjs` 的 `variables`「质量门禁」条目；改判定口径时确认
  `relabel-allure-results.mjs` 的映射仍把 `gate` 归到「质量门禁」，且两个脚本产出的
  `framework` / `parentSuite` / `titlePath` 与之一致。

## 8. 本地怎么看

```shell
# 后端（apps/backend）
uv run pytest --alluredir=allure-results
# 前端（apps/web，先 export PATH 使 pnpm 可用）
pnpm exec vitest run --allure # 或按需跑单个 spec
# 仓库根生成并打开
npx allure@3 generate merged --config allurerc.mjs --clean --output allure-report
npx allure@3 open allure-report --port 8080
```

- 报告必须经 HTTP 打开（`file://` 会被跨域拦掉），`allure open` 的目录是必填参数。
- 本地只有单一环境，属于预期行为，不设环境维度；改配置后先跑一遍生成命令确认不报
  `Internal Error`（常见原因是 `allowedEnvironments` 与 `environments` 键集合不一致，
  本仓库不声明二者，故不会触发）。
