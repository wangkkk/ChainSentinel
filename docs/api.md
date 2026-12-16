# API 接口文档

基础地址：`http://localhost:3000`

## 健康检查

`GET /health`

返回 API、Redis 和 PostgreSQL 的连接状态。依赖异常时返回 HTTP 503。

## 支持的链

`GET /api/v1/chains`

返回当前链配置目录。该接口目前只返回元数据，不代表链监听已经启用。

## 提交扫描任务

`POST /api/v1/scans`

调用方必须显式提供源码。区块浏览器自动获取源码的功能尚未实现。手动提交的源码仅作为用户提供的源码保存，不会被标记为浏览器已验证源码。

请求示例：

```json
{
  "chain": "base",
  "address": "0x0000000000000000000000000000000000000000",
  "reason": "manual",
  "compilerVersion": "0.8.30",
  "files": [
    {
      "path": "src/Example.sol",
      "content": "pragma solidity ^0.8.30; contract Example {}"
    }
  ]
}
```

参数说明：

- `chain`：`ethereum`、`bsc` 或 `base`。
- `address`：20 字节 EVM 地址。
- `reason`：`manual`、`deployment` 或 `rescan`，默认是 `manual`。
- `compilerVersion`：可选的 Solidity 编译器版本。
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
