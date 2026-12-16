# 开发环境搭建

## 环境要求

- Docker Engine 和 Docker Compose 插件。
- 本地开发需要 Node.js 22 或更高版本，以及 pnpm 9.15.5。
- Python 3.12。
- 构建隔离 Runner 镜像需要能够访问 Python 包源和 Solidity 编译器下载源。

## 使用 Docker 启动

1. 将 `.env.example` 复制为 `.env`。
2. 修改 `.env` 中的 `POSTGRES_PASSWORD`。生产环境还必须设置 `API_ACCESS_TOKEN`；首次初始化建议同时设置 `BOOTSTRAP_ADMIN_EMAIL` 和 `BOOTSTRAP_ADMIN_PASSWORD`。
3. 执行：

   ```bash
   docker compose -f deploy/docker-compose.yml up --build
   ```

4. 检查以下地址：
   - API：`GET http://localhost:3000/health`
   - 扫描服务：`GET http://localhost:8000/health`
   - 引擎信息：`GET http://localhost:8000/api/v1/engines`

Compose 会启动 PostgreSQL、Redis、API、Worker、Python 扫描服务和隔离 Runner。Worker 在 API 健康检查通过后启动，并在自身容器中通过 Corepack 激活固定版本的 pnpm，再运行队列消费者。CI 还会在无网络的受限容器中执行真实 Slither 冒烟测试：重入样例必须检出 `reentrancy-eth`，正常样例不得出现该规则。Runner 不对宿主机发布端口，只连接内部隔离网络；它不挂载 Docker Socket，容器启用只读根文件系统、临时文件系统、丢弃 Linux capabilities、禁止提权以及 CPU/内存/进程限制。

## 首次登录与账号管理

首次启动且数据库中没有用户时，如果配置了 `BOOTSTRAP_ADMIN_EMAIL` 和 `BOOTSTRAP_ADMIN_PASSWORD`，API 会创建初始管理员。管理后台使用该账号登录；随后可在“用户管理”中创建分析员和只读账号。未配置 Bootstrap 管理员且处于开发环境时，控制台保留免登录开发模式。生产环境必须使用用户会话或服务级 Bearer Token 访问 API。

## 提交源码包

使用 `POST /api/v1/scans` 提交链、合约地址、编译器版本和源码文件。API 保存合约、源码版本和任务，并将 UUID 任务放入队列。通过 `GET /api/v1/scans/{taskId}` 查询执行状态。

当前 Runner 只预装 Solidity 0.8.30。缺少编译器版本或版本不匹配时会返回阻塞状态，不会自动下载编译器。其他版本需要经过评估后再加入镜像。

## 本地运行 API

启动 PostgreSQL 和 Redis，配置 `DATABASE_URL` 与 `REDIS_URL`，然后执行：

```bash
corepack enable
pnpm install
pnpm dev:api
```

在另一个终端使用相同环境变量启动 Worker：

```bash
pnpm --filter @chainsentinel/api dev:worker
```

本地还需要单独启动 Python 扫描服务，并配置 `RUNNER_URL` 指向隔离 Runner。

## 开发约定

- 在服务边界校验输入。
- 链相关逻辑不要散落在通用 API 处理器中。
- 不得在 API 或扫描服务进程中执行不可信 Solidity 源码。
- 每个扫描引擎都应实现独立适配器，并输出统一结果结构。
- 新增功能必须配套单元测试、集成测试和中文文档。
- 所有开发先提交到 `develop`，经过审查和验证后再合并到 `main`。

## 完整扫描链路验证

CI 会启动完整 Docker Compose 环境，并执行：

```bash
cp .env.example .env
docker compose -f deploy/docker-compose.yml up -d --build
python scripts/scan-e2e.py
```

脚本通过 API 提交一份仅用于测试的重入漏洞样例，轮询任务状态，再通过 findings API 检查漏洞是否已写入 PostgreSQL 并能正常返回。该流程已在 GitHub Actions 的完整 Docker Compose 环境中验证通过。测试结束后可执行 `docker compose -f deploy/docker-compose.yml down -v` 清理容器和测试数据；注意该命令会删除 Compose 数据卷。


## 异步 Excel 导出

Docker Compose 会启动独立的 Export Worker，并将 API 与 Worker 的 `EXPORTS_DIR` 挂载到同一个持久化卷。生产部署若使用多主机，必须将该目录替换为双方可访问的共享持久化存储，或后续接入对象存储。Export Worker 默认限制为 2 GiB 内存、1 CPU 和 64 个进程。导出文件默认 24 小时后过期；Worker 在后续任务执行时清理过期文件。环境变量见 `.env.example`。


## 异步 Excel 导出

Docker Compose 会启动独立的 Export Worker，并将 API 与 Worker 的 `EXPORTS_DIR` 挂载到同一个持久化卷。生产部署若使用多主机，必须将该目录替换为双方可访问的共享持久化存储，或后续接入对象存储。导出文件默认 24 小时后过期；Worker 在后续任务执行时清理过期文件。环境变量见 `.env.example`。


## Foundry / Echidna Runner

Fuzz Worker 将任务转发给 Scanner，再由独立 `fuzz-runner` 容器执行 Foundry 和 Echidna。Runner 使用固定 Solidity 0.8.30，覆盖用户提供的 `foundry.toml` / `echidna.yaml`，强制关闭 FFI、外部文件访问和网络访问；容器启用只读根文件系统、tmpfs、cap_drop、no-new-privileges、2 GiB 内存、1 CPU 和 128 个进程上限。用户必须提供 Foundry 测试文件和 `echidna_` 属性函数。当前只对提交的源码/测试 Harness 做本地模拟，不会自动 Fork 主网状态或发送交易。


## Oracle Cloud 部署与灾备

生产部署步骤、OCI 网络安全清单、Caddy TLS 反向代理、备份/恢复和健康检查脚本见 [deploy/oracle-cloud/README.md](../deploy/oracle-cloud/README.md)。Compose 的 API/Web 端口已绑定到主机回环地址（127.0.0.1），应由宿主机 Caddy 对外提供 HTTPS；PostgreSQL、Redis 和扫描 Runner 不对公网发布端口。

备份脚本 `scripts/backup-stack.sh` 同时备份 PostgreSQL、Redis 持久化目录和异步导出文件；恢复脚本 `scripts/restore-stack.sh` 要求显式设置 `CONFIRM_RESTORE=YES`。备份文件应加密后异地存储，`.env` 和 `AUTH_ENCRYPTION_KEY` 必须另行安全备份。


异步导出文件由 Export Worker 每小时检查过期记录和共享卷文件，即使队列暂时没有新任务，也会清理到期导出文件。
