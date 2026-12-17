# ChainSentinel 继续开发状态

最后更新：2026-12-17

## 当前分支与验证基线

- 仓库：`wangkkk/ChainSentinel`
- 开发分支：`develop`
- 本轮代码提交：`cbfa2b6ec10fa3c52543b93d7e0bdc0f9d4bb1e1`
- 对应完整 CI：[#602](https://github.com/wangkkk/ChainSentinel/actions/runs/49986385793)，正在运行；当前尚不能标记通过。
- 本文件和 Skill 的本次更新为文档范围，不改变代码验证基线。
- 不修改或合并 `main`。
- 四项明确延期：多用户数据隔离、联系人管理、人工漏洞披露审批、通知投递状态跟踪。除非项目所有者明确改变决定，否则不得开发。

完整跨会话规则见 [chainsentinel-continuation Skill](../.agents/skills/chainsentinel-continuation/SKILL.md)。

## 本轮完成的完整功能切片

### 扫描引擎与编译器

- 修复 Mythril Runner 超时配置在容器启动后动态设置时未同步到 CPU 限制、分析参数和进程超时的问题。
- Mythril 输出重定向到临时文件并设置大小限制，避免不受控输出全部进入进程内存。
- 修复 Foundry/Echidna 在离线模式下由 CryticCompile 调用 Forge 时仍尝试通过 svm 下载 Solidity 0.8.17 的问题；Foundry 配置改用请求本地 solc-select 包装器的绝对路径。
- 增加 Fuzz Runner 配置回归测试；E2E 仍使用非默认 Solidity 0.8.17。

### 代理识别与历史

- EIP-1167 识别支持标准最小代理运行时代码后附加 immutable arguments 的变体。
- 严格校验 Diamond loupe ABI 地址填充和 bytes4 编码，去重重复 selector，并保留可用 facet 的部分结果。
- 新增 `contract_proxy_history` 和迁移 `021_proxy_history.sql`。
- Source Worker 按规范化实现地址、Beacon 地址和 facet/selector 集合计算快照；仅在相邻观测发生变化时写入历史。
- 合约详情 API 增加最近 100 条 `proxyHistory`，历史发现 E2E 增加首次快照验证。

### 自定义 AST 规则

- 从四种扩展到六种匹配器：成员访问、函数调用、函数可见性、modifier 使用、状态变量可见性、状态变量可变性。
- 新增状态变量声明匹配执行路径、Schema 校验、单元测试和中文文档。

## 验证情况

- 既往 CI #597 已通过 API/Web 类型检查与构建、API/PostgreSQL 集成测试、Scanner/Runner 单测、Wake/Mythril/Slither 镜像构建及真实容器 smoke、认证/RBAC E2E、Fuzz 输入校验；但在 Foundry/Echidna E2E 阶段失败。
- 已定位失败根因：Echidna/CryticCompile 调用 Forge 时，Foundry 配置使用版本字符串导致离线模式尝试下载 0.8.17。已修复，尚待 CI #602 验证。
- 七条 EVM 主网只读 RPC smoke 曾通过；该测试只验证 chain ID 和区块高度，不代表 trace、源码供应商或长时间运行已经通过。
- CI #602 正在验证当前代码提交，须检查完整 jobs 和失败日志，不能只看启动状态或单元测试结果。

## 当前未完成且仍在本项目范围内

1. 等待 CI #602 完整结束，修复所有失败；尤其确认 Foundry/Echidna 0.8.17 E2E、历史发现中的 proxy history、六种 AST matcher 的测试。
2. 深化代理升级历史：覆盖 Diamond 部分 loupe 响应、实现地址变更、facet 增删/选择器变化、重复观测去重和异常 RPC 数据。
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
