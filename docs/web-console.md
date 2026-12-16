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
- 登录与账号安全：邮箱密码登录、修改密码和退出登录。
- 用户管理：管理员创建用户、调整角色、停用或启用账号。
- 审计日志：管理员查看登录、密码修改和账号管理记录。

## 启动

使用根目录 `.env` 和 Docker Compose：

```bash
docker compose -f deploy/docker-compose.yml up --build
```

- API：`http://localhost:3000`
- 管理后台：`http://localhost:3001`

Web 服务通过 Next.js 服务端 Route Handler 代理 `/api/*` 请求到 Fastify API，转发 HttpOnly 会话 Cookie 和登录响应中的 Set-Cookie。服务级 `API_ACCESS_TOKEN` 不注入 Web 容器，也不会发送到浏览器。

如果单独启动 Web：

```bash
CHAIN_SENTINEL_API_URL=http://127.0.0.1:3000 \
CHAIN_SENTINEL_API_TOKEN=<与 API_ACCESS_TOKEN 相同的密钥> \
pnpm --filter @chainsentinel/web dev
```

## 安全边界与限制

- 生产环境 API 必须配置至少 32 个字符的 `API_ACCESS_TOKEN`。
- 支持 admin、analyst、viewer 三种角色；用户管理和审计日志仅管理员可访问。服务级 Token 仍是管理员级运维凭据，应只保存在 API 服务端。
- 登录使用数据库会话，Cookie 为 HttpOnly、SameSite=Strict；生产环境设置 Secure。停用账号会撤销其全部会话。
- Web API 代理限制单个请求体 3 MiB；具体源码包大小还由 API 和 Scanner 进一步校验。
- 当前源码提交表单提供单文件快捷录入；多文件源码包可直接使用 API。
- 不应把 Next.js 开发服务器作为生产部署方式。生产部署应构建后运行 `next start` 或使用 standalone 输出，并通过 HTTPS 反向代理访问。
