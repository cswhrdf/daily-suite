# 快速开始与本地开发

本文覆盖本地环境准备、前后端开发流程与常用命令速查。部署相关见 [容器部署](deployment.md)，架构与约定见 [架构与关键约定](architecture.md)，门禁细节见 [质量门禁](quality-gates.md)。

## 环境要求

| 依赖 | 版本／说明 |
| --- | --- |
| Python | 3.12，依赖由 [uv](https://docs.astral.sh/uv/) 管理 |
| Node | ≥ 26 |
| pnpm | 12 |
| Docker + Docker Compose | 可选，用于跑完整集成环境 |

## 后端本地开发

后端是 Django 项目，位于 `apps/backend`，由 uv 管理（`pyproject.toml` + `uv.lock`）。

```bash
cd apps/backend
uv sync --locked        # 安装依赖（锁文件 uv.lock）
uv run pytest           # 测试（自带覆盖率门禁）
```

也可以从仓库根直接用 `--directory` 指定后端目录：

```bash
uv --directory apps/backend run pytest
```

后端常用命令：

| 命令 | 作用 |
| --- | --- |
| `uv sync --locked` | 按锁文件安装依赖 |
| `uv run ruff check .` | lint |
| `uv run mypy` | 类型检查（strict） |
| `uv run pytest` | 测试（覆盖率门禁，分支覆盖也计入） |
| `uv run deptry .` | 依赖审计 |

需要完整覆盖率口径时，使用：

```bash
uv run pytest --cov=config --cov=core --cov=tags --cov=stickynotes --cov=todos --cov=events --cov=notes --cov=plugins --cov=dashboard --cov-fail-under=100
```

交互式跑单个测试时可以省略 `--cov` 参数。

## 前端本地开发

前端位于 `apps/web`，是 pnpm workspace 成员，**锁文件 `pnpm-lock.yaml` 在仓库根**，因此安装命令在仓库根执行：

```bash
pnpm install --frozen-lockfile   # 安装（锁文件在仓库根）
pnpm run dev                     # Vite dev server，/api 代理到 127.0.0.1:8000
```

构建：

```bash
pnpm run build
```

注意：`pnpm` 需要已在 `PATH` 中（本机 WSL 若未安装，可参考 `.vscode/tasks.json` 里的绝对路径）；安装必须带 `--frozen-lockfile`。

## 用容器跑整套环境（可选）

基础设施与应用是两份独立编排，需要合并启动：

```bash
docker compose -f docker-compose.infra.yml -f docker-compose.yml up -d
# 公网隧道追加 --profile tunnel；内网证书追加 --profile tls
```

编排细节、`.env` 配置与三种部署形态见 [容器部署](deployment.md)。

## 质量门禁命令速查

提交前请在本地跑通并保持全绿，CI 会用相同门禁校验。

后端：

```bash
uv run ruff check .
uv run mypy
uv run pytest
uv run deptry .
```

前端（仓库根）：

```bash
pnpm run lint
pnpm run lint:style
pnpm run typecheck
pnpm run test
```

各门禁的作用、豁免项与口径见 [质量门禁](quality-gates.md)；CI 对应关系见 [CI/CD 流水线](ci-cd.md)。

## 提交前检查

- 本地质量门禁全部通过。
- 提交信息用中文、简洁、动词开头，一个提交只做一件事。
- 密钥与本地环境文件（`.env`）不要提交，`.env` 已在 `.gitignore` 中。
