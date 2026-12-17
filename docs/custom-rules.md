# 自定义漏洞规则

自定义规则采用声明式 JSON，不允许上传或执行 Python、Shell、正则表达式脚本。规则在隔离 Slither Runner 中通过 Solidity AST 执行，避免直接对源码文本做简单 grep。

## 支持的匹配类型

### member_access

匹配 AST 中的成员访问表达式：

```json
{
  "type": "member_access",
  "base": "tx",
  "member": "origin"
}
```

例如可匹配 `tx.origin`。同样可以配置 `block.timestamp`、`block.prevrandao` 等成员访问。执行器会遍历嵌套表达式；对于 `require`、`assert` 等经 Slither 转换为 IR 的语句，还会检查 IR 中精确的变量读取，避免只看 CFG 顶层表达式造成漏检。

### function_call

匹配 AST 中的函数调用名称：

```json
{
  "type": "function_call",
  "name": "delegatecall"
}
```

可用于匹配 `delegatecall`、`selfdestruct`、`call`、`send` 等调用。该规则只负责匹配调用点；是否存在权限绕过、重入或其他漏洞，仍需要结合上下文判断。

### function_visibility

匹配函数可见性：

~~~json
{ "type": "function_visibility", "visibility": "external" }
~~~

可配置 public、external、internal 或 private。

### modifier_usage

匹配函数是否使用指定 modifier：

~~~json
{ "type": "modifier_usage", "name": "onlyOwner" }
~~~

可用于检查 onlyOwner、nonReentrant 等 modifier 的使用情况；它只匹配语法结构，不会证明 modifier 的实现本身安全。

### state_variable_visibility

匹配状态变量的可见性：

~~~json
{ "type": "state_variable_visibility", "visibility": "public" }
~~~

支持 public、internal 和 private。适合检查不应公开暴露的状态变量；public getter 本身不等于存在漏洞，需结合业务语义判断。

### state_variable_mutability

匹配状态变量的可变性：

~~~json
{ "type": "state_variable_mutability", "mutability": "mutable" }
~~~

支持 constant、immutable 和 mutable。可用于发现本应固定的配置值仍可被修改的情况；规则只匹配声明属性，不会推断业务预期。

## 规则定义

```json
{
  "id": "avoid-tx-origin",
  "name": "禁止使用 tx.origin 做身份认证",
  "description": "tx.origin 不应作为合约权限判断依据。",
  "category": "access-control",
  "severity": "high",
  "confidence": "high",
  "enabled": true,
  "match": {
    "type": "member_access",
    "base": "tx",
    "member": "origin"
  }
}
```

- `id`：2–120 个小写字母、数字、点、下划线或连字符，创建后不可通过 PUT 改名。
- `category`：小写分类标识。
- `severity`：critical、high、medium、low、informational。
- `confidence`：high、medium、low。
- `match`：只能使用上面列出的 AST 匹配类型和字段。
- `enabled`：是否在后续扫描任务中自动执行。

## API

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/v1/custom-rules` | 列出规则 |
| POST | `/api/v1/custom-rules` | 创建规则 |
| PUT | `/api/v1/custom-rules/{ruleKey}` | 更新规则并递增版本 |
| DELETE | `/api/v1/custom-rules/{ruleKey}` | 停用规则，不物理删除 |
| POST | `/api/v1/custom-rules/{ruleKey}/test` | 用提交的源码试跑单条规则 |
| GET | `/api/v1/custom-rules/{ruleKey}/tests` | 查询最近 50 次试跑记录 |

创建规则后，启用状态的规则会自动加入后续扫描任务。规则试跑会单独保存源码哈希、执行状态、命中数量和结果，不会创建正式扫描任务。

## 执行与限制

- 规则执行使用 Slither AST，不扫描注释或普通字符串文本。
- 自定义规则作为独立的 `custom-rules` 引擎结果保存，和 Slither/Wake/Mythril 的 Finding 一起进入统一归并流程。
- 自定义规则与 Slither 共用编译器选择器，支持 Solidity 0.4.26、0.5.17、0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30；缺少或不支持的编译器版本会标记为 blocked，不使用错误版本编译。
- 规则执行超时或编译失败会明确返回 failed，不能静默跳过。
- 目前支持成员访问、函数调用、函数可见性、modifier 使用、状态变量可见性和状态变量可变性六种匹配器；复杂跨函数数据流、权限上下文和经济模型规则仍需后续扩展。
