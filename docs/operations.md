# 运行与恢复

## 当前 macOS 主机的隧道备用入口

2026-10-30 16:05（Asia/Shanghai）启用宿主机 cloudflared，恢复正式域名访问。此时 Docker 容器无法连接外网及 host.docker.internal，隧道持续报 `no route to host`／`i/o timeout`；宿主机可以连接相同 Cloudflare 节点，本地 `127.0.0.1:8920`、应用健康接口、PostgreSQL 和 Garage 均正常。单独重启 Tunnel 容器未恢复。

宿主机运行 Cloudflare 官方 2026.9.3 arm64 二进制，复用本项目已有 Tunnel 凭据和域名，源站改为 `http://127.0.0.1:8920`。未创建新 Tunnel、修改 DNS、重置账号或更改资料。应用、数据库、对象存储仍由 Compose 管理。原 Compose 中的 Tunnel 配置保留，容器网络恢复后可继续使用。

下载来自官方 GitHub Release，压缩包 SHA-256 已与 Release digest 核对：

```text
587c2cfb1c230fe36c7fa7727da78be459dae028cabe8c001291999350f07095
```

本机文件均在私有目录，不提交到 Git：

- `.local/cloudflared/native/cloudflared`：宿主机二进制。
- `.local/cloudflared/native/config.yml`：宿主机配置，仅路由正式域名到本地 Web。
- `.local/cloudflared/credentials.json`：原有运行凭据，权限 `0600`。
- `.local/cloudflared/native/stderr.log`：连接日志。
- `.local/outage-20261030/native-tunnel.json`：安装与恢复回执，包含本机 metrics 端口。
- `~/Library/LaunchAgents/com.lxwkm.goose-city.tunnel.plist`：独立用户服务，登录时启动，异常退出后自动重启；不会覆盖其他 Cloudflare 服务。

查看状态、手动重启：

```sh
launchctl print gui/$(id -u)/com.lxwkm.goose-city.tunnel
launchctl kickstart -k gui/$(id -u)/com.lxwkm.goose-city.tunnel
curl --fail http://127.0.0.1:8920/api/v1/health/ready
curl --fail https://datacenter.lxwkm.com/api/v1/health/ready
```

如需重新加载已有的宿主机服务：

```sh
launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/com.lxwkm.goose-city.tunnel.plist"
```

如需回到仅使用容器 Tunnel，先确认它的日志出现 `Registered tunnel connection`，再停止备用服务并再次检查公网：

```sh
docker compose logs --tail 30 tunnel-local
launchctl bootout gui/$(id -u)/com.lxwkm.goose-city.tunnel
curl --fail https://datacenter.lxwkm.com/api/v1/health/ready
```

宿主机备用入口修复的是公网访问，不会修复 Docker 自身的出网故障。容器内的外部模型调用、来源下载仍可能受影响；不能把网页恢复等同于这些功能已恢复。Docker 全局重启会影响其他项目，本次没有执行。

恢复验证包括宿主机 Tunnel 的四条已注册连接、公网首页和健康接口 200、私有 API 匿名 401，以及现有 PWA／SDK 分发的 16 项只读检查。实际记录位于 `.local/outage-20261030/`。

官方诊断参考：[Tunnel TCP connection timeout](https://developers.cloudflare.com/tunnel/troubleshooting/#tcp-connection-timeout)。
