# ChainSentinel 继续开发状态

最后更新：2026-12-17

## 当前分支与验证基线

- 仓库：`wangkkk/ChainSentinel`
- 开发分支：`develop`
- 当前代码基线：`a2fe4fc9bb9cc344ec591914b0a65473720817de`
- 最新完整 CI：[#608](https://github.com/wangkkk/ChainSentinel/actions/runs/49991500934)，已完成但失败。只读主网 smoke 成功；API Job 在 `Verify API-to-PostgreSQL scan pipeline end to end` 失败。E2E 预期 `reentrancy-eth` finding，实际持久化结果包含 Wake 的 `reentrancy` 和 `tx-origin` findings。应检查 scanner category 映射与测试契约，不得弱化断言。
- #608 同时验证了 Echidna stderr JSON 提取修复已进入 CI；但因为完整 CI 失败，Foundry/Echidna 仍不能标记为通过。
- Codex 的完整交接入口为 [CODEX_HANDOFF.md](CODEX_HANDOFF.md)，其中列出已实现模块、待开发清单、四项暂缓功能、CI 根因和推荐开发顺序。
- 本次交接文档提交不改变代码基线；不要修改或合并 `main`。
- 不修改或合并 `main`。
- 四项明确延期：多用户数据隔离、联系人管理、人工漏洞披露审批、通知投递状态跟踪。除非项目所有者明确改变决定，否则不得开发。

完整跨会话规则见 [chainsentinel-continuation Skill](../.agents/skills/chainsentinel-continuation/SKILL.md)。

## 本轮完成的完整功能切片

### 扫描引擎与编译器

- 修复 Mythril Runner 超时配置在容器启动后动态设置时未同步到 CPU 限制、分析参数和进程超时的问题。
- Mythril 输出重定向到临时文件并设置大小限制，避免不受控输出全部进入进程内存。
- 修复 Foundry/Echidna 离线编译器路径后，CI #602 进一步暴露 Echidna 目标合约放在 Foundry test/ 目录、未进入 Echidna 可编译源集的问题；将 E2E 目标合约移至 src/，并在 API 与 Runner 两侧校验目标合约声明。
- 修复 Forge JSON 解析：兼容实际按测试套件输出的 test_results 结构，并增加失败测试提取；非零退出码但存在属性失败证据时作为已完成扫描结果，编译/执行失败则标记失败。
- 增加目标合约路径、Forge 失败测试解析和包装 JSON 结构的回归测试；E2E 继续使用非默认 Solidity 0.8.17。

### 代理识别与历史

- EIP-1167 识别支持标准最小代理运行时代码后附加 immutable arguments 的变体。
- 严格校验 Diamond loupe ABI 地址填充和 bytes4 编码，去重重复 selector，并保留可用 facet 的部分结果。
- 新增 `contract_proxy_history` 和迁移 `021_proxy_history.sql`。
- Source Worker 按规范化实现地址、Beacon 地址和 facet/selector 集合计算快照；仅在相邻观测发生变化时写入历史。
- 合约详情 API 增加最近 100 条 `proxyHistory`；合约档案页新增详情面板，展示当前代理关系、升级历史、Diamond Facet/selector、部分观测提示、部署/扫描/漏洞摘要。

### 自定义 AST 规则

- 从四种扩展到六种匹配器：成员访问、函数调用、函数可见性、modifier 使用、状态变量可见性、状态变量可变性。
- 新增状态变量声明匹配执行路径、Schema 校验、单元测试和中文文档。

## 验证情况

- 既往 CI #597 已通过 API/Web 类型检查与构建、API/PostgreSQL 集成测试、Scanner/Runner 单测、Wake/Mythril/Slither 镜像构建及真实容器 smoke、认证/RBAC E2E、Fuzz 输入校验；但在 Foundry/Echidna E2E 阶段失败。
- CI #602 的 Foundry 离线编译已成功；随后 Echidna 因目标合约位于 test/ 而报告 contract not found。目标合约现已放入 src/ 并增加 API/Runner 校验；Forge 结果解析已修复。
- CI #605 暴露 Runner 中 helper 与同名局部变量冲突，已修复。CI #606 又暴露 Echidna 2.4 将 JSON campaign 输出写在 stderr（前面带运行日志），而 Runner 只解析 stdout；本轮已增加混合输出 JSON 提取、campaign success 校验和完整 API 路径回归测试，等待 CI 复验。
- 七条 EVM 主网只读 RPC smoke 曾通过；该测试只验证 chain ID 和区块高度，不代表 trace、源码供应商或长时间运行已经通过。
- CI #608 已完成但失败，具体失败步骤和断言内容见上方当前验证基线及 [CODEX_HANDOFF.md](CODEX_HANDOFF.md)。继续开发前先修复该失败，再运行完整 CI。

## 当前未完成且仍在本项目范围内

1. 验证本轮 Echidna stderr JSON 解析与 0.8.17 Foundry/Echidna 完整 E2E；再检查代理历史、六种 AST matcher 和其它完整 CI 步骤。
2. 深化代理升级历史 E2E：覆盖 Diamond 部分 loupe 响应、实现地址变更、facet 增删/选择器变化、重复观测去重和异常 RPC 数据；当前 UI 已接入历史详情。
3. 完成安全、性能、并发、压力和长期运行测试。
4. 完成真实 RPC/Explorer 供应商兼容性验证；CI 主网 smoke 不等于完整 trace 验证。
5. 完成真实 OCI 部署、异地备份、RPO/RTO 和灾备演练；不得未经授权创建付费资源。
6. 完善自定义 AST 规则的更多静态结构覆盖；跨函数数据流、权限上下文和经济模型规则仍未实现。

## 暂缓开发（明确不做）

- 多用户数据隔离（Workspace / Tenant）；账号仍共享业务数据空间。
- 联系人管理。
- 人工漏洞披露审批。
- 通知投递状态跟踪。

上述四项统一记录在仓库根目录 `TODO.md`，不可通过改名或拆分流程绕过延期决定。
