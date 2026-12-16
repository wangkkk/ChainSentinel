# ChainSentinel

**ChainSentinel** 是一个面向 EVM 智能合约的安全监控平台，目标是发现新部署合约、获取已验证源码、执行分层安全分析、归并漏洞结果，并管理负责任的漏洞披露流程。

> **项目状态：早期开发阶段。** 当前已具备手动源码提交、BullMQ 任务队列、隔离式 Slither 执行器、漏洞归一化和 PostgreSQL 持久化。CI 已验证真实重入样例检测及 API 到数据库的完整扫描链路；链上自动发现、浏览器已验证源码采集、管理后台和自动通知尚未完成。具体状态以[功能进度](docs/feature-status.md)为准。

## 项目目标

- 监控 Ethereum、BNB Smart Chain 和 Base。
- 发现合约部署，跟踪合约及代理实现合约的变化。
- 从支持的区块浏览器获取已验证源码。
- 通过统一适配接口调用多个安全分析引擎。
- 对不同引擎的告警进行关联和去重，而不是简单累加。
- 保留可核查的漏洞证据和扫描来源。
- 未经人工审核，不自动发送漏洞披露通知。

## 系统架构

```text
人工提交源码 / 后续链上自动发现
              │
              ▼
          Fastify API ───── PostgreSQL
              │                 │
              ▼                 │
          BullMQ / Redis         │
              │                 │
              ▼                 │
           扫描 Worker ◄────────┘
              │
              ▼
        Python 扫描服务
              │ 内部隔离网络
              ▼
       Slither 隔离执行器
              │
              ▼
       统一漏洞结果与证据
```

隔离执行器采用独立容器，不挂载 Docker Socket；执行容器仅加入内部网络，并设置资源限制。当前首批仅预装 Solidity 0.8.30 编译器，其他编译器版本会明确返回不支持，不会擅自使用错误版本。

## 技术栈

- TypeScript、Node.js 22、pnpm Workspace
- Fastify、BullMQ、Redis
- PostgreSQL
- Python、FastAPI
- Slither（主要静态分析引擎）
- Docker Compose
- 后续评估维护中的第二分析引擎、链监听和区块浏览器源码接口

## 快速启动

需要 Docker Engine 和 Docker Compose 插件。本地开发还需要 Node.js 22+、pnpm 9+。

1. 复制 `.env.example` 为 `.env`。
2. 修改 `.env` 中的 `POSTGRES_PASSWORD`。
3. 启动服务：

   ```bash
   docker compose -f deploy/docker-compose.yml up --build
   ```

4. 检查服务：
   - API：`http://localhost:3000/health`
   - 扫描服务：`http://localhost:8000/health`
   - 引擎列表：`http://localhost:8000/api/v1/engines`

提交源码使用 `POST /api/v1/scans`，通过 `GET /api/v1/scans/{taskId}` 查询任务状态。只有执行器、编译器和源码条件均满足时才会真正执行 Slither；否则任务会明确标记为阻塞或失败。启动服务后，可运行 `python scripts/scan-e2e.py` 验证完整扫描链路。详细说明见[API 文档](docs/api.md)。

## 文档

- [系统架构](docs/architecture.md)
- [开发环境搭建](docs/development.md)
- [配置说明](docs/configuration.md)
- [数据库设计](docs/database.md)
- [扫描流程](docs/scanning.md)
- [API 接口](docs/api.md)
- [安全原则与负责任披露](docs/security.md)
- [功能进度与路线图](docs/feature-status.md)
- [更新日志](CHANGELOG.md)

## 开发约定

- `main` 是稳定分支。
- 新功能先在 `develop` 分支开发和验证。
- 每次重要功能变更都要同步更新中文文档和功能进度。
- 只有实现和验证均达到要求，才能标记为已完成。

## 安全原则

ChainSentinel 用于防御性监控和负责任披露。不得利用本项目攻击公开合约、转移资产、干扰服务或测试未经授权的系统。所有提交源码均视为不可信输入。不得在 API 或普通扫描服务进程中直接执行不可信源码；分析工具必须运行在隔离且有资源限制的执行环境中。漏洞通知必须经过人工审核。

## 许可证

项目尚未选择开源许可证。在仓库正式添加许可证之前，默认保留所有权利。
