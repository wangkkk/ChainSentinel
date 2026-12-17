# ChainSentinel 继续开发状态

最后更新：2026-12-17

## 当前分支

- 仓库：`wangkkk/ChainSentinel`
- 开发分支：`develop`
- 当前 HEAD：`e4f24acf9ad9320566119163cf1160377a7fcd49`
- 本轮没有修改或合并 `main`。
- 必须继续遵守三个排除项：联系人管理、人工漏洞披露审批、通知投递状态跟踪。

完整跨会话开发规则见 [chainsentinel-continuation Skill](../.agents/skills/chainsentinel-continuation/SKILL.md)。

## 本轮新增实现

### 多链与编译器

- 支持 Ethereum、BNB Smart Chain、Base、Polygon PoS、Arbitrum One、OP Mainnet、Avalanche C-Chain 七条 EVM 网络。
- 新增链 ID、RPC 单节点/多节点配置、数据库迁移、API 校验、扫描 Runner 类型、历史发现、实时监控和前端链选择器。
- 未配置 RPC 的链会被实时监控跳过。
- 主网只读 smoke 已对七条链验证 chain ID 与区块高度。
- Slither、Wake、Mythril、Foundry、Echidna 统一补齐 12 个 Solidity 编译器版本：0.4.26、0.5.17、0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30。
- 管理后台按 Solidity pragma 自动选择兼容版本；不支持的 pragma 会明确报错，不会错误地降级到 0.8.30。
- Wake 使用请求级 `--target-version`；其他 Runner 使用请求级或子进程级 `SOLC_VERSION`，避免只读容器写全局状态和并发任务串版本。

### 漏洞风险与复核

- 漏洞持久化增加 0–100 启发式风险优先级分及风险级别，依据严重级别和置信度计算；它不是 CVSS。
- 支持 needs_review、confirmed、false_positive、accepted_risk、resolved 五种复核状态。
- 误报和接受风险必须填写原因。
- 增加复核历史、审核人/时间、审计日志、风险筛选与风险优先级排序。
- 管理后台已加入复核控件和处理历史入口。
- 扫描 E2E 增加风险分和误报复核流程断言。

## 最新验证状态

- 最新 CI：[#599](https://github.com/wangkkk/ChainSentinel/actions/runs/49959983299)，正在验证 Diamond 与编译器矩阵；当前 HEAD 为 `e4f24acf9ad9320566119163cf1160377a7fcd49`，该 CI 对应前一提交 `a4eac60`。
- 已通过：API typecheck/build、Web typecheck/build、API 单元与 PostgreSQL 集成测试、Scanner 测试、隔离 Runner 单测、Python 语法和运维 Shell 校验；七链主网只读 RPC smoke 通过。
- 当前 CI 已通过 API/前端构建、API/DB 测试、Scanner/Runner 单测、Wake 镜像构建；正在执行 Mythril 镜像构建，之后还需验证 Wake/Slither 真实容器 smoke、Foundry/Echidna 和完整 Compose E2E。
- 七条链的只读 RPC smoke 已在前一轮 CI 成功；本轮仍会重复验证。

## 仍待完成或深化

1. 等待当前 HEAD 的 CI 全部完成，修复剩余问题；尤其验证 12 版本编译器矩阵、风险复核 E2E、Fuzz pipeline 和备份恢复。
2. 继续扩展代理升级历史跟踪和异常 facet 变化检测；EIP-2535 Diamond facet/loupe 识别已实现，待 CI 验证。
3. 扩展自定义 AST 规则类型和规则生命周期测试。
4. 评估共享数据空间是否需要租户隔离；未实现并验证前，不得宣称有租户级隔离。
5. 增加安全、性能、并发和长时间运行测试。
6. 继续完善真实生产部署、备份恢复演练与运维文档；未获授权不得创建付费 OCI 资源。
7. 任何新增链都必须完整覆盖 chain ID、RPC 故障切换、源码供应商、DB、Runner、UI、文档和真实只读 RPC smoke。

## 不做的功能

- 联系人管理
- 人工漏洞披露审批
- 通知投递状态跟踪

不得通过改名或拆分流程绕过上述限制。
