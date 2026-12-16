# 更新日志

项目重要变更记录。

## 未发布 - 2026-12-16

### 新增
- 漏洞标准分类、引擎无关指纹、事务性漏洞与证据持久化。
- PostgreSQL 集成测试，覆盖跨引擎去重、证据来源、严重程度合并和事务回滚。
- Ethereum、BNB Smart Chain、Base 主网只读 RPC 连通性检查。
- 独立 Slither Runner 首版：独立容器、内部网络、非特权用户和资源限制。
- Slither JSON 输出解析及统一 Finding 映射；使用 JSON success 字段判断分析结果，避免将含漏洞告警的非零退出码误判为扫描失败。
- Runner 与扫描服务之间的内部 HTTP 调用。
- Runner 单元测试、CI 镜像构建和真实 Slither 容器冒烟测试；使用重入漏洞样例确认规则检出，并用正常样例检查误报边界。
- 新增并通过完整扫描链路 CI 测试，覆盖 API 提交、BullMQ Worker、Scanner、Runner、漏洞与证据入库和 API 查询。
- 修正 Compose Worker 启动命令：独立容器内激活固定版本 pnpm，不再等待错误的根目录 tsx 路径。
- Runner 支持逐个分析源码包中的 Solidity 文件，并对重复告警去重；所有入口共用总执行时间和输出限制。多文件真实扫描冒烟测试已在 CI 通过。

### 调整
- 文档统一改为中文。
- Aderyn 不再作为默认分析引擎依赖。
- Runner 暂时固定 Slither 0.11.6 和 Solidity 0.8.30；编译器版本不匹配时明确阻塞。
- Worker 区分阻塞任务和执行失败，并保留引擎失败结果。

### 尚未完成
- 生产主机上的 Runner 容器运行验证和资源参数调优。
- API 到数据库的完整端到端扫描测试。
- 复杂 Hardhat/Foundry 项目和多 Solidity 编译器版本支持。
- 链监听、已验证源码采集、管理后台和披露通知。
