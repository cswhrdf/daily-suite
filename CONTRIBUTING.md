# 贡献指南

## 环境准备

- 后端：Python 3.12 + [uv](https://docs.astral.sh/uv/)，在 `apps/backend` 下 `uv sync --locked`（锁文件 `uv.lock`）。
- 前端：Node ≥ 26 + [pnpm](https://pnpm.io/) 12，在仓库根 `pnpm install --frozen-lockfile`（锁文件 `pnpm-lock.yaml` 在根）。
- 基础设施（可选）：Docker + Docker Compose，用于跑完整集成环境。

安装、`.env` 配置、启动开发服务器与常见问题的完整步骤见 [docs/getting-started.md](docs/getting-started.md)。日常命令速查：

```bash
# 后端（apps/backend）
uv run ruff check . && uv run mypy && uv run pytest && uv run deptry .
# 前端（仓库根）
pnpm run lint && pnpm run lint:style && pnpm run typecheck && pnpm run test
```

## 代码风格

- 后端：ruff `select=["ALL"]`；docstring 与注释一律使用**中文 + 全角标点**（`D400`/`D415`/`RUF001-003` 等已豁免）。
- 前端：ESLint（flat config）+ Prettier + Stylelint；统一 `--max-warnings 0`。

## 测试与质量门禁

提交前请在本地跑通并保持全绿：后端 ruff、mypy、pytest（覆盖率 100%，含分支）、deptry；前端 eslint、stylelint、vue-tsc、vitest。CI 以相同门禁校验，任一项失败即阻断合并。

各项门禁的配置位置、豁免规则与常见报错处理见 [docs/quality-gates.md](docs/quality-gates.md)。

## CI/CD 流水线

配置全部在 `.github/`。workflow 里的命令与本地脚本一一对应，改任一侧都要同步另一侧。

| Workflow | 触发 | 作用 |
| --- | --- | --- |
| `backend.yml` | `apps/backend/**` 的推送（`main`）/ PR，可手动 | ruff → mypy → pytest（100% 覆盖率）→ `pip-audit` → `bandit` → deptry |
| `frontend.yml` | `apps/web/**`、锁文件、根 `package.json` 的推送（`main`）/ PR，可手动 | eslint → stylelint → vue-tsc → vitest（100% 覆盖率）→ Playwright E2E → `pnpm audit` |
| `report.yml` | Backend / Frontend CI 结束后，可手动 | 合并前后端 `allure-results` 并生成 Allure 报告 artifact |
| `security.yml` | 推送 `main`、依赖与 `docker/**` 变更的 PR、每周一、手动 | Trivy（fs / image）、gitleaks 扫完整历史，命中即失败 |
| `dependency-review.yml` | PR → `main` | 只看本 PR 新引入/升级的依赖，`high` 及以上阻断 |
| `dependabot-auto-approve.yml` | `dependabot[bot]` 的 PR | 兼容性评分达阈值且非 major 时自动 approve 并开启 auto-merge |
| `dependabot.yml` | 每周一 04:00（Asia/Shanghai） | 更新 uv、npm（含 pnpm workspace）、github-actions |

触发条件、各 workflow 的完整命令、需要配置的 Secrets / Variables、Renovate 与权限设置见 [docs/ci-cd.md](docs/ci-cd.md)。基础镜像的 digest 固定与升级流程见 [docs/base-image-updates.md](docs/base-image-updates.md)。

## 提交规范

- 提交信息用中文、简洁、动词开头，描述本次改动（例如「完成 XXX」「修复 XXX」）。
- 一个提交只做一件事，不要把无关改动混在一起。
- 密钥与本地环境文件（`.env`）不要提交（已在 `.gitignore` 中）。

## Pull Request 流程

1. 从 `dev` 拉出新分支（如 `feature/xxx`、`fix/xxx`）。
2. 本地跑完上述质量门禁。
3. 提交并推送，创建 PR；CI 全绿后再请求合并。

## 目录约定

- 后端业务代码按功能域拆为 `apps/backend` 下的多个 app：`core`（共享基类/排序/行锁/OpenAPI 工厂）、`tags`、`stickynotes`、`todos`、`events`、`notes`、`plugins`、`dashboard`（首页聚合与全局搜索）；项目配置在 `apps/backend/config/`（settings 拆为 `base`/`dev`/`prod`/`test`）。
- 前端代码在 `apps/web/src/`。
- 部署编排与镜像在 `docker/`、`docker-compose*.yml`。
