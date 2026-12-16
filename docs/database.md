# 数据库设计

基础结构位于 `database/001_initial.sql`。增量迁移放在 `database/migrations/`，由 API 启动时执行。已应用版本记录在 `schema_migrations` 表中。

## 核心数据表

| 数据表 | 用途 |
|---|---|
| chains | 支持的网络及启用状态 |
| contracts | 按链 ID 和合约地址唯一标识合约，记录源码采集状态 |
| contract_versions | 源码和字节码版本快照，以及源码供应商 |
| contract_deployments | 部署交易、创建者、区块和 CREATE/CREATE2 方式 |
| contract_proxy_relations | 代理合约与实现合约的关系 |
| source_fetch_jobs | 与合约发现事务一起写入的源码采集 outbox |
| discovery_jobs | 历史区块回溯任务和断点 |
| chain_cursors | 实时监控专用区块游标和区块哈希 |
| scan_tasks | 扫描任务生命周期、源码版本和 standard/deep 分析配置 |
| scan_results | 每个分析引擎的执行结果和原始输出 |
| vulnerabilities | 去重后的标准化漏洞 |
| vulnerability_evidence | 关联到引擎执行记录的漏洞证据 |
| custom_rules | 声明式自定义漏洞规则及启用状态 |
| custom_rule_test_runs | 自定义规则试跑记录和结果 |
| notifications | 历史兼容表；当前通知接口由管理员显式触发，不提供投递状态工作流 |

## 数据建模原则

- 合约由 `(chain_id, address)` 唯一标识。
- 合约版本与合约身份分离。源码包以 JSONB 保存，并通过 SHA-256 哈希标识。
- 扫描任务引用本次提交的确切合约版本，并记录 `analysis_profile`。
- 一个扫描任务可以调用多个引擎，因此任务与引擎结果分开保存。
- 漏洞根据合约和引擎无关的 fingerprint 去重。
- 每个引擎运行单独保留证据，包括引擎规则 ID、源码范围、代码片段和原始 Finding。
- 一条漏洞记录可以关联多个引擎的证据。
- 通知发送由管理员显式触发；当前不实现人工披露审批或通知投递状态跟踪。
- 历史发现与实时监控使用不同的任务进度和游标。
- 合约发现、部署记录和源码采集 outbox 在同一个数据库事务中提交。

## 增量迁移

| 迁移 | 内容 |
|---|---|
| 002_scan_pipeline.sql | 扫描队列、源码包和任务状态扩展 |
| 003_finding_normalization.sql | 标准化漏洞、证据和引擎无关指纹 |
| 003_chain_discovery.sql | 历史发现任务、链游标和部署记录 |
| 004_live_monitor.sql | 实时监控区块哈希和规范链标记 |
| 005_source_providers.sql | 记录源码供应商 |
| 006_source_fetch_queue.sql | 源码状态字段和事务性 outbox 队列 |
| 007_proxy_relations.sql | 代理与实现合约关系 |
| 008_analysis_profiles.sql | standard/deep 分析配置 |
| 009_custom_rules.sql | 自定义规则定义、版本和试跑记录 |
| 010_users_sessions_audit.sql | 用户、会话和审计日志 |
| 011_auth_login_rate_limits.sql | 登录失败限速记录 |
| 012_async_exports.sql | 异步 XLSX 导出任务 |
| 013_user_mfa.sql | TOTP 密钥和恢复码 |
| 014_email_verification.sql | 邮箱验证令牌 |
| 015_fuzz_tasks.sql | Foundry/Echidna 异步任务 |
| 016_mfa_pending_expiry.sql | 已存在数据库的 MFA 待绑定密钥过期兼容迁移 |
| 017_fuzz_task_expiry.sql | 已存在数据库的 Fuzz 任务过期兼容迁移 |

## 当前持久化流程

API 提交扫描时，在一个事务中写入或更新合约、保存源码版本并创建任务，然后将任务加入 BullMQ。历史发现和实时监控在同一事务中写入部署记录和源码采集 outbox。Source Worker 获取源码后保存版本并创建扫描任务。

扫描 Worker 将引擎结果、漏洞归并、证据和任务最终状态写入 PostgreSQL。深度分析缺少 Mythril Runner 时，任务标记为 `blocked`，但已完成的标准引擎结果仍会保存。启用的自定义规则由 Worker 从 `custom_rules` 读取，作为独立引擎结果持久化；规则试跑结果单独写入 `custom_rule_test_runs`。正式部署使用 `scripts/backup-stack.sh` 备份 PostgreSQL、Redis 和导出卷；迁移回滚以恢复迁移前备份为主，不执行未经验证的自动 down migration。
