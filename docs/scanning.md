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
| Mythril | 已实现，待 CI 验证 | 独立 Python 3.10 / Mythril 0.24.8 Runner；deep profile 可选启用；仅支持 solc 0.8.30，资源开销较大 |
| 自定义漏洞规则 | 已实现，待 CI 验证 | 声明式 AST 规则、CRUD、试跑历史、扫描 Worker 自动加载；支持成员访问和函数调用匹配 |
| 漏洞基准测试库 | 已实现，待 CI 验证 | 固定 Slither 0.11.6 / Solidity 0.8.30 基准集，含 9 个漏洞类别样例和 safe baseline；CI 真实 Runner 容器逐条验证 detector 与严重程度 |
| 历史区块回溯 | CI 已验证 | 使用模拟 RPC 完成有限区块范围任务；真实主网验证目前只覆盖 RPC 只读连通性 |
| 实时区块监控 | CI 已验证 | 模拟 RPC 端到端测试覆盖持续追块、部署发现、源码 outbox 和代理关系 |
| Sourcify / Etherscan 源码采集 | CI 已验证 | 单合约按需查询 Sourcify；新发现合约通过 outbox 和独立 Worker 限速查询 Etherscan，保存源码后自动创建扫描任务 |
| 代理 / 实现合约跟踪 | CI 已验证 | 模拟 RPC 端到端测试覆盖 EIP-1167 Minimal Proxy 检测、实现地址记录和实现合约档案 |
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
- [x] 实时区块监控、链重组回退与模拟链 E2E
- [x] Sourcify 按需查询、Etherscan 自动采集 outbox 和 Source Worker
- [x] EIP-1967、Beacon、EIP-1167 代理识别与实现合约跟踪

### M3：分析能力
- [x] Wake 第二分析引擎（隔离容器真实检测和扫描入库端到端 CI 已通过）
- [x] Mythril 独立 Runner 和 deep profile（待真实容器检测 CI）
- [ ] 自定义规则引擎与规则管理
- [x] Slither 漏洞检测基准集（9 类样例 + safe baseline，待 CI 真实容器验证）

### M4：管理与运营
- [x] 合约档案、漏洞统计 API
- [ ] Next.js 管理后台和人工审核界面
- [x] Excel 导出（多工作表 XLSX 单元测试和端到端下载检查通过）
- [ ] 人工审批后的 Email / Telegram 通知
- [ ] 认证、权限和运维配置

以上状态按实际代码和测试更新。单个模块的测试通过，不等于完整产品功能已经完成。
