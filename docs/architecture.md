# 架构与选型

## 边界

中间件负责跨平台采集与复杂解析；DataCenter 负责私有接收、证据留存、版本、整理和阅读。未知字段放入 metadata，完整请求另存，解析失败仍保留原件。

数据模型：User、Session、ApiKey、Item、Ingestion、Revision、Asset、ItemAsset、Collection、ItemCollection、Annotation、Upload、UploadPart、Job、Setting。

- Item 是资料；Ingestion 是一次采集；Revision 是一次解析；Asset 是不可变的文件字节。
- 采集与解析历史独立，避免每次重复采集覆盖旧证据。
- 每个私有实体包含 owner，附件和关联对象同时校验归属。
- 原始文件按 SHA-256 去重。派生封面和播放文件拥有自己的对象键。
- 用户笔记和人工整理独立于解析正文。
- Annotation 的定位信息保存在既有 JSON 字段，普通正文与串文使用原文、上下文和位置选择器；跨文章的摘录集锦只读取活动资料。`GET /api/v1/annotations` 需要 read 权限，同时校验摘录与资料归属，支持 q、platform、sort（newest／oldest）、limit（1–100）、offset。它不返回原始请求、完整正文或附件。
- 浏览器 Key 与账号会话分开；Key 只保存随机令牌的哈希。
- 模型密钥使用应用密钥加密保存，读接口仅返回是否配置。

## PostgreSQL 与任务

PostgreSQL 保存元数据与持久任务。任务通过 `FOR UPDATE SKIP LOCKED` 领取、附带租约；进程重启后可以重领过期任务。文件处理自动重试有上限，失败保留任务及原件；模型调用不在未知结果时自动重试。

中文关键词检索使用 Unicode 正文匹配与 pg_trgm 索引，支持标题、正文、OCR、字幕、笔记和标签。不是默认英文分词，也没有把关键词匹配标称为向量语义检索。智能视图每次重新评估筛选，最近七天等相对条件动态计算。

初始结构版本记录在 schema_versions。后续改变既有字段时应提供显式迁移；不要依赖 create_all 变更已有表结构。

## Garage

官方 MinIO 仓库在 2026-04-25 归档且说明不再维护，因此新项目默认选择 Garage 2.5.0。镜像同时覆盖 amd64 与 arm64，并固定 manifest digest。

- [MinIO 官方仓库](https://github.com/minio/minio)
- [Garage Quick Start](https://garagehq.deuxfleurs.fr/documentation/quick-start/)
- [Garage S3 兼容列表](https://garagehq.deuxfleurs.fr/documentation/reference-manual/s3-compatibility/)

Garage 用单节点模式自动创建布局、桶和接入 Key。S3 仅在 Compose 内网可见。应用代理文件鉴权与 Range，不依赖外部匿名桶。Garage 不提供完整 AWS Bucket Policy 或原生对象版本管理，资料版本在数据库中显式记录。

## 前端

复杂交互采用 Radix UI 原语，动效采用 Motion；文件分块、重连与恢复采用 Uppy。应用只提供私有 S3 适配与文件接收回执。Noble Hashes 在 Web Worker 中流式校验源文件，原件入库后由后台再次校验。

参考来源：

- [Designeer](https://designeer.xyz/) 与其灵感目录：实际浏览了目录导航、筛选和画廊。
- [Cosmos](https://www.cosmos.so/)：实际浏览了视觉内容和集合的呈现。
- [mymind Spaces](https://mymind.com/how-to-get-the-most-out-of-spaces)：参考动态保存筛选。
- [Readwise Reader](https://docs.readwise.io/reader)：参考统一文章、PDF、视频的资料模型。
- [Radix Tabs](https://www.radix-ui.com/primitives/docs/components/tabs)：使用其键盘与可访问行为。
- [Motion React](https://motion.dev/docs/react)：布局过渡、弹窗、选项卡指示和阅读进度；尊重减少动态效果设置。

组件负责行为，产品样式用统一变量定制。页面以内容和动作表达结构，来源、技术状态、原件校验等详细信息在需要时展开。

PWA 使用 Vite PWA／Workbox，更新由用户确认。系统分享的 POST 在 Worker 中先生成本机草稿，经账号登录与确认后才上传；附注随原件保存。PDF 使用 React-PDF／PDF.js，Worker、字体及 CMap 均同源部署，避免依赖浏览器内嵌 PDF 插件。

Node SDK 采用 Node 内置 fetch、crypto、流式文件 API 和 mime-types。SDK 提供资料提交、附件上传、持久断点、状态等待、追加解析和按权限读取；幂等采集可以安全重试，新建上传会话不在结果未知时自动重试。SDK 的 tgz 与校验信息作为 Web 静态文件发布，凭据单独交付。

## 备份与恢复

`scripts/backup.sh` 先暂停写入者和 Garage，再分别保存 PostgreSQL dump、Garage 数据、环境配置及本地 Tunnel 凭据，避免仅拷贝运行中的 SQLite 元数据文件。数据库、对象存储、APP_SECRET 必须成套保留，否则附件关联或模型密钥可能无法恢复。

恢复到新实例：

1. 使用备份的环境配置创建隔离的新 Compose 项目，保持 API／Worker／Tunnel 停止；如使用本地管理 Tunnel，将备份的 cloudflared 目录放回 `.local/cloudflared`，目录权限 `0700`、文件权限 `0600`。
2. 初始化空 PostgreSQL，使用 `pg_restore` 恢复 database.dump。
3. 将 garage 目录完整恢复到新实例对象存储卷，保持原有权限和 RPC secret。
4. 启动存储与 API，验证 health/ready、附件 SHA-256、历史版本和视频 Range。
5. 完成核验后再接入正式域名。

原实例在新实例验证前保留。应用回收站是可恢复的软删除，原始文件不会因删除一个资料引用而被立即清理。

## 当前明确的后续项

- 配置真实模型后验证智能整理的结果质量与供应商兼容性。
- Android APK 编译、签名、真机验证以及图片／视频系统分享接收。
- 更大资料量下检索与导出的性能验收、数据库增量迁移机制。
- 扫描 PDF OCR、语义检索、PDF 页内批注定位由后续版本或中间件扩展。
