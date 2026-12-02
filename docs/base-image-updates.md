# 基础镜像更新自动化

目标：让基础镜像的版本与 digest 更新自动化，同时保证 Trivy 扫到的镜像列表永远与各 Dockerfile 的 `FROM` 一致。

相关文档：[CI/CD 流水线](ci-cd.md) ｜ [容器部署](deployment.md)

## 单一事实来源

- 镜像来源有两处：`docker/backend.Dockerfile` 与 `docker/caddy.Dockerfile` 的 `FROM` 行。caddy 为 xcaddy 自建镜像，builder 与 runtime 两个 `FROM` 都会纳入扫描。
- nginx 用官方镜像，`docker/nginx.conf` 与前端 `apps/web/dist` 都以只读挂载提供，因此没有自建的前端镜像 Dockerfile。
- `docker-compose.yml` 是本地开发专用编排，不作为生产安全门禁的镜像事实来源；其中 `nginx` 服务的 `image` 不参与 Trivy 镜像扫描，生产部署配置建立后再另行纳入。
- `security.yml` 的 `trivy-image` 矩阵不再手写，由 `base-images` job 调用 `.github/scripts/base_images.py` 解析上述两个 Dockerfile 的 `FROM` 后经 `fromJSON` 注入。
- 因此**改镜像只需改这两个 Dockerfile 的 `FROM`，workflow 自动跟随**。

## `FROM` 必须是字面量

- 不要写成 `python:${PYTHON_VERSION}-slim-bookworm` 这类变量形式，否则自动加 digest 的工具无法可靠改写。
- 版本升级直接改 `FROM` 行（由 Renovate 开 PR）。

## Renovate 负责 docker

- `renovate.json` 只启用 `dockerfile` manager。
- `docker:pinDigests` 会把 `FROM` 固定为 `tag@sha256:<digest>` 并持续更新 digest，从而捕获「tag 不变但上游重建镜像」的场景。
- `docker/backend.Dockerfile` 与 `docker/caddy.Dockerfile` 的 `FROM` 均已放开自动更新（caddy 的 builder 与 runtime 两个 `FROM` 都会固定 digest）。
- 以下位置已显式关闭，保持人工维护：
  - `# syntax=` 引用的 `docker/dockerfile`
  - `COPY --from` 的 uv 镜像
- `docker-compose.yml` 属本地开发编排，且其 nginx 镜像不进入 Trivy 镜像矩阵，因此无需纳入自动 digest 更新；生产部署配置建立后再评估。

## 与 Dependabot 的分工

| 工具 | 负责范围 |
| --- | --- |
| Dependabot | uv、npm、github-actions |
| Renovate | 仅 Dockerfile 的 `FROM`（pin digest + digest 更新） |

- `dependabot-auto-approve.yml` 的兼容性评分门禁不变。
- Renovate PR 的 actor 不是 `dependabot[bot]`，因此不会被自动 approve／merge，需人工评审。

## 首次接入步骤

1. 打开 <https://github.com/apps/renovate>，Install 并授权 `cswhrdf/daily-suite`（public 仓库免费）。
2. 安装后 Renovate 直接读取仓库根 `renovate.json`；若仍出现 `Configure Renovate` onboarding PR（已有配置时通常不会），确认其内容与仓库配置一致后合并即可。
3. 首次运行会创建 `Dependency Dashboard` issue，勾选其中的 “Check this box to trigger a Renovate run” 可立即触发，无需等到周一。
4. 首次 PR 预期是 `chore(docker) Update python:3.12-slim-bookworm digest ...` 一类，只改 Dockerfile 的 `FROM`；合并后 `security.yml` 的 `base-images` 会自动把它带进 Trivy 扫描。

## 本地校验

列出将扫描的镜像：

```bash
python3 .github/scripts/base_images.py
```

解析逻辑单测：

```bash
python3 -m unittest discover -s .github/scripts -p "test_*.py" -v
```

## 修改时要注意

- 新增或更换基础镜像：改 Dockerfile 的 `FROM` 行即可（nginx 仍由本地 compose 引用官方浮动 tag，其变更不触发 Trivy 镜像扫描），不要手工往 `security.yml` 里补矩阵。
- 若某处确实需要变量化或静态 tag（如 `# syntax=` 引用的 `docker/dockerfile` 与 `COPY --from` 的 uv 镜像），保持其 Renovate 关闭状态，并在评审时人工确认。
- Trivy 命中的结果当前只通过退出码阻断流水线，未上传 SARIF，详见 [CI/CD 流水线](ci-cd.md) 的权限说明。
