# 功能进度

本文区分代码实现、自动化验证和真实链验证。CI 通过不代表已对所有主网场景完成验证。

## 已实现并有自动化测试覆盖

| 功能 | 状态 | 验证范围 |
|---|---|---|
| Fastify API、PostgreSQL、Redis/BullMQ | 已实现 | CI 构建、类型检查、数据库集成测试 |
| Slither 静态分析 | 已实现 | 隔离容器、真实 Solidity fixture |
| Wake 第二静态分析引擎 | 已实现 | 独立隔离容器、真实 detector smoke test |
| Mythril 深度分析 | 已实现，待本轮 CI 复验 | 独立可选容器、tx.origin / SWC-115 符号执行样例 |
| 跨引擎漏洞归一化和证据 | 已实现 | PostgreSQL 集成测试 |
| 自定义 AST 规则 | 已实现，待本轮 CI 复验 | member_access、function_call、生命周期 E2E |
| Slither 检测基准库 | 已实现 | 多类别 Solidity fixture 和 safe baseline |
| 历史合约发现 | 已实现 | 模拟 RPC E2E；真实 trace 覆盖依赖 RPC provider |
| 实时区块监控 | 已实现 | 模拟 RPC E2E；主网只读 smoke 只验证 chain ID / block height |
| Sourcify / Etherscan 源码采集 | 已实现 | API 适配器单元测试；自动批量 outbox 以 Etherscan 为主 |
| 代理识别 | 已实现 | EIP-1967、Beacon、EIP-1167 代理关系测试 |
| 合约档案、扫描列表、全局漏洞列表和统计 API | 已实现 | 合约列表、详情、统计 E2E；列表筛选 API 已加入 |
| XLSX 导出 | 已实现 | 多工作表结构、公式注入防护测试 |
| 历史发现任务管理 | 已实现 | 列表、创建、查询、暂停、恢复、取消 API；模拟 RPC E2E 覆盖任务状态流转 |
| 服务级 API Token | 已实现，待 CI 复验 | 作为管理员级运维凭据；生产环境强制配置，健康检查和登录接口公开，其余 API 受保护 |

## 尚未实现

| 功能 | 状态 | 说明 |
|---|---|---|
| Next.js 管理后台 | 已实现，CI 类型检查和构建通过 | 总览、合约档案、漏洞列表、扫描任务、历史发现、规则创建/试跑/启停和 XLSX 下载 |
| 多用户认证和角色权限 | 已实现，待 CI 复验 | scrypt 密码哈希、数据库会话、HttpOnly/SameSite Cookie、管理员/分析员/只读角色、账号停用、密码修改和审计日志；Web 登录和用户管理界面已接入 |
| 邮件 / Telegram 通知 | 未实现 | 尚无 SMTP、Bot API 发送器 |
| 联系人管理与披露审批工作流 | 未实现 | 仍需联系人管理、漏洞披露审批状态机和通知审批记录；通用账号审计日志已实现 |
| 异步大型 Excel 导出 | 未实现 | 当前同步导出每类最多 10,000 行 |
| Foundry / Echidna 深度模糊测试 | 未实现 | 需要明确安全属性和受控测试 Harness |
| 生产环境部署与灾备验证 | 未完成 | 尚未完成真实长期运行、备份恢复、监控告警和负载测试 |

## 当前限制

- Slither、Wake 和 Mythril 当前固定使用 Solidity 0.8.30；不匹配时会跳过或阻塞。
- RPC 的 trace 方法并非所有供应商都支持，工厂内部 CREATE/CREATE2 的发现完整度取决于 RPC 能力。
- CI 主网测试只读查询链 ID 和区块高度，不会发送交易。
- 静态分析结果不能替代人工审计，也不能证明合约不存在漏洞。
- 对外披露必须保留人工审核；当前尚未实现通知系统。
