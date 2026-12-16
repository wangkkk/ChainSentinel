# 功能进度

最后更新：2026-12-16

本文件是项目实现状态的唯一记录。只有代码实现并通过对应测试后，才能标记为已验证；模块级测试不代表完整业务流程已接通。

| 功能 | 状态 | 说明 |
|---|---|---|
| 私有仓库与 develop 工作流 | 已完成 | 所有新开发先进入 develop |
| Monorepo 基础结构 | 已完成 | pnpm workspace 和共享类型包 |
| Fastify API | 初步实现 | 健康检查、链目录、源码提交、任务状态和漏洞查询 |
| PostgreSQL / Redis / BullMQ | 初步实现 | 数据库、队列和 Worker 基础链路已建立 |
| 源码包接收 | 初步实现 | 限制文件数量、路径和大小；手动提交源码不等于浏览器已验证源码 |
| 隔离 Slither Runner | CI 已验证 | 真实 Runner 容器可检测重入样例；多文件入口测试通过 |
| 漏洞归一化与证据持久化 | CI 已验证 | PostgreSQL 集成测试覆盖跨引擎去重、证据和事务回滚 |
| 主网 RPC 连通性 | CI 已验证 | Ethereum、BNB Chain、Base 只读查询 chain ID 和区块高度 |
| API 到数据库扫描闭环 | CI 已验证 | API、BullMQ、Worker、Scanner、Runner、PostgreSQL 端到端测试通过 |
| 单区块合约发现核心 | 已实现，待 CI 验证 | 顶层 CREATE、trace_block、debug callTracer 回退、代码存在性检查；尚未接入任务调度和持久化 |
| 历史发现任务数据模型 | 已实现，待 CI 验证 | 新增 discovery_jobs、chain_cursors、contract_deployments 迁移 |
| Wake / Mythril | 尚未实现 | 尚无可运行适配器 |
| 自定义漏洞规则 | 尚未实现 | 尚无规则管理与执行器 |
| 漏洞基准测试库 | 部分实现 | 当前真实验证以 Slither 重入样例为主，需扩展多类别规则夹具 |
| 历史区块回溯 / 实时监听 | 尚未实现 | 发现模块尚未接入 BullMQ 和持续调度 |
| Sourcify / Etherscan 源码采集 | 尚未实现 | 尚无实际业务适配器 |
| 代理 / 实现合约跟踪 | 尚未实现 | 尚未识别 EIP-1967、Beacon、Minimal Proxy |
| 合约档案与统计 API | 尚未实现 | 现有接口仅覆盖扫描任务和漏洞结果 |
| Excel 导出 | 尚未实现 | 尚无导出任务和工作簿 |
| Next.js 管理后台 | 尚未实现 | 尚未开始 |
| API 身份认证与限流 | 尚未实现 | 完成前不得直接向公网开放 |
| Email / Telegram 披露通知 | 尚未实现 | 必须人工审批，默认关闭 |

## 里程碑

### M0：仓库基础
- [x] Monorepo、API、共享类型和基础设施
- [x] 数据库迁移执行器
- [x] 中文架构、开发、配置、API、数据库、扫描和安全文档

### M1：可工作的扫描闭环
- [x] 源码包接收、队列、Worker 和扫描服务
- [x] 隔离 Slither Runner 与真实容器检测
- [x] API / Worker / Scanner / Runner / PostgreSQL 端到端测试

### M2：链上自动发现
- [x] 单区块发现核心和 trace 能力降级标记（待 CI 验证）
- [x] 历史任务、链游标和部署记录数据模型（待 CI 验证）
- [ ] 历史区块任务 API、Worker 和断点续扫
- [ ] 实时区块监听、确认数与链重组处理
- [ ] 浏览器已验证源码采集
- [ ] 代理及实现合约跟踪

### M3：分析能力
- [ ] 第二分析引擎 Wake
- [ ] Mythril 深度分析
- [ ] 自定义规则引擎与规则管理
- [ ] 多类别漏洞基准测试库

### M4：管理与运营
- [ ] 合约档案、漏洞统计和审核界面
- [ ] Excel 导出
- [ ] 人工审批后的 Email / Telegram 通知
- [ ] 认证、权限和运维配置

以上状态按实际代码和测试更新。单个模块的测试通过，不等于完整产品功能已经完成。
