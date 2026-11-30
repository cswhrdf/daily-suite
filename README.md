# daily-suite

家庭自用的工具合集，前后端分离 Monorepo：一个账号统一管理便签、待办、日程与标签，数据只存在自己的服务器上。

## 功能

- **便签**：自定义底色、置顶、归档、拖拽排序，可一键转为待办。
- **待办**：待处理 / 进行中 / 已完成三态，支持优先级、截止时间、标签、一层子任务与重复规则。
- **日程**：以半开区间表达占用时间，支持颜色标记与按时间范围查询；日历提醒由 Celery 后台任务处理。
- **标签**：便签与待办共用同一套标签，可按标签筛选。
- **全局搜索**：一次跨便签、待办、日程检索，按类型分组返回。
- **首页聚合**：一次请求返回当天到期与逾期待办、当天日程、最近便签与当月月历标记。
- **富文本笔记**：尚未实现，`nh3` / `pillow` 依赖已预留。

后端为 Django + DRF + Celery + PostgreSQL + Redis，前端为 Vue 3 + TypeScript + Vuetify；技术栈、目录结构与设计取舍见 [docs/architecture.md](docs/architecture.md)。

## 快速开始

环境要求：Python 3.12 + [uv](https://docs.astral.sh/uv/)、Node ≥ 26 + [pnpm](https://pnpm.io/) 12、Docker + Docker Compose。

后端（`apps/backend`）：

```bash
uv sync --locked
uv run pytest
```

前端（仓库根）：

```bash
pnpm install --frozen-lockfile
pnpm run dev        # Vite dev server，/api 代理到 127.0.0.1:8000
```

完整的本地开发步骤、环境变量与常见问题见 [docs/getting-started.md](docs/getting-started.md)。

## 容器部署配置

### 前置：准备 `.env`

```bash
cp .env.example .env
```

按 `.env.example` 的注释填写。以下是最小可用示例，尖括号内为占位符，务必替换：

```dotenv
DJANGO_SECRET_KEY=<python -c 'import secrets; print(secrets.token_urlsafe(64))' 的输出>
DJANGO_DEBUG=false
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1
DJANGO_CSRF_TRUSTED_ORIGINS=http://localhost:8080
DJANGO_SECURE_SSL_REDIRECT=false

POSTGRES_DB=daily_suite
POSTGRES_USER=daily_suite
POSTGRES_PASSWORD=<强密码>
POSTGRES_HOST=postgres
POSTGRES_PORT=5432

REDIS_PASSWORD=<强密码>
REDIS_URL=redis://:<REDIS_PASSWORD>@redis:6379/0
```

`DJANGO_SECRET_KEY`、`POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_HOST`、`REDIS_PASSWORD`、`REDIS_URL` 都没有默认值，缺一项容器就起不来。

### 基础部署

```bash
docker compose -f docker-compose.infra.yml -f docker-compose.yml up -d
```

两个 compose 文件必须一起带上：`docker-compose.infra.yml` 创建 `home-toolkit-net` 网络并提供 postgres / redis，应用文件以 `external` 方式引用它们；只解析应用文件会报 `depends on undefined service`。

启动后唯一入口是 nginx，且只绑定宿主机回环 `127.0.0.1:8080`，不对局域网或公网发布。

### 公网访问（Cloudflare Tunnel）

在 `.env` 填 `CF_TUNNEL_TOKEN`（Cloudflare Zero Trust → Networks → Tunnels 的隧道详情页复制），然后：

```bash
docker compose -f docker-compose.infra.yml -f docker-compose.yml --profile tunnel up -d
```

cloudflared 只建立出站连接，源站无需公网 IP 或端口映射；Tunnel 的 Public Hostname 指向 `http://nginx:80`。

### 内网 HTTPS（Caddy + DNS-01）

Refresh Token 走 `Secure` Cookie，内网纯 http 下浏览器不会回传，因此内网也需要 HTTPS 入口。在 `.env` 填：

- `APP_DOMAIN`：单域名，如 `app.example.com`，DNS 已托管在 Cloudflare；
- `CF_API_TOKEN`：Cloudflare API Token，权限 `Zone.DNS Edit`，作用域限定该 zone。

然后：

```bash
docker compose -f docker-compose.infra.yml -f docker-compose.yml --profile tls up -d
```

宿主 `443` 需空闲。`docker/caddy.Dockerfile` 用 xcaddy 编进了 `caddy-dns/cloudflare`，官方镜像不含该插件，不要换回 `caddy:2-alpine`。

启用 HTTPS 入口后，记得把访问域名加进 `DJANGO_ALLOWED_HOSTS` 与 `DJANGO_CSRF_TRUSTED_ORIGINS`（后者必须带 `https://` 前缀），并按需把 `DJANGO_SECURE_SSL_REDIRECT` 设为 `true`。

部署细节、健康检查、数据卷与运维注意事项见 [docs/deployment.md](docs/deployment.md)。

## 质量门禁

后端 ruff / mypy / pytest（覆盖率 100%，含分支）/ deptry，前端 eslint / stylelint / vue-tsc / vitest，前端各项统一 `--max-warnings 0`。逐项说明见 [docs/quality-gates.md](docs/quality-gates.md)。

## 文档导航

- [CONTRIBUTING.md](CONTRIBUTING.md)：贡献流程、代码风格、提交规范。
- [AGENTS.md](AGENTS.md)：AI 编码代理的仓库级指引。
- [docs/getting-started.md](docs/getting-started.md)：快速开始与本地开发。
- [docs/deployment.md](docs/deployment.md)：容器部署配置与运维。
- [docs/architecture.md](docs/architecture.md)：架构与关键约定、易踩的坑。
- [docs/quality-gates.md](docs/quality-gates.md)：质量门禁。
- [docs/ci-cd.md](docs/ci-cd.md)：CI/CD 流水线。
- [docs/base-image-updates.md](docs/base-image-updates.md)：基础镜像更新自动化。
