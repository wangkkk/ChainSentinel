# 管理后台

## 页面

管理后台位于 `apps/web`，基于 Next.js App Router 和 React。当前提供：

- 总览：合约、部署、扫描、漏洞总量，漏洞严重程度和链分布。
- 合约档案：分页列表和地址搜索。
- 漏洞列表：查看标准化漏洞及源码位置。
- 扫描任务：提交单文件 Solidity 源码并查看扫描历史，可选择标准分析或追加 Mythril 的深度分析。
- 链上发现：创建历史回溯任务，查看进度，暂停、恢复或取消任务。
- 自定义规则：创建成员访问规则、查看规则并启用/停用。
- Excel：从顶部操作区下载多工作表 XLSX。

## 启动

使用根目录 `.env` 和 Docker Compose：

```bash
docker compose -f deploy/docker-compose.yml up --build
```

- API：`http://localhost:3000`
- 管理后台：`http://localhost:3001`

Web 服务通过 Next.js 服务端 Route Handler 代理 `/api/*` 请求到 Fastify API。配置了 `API_ACCESS_TOKEN` 时，Token 仅存在 Web 服务端环境变量 `CHAIN_SENTINEL_API_TOKEN`，不会发送到浏览器。

如果单独启动 Web：

```bash
CHAIN_SENTINEL_API_URL=http://127.0.0.1:3000 \
CHAIN_SENTINEL_API_TOKEN=<与 API_ACCESS_TOKEN 相同的密钥> \
pnpm --filter @chainsentinel/web dev
```

## 安全边界与限制

- 生产环境 API 必须配置至少 32 个字符的 `API_ACCESS_TOKEN`。
- 当前是单一服务级 Token，不支持多用户登录、角色权限、用户隔离和细粒度操作审计。
- Web API 代理限制单个请求体 3 MiB；具体源码包大小还由 API 和 Scanner 进一步校验。
- 当前源码提交表单提供单文件快捷录入；多文件源码包可直接使用 API。
- 不应把 Next.js 开发服务器作为生产部署方式。生产部署应构建后运行 `next start` 或使用 standalone 输出，并通过 HTTPS 反向代理访问。
