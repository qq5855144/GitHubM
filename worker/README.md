# GitHubM Stats Worker

全网访问量统计的 Cloudflare Worker。

## 统计口径

- 单一「访问量」指标，不再区分 PV / UV
- 同一 GitHub 账号 30 分钟内只计 1 次
- 不记录路径、IP、登录名或明文 Token
- 计数存储在 Durable Object SQLite 中，不需要单独创建 D1 数据库

## 接口

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/health` | 无 | 健康检查 |
| POST | `/v1/hit` | GitHub Token | 上报一次访问 |
| GET | `/v1/summary?days=7` | GitHub Token | 读取统计 |
| GET | `/v1/export?days=365` | `STATS_SECRET` | 私有仓库归档导出 |
| GET | `/v1/issue-attachments` | 无 | 查询公开附件存储是否已启用 |
| POST | `/v1/issue-attachments` | GitHub Token | 为公开仓库的 Issue 上传文件 |
| GET / HEAD | `/v1/issue-attachments/<id>/<filename>` | 无 | 读取公开附件，视频支持 Range |

## Issue 附件

已登录用户可从 GitHubM 为公开仓库的 Issue 或评论上传附件。Worker 通过 GitHub API 校验用户身份和议题状态，将文件保存在 R2。单文件最多 25 MB，每个 GitHub 账号每天最多上传 100 个文件、合计 250 MB。公开附件可直接通过链接访问，仓库切为私有后需要从 R2 删除曾公开上传的附件，才能撤销这些链接。私有和内部仓库的附件继续使用仓库文件 API。

官方构建默认连接下方的 Pages 入口。自建时可在前端构建中设置 `VITE_ISSUE_ATTACHMENTS_API_URL` 指向自己部署的 HTTPS 源。

## 环境变量 / Secret

| 名称 | 说明 |
|---|---|
| `STATS_SECRET` | 用户 ID 哈希盐，同时用于 `/v1/export` 鉴权 |

`STATS_SECRET` 至少 32 个字符。

## 部署

GitHub Actions 工作流：`.github/workflows/deploy-stats-worker.yml`

需要的仓库 Secrets：

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `STATS_SECRET`

Cloudflare API Token 需要：

- Account → Workers Scripts → Edit
- Account → Workers R2 Storage → Edit（首次创建 R2 存储桶时需要）

在 Cloudflare 账号启用 R2。部署工作流会检查并创建 `githubm-issue-attachments` 存储桶。手动部署前运行 `npx wrangler r2 bucket create githubm-issue-attachments` 创建存储桶。部署后 `GET /v1/issue-attachments` 应返回 `{"available":true}`。

本地部署：

```bash
npm install
npx wrangler deploy
```

## 线上入口

Worker 本身使用：

```text
githubm-stats
```

由于当前 Cloudflare 账号的 `workers.dev` 路由异常（最小 Worker 也返回 `1101`），线上通过一个 Cloudflare Pages 项目做 Service Binding 透明代理：

```text
https://githubm-stats-pages.pages.dev
```

Pages 项目配置在 `../stats-pages/`，自带 `*.pages.dev` 子域名，不依赖自定义域名。
