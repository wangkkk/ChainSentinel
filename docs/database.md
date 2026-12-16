# 数据库设计

基础结构位于 `database/001_initial.sql`。增量迁移放在 `database/migrations/`，由 API 启动时执行。已应用版本记录在 `schema_migrations` 表中。

| 数据表 | 用途 |
|---|---|
| chains | 支持的网络及启用状态 |
| contracts | 按链 ID 和合约地址唯一标识合约 |
| contract_versions | 源码和字节码版本快照 |
| scan_tasks | 扫描任务生命周期及源码版本引用 |
| scan_results | 每个分析引擎的执行结果和原始输出 |
| vulnerabilities | 去重后的标准化漏洞 |
| vulnerability_evidence | 关联到引擎执行记录的漏洞证据 |
| notifications | 外发通知的审核和发送状态 |

## 数据建模原则

- 合约由 `(chain_id, address)` 唯一标识。
- 合约版本与合约身份分离。源码包以 JSONB 保存，并通过 SHA-256 哈希标识。
- 扫描任务引用本次提交的确切合约版本。
- 一个扫描任务可以调用多个引擎，因此任务与引擎结果分开保存。
- 漏洞根据合约和引擎无关的 fingerprint 去重。指纹包含链、地址、源码哈希、标准漏洞类别、规范化路径和源码行号，不使用引擎专属规则 ID 作为漏洞身份。
- 每个引擎运行单独保留证据，包括引擎规则 ID、源码范围、代码片段和原始 Finding。
- 一条漏洞记录可以关联多个引擎的证据。源码版本包含在指纹中，并由漏洞记录引用。
- 通知默认处于待审核状态。

## 当前持久化流程

API 使用 PostgreSQL 连接池。提交扫描时，在一个事务中写入或更新合约、保存源码版本并创建 UUID 任务，然后将任务加入 BullMQ。如果队列提交失败，持久化任务会被标记为失败。

Worker 负责记录 `queued`、`running`、`blocked`、`failed` 和 `completed` 状态。引擎结果、漏洞归并、证据和任务最终状态在同一事务中提交。API 通过 `GET /api/v1/scans/{taskId}/findings` 查询指定任务的漏洞。

迁移执行器会先应用基础结构，再按文件名顺序执行增量 SQL。正式部署前仍需补充备份和迁移回滚流程。
