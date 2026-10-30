# 鹅城

个人资料归档与阅读应用。网页和可安装 PWA 共用同一 API，数据由你自己的 Docker 主机保存。白鹅图标原图和生成提示词保存在 [design/goose-city](design/goose-city/README.md)。

## 启动

```sh
sh scripts/up.sh
```

本地打开 <http://127.0.0.1:8920>。首次运行会生成 `.env`，登录信息保存在 `.local/credentials.txt`，权限为 `0600`。已有数据库中的密码不会因为修改环境变量而自动改变。

本次部署已配置专用 Tunnel，正式地址为 <https://datacenter.lxwkm.com>。初始中间件写入 Key 保存在 `.local/middleware-api.env`（`0600`）；可在设置中停用并生成新 Key。该文件是本机交付凭据，不属于源码。

首次完成配置后，也可直接运行：

```sh
docker compose up -d --build
```

## 组件

| 用途 | 组件 |
| --- | --- |
| 前端 | React、TypeScript、Vite |
| 交互组件 | Radix UI：Dialog、Dropdown Menu、Select、Tabs、Toggle Group、Checkbox、Switch、Tooltip |
| 动效与反馈 | Motion、Sonner |
| 数据与表单 | TanStack Query、React Router、React Hook Form、Zod |
| 上传与校验 | Uppy AWS S3、Web Worker、Noble Hashes |
| 工具 | Day.js、filesize、clsx |
| PWA | Vite PWA、Workbox、idb-keyval |
| 阅读 | react-markdown、remark-gfm、rehype-highlight |
| 数据展示 | Apache ECharts、d3-cloud |
| PDF 阅读 | React-PDF、PDF.js，本地 Worker、字体与 CMap |
| API／任务 | FastAPI、Pydantic、SQLAlchemy、独立 Worker |
| 数据库／文件 | PostgreSQL 17、Garage 2.5.0（S3） |
| 入口 | Nginx、Cloudflare Tunnel |
| 移动端 | 可安装 PWA；另保留 Capacitor Android 工程 |

数据库、对象存储和 API 不暴露宿主机端口，Web 仅绑定 `127.0.0.1:8920`。原件从经过账号鉴权的 API 读取，支持 HEAD、Range 和私有缓存策略。

## 使用

- 添加链接、Markdown、文字或多个文件。
- 阅读文章、图片、PDF，播放浏览器支持的视频／音频。
- X 串文合并为一份资料，按回复关系连续阅读；目录可逐帖跳转，各帖保留原链接、时间、引用和附件，缺失部分明确提示。
- 文章标题固定在顶栏，点击返回开头；已知发布时间按 `YYYY-MM-DD HH:mm:ss`（上海时区）显示，仅有日期的资料保留日期精度。
- 查看原始材料、采集记录、历史解析结果，写笔记与摘录。
- 侧栏「摘录集锦」集中浏览所有文章的摘录与想法，支持搜索、来源筛选、时间排序和直接跳页；点击来源回到正文对应位置。文章回收后其摘录自动隐藏，恢复后重新显示。
- 按来源、类型、标签、收集／发布／采集日期筛选；保存智能视图。
- “标签”页可搜索和组合标签，选择同时包含或任一匹配；“数据概览”提供词云、来源、类型和收集趋势，点击即可查看对应资料。
- 收藏、已读、批量加入合集、回收站与还原。
- 在分享面板开启“公开可见”，复制无需登录的阅读链接；选择是否加入公开收藏页。
- 在设置的“账号安全”中修改密码、生成一次性恢复密钥。
- “个人资料”可设置昵称、登录用户名和头像；改登录用户名需验证当前密码，当前会话和资料归属保持有效。
- 登录默认保持 30 天；取消“保持登录”后使用浏览器会话 Cookie。登录会话存于数据库，刷新页面和更新服务不会清空会话。
- 阅读页支持标题目录、当前章节定位与移动端目录弹层；没有小标题的长文会以原文段落开头导航。
- 在设置中创建中间件 API Key，查看任务、重试失败处理。
- 配置兼容 Chat Completions 的模型接口后，手动发起摘要与标签整理。系统不内置服务商密钥，也不默认发送资料给模型。

示例内容由 DataCenter 编写，图片来源在 `backend/app/demo_assets/provenance.json`。使用“查看示例”后才加入当前账号；可在设置中移除。

## 公开分享

默认所有资料私有。在阅读页的“分享”或卡片菜单中开启“公开可见”，即可分享当前版本。公开正文、相关图片、PDF 和音视频；个人笔记、摘录、采集记录、原始请求 JSON、解析器元数据与历史版本不会出现在公开接口中。

公开阅读链接为 `/s/<随机标识>`。设置中的“公开收藏”可以修改收藏页名称、复制链接或关闭收藏页；默认入口为 <https://datacenter.lxwkm.com/public>，各账号也有独立的 `/public/<标识>`。未勾选“显示在公开收藏页”的资料仍可通过单独链接查看。公开收藏页支持来源、类型、标签和全文搜索，搜索仅针对已公开的快照。

分享保存的是开启时的快照。Bot 新增解析版本、改标题或补充媒体后，需要在分享面板点击“更新公开内容”才会更新公开页。关闭分享立即拒绝后续的正文和媒体请求；移到回收站会关闭分享，还原后保持私有。文件逐次鉴权，支持 Range／HEAD；对象存储始终私有。浏览者已经下载的内容无法远程收回。

## Copy for LLM

阅读顶栏点击 **Copy for LLM**，复制包含标题、临时读取链接和到期时间的参考文本，粘贴给具备联网／HTTP 读取工具的 LLM。默认有效 3 小时，旁边的下拉按钮可选 1、3、6、12 小时，并单独撤销已创建的链接。

链接直接返回 UTF-8 Markdown，无需登录或 JavaScript。授权范围是创建时的这篇内容快照及其相关图片、PDF、音视频；已有解析文字和时间轴一起提供。私人笔记、摘录、采集记录、原始入库 JSON、历史版本、头像和其他资料不在授权内，也不会开启公开分享或加入公开收藏页。

到期、手动撤销或移入回收站后，正文和附件都停止响应有效授权；从回收站还原不会恢复旧链接。新解析结果需要重新点击复制才会出现在新链接中。链接只保存哈希，正文及附件使用 `no-store`，每次请求检查有效期和授权范围，不会进入 Workbox 缓存。持链接的人在有效期内均可读取；LLM 已经获取的文本无法通过链接撤销远程删除。

接口：账号会话 `POST /api/v1/items/{id}/llm-links`，请求体 `{"expires_hours":3}`（1–24 整数），返回 `url`、`copy_text`、`id`、`expires_at`；同路径 GET 列出有效链接，DELETE `/{link_id}` 撤销。Bot API Key 不可创建或管理授权。匿名读取路径是 `/api/v1/llm/{token}/content.md`，相关附件使用同一临时令牌，支持 HEAD／Range。

验证：`.venv/bin/python scripts/verify_llm.py --base-url https://datacenter.lxwkm.com`；仅建立合成资料。`--keep-ui` 可保留隔离账号检查界面，结束后使用 `--cleanup` 关闭这些测试链接、账号和会话。

## 密码与恢复

新密码接受 8–256 个字符，修改密码、恢复重置与部署主机命令使用同一长度规则。

“设置 → 账号安全”提供修改密码和一次性恢复密钥。生成／替换密钥需要当前密码，服务端仅保存哈希。密钥仅显示一次，下载或存入密码管理器；替换后旧密钥立即失效，使用后也会失效。登录页“忘记密码”使用账号与恢复密钥重置密码，不依赖邮件服务。

没有恢复密钥时，在部署主机的项目目录执行：

```sh
docker compose exec api python -m app.manage reset-password --username admin
```

命令交互输入新密码，不要将密码写在命令参数中。修改和重置密码都会使所有登录会话失效，但不会停用 Bot API Key。主机重置还会作废旧恢复密钥。已有数据库的密码不随 `.env` 自动变化；`.local/credentials.txt` 仅记录初次部署凭据，修改密码后请自行更新密码管理器。

隔离账号验证：

```sh
.venv/bin/python scripts/verify_sharing.py
# 如需保留合成资料检查页面：
.venv/bin/python scripts/verify_sharing.py --keep-ui
.venv/bin/python scripts/verify_sharing.py --cleanup
```

该脚本只创建和公开合成测试数据，不修改现有账号或资料。清理时关闭测试分享、停用测试账号与密钥，并将这些测试资料移到回收站。

## 支持边界

图片展示使用保留比例的 WebP 缩略图和高清展示版本，原始字节继续留存。新图片由 Worker 生成展示版本；已有资料可运行 `docker compose exec api python -m app.image_variants` 补齐。

私有图片支持浏览器缓存字节：响应使用 `private, no-cache` 和 ETag，按 Cookie／Authorization 区分；每次复用前仍验证账号权限，匹配时返回 304，避免重传图片。公开分享媒体保持 `no-store`，关闭分享立即阻止后续请求。Workbox 不存储账号、正文或私有媒体。

所有上传文件均保存原始字节。内置解析覆盖 UTF-8 文本、Markdown、HTML、JSON、PDF 文本、DOCX、XLSX、PPTX、EPUB、图片中英 OCR、SRT／VTT；媒体提取尺寸、时长和视频封面。浏览器不支持的视频编码会尝试生成 H.264 播放版本。

登录平台采集、网页快照、受限视频下载、视频转写和扫描 PDF OCR 由外部中间件提供；本应用接收并保存其解析结果。仅有 URL 时会保留链接并明确显示等待正文，不会假装已经归档整篇文章。特殊格式保留原件供下载，复杂版式和 DRM 内容没有通用解码保证。

大文件走 8 MiB 分块，默认上限 20 GiB。客户端使用独立 Worker 流式计算 SHA-256；后台再次校验。重新选择同一文件可以恢复已完成的分块。Uppy 负责传输、网络恢复和分块管理，Garage 凭据不会发送到浏览器。

## 公网部署

固定入口为 <https://datacenter.lxwkm.com>。在 Cloudflare 创建专用 Tunnel，将主机名指向同一 Compose 网络的 `http://web:8080`。把该 Tunnel 的运行 Token 填入 `.env` 中的 `TUNNEL_TOKEN`，然后：

```sh
docker compose --profile tunnel up -d --build
```

已配置 Token 时，`scripts/up.sh` 会自动启用 Tunnel。域名、Tunnel 与主机是首次配置项；应用启动不需要 MinIO 控制台或数据库手工建表。

已有 `cloudflared tunnel login` 证书时，也可用官方 CLI 配置本地管理的专用 Tunnel：

```sh
python3 scripts/configure_tunnel.py
docker compose up -d --build
```

脚本保存运行凭据到 `.local/cloudflared`，在 `.env` 设置 `COMPOSE_PROFILES=tunnel-local`。之后普通 Compose 命令就包含 Tunnel；不会覆盖冲突的 DNS 记录。两种 Tunnel 配置方式选择一种。

本项目选择 Garage 的维护依据见 [架构记录](docs/architecture.md)。

macOS 当前部署还保留宿主机 Tunnel 作为 Docker 出网异常时的备用入口，状态、重启与恢复到容器的命令见 [运行与恢复](docs/operations.md)。应用与存储仍通过 Compose 启动。

## 接入与验证

中间件约定、例子及重试规则见 [接入协议](docs/ingestion.md)。登录后可下载 `/api/v1/openapi.json`。

Node.js 22+ SDK：

```sh
npm install https://datacenter.lxwkm.com/downloads/lxwkm-datacenter-sdk-0.3.0.tgz
```

```js
import { DataCenter } from '@lxwkm/datacenter-sdk';
const dc = DataCenter.fromEnv(); // DATACENTER_API_KEY
const result = await dc.saveFile('./document.pdf', { tags: ['资料'] });
console.log(result.itemUrl);
```

SDK 文档见 [sdk/node/README.md](sdk/node/README.md)。Grok Bot 的初始指令模板在 [docs/grok-bot-init.md](docs/grok-bot-init.md)；已填入专用写入 Key 的版本在 `.local/grok-bot-init.md`，环境配置在 `.local/grok-bot.env`，均为 `0600` 私有文件。

采集助手先用 `dc.getTagVocabulary()` 获取现有标签，再根据标题与正文选主题；同义主题复用原名称，允许词表未覆盖的新标签。`normalizeTags()` 处理名称变体与去重，`planTaggingMedia()` 限制媒体分析：多图、超过 60 秒或时长未知的视频不主动查看，文本充分时始终只用文本。完整规则见 SDK 和 Bot 文档。

```sh
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python scripts/verify.py
docker compose restart postgres storage api worker web
.venv/bin/python scripts/verify.py --readback
```

验证脚本创建独立命名的测试资料，完成后移到回收站、停用测试 Key，不删除已有资料。结果保存在 `.local/verification.json`。

本次运行的验证记录与未验收项见 [验证记录](docs/verification.md)。

## 备份

```sh
sh scripts/backup.sh /你的备份目录
```

脚本短暂停止 API、Worker、Garage，导出数据库与完整对象存储，再恢复服务。备份包含配置与密钥，需要保存在私有位置。恢复步骤见 [架构记录](docs/architecture.md)。持久卷本身不等于备份。

当前服务运行在这台 Mac 的 Docker 中；主机关机或休眠会中断访问。迁移到常开主机时，按恢复步骤一起迁移数据库、对象和私有配置。

## 安装 App（PWA）

用 Android Chrome／Edge 打开 <https://datacenter.lxwkm.com>，通过账号菜单“安装应用”或浏览器菜单安装。iPhone／iPad 使用 Safari 的“分享 → 添加到主屏幕”。安装后以独立窗口启动，不需要 APK。

Android 支持的浏览器可以从系统分享面板将链接、文字、图片、PDF、视频或其他文件发到鹅城。分享先打开确认表单；登录和确认后才入库。文件仅为该次操作暂存到本机 IndexedDB，24 小时过期，提交或取消时清理，应用启动时清理过期草稿。

Workbox 只预缓存公开的脚本、样式、图标和离线页，不缓存账号、API、正文或原件。离线会显示重连页面。新版本通过提示或账号菜单手动更新，不主动刷新正在编辑的页面。系统分享支持取决于浏览器，普通文件选择和上传仍可使用。

## 可选 Android 工程

`frontend/android` 保留 Capacitor 工程；当前交付以 PWA 为主。

```sh
sh scripts/build_android.sh
```

需要 JDK 21、Android SDK 36。产物路径为 `frontend/android/app/build/outputs/apk/debug/app-debug.apk`。当前机器缺少这些依赖，APK 构建与真机体验应单独验收，不能用网页构建通过代替。
