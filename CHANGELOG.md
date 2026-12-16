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
- 新增并通过完整扫描链路 CI 测试，覆盖 API 提交、BullMQ Worker、Scanner、Slither/Wake 双引擎、漏洞与证据入库和 API 查询。
- 修正 Compose Worker 启动命令：独立容器内激活固定版本 pnpm，不再等待错误的根目录 tsx 路径。
- Runner 支持逐个分析源码包中的 Solidity 文件，并对重复告警去重；所有入口共用总执行时间和输出限制。多文件真实扫描冒烟测试已在 CI 通过。

- 历史区块发现任务 API 和 BullMQ Worker，支持 Ethereum、BNB Chain、Base 指定区块范围回溯、分批处理、任务游标、部署记录去重和 trace 能力降级标记；本地模拟 RPC 端到端测试已通过。\n- 合约档案分页/详情 API、部署与扫描历史查询、严重程度和链分布统计 API。\n- 多工作表 XLSX 导出，包含概览、合约档案、部署记录、漏洞记录和扫描历史；文本以 inline string 写入，防止公式注入。\n- 新增 Wake 第二静态分析引擎独立容器，使用 JSON 检测结果统一归一化；CI 真实检测 tx.origin 风险并验证与 Slither 结果共同入库。\n\n### 调整
- 文档统一改为中文。
- Aderyn 不再作为默认分析引擎依赖。
- Slither Runner 固定 Slither 0.11.6，Wake Runner 固定 eth-wake 5.0.0；两个引擎当前均使用 Solidity 0.8.30，版本不匹配时明确阻塞或跳过。
- Worker 区分阻塞任务和执行失败，并保留引擎失败结果。

### 新增
- Sourcify API v2 与 Etherscan API V2 已验证源码读取适配器，支持多文件 Solidity 源码包规范化及安全限制。
- 新增按链 ID 和地址获取已验证源码并创建扫描任务的 API。

### 尚未完成
- 生产主机上的 Runner 容器运行验证和资源参数调优。
- API 到数据库的完整端到端扫描测试。
- 复杂 Hardhat/Foundry 项目和多 Solidity 编译器版本支持。
- 持续追块、确认数和链重组处理；历史发现目前依赖 RPC trace 能力，尚未对真实供应商的内部 CREATE/CREATE2 覆盖率做端到端验证。\n- Sourcify/Etherscan 源码采集、代理合约识别与实现地址跟踪。\n- Mythril 符号执行、自定义漏洞规则和多类别检测基准库。\n- Next.js 管理后台、身份认证、通知审核、Email/Telegram 披露流程。
