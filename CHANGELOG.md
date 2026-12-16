# 更新日志

项目重要变更记录。

## 未发布 - 2026-12-16

### 新增

- 漏洞标准分类、引擎无关指纹、事务性漏洞与证据持久化。
- 独立 Slither Runner、Wake Runner 和 Mythril Runner，统一解析引擎输出并保留原始证据。Mythril 只在 deep profile 中按需启用。
- 历史区块发现任务 API 和 Worker，支持 Ethereum、BNB Chain、Base 指定区块范围回溯、分批处理、任务游标和 trace 能力降级标记。
- 实时区块监控进程，支持确认数、安全游标、区块哈希检查和链重组回退。
- 合约档案分页/详情 API、部署与扫描历史查询、严重程度和链分布统计 API。
- 多工作表 XLSX 导出，包含概览、合约档案、部署记录、漏洞记录和扫描历史，并防止公式注入。
- Sourcify API v2 与 Etherscan API V2 已验证源码读取适配器，支持多文件 Solidity 源码包规范化及安全限制。
- 新合约发现后写入数据库源码采集 outbox，由独立 Worker 按配置限速调用 Etherscan API V2；未配置 API Key 时明确标记为 `not_configured`。
- 新增按链 ID 和地址获取已验证源码并创建扫描任务的 API。

### 新增

- Source Worker 通过只读 JSON-RPC 检测 EIP-1967 implementation slot、Beacon implementation() 和 EIP-1167 Minimal Proxy，记录代理与实现合约关系，并将实现合约加入源码采集流程。

### 新增

- Slither 漏洞检测基准集，覆盖 9 类常见漏洞并包含 safe baseline；CI 在真实 Runner 容器中验证 detector ID 和严重程度。
- Mythril 0.24.8 独立 Runner，使用 Python 3.10 和 solc 0.8.30；新增 `standard` / `deep` 分析配置，深度分析可选追加 Mythril，默认不启动以控制资源开销。

### 验证

- API、BullMQ Worker、Scanner、Slither/Wake Runner、PostgreSQL 的完整扫描链路通过 CI 端到端测试。
- Slither 重入漏洞样例和 Wake tx.origin 样例通过真实容器检测。
- 历史区块发现、合约档案、统计和 Excel 下载通过模拟 RPC 端到端测试。
- PostgreSQL 集成测试覆盖跨引擎漏洞去重、证据来源和事务回滚。
- Ethereum、BNB Chain、Base 主网 RPC 只读连通性检查通过。

### 调整

- 所有新增和修改文档统一使用中文。
- Slither Runner 固定 Slither 0.11.6，Wake Runner 固定 eth-wake 5.0.0；当前两个引擎均使用 Solidity 0.8.30，版本不匹配时明确阻塞或跳过。
- Worker 区分阻塞任务和执行失败，并保留引擎失败结果。

### 尚未完成

- 实时监控、源码 outbox 和代理关系已通过模拟 RPC 端到端验证；真实主网验证目前只覆盖只读 RPC 连通性。
- 自动批量源码采集依赖 Etherscan API Key；尚未验证多个供应商的配额和长期吞吐。
- 自定义漏洞规则和多类别检测基准库。
- 代理合约识别与实现地址跟踪。
- Next.js 管理后台、身份认证、通知审核、Email/Telegram 披露流程。
- 复杂 Hardhat/Foundry 项目和多 Solidity 编译器版本支持。
- 生产主机上的 Runner 容器运行验证和资源参数调优。
