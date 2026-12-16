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
| 单区块合约发现核心 | CI 已验证 | 顶层 CREATE、trace_block、debug callTracer 回退、代码存在性检查；单元测试通过 |
| 历史发现任务 API / Worker | CI 已验证 | 本地模拟 RPC 端到端测试覆盖任务创建、链 ID 校验、部署发现、持久化和任务完成 |
| Wake 第二静态分析引擎 | CI 已验证 | 独立容器、JSON 输出解析、统一 Finding；真实 tx-origin 检测及扫描入库端到端测试通过 |
| Mythril | 尚未实现 | 尚无可运行适配器 |
| 自定义漏洞规则 | 尚未实现 | 尚无规则管理与执行器 |
| 漏洞基准测试库 | 部分实现 | 当前真实验证以 Slither 重入和 Wake tx.origin 样例为主，需扩展多类别规则夹具 |
| 历史区块回溯 | CI 已验证 | 使用模拟 RPC 完成有限区块范围任务；真实主网验证目前只覆盖 RPC 只读连通性 |
| 实时区块监控 | 已实现，E2E 修复中 | 独立进程、确认数、安全游标、区块哈希检查和重组回退；首次模拟链 E2E 暴露 Compose 环境变量传递问题，正在修复 |
| Sourcify / Etherscan 源码采集 | 已实现，待 CI 验证 | 按链 ID 和地址查询 Sourcify API v2，未命中时可回退 Etherscan API V2；限制文件数、路径和源码包大小 |
| 代理 / 实现合约跟踪 | 已实现，待 CI 验证 | Source Worker 只读检测 EIP-1967 implementation slot、Beacon implementation() 和 EIP-1167 Minimal Proxy；关系写入独立表 |
| 合约档案与统计 API | CI 已验证 | 合约分页筛选、详情档案、部署/扫描/漏洞记录和汇总统计已纳入发现端到端测试 |
| Excel 导出 | CI 已验证 | 多工作表 XLSX 同步导出；工作簿单元测试和端到端下载检查通过 |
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
- [x] 单区块发现核心和 trace 能力降级标记
- [x] 历史区块任务 API、Worker 和任务级断点续扫
- [x] 实时区块监控代码与基础单元测试（待完整模拟链 E2E）
- [x] Sourcify / Etherscan 已验证源码读取适配器与扫描任务 API（待 CI 验证）
- [ ] 代理及实现合约跟踪

### M3：分析能力
- [x] Wake 第二分析引擎（隔离容器真实检测和扫描入库端到端 CI 已通过）
- [ ] Mythril 深度分析
- [ ] 自定义规则引擎与规则管理
- [ ] 多类别漏洞基准测试库

### M4：管理与运营
- [x] 合约档案、漏洞统计 API
- [ ] Next.js 管理后台和人工审核界面
- [x] Excel 导出（多工作表 XLSX 单元测试和端到端下载检查通过）
- [ ] 人工审批后的 Email / Telegram 通知
- [ ] 认证、权限和运维配置

以上状态按实际代码和测试更新。单个模块的测试通过，不等于完整产品功能已经完成。
