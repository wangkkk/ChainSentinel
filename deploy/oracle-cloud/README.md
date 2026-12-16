# Oracle Cloud 部署指南

本指南用于在 Oracle Cloud Infrastructure（OCI）Compute VM 上部署 ChainSentinel。**本仓库只提供部署配置和操作脚本，不会自动创建 OCI 资源，也不会代替你产生云费用。** 真实部署前请先确认预算、区域配额、存储和公网带宽费用。

## 1. 计算实例与网络

- 选择 **AMD x86-64** Compute VM。当前 Foundry/Echidna Runner 使用官方 Echidna 容器镜像；该镜像目前只构建 x86 系统，因而不要直接使用 Ampere A1 ARM 实例部署完整扫描栈。详见 [Echidna 官方 Docker 说明](https://github.com/crytic/echidna#docker-container)。
- 资源建议（经验估算，不是 OCI 服务承诺）：低并发测试至少 4 OCPU / 16 GiB RAM；长期运行和多个深度扫描并发建议 8 OCPU / 32 GiB RAM 或更高。
- 建议独立 Block Volume 存放 PostgreSQL、Redis、导出文件和备份；系统盘与数据盘都应启用加密。
- VCN Security List / NSG 只开放：
  - TCP 22：仅管理员固定公网 IP。
  - TCP 80、443：公网访问 Caddy。
  - 不开放 3000、3001、5432、6379、8000、8010、8011、8013 等应用/数据库/Runner 端口。
- VM 内再配置 UFW 或 firewalld。不要将 Docker daemon 的远程 API 暴露到公网。

## 2. 安装运行环境

在 Ubuntu LTS x86-64 VM 上安装 Docker Engine、Docker Compose Plugin、Git 和 Caddy。安装包请使用 Docker、Ubuntu 和 Caddy 官方仓库；不要使用来源不明的一键安装脚本。

~~~bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates ufw
# 按 Docker 官方文档安装 Docker Engine 与 Compose Plugin
# 按 Caddy 官方文档安装 Caddy
sudo usermod -aG docker "$USER"
~~~

重新登录后：

~~~bash
git clone https://github.com/wangkkk/ChainSentinel.git
cd ChainSentinel
git checkout main
~~~

生产环境应部署经过验证的 release/tag。当前功能仍在 develop 开发和 CI 验证阶段；不要把未验证的 develop HEAD 当作生产版本。

## 3. 配置环境变量

~~~bash
cp .env.example .env
chmod 600 .env
openssl rand -hex 32
openssl rand -base64 32
~~~

将生成的独立随机值分别用于 PostgreSQL 密码、API Token、管理员初始密码和 MFA 加密密钥。不要复用同一串密钥。生产环境至少设置：

- NODE_ENV=production
- API_ACCESS_TOKEN：高熵服务级运维 Token。
- POSTGRES_PASSWORD：强数据库密码。
- BOOTSTRAP_ADMIN_EMAIL、BOOTSTRAP_ADMIN_PASSWORD：首次管理员账号；首次登录后更换密码。
- AUTH_ENCRYPTION_KEY：Base64 编码的 32 字节密钥。必须稳定保存并加密备份；丢失会使已启用 MFA 的用户无法解密 TOTP 密钥。
- WEB_BASE_URL=https://你的域名
- EMAIL_VERIFICATION_REQUIRED=true、RESEND_API_KEY、EMAIL_FROM：如需强制邮箱验证。
- 各链 RPC URL / API Key：使用有配额和 trace 支持的只读 RPC 服务。

不要把真实密钥写进 Git、Issue、日志或备份目录中的明文配置文件。

## 4. 启动服务

Compose 将 API 和 Web 端口绑定到 127.0.0.1，数据库和 Runner 不发布宿主机端口。

~~~bash
docker compose -f deploy/docker-compose.yml config
docker compose -f deploy/docker-compose.yml up -d --build
bash scripts/health-check.sh
~~~

首次启动会运行数据库迁移并初始化 Bootstrap Admin。查看状态：

~~~bash
docker compose -f deploy/docker-compose.yml ps
docker compose -f deploy/docker-compose.yml logs --tail=200 api
docker compose -f deploy/docker-compose.yml logs --tail=200 fuzz-runner
~~~

## 5. 配置 HTTPS

将 Caddyfile 中的 chainsentinel.example.com 替换为真实域名，并确保 DNS A 记录指向 VM 公网 IP。宿主机 Caddy 配置：

~~~bash
sudo cp deploy/oracle-cloud/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
~~~

Caddy 反向代理到 127.0.0.1:3001 并自动申请/续期 TLS 证书。OCI NSG 和主机防火墙只需开放 80/443。不要把 API Token 放到浏览器或 Caddy 配置中。

## 6. 备份与恢复

备份 PostgreSQL、Redis 队列持久化数据和 XLSX 导出文件。备份过程会短暂停止 API、Web、Worker、Scanner 和 Runner，完成一致性快照后自动启动服务；请安排低峰维护窗口：

~~~bash
BACKUP_DIR=/var/backups/chainsentinel BACKUP_RETENTION_DAYS=14 bash scripts/backup-stack.sh
~~~

建议每日低峰执行一次，并将备份加密后上传到 OCI Object Storage 的私有 Bucket。Bucket 应启用服务端加密、访问控制、版本/保留策略；备份中的数据库和导出文件可能包含敏感安全数据。

示例 cron（请根据实际路径和维护窗口调整）：

~~~cron
0 2 * * * BACKUP_DIR=/var/backups/chainsentinel /bin/bash /opt/ChainSentinel/scripts/backup-stack.sh >> /var/log/chainsentinel-backup.log 2>&1
~~~

恢复会停止应用服务并覆盖数据库、Redis 和导出卷，必须人工确认：

~~~bash
CONFIRM_RESTORE=YES bash scripts/restore-stack.sh /var/backups/chainsentinel/chainsentinel-YYYYMMDDTHHMMSSZ
bash scripts/health-check.sh
~~~

至少每月在独立测试环境做一次恢复演练。不要只检查备份文件存在；必须实际恢复并验证登录、任务队列、导出下载和扫描记录。

注意：.env、SSH 私钥、OCI API Key 和 AUTH_ENCRYPTION_KEY 不包含在上述数据备份中，必须通过独立的密钥管理流程加密备份。

## 7. 运维与监控

- 定期运行 bash scripts/health-check.sh，并将结果接入 OCI Monitoring / Logging 或现有告警平台。
- 监控 VM CPU、内存、磁盘、Docker 容器重启、PostgreSQL 连接数、Redis 内存、扫描队列积压、Runner 超时率和备份年龄。
- 为 Docker 日志配置轮转；避免日志记录密码、Token、完整源码或通知正文。
- 深度扫描会消耗较多 CPU/内存；不要无限提高并发。当前 Fuzz Worker 和 Runner 有容器级资源限制。
- 更新前先备份；在 staging 验证迁移和扫描结果后再部署 release。
- 定期轮换 API Token、RPC Key、邮件和 Telegram 凭据；轮换 MFA 加密密钥需要专门的密钥重加密迁移，不能直接替换现有值。

## 8. 当前限制

- 本项目尚未在用户的真实 OCI 账号/区域创建实例，也没有进行真实公网 DNS、TLS、长期稳定性或费用验证。
- 当前 Foundry/Echidna 只对用户提交的 Solidity Harness 做本地模拟，不会 Fork 主网状态。
- 多用户目前共享同一数据空间，尚无租户级隔离。
- 邮件/Telegram 发送是管理员显式触发；不提供联系人管理、人工披露审批或通知状态跟踪。
- 备份/恢复脚本需要在实际部署环境验证权限、磁盘容量和恢复时间目标（RTO/RPO）。
