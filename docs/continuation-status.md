# 继续开发状态（2026-12-16）

## 当前分支与约束

- 仓库：`wangkkk/ChainSentinel`
- 当前分支：`develop`
- 当前 HEAD：`1e38fc58e9c32e58799f033cc661c41a7d85ae75`
- 本轮没有合并或修改 `main`。
- 项目所有者明确排除以下功能，后续不得擅自实现：
  1. 联系人管理
  2. 人工漏洞披露审批工作流
  3. 通知投递状态跟踪

持续开发规则和完整验收标准见 [chainsentinel-continuation Skill](../.agents/skills/chainsentinel-continuation/SKILL.md)。

## 本轮已实现、仍需当前 HEAD CI 验证的功能

- 风险优先级分、漏洞复核状态（confirmed / false_positive / accepted_risk / resolved）、原因必填、历史记录和审计日志；CI E2E 尚待通过。

- 新增 Polygon PoS、Arbitrum One、OP Mainnet、Avalanche C-Chain，现支持 7 条 EVM 网络；链 ID、RPC 主备配置、历史发现、实时监控、源码采集、扫描 Worker、Fuzz API 和管理后台选择器已接通。

- PostgreSQL 持久化登录防爆破、TOTP MFA、一次性恢复码、邮箱验证。
- Resend 邮件与 Telegram 手动外发接口。
- 可选的新漏洞内部运维告警：默认关闭，只发往部署者配置的内部邮箱/Telegram；不得配置受影响项目联系人，不得自动披露。
- BullMQ 异步 XLSX 导出、授权下载、24 小时过期和每小时清理。
- Foundry/Echidna 独立 Fuzz Runner、异步任务、输入校验和资源限制。
- PostgreSQL、Redis、导出卷一致性备份/恢复脚本、健康检查和 CI 恢复演练。
- 多 RPC 节点轮询、故障退避、链 ID 校验、单节点限速、按方法记忆 RPC 能力。
- Slither/自定义 AST Runner 预装 12 个 Solidity 编译器版本：0.4.26、0.5.17、0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30；进程级锁保护全局编译器切换，并在真实 Runner 集成测试中逐个检查版本。
- 自定义 AST 规则支持 member_access、function_call、function_visibility、modifier_usage 四种匹配器。

## 已定位并修复的 CI 问题

- Fuzz Runner 单测最初无法导入 `app`：测试加入正确的模块搜索路径，CI 改用 `python3 -m pytest`。
- Fuzz E2E 在成功响应后又读取一次 Response Body，导致 `Body is unusable`：已改为只解析一次响应体，提交 `bfabb67e02c556b460f40c332599a1cc25f2b2c6`。
- RPC failover 测试把 `RequestInfo | URL` 当成字符串：改用 `String(url)`，提交 `1f930b2499d59a43ef892ae90a7f2727671374d9`。
- 内部告警使用归一化 Finding 时的 nullable 类型不兼容：当前仓库已改用 `NormalizedFinding` 和结构化告警类型。
- 邮件主题 CR/LF 注入校验及测试已修正。
- Slither 多版本 Runner 的只读容器需要可写 HOME tmpfs，并且 CI 必须执行初始化 entrypoint；当前配置已加入。
- 早期认证 E2E 中 PostgreSQL UUID/TEXT 参数类型冲突已修复，后续认证 E2E 曾通过。

## 最新 CI 失败根因与修复进度（2026-12-17）

- 最新 Run：[#49953292932](https://github.com/wangkkk/ChainSentinel/actions/runs/49953292932)，HEAD：`8aec2e49ac5fa940126119a27b75183463c4810d`。
- API 构建、前端构建、API/PostgreSQL 测试、Scanner/Runner 单测、Wake/Mythril 镜像与 smoke 均已通过；Slither 镜像成功构建。
- Slither smoke 的实际失败根因已从日志确认：容器启动时把 solc-select 缓存复制到只读容器 HOME tmpfs，历史 solc 二进制文件权限不允许执行（`PermissionError: [Errno 13]`）。不是 solc 版本缺失，也不是环境变量覆盖。
- Slither Runner 对整个 `artifacts` 缓存递归规范化权限；当前 CI 已进入新的完整复验。
- Wake 多版本首次 CI 发现只读容器内 `wake svm use` 会尝试写入 `/home/wake/.local/share/wake/solc-version.txt`。已移除运行时全局切换，改为使用 `wake detect --target-version` 请求级选择。
- Mythril 与 Fuzz Runner 通过子进程级 `SOLC_VERSION` 环境变量按请求选择预装编译器，避免并发任务串版本及只读容器写全局 solc-select 状态。

## 最近一次 CI 结果（2026-12-17）

- Run：[#49950938468](https://github.com/wangkkk/ChainSentinel/actions/runs/49950938468)，HEAD：`a9ac52f4311ac2e332b7aec6d739c0aca02807e4`。
- API typecheck/build、Web typecheck/build、API + PostgreSQL 测试、Scanner 测试、Runner 测试、Python/shell 校验、Wake/Mythril 镜像与 smoke、Slither 镜像构建均通过。
- Slither 真实容器 smoke 在 `solc --version` 失败，导致其后的完整 Docker Compose E2E 全部被跳过。根因待本轮修复并由新 CI 确认；不能将该 Run 标记为通过。

## 最新 CI 结果

- 新增 Polygon PoS（137）、Arbitrum One（42161）、OP Mainnet（10）、Avalanche C-Chain（43114），覆盖 API、扫描 Runner、历史发现、实时监控、前端选择器、RPC 配置和数据库迁移。七链只读 RPC smoke 已通过。

- Run `#559`（HEAD `df384769`）在 Mythril 镜像构建阶段暴露出移除全局锁时代码清理误删 `app = FastAPI(...)` 的问题；已恢复应用实例并补回编译器规范化函数。

- `develop` 当前 HEAD：`e671b8e33315539af2daebdfe10aa3dbfa78de73`。
- 最新 CI：[#584](https://github.com/wangkkk/ChainSentinel/actions/runs/49958408217)，正在执行；七链只读 RPC smoke 已通过，API 与容器集成测试仍待完成。
- 之前 `2681a9b` 的 CI 在 Scanner 单测失败：测试仍把 0.8.24 当作不支持版本，而当前 Fuzz Runner 已正式纳入该版本。已将负向用例改为真正未安装的 0.8.27，并补充 0.4.26 接受测试。

## CI 当前状态与下一步

最新提交对应的 GitHub Actions：
- Run：[#532](https://github.com/wangkkk/ChainSentinel/actions/runs/49777649787)
- HEAD：`ff36916b4cd3bb56460cea6f3f0832cd6cedcc0e`
- 最近一次尝试返回 failure，但 GitHub Jobs API 中两个 Job 均没有 Steps、没有 Runner 名称或日志；这不是已定位的代码测试失败。已移除临时 CI concurrency 配置，仍出现未分配 Runner 即结束的情况。可能是 GitHub Actions 执行配额或平台调度问题，但尚未得到明确错误原因。
- 之前最后一次有实际执行日志的完整 Docker E2E（Run #441）已通过认证 E2E、Fuzz Runner 单元测试、Docker Compose 配置、Slither/Wake/Mythril Runner 构建和 Wake/Slither smoke；其 Foundry/Echidna pipeline E2E 因上文的 Response Body 测试脚本问题失败，修复后尚未获得新的有效 CI 结果。

下次继续时按以下顺序执行：

1. 先检查 `develop` HEAD、GitHub Actions 最新 Run 和 Jobs。优先让当前 HEAD 的 CI 真正分配 Runner 并执行；不要把没有 Steps/日志的立即失败误判为代码失败。
2. 若 CI 仍无法分配 Runner，保留现有代码，不要为了制造绿灯而跳过测试或降低测试强度；向所有者说明这是 GitHub Actions 执行环境阻塞。
3. 一旦 CI 正常运行，先处理 API typecheck/build 和单元测试，再处理 Docker Compose E2E。重点验证 Fuzz E2E、异步导出、备份/恢复演练、MFA/邮箱验证、内部告警和多 RPC。
4. 若出现真实失败，读取对应 Job 日志，定位根因、修复并在 `develop` 重跑。
5. Slither 多版本矩阵通过真实 Runner 测试后，更新状态为已验证；Wake、Mythril、Foundry/Echidna 仍固定在 0.8.30，不要在未实现前写成全引擎支持多版本。
6. Oracle Cloud 真实实例、DNS/TLS、长期运行和异地备份恢复需要实际 OCI 账号/资源。没有所有者明确授权，不要创建可能产生费用的云资源。
7. 不实现上述三个排除项，不合并到 `main`。

## 仍需明确的外部限制

- 多用户数据仍是共享数据空间，尚无租户级隔离。
- Wake、Mythril 和 Foundry/Echidna 当前仍固定 Solidity 0.8.30。
- 复杂 Hardhat/Foundry 工程结构、跨文件依赖和多编译器项目仍需更多兼容性验证。
- 主网只读 smoke 仅检查链 ID/区块高度；trace 覆盖取决于 RPC 服务商。
- 生产环境真实 OCI 长期稳定性、备份异地保存和恢复时间目标尚未实测。
