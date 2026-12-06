# 质量门禁

提交前必须在本地跑通并保持全绿，CI 会用相同门禁校验，任一项失败即阻断合并。命令速查见 [快速开始与本地开发](getting-started.md)，CI 对应关系见 [CI/CD 流水线](ci-cd.md)。

## 后端

后端配置在 `apps/backend/pyproject.toml` 等处，四项门禁各自职责如下。

### ruff（lint）

- `uv run ruff check .`
- `select=["ALL"]`，即开启全部规则。
- 因为中文 docstring 使用全角句号，`D400`／`D415`／`RUF001-003` 等已豁免。
- **新增 docstring／注释也用中文 + 全角标点**，不要引入 ASCII 风格破坏一致性。

### mypy（类型检查）

- `uv run mypy`
- `strict=true`，并启用 `mypy_django_plugin` 与 `mypy_drf_plugin`。
- `files=["config", "core", "tags", "stickynotes", "todos", "events", "notes", "plugins", "dashboard", "tests"]`。

### pytest（测试 + 覆盖率）

- `uv run pytest`
- 覆盖率门槛 `fail_under=100`，且 `branch=true`，即分支覆盖也计入。
- 需要显式指定覆盖率口径时使用：

```bash
uv run pytest --cov=config --cov=core --cov=tags --cov=stickynotes --cov=todos --cov=events --cov=notes --cov=plugins --cov=dashboard --cov-fail-under=100
```

- 脚手架文件（`manage`／`asgi`／`wsgi`／`celery`／`settings`）在 `omit` 列表中，不计入覆盖率。
- 交互式跑单个测试时可以省略 `--cov` 参数。

### deptry（依赖审计）

- `uv run deptry .`
- `per_rule_ignores` 中已登记「命令行调用、settings 字符串路径、预留依赖、测试专用」等间接依赖。
- 新增依赖被 `DEP002` 误报时，按同样方式登记并注明理由，**不要直接删依赖**。

## 前端

前端配置在仓库根与 `apps/web` 下，ESLint（flat config）、Prettier、Stylelint 组合使用。

| 命令 | 作用 |
| --- | --- |
| `pnpm run lint` | ESLint |
| `pnpm run lint:style` | Stylelint |
| `pnpm run typecheck` | vue-tsc 类型检查 |
| `pnpm run test` | vitest 单元测试 |

- eslint／stylelint／vue-tsc／vitest 一律 `--max-warnings 0`，任何警告都视为失败。
- vitest 覆盖率 100% 为硬门禁。

## UI 样式约定

- **对话框与卡片圆角必须统一**：使用 `rounded="lg"`。
- 移动端全屏面板使用 `'0'`。
- 禁止使用 `rounded="xl"` 等过大圆角，避免观感突兀；新增弹窗也沿用该约定。

## 其他硬性要求

- 密钥与本地环境文件（`.env`）不要提交。
- 提交信息用中文、简洁、动词开头；一个提交只做一件事。
