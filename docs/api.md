# API 接口文档

基础地址：`http://localhost:3000`

生产环境必须配置至少 32 个字符的随机 `API_ACCESS_TOKEN`，作为管理员级运维凭据。管理后台使用数据库用户会话，不向浏览器暴露该密钥。除 `GET /health` 和 `POST /api/v1/auth/login` 外，API 均要求有效身份；未登录返回 HTTP 401，权限不足返回 HTTP 403。开发环境未配置服务 Token 和 Bootstrap 管理员时保留本地免登录模式。

## 用户认证与权限

- `POST /api/v1/auth/login`：使用邮箱和密码登录，成功后设置 HttpOnly、SameSite=Strict 会话 Cookie。失败次数按邮箱和来源 IP 分别限流，超限返回 HTTP 429；默认 15 分钟内邮箱最多失败 10 次、IP 最多失败 40 次，可通过 `AUTH_LOGIN_*` 配置。
- `POST /api/v1/auth/logout`：注销当前会话。
- `GET /api/v1/auth/me`：查询当前身份和角色。
- `POST /api/v1/auth/password`：修改当前用户密码，撤销其他会话；若账号启用了 MFA，还必须提供当前 TOTP 或未使用的恢复码。
- `GET /api/v1/auth/mfa/status`：查询当前账号 MFA 状态。
- `POST /api/v1/auth/mfa/setup`：生成 TOTP 密钥和 otpauth URI（需配置 `AUTH_ENCRYPTION_KEY`）；待确认的绑定密钥 15 分钟过期。
- `POST /api/v1/auth/mfa/enable`：验证 6 位动态口令并启用 MFA，一次性返回 10 个恢复码。
- `POST /api/v1/auth/mfa/disable`：需当前密码和 TOTP/未使用恢复码才能停用 MFA。
- `POST /api/v1/auth/email/verify`：使用邮件中的一次性令牌完成邮箱验证。
- `POST /api/v1/users/{userId}/verification`：管理员重新发送验证邮件（需启用邮箱验证并配置 Resend）。

启用 MFA 后登录必须提供 `totpCode`；可使用当前 TOTP 或一次性恢复码。恢复码只能使用一次。`AUTH_ENCRYPTION_KEY` 必须是 Base64 编码的 32 字节密钥，需稳定备份，丢失后无法解密已绑定的 MFA 密钥。
- `GET /api/v1/users`：管理员列出用户。
- `POST /api/v1/users`：管理员创建用户，密码至少 12 位。
- `PATCH /api/v1/users/{userId}`：管理员修改角色或停用/启用账号。停用账号会撤销其全部会话；系统始终保留至少一个启用的管理员。
- `GET /api/v1/audit-logs`：管理员分页查看登录、密码修改和用户管理审计记录。

角色：
- `admin`：完整访问权限，包括用户管理和审计日志。
- `analyst`：读取数据、提交扫描、管理发现任务和自定义规则；不能管理用户或查看审计日志。
- `viewer`：只读访问。

可通过 `EMAIL_VERIFICATION_REQUIRED=true` 强制新建账号先完成邮箱验证；此时必须配置 `RESEND_API_KEY`、`EMAIL_FROM` 和正确的 `WEB_BASE_URL`。验证令牌默认 24 小时过期，且只能使用一次。已有账号和 Bootstrap 管理员会被视为已验证。\n\n初次部署可同时设置 `BOOTSTRAP_ADMIN_EMAIL` 和 `BOOTSTRAP_ADMIN_PASSWORD`。仅当用户表为空时创建初始管理员；不会覆盖现有账号。生产环境 Bootstrap 密码至少 16 位。会话默认 12 小时，可通过 `AUTH_SESSION_TTL_HOURS` 调整（1–720 小时）。

## 管理后台

Next.js 管理后台地址默认为 `http://localhost:3001`，页面通过服务端代理调用 API，不向浏览器暴露服务级 Token。页面说明见[管理后台文档](web-console.md)。

## 健康检查

`GET /health`

返回 API、Redis 和 PostgreSQL 的连接状态。依赖异常时返回 HTTP 503。

## 支持的链

`GET /api/v1/chains`

返回当前链配置目录。该接口目前只返回元数据，不代表链监听已经启用。

## 提交扫描任务

`POST /api/v1/scans`

调用方必须显式提供源码。手动提交的源码仅作为用户提供的源码保存，不会被标记为浏览器已验证源码。默认执行标准分析；可将 `analysisProfile` 设置为 `deep`，在 Slither 和 Wake 之外追加 Mythril 符号执行。

请求示例：

```json
{
  "chain": "base",
  "address": "0x0000000000000000000000000000000000000000",
  "reason": "manual",
  "compilerVersion": "0.8.30",
  "contractName": "Example",
  "analysisProfile": "standard",
  "files": [
    {
      "path": "src/Example.sol",
      "content": "pragma solidity ^0.8.30; contract Example {}"
    }
  ]
}
```

参数说明：

- `chain`：`ethereum`、`bsc`、`base`、`polygon`、`arbitrum`、`optimism` 或 `avalanche`。
- `address`：20 字节 EVM 地址。
- `reason`：`manual`、`deployment` 或 `rescan`，默认是 `manual`。
- `compilerVersion`：可选的 Solidity 编译器版本。
- `contractName`：可选，帮助 Mythril 在多文件源码包中选择分析入口。
- `analysisProfile`：`standard` 或 `deep`，默认 `standard`。`deep` 必须启用 Mythril Runner，否则任务会标记为 `blocked`；已完成的 Slither/Wake 结果仍会保存。
- `files`：1–100 个相对路径源码文件，内容使用 UTF-8 编码，总大小不得超过 2 MiB。

绝对路径、路径穿越、重复路径、超大文件和未知字段都会被拒绝。

当合约、源码版本、扫描任务已保存且 BullMQ 接收任务后，返回 HTTP 202：

```json
{
  "data": {
    "taskId": "00000000-0000-4000-8000-000000000000",
    "state": "queued",
    "chain": "base",
    "address": "0x0000000000000000000000000000000000000000"
  }
}
```

## 自定义漏洞规则

规则采用声明式 JSON，由隔离 Slither Runner 基于 Solidity AST 执行，不支持上传 Python、Shell 或任意正则表达式。

- `GET /api/v1/custom-rules`：列出规则。
- `POST /api/v1/custom-rules`：创建规则。
- `PUT /api/v1/custom-rules/{ruleKey}`：更新规则并递增版本。
- `DELETE /api/v1/custom-rules/{ruleKey}`：停用规则，不物理删除。
- `POST /api/v1/custom-rules/{ruleKey}/test`：提交源码试跑单条规则。
- `GET /api/v1/custom-rules/{ruleKey}/tests`：查询最近 50 次试跑记录。

创建并启用的规则会自动加入后续扫描任务。支持 `member_access`、`function_call`、`function_visibility` 和 `modifier_usage` 四种 AST 匹配类型。完整定义见[自定义规则说明](custom-rules.md)。

## 扫描任务列表

`GET /api/v1/scans?page=1&pageSize=25&chainId=1&status=completed`：分页查询扫描任务，可按链和状态筛选，并返回各引擎执行摘要。

## 全局漏洞列表

`GET /api/v1/findings?page=1&pageSize=25&chainId=1&severity=high&riskLevel=critical&status=needs_review&category=reentrancy`：分页查询漏洞，可按链、引擎严重程度、启发式风险级别、复核状态和类别筛选；结果包含风险分、风险级别、复核时间与复核说明。

## 漏洞复核与风险优先级

漏洞列表按启发式风险分从高到低排序。风险分为 0–100 的内部优先级分，结合漏洞严重程度与引擎置信度计算，不是 CVSS，也不表示漏洞可利用概率。

- `PATCH /api/v1/findings/{findingId}/triage`：更新漏洞处理状态。`status` 可选 `needs_review`、`confirmed`、`false_positive`、`accepted_risk`、`resolved`；`false_positive` 和 `accepted_risk` 必须提供至少 5 个字符的 `note`。分析员和管理员可操作，只读用户不能修改。
- `GET /api/v1/findings/{findingId}/triage-history`：查询最近 100 条复核历史，包括原状态、新状态、说明、操作人和时间。

状态变更、复核历史和审计日志在同一数据库事务中提交；任何一步失败都会回滚，避免状态更新成功但历史记录缺失。

## 查询扫描任务

`GET /api/v1/scans/{taskId}`

返回任务状态和时间信息。状态说明：

- `queued`：任务已保存，等待 Worker 处理。
- `running`：Worker 已领取任务。
- `completed`：扫描服务返回已完成的引擎结果。
- `blocked`：缺少安全执行条件或当前环境不支持该任务。
- `failed`：基础设施或扫描处理发生错误。
- `cancelled`：为后续取消功能预留。

任务进入队列不代表扫描已经完成。

## 查询标准化漏洞

`GET /api/v1/scans/{taskId}/findings`

返回指定任务发现的标准化漏洞，按严重程度排序，并附带该任务产生的引擎证据。证据保留引擎名称、版本、规则 ID、源码位置、代码片段和原始 Finding。

不同引擎的结果通过链、合约地址、源码哈希、标准漏洞类别、规范化源码路径和行号生成的指纹进行归并。引擎专属规则 ID 只用于证据溯源，不决定漏洞身份。

如果引擎没有报告漏洞，该接口返回空数组。静态扫描没有发现问题，不代表合约绝对安全。

## 历史区块发现任务

`POST /api/v1/discovery/jobs`

创建指定区块范围的历史发现任务。请求示例：

```json
{
  "chain": "ethereum",
  "startBlock": 19000000,
  "endBlock": 19000100,
  "chunkSize": 100
}
```

- `chain`：`ethereum`、`bsc`、`base`、`polygon`、`arbitrum`、`optimism` 或 `avalanche`。
- `startBlock` / `endBlock`：包含首尾的区块范围，最多 1,000,001 个区块。
- `chunkSize`：每个队列批次的区块数，范围 1–2000，默认 100。
- 对应链必须配置 HTTP/HTTPS RPC URL，否则返回 HTTP 503。
- Worker 会校验 RPC 的 `eth_chainId`，防止误将其他链的数据写入当前链。

`GET /api/v1/discovery/jobs`：分页查询历史发现任务，可按链和状态筛选。

`GET /api/v1/discovery/jobs/{jobId}` 查询任务状态、下一个待扫描区块、trace 能力和最近错误。

- `POST /api/v1/discovery/jobs/{jobId}/pause`：暂停任务；当前正在处理的区块批次会安全完成并保存游标。
- `POST /api/v1/discovery/jobs/{jobId}/resume`：从保存的下一个区块恢复。
- `POST /api/v1/discovery/jobs/{jobId}/cancel`：取消尚未完成的任务。

## 自动获取已验证源码并扫描

`POST /api/v1/contracts/{chainId}/{address}/source-scan`

按链 ID 和地址依次查询 Sourcify API v2、Etherscan API V2。Sourcify 优先；未取得源码时，在配置了 `ETHERSCAN_API_KEY` 的情况下回退到 Etherscan。只接受 Solidity 源文件，并限制最多 100 个文件、总大小 2 MiB。成功获取后会标记源码来源与已验证状态，保存源码版本并创建扫描任务。

Slither、自定义 AST、Wake、Mythril 和 Foundry/Echidna Runner 均预装 12 个 Solidity 编译器版本：0.4.26、0.5.17、0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30。Runner 按请求指定版本；不支持的版本会明确阻塞，不会回退到其他编译器。

## 自动发现后的源码采集

发现 Worker 会为新合约创建数据库 outbox 记录，由独立 Source Worker 异步处理。自动批量采集只调用配置的 Etherscan API V2，并按 `SOURCE_FETCH_DELAY_MS` 限速；未配置 Etherscan Key 时，合约会标记为 `not_configured`，不会批量请求 Sourcify。Sourcify API 仅用于单合约按需查询，遵守其不允许批量遍历合约接口的使用要求。

`POST /api/v1/contracts/{chainId}/{address}/source-scan` 可按需查询 Sourcify API v2，并在配置 Key 时回退 Etherscan。成功后保存源码版本并创建扫描任务。

## 合约档案

`GET /api/v1/contracts?page=1&pageSize=25&chainId=1&search=0xabc&verified=false`

分页列出合约，可按链、地址片段和源码验证状态筛选。返回部署数、扫描数、漏洞数和最近部署区块。

`GET /api/v1/contracts/{chainId}/{address}`

返回指定链上合约的基本信息、源码采集状态、部署记录、代理/实现合约关系、最近扫描任务和标准化漏洞列表。源码采集状态包括 pending、fetching、verified、not_found、not_configured 和 failed。

## 统计概览

`GET /api/v1/stats`

返回合约、部署、扫描和漏洞总数，以及漏洞严重程度、链分布和扫描任务状态统计。

## 安全提示

生产环境必须配置 `API_ACCESS_TOKEN` 并使用 Bearer Token。另提供数据库用户会话和角色权限；服务级 Token 仍是可直接访问 API 的管理员级运维凭据，必须保密。

## 通知与内部告警

外部邮件/Telegram 发送接口仅管理员可显式调用，调用者必须提供接收地址/Chat ID 和消息正文；不会自动向外部项目联系人披露漏洞。另可选择启用内部运维告警：扫描 Worker 只会把达到严重级别阈值的新漏洞发送到部署者通过环境变量配置的内部运维邮箱或 Telegram 群组，默认关闭。内部告警不提供联系人管理、披露审批或通知投递状态跟踪；请勿把受影响项目联系人配置为内部告警收件人。

- `POST /api/v1/notifications/email`：通过 Resend 发送纯文本邮件。配置 `RESEND_API_KEY` 和 `EMAIL_FROM` 后可用，请求体为 `{ "to": "security@example.org", "subject": "Security notice", "text": "..." }`；`to` 也可传最多 10 个地址的数组。
- `POST /api/v1/notifications/telegram`：通过 Telegram Bot API 发送消息。配置 `TELEGRAM_BOT_TOKEN`，请求体为 `{ "chatId": "123456", "text": "..." }`；也可配置默认 `TELEGRAM_DEFAULT_CHAT_ID` 后省略 `chatId`。

未配置服务时返回 HTTP 503；提供商失败返回 HTTP 502。请求超时、内容和目标都受限。CI 不会配置真实凭据，也不会发送真实消息。成功调用会记录一条不含正文和明文目标的通用审计事件；不保存投递状态。

## Foundry / Echidna 深度测试

`POST /api/v1/fuzz-tasks` 创建异步模糊测试任务。请求字段：`chain`、`address`、`contractName`、`files`（Solidity 源文件数组，至少包含 `test/` 下的 Foundry 测试和一个 `echidna_` 前缀的布尔属性）、`testLimit`、`seqLen`、`timeoutSeconds`。源文件总量最多 2 MiB，测试次数最多 100,000，序列长度最多 100，单引擎超时最多 180 秒。当前只提供本地模拟执行，不会连接主网 Fork，也不会广播交易。项目配置由 Runner 强制生成，关闭 FFI 和网络访问。

通过 `GET /api/v1/fuzz-tasks/{taskId}` 查询状态和 Foundry/Echidna 结果。任务记录和源码包默认保留 30 天，之后由 Fuzz Worker 清理。只有任务创建者和管理员可查看。Foundry 测试失败和 Echidna 被证伪的属性会作为独立 findings 返回；测试通过不代表合约安全。

## Excel 导出

`POST /api/v1/exports/jobs`：创建异步导出任务，请求体可传 `{ "chainId": 1 }` 限定链。返回 `202` 和 `exportId`。通过 `GET /api/v1/exports/jobs/{exportId}` 轮询状态；任务完成后响应包含 `downloadUrl`，使用 `GET /api/v1/exports/jobs/{exportId}/download` 下载。仅创建者和管理员可查看/下载；文件默认保留 24 小时，之后返回 410 并由 Worker 清理。单工作表默认最多 100,000 条数据行，可通过 `EXPORT_MAX_ROWS_PER_SHEET` 调整（10,000–500,000）。导出文件存放在 API 与 Export Worker 共享的 `EXPORTS_DIR` 卷中。

`GET /api/v1/exports/contracts.xlsx`

导出多工作表 Excel 文件，包含概览、合约档案、部署记录、漏洞记录和扫描历史。可通过 `chainId` 限定链，例如：

`GET /api/v1/exports/contracts.xlsx?chainId=1`

每类明细最多导出 10,000 行，避免同步导出占用过多内存。所有文本字段均写入 Excel inline string 单元格，不会作为公式执行；超过上限的数据需后续使用异步导出任务。

### 内部运维告警配置

- `ALERTS_ENABLED=true`：显式开启新漏洞内部告警，默认 `false`。
- `ALERT_MIN_SEVERITY=high`：最低告警级别，可选 critical/high/medium/low。
- `ALERT_EMAIL_TO`：最多 10 个内部运维邮箱，使用逗号或分号分隔；需要 `RESEND_API_KEY` 与 `EMAIL_FROM`。
- `ALERT_TELEGRAM_CHAT_ID`：内部运维 Telegram Chat ID；需要 `TELEGRAM_BOT_TOKEN`。
- 至少配置一个可用渠道。告警发送为尽力而为，不持久化投递状态；失败只记录不含消息正文和凭据的服务端日志。
