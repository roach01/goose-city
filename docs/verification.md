# 验证记录

日期：2026-10-28。测试针对实际运行的 Docker Compose 服务、PostgreSQL 和 Garage。

| 检查 | 结果 |
| --- | --- |
| TypeScript 与生产构建 | 通过，实际镜像已更新 |
| 生产 npm 依赖审计 | 0 项已知漏洞，结果见 `.local/npm-audit.json` |
| 本地完整接口检查 | 37 项通过，见 `.local/local-verification.json` |
| 正式 HTTPS 入口完整接口检查 | 37 项通过，见 `.local/public-verification.json` |
| 容器重启后的持久化回读 | 6 项通过，见 `.local/restart-verification.json` |
| Cloudflare Tunnel | 专用 datacenter Tunnel 已建立连接，正式入口返回正常页面与健康状态 |
| 初始中间件 Key | 已创建 ingest 权限 Key，保存在 `.local/middleware-api.env`，文件权限 0600 |

完整接口检查包括：登录、匿名与写入 Key 权限隔离、跨来源写入拒绝、MIME 检测、原始 JSON 字节保真、幂等重试与冲突、重复采集和解析版本、发布时间精度与时区、中文正文与标签检索、人工整理优先、动态筛选、分块恢复和重试、后台 SHA-256 校验、完整文件回读、Range 206／416、HEAD、HTML 原件安全下载、回收站还原、停用 Key、私有缓存和退出登录。

公网文件测试实际传输了 16 MiB + 127 字节的随机文件，并核对下载后 SHA-256。最终验证修正了反向代理造成的重复响应头，之后重新完成全部 37 项检查。

## 界面验证

- 实际使用 Uppy 选择本地 MP4，完成分块传输、接收和媒体处理，并在阅读器载入 12 秒、1280 × 720 的视频，媒体元素无解码错误。
- 检查宽屏、普通桌面与 390 × 844 手机尺寸；手机页面无横向溢出。
- 检查 Markdown、表格、代码、原始材料与历史版本页、笔记保存，以及 Radix 选项卡的键盘切换。
- 正式域名已在 Microsoft Edge 中完成账号登录；没有保存密码到浏览器。
- 应用测试账号已停用并撤销会话，生成的接口测试资料已移到回收站，测试 Key 已停用。

本地截图：

- `.local/screenshots/library-desktop.jpg`：真实页面中的示例资料。
- `.local/screenshots/mobile-reader.jpg`：手机尺寸的 Markdown 阅读页面。

## 备份与待验收部分

备份脚本已实际执行，保存数据库、对象存储、配置和运行凭据，生成逐文件 SHA-256 清单。另在容器重启后验证原件哈希与元数据。尚未在另一台主机上执行完整灾难恢复演练。

Android 工程已生成并配置 HTTPS 地址及文字／链接分享入口；当前主机没有 JDK 21 与 Android SDK 36，尚未生成 APK 或完成真机验收。PWA 可从支持安装的浏览器添加到主屏幕。

模型配置、加密存储和智能整理任务已实现。没有用户提供的模型密钥，尚未调用真实模型，也未验证摘要与分类质量。扫描 PDF OCR、视频自动转写、跨平台登录采集和向量语义检索不属于已验证的内置能力；可由中间件补充结果。20 GiB 上限下的大文件、超大 ZIP 导出及更大数据量性能尚未压测。

服务当前运行在本机 Docker，公网可用性依赖主机常开与网络连接。

## PWA 与 Node SDK 增补验证

同日完成：

| 检查 | 结果 |
| --- | --- |
| Node SDK 自动测试 | 11 项通过，包含 ESM、CommonJS、幂等、重试、取消、断点与哈希失败 |
| Node.js 22 容器兼容性 | 同一组 11 项测试通过 |
| SDK 与实际本地服务 | 9 项通过；10 MiB + 127 字节文件在一块完成后中断，换新 SDK 实例恢复，完整读回校验一致 |
| 从公网包地址安装并调用 | 7 项通过；实际 npm 安装、HTTPS 入库、PDF 上传、读取和写入 Key 隔离 |
| PWA 与分发文件 | 16 项只读检查，包含正式服务 Worker 字节、作用域、图标、缓存头、PDF Worker MIME 和 SDK 下载哈希 |
| 生产依赖审计 | Web 与 Node SDK 均为 0 项已知漏洞；构建开发依赖仍有低风险报告，详见本机审计 JSON |

结果文件为 `.local/sdk-test.log`、`.local/sdk-node22.log`、`.local/sdk-live-verification.json`、`.local/sdk-public-verification.json`、`.local/pwa-release-verification.json`。

Edge 实际验证了账号菜单“安装应用”打开浏览器原生安装确认框，确认发布者为 `datacenter.lxwkm.com`；没有执行最后的系统安装。手动更新提示可更新当前 Worker。

通过本机表单模拟系统分享协议，发送真实项目 PDF 与文字附注，验证 `POST /share-target` 在 Worker 中转为草稿、打开确认表单，取消不入库，确认后原件和附注一起存档。PDF.js 在实际页面渲染两页原件，并验证翻页与 125% 缩放。图像证据为 `.local/screenshots/pwa-install.png` 和 `.local/screenshots/pwa-pdf-reader.png`。

PWA 使用 Vite PWA 与 Workbox。仅预缓存公开脚本、样式、图标及离线页；账号、API 与原件保持在线鉴权。显式分享的文件暂存于独立 IndexedDB，提交、取消、退出登录及过期清理分别处理。Android／iOS 的系统安装与原生分享面板尚未在真机上验收；分享请求的浏览器协议路径已经验收。离线页及导航失败处理已部署，尚未进行手机断网场景验收。

SDK 包为 `@lxwkm/datacenter-sdk@0.1.0`，经版本化 HTTPS tgz 分发，未发布到公共 npm registry。公开包不包含任何实时凭据；专用 Grok Bot Key 和完整初始指令仅保存在 `.local` 中的 `0600` 私有文件。

## 阅读、公开分享与密码恢复增补

2026-10-28 完成。部署前已保存数据库、对象存储和私有配置备份 `.local/backups/20261028T091321Z`。

- 本地与正式 HTTPS 地址分别通过 47 项隔离账号检查。涵盖默认私有、API Key 不可发布、跨站操作拒绝、公开字段白名单、原始请求与私人笔记隔离、跨账号／无关附件拒绝、图片／PDF／音视频的 Range 和 HEAD、搜索只查公开快照、取消公开即时失效、回收站还原保持私有，以及手动更新公开版本。
- 修改密码使原会话失效；一次性恢复密钥替换、单次使用、跨设备会话失效、错误响应不回显密码、恢复频率限制均通过。Bot API Key 保持有效。验证只修改专门创建的测试账号，没有修改主账号密码。
- 前端 TypeScript 与生产构建通过；正式域名的 16 项 PWA／分发检查通过。API 和公开媒体均使用 `no-store`，Workbox 仍不缓存正文或原件。
- 浏览器实际检查 1280 × 720 桌面和 390 × 844 手机视口。600 × 900 的竖图完整显示，上下边缘可见，封面 `contain`、位置 `50% 50%`、悬停不放大，无横向溢出。
- 私有文章下滚 824 px 后顶栏仍在手机视口 y=59，公开文章下滚后顶栏固定 y=0。顶栏保留文章标题并可点击返回开头。日期实际显示为 `2026-10-28 17:30:08`。重复的来源头部仅在阅读展示时整理，历史解析版本仍可查看原文。
- 实际验证 Radix 版本选择、分享面板、账号安全设置、公开收藏页，以及手机公开搜索从两张卡片筛至一张。尚未进行 Android／iOS 真机安装与系统分享回归。

结果为 `.local/security-local-verification.json`、`.local/security-public-verification.json` 与 `.local/pwa-release-verification.json`。页面截图保存在 `.local/screenshots/reader-desktop-after.png`、`reader-mobile.png`、`reader-mobile-scrolled.png`、`version-select.png`、`share-panel.png` 和 `public-gallery-mobile.png`。这些界面验证使用合成测试资料。正式域名的已有公众号文章也已在 Edge 核对，发布时间显示 `2026-10-23 13:35:00`，截图为 `article-live-after.png`。

验证结束后已停用隔离账号、撤销其会话与 API Key、关闭测试分享，并将其资料移到回收站。主账号的 4 份资料保持私有，没有启用任何现有资料的公开开关。

清理后的完整备份保存在 `.local/backups/20261028T095813Z`；备份结束后数据库、对象存储与 API 已恢复健康，正式 HTTPS 入口可访问。

同日按用户要求将账号密码下限统一调整为 8 个字符（上限仍为 256）：前端修改／恢复表单、API、部署主机重置命令和首次账号初始化均已同步。前端生产构建通过；正式域名 50 项隔离账号检查通过，包含 8 字符修改及恢复成功、7 字符拒绝且不消耗恢复密钥。记录为 `.local/password-eight-verification.log` 与 `.local/security-public-verification.json`；测试账号与公开测试资料已自动停用。

## 鹅城：目录、个人资料与图片优化

2026-10-28 完成部署。升级前数据库快照为 `.local/goose-before-migration.dump`；新增个人资料、展示图片版本和实例配置表，保留已有账号、资料、会话与 Bot Key。

- 名称统一为“鹅城”，内置 imagegen 生成白鹅抱书图标。网页标识、登录页、favicon、Apple 图标、普通及 maskable PWA 图标已经导出并部署；原图与完整提示词在 `design/goose-city/`。
- 保持登录默认 30 天，可取消改用浏览器会话 Cookie。正式域名原有 Edge 会话在服务更新后仍有效；隔离账号验证刷新、重新登录和账号改名均保留正确资料归属。
- 个人资料支持昵称、登录用户名、头像上传与移除。登录用户名修改需要当前密码，头像限制大小、像素并转为 WebP；当前头像不进入公开文章字段。浏览器实际修改测试昵称后，侧栏即时同步。
- Markdown 标题自动生成目录和唯一锚点，宽屏侧栏、桌面和手机弹出目录均可导航；没有标题的长文使用真实段落摘录。正式域名的既有公众号文章已显示 9 个段落入口。顶部标题继续固定，发布时间继续精确到秒。
- 输入框、选择器、密码显示、笔记区和占位提示统一；补充图片加载占位、失败提示、页面与菜单过渡、卡片和按钮反馈，遵循系统减少动态效果设置。继续使用 Radix、Motion、React Hook Form 和 Zod，目录复用 remark 与 github-slugger。
- 新图片由 Worker 生成等比例 640 px 缩略图与 1600 px 展示版本；已补齐 48 份活动图片，原始字节保持不变。私有图片现在允许浏览器保留字节，使用 `private, no-cache`、ETag 和 Cookie／Authorization 区分，每次复用前仍鉴权，成功后可 304 避免重传；公开图片保持可撤销的 `no-store`。这取代前一次记录中所有 API 图片一律 `no-store` 的策略；Workbox 仍不存储私有 API 或媒体。

验证结果：前端 TypeScript 和生产构建通过；阅读目录 5 项测试、正式 HTTPS 账号／图片 35 项检查、公开分享与账号安全回归 50 项、最终 PWA／分发 16 项，共 106 项自动检查通过。结果分别保存在 `.local/goose-verification.json`、`.local/goose-sharing-regression.log` 和 `.local/goose-pwa-verification.log`。

实际检查 1280 × 720 桌面和 390 × 844 手机视口，手机无横向溢出，目录跳转后标题仍固定在 y=59；笔记保存后刷新仍显示内容，更新 PWA 后登录仍有效。减少动态效果时动画为 `none`、滚动为 `auto`。截图为 `.local/screenshots/goose-notes-desktop.png`、`goose-toc-mobile.png`、`goose-notes-mobile.png`、`goose-profile.png` 和 `goose-login.png`。手机安装及系统分享仍待真机验收。

验证只创建、修改和公开合成测试资料。结束后已关闭测试公开分享、停用这两个账号与 Key、撤销会话并将其资料移到回收站；已有用户资料与登录没有修改。

## 阅读正文重复信息修正

2026-10-28，修正 X 资料归为笔记时跳过去重的问题。私人和公开阅读页共用 Markdown AST 去重：只处理开篇完整的元数据块，并识别页面标题附加 `— @账号` 的同名正文标题。支持加粗标签、链接、独立段落及换行；混合正文、后文中的署名、代码示例与无关章节标题继续保留。原始 Markdown、解析版本和导出内容均未修改。

9 项阅读回归测试及前端 TypeScript／生产构建通过。回归包含用户截图中的标题与三项元数据格式，以及防止误删正文、代码缩进和后文署名的检查。部署后的 16 项 PWA／分发检查通过，日志为 `.local/metadata-cleanup-pwa.log`。正式域名中同一篇 X 内容已实际核对：顶部标题和作者／时间保留，正文重复标题及三项元数据已消失，目录不再列出重复标题；更新后原账号继续保持登录。页面截图为 `.local/screenshots/metadata-cleanup-live.png`，局部图为 `metadata-cleanup-detail.png`。

## Copy for LLM 临时授权

2026-10-29 部署。升级前数据库快照 `.local/before-llm-reference.dump`，权限 0600；迁移 4 仅新增 `llm_references` 表。

- 阅读顶栏一键复制，默认 3 小时，1／3／6／12 小时可选。复制文本包括标题、直读 Markdown 地址、明确的上海时区到期时间和引用用途说明。浏览器不允许自动复制时提供选中文本手动复制；已有临时链接可单独撤销。
- 创建和管理要求本人账号会话及原有来源校验，Bot Key 无权授权。每条链接使用 256 位随机令牌，数据库仅存哈希，授权固定到单篇内容的创建时快照和相关媒体白名单；私人笔记、采集 JSON、其他资料、头像及历史版本均不授予读取权限。
- 读取无需 Cookie 或 JavaScript，支持 UTF-8 Markdown、图片／PDF／音视频、已解析文本与时间轴。正文和媒体逐次验证有效期、撤销状态、资料是否在回收站以及附件归属；到期和撤销后 GET／HEAD／Range 均不能继续读取，还原资料不恢复旧授权。使用 no-store、no-referrer 及 noindex 响应头，不加入公开收藏或 Workbox 缓存。
- 正式 HTTPS 36 项合成资料检查通过：默认时限、非法时限、匿名／Key／跨账号／跨来源隔离、哈希令牌存储、正文白名单、快照稳定、附件 Range、到期、单条撤销、回收站和还原。到期场景通过将合成链接的服务端时间设为过去验证，不依赖客户端倒计时或清理任务。记录为 `.local/llm-verification.json` 和 `.local/llm-verification.log`。
- 公开分享与账号安全回归 50 项、阅读回归 9 项、前端 TypeScript 和生产构建通过；正式 HTTPS PWA／分发 16 项检查通过。日志为 `.local/llm-sharing-regression.log`、`.local/llm-web-final-build.log`、`.local/llm-pwa-verification.log`。
- 浏览器实际点击复制并读回剪贴板，确认完整公网直读地址与期限；手机改选 1 小时并复制、撤销后，公网 HTTP 校验返回 404，另一条 3 小时链接仍返回 200。1280 × 820、800 × 820 与 390 × 844 无横向溢出，窄窗口仍保留顶栏标题。截图为 `.local/screenshots/llm-copy-desktop.png`、`llm-copy-options.png`、`llm-copy-mobile.png`。

普通 HTTP 客户端及 ChatGPT-User／Claude-User 请求头经公网读取合成 Markdown 均返回 200。当前会话的 web 浏览工具对本站首页和临时地址均报告不可访问，未将该工具的读取计入通过；使用者的 LLM 需要具备能访问该域名的联网／HTTP 工具。链接失效只会阻止后续请求，不能远程删除模型已读取的文本。

验证没有公开或修改已有用户内容。合成链接已全部撤销，测试账号与 Key 已停用、会话已撤销，合成资料移入回收站；测试页已关闭，视口和剪贴板已恢复。


## 数据概览、标签浏览与 SDK 0.2.0

2026-10-29 完成部署。升级前数据库快照 `.local/before-analytics.dump`；迁移 5 仅添加活动资料标签的 GIN 索引。

- 数据概览提供标签词云、来源分布、收集趋势、类型分布和资料／未读／收藏／标签统计，支持 30／90／365 天与全部时间。统计排除回收站，按上海时区归属日期；长历史使用按月趋势，缺失时段补零。词云、图表和明细可以跳到相同日期范围内的对应资料。
- 标签页支持名称搜索、次数／最近使用／名称排序、分页和多个标签的交集／并集。沿用资料库的类型、来源、日期、搜索与智能视图；旧的单标签地址仍兼容。标签索引分页不再截断为前 100 个。
- SDK 0.2.0 增加 `getTagVocabulary()`，ingest 或 read Key 均可查本人活动资料的标签名与使用次数；不返回资料 ID、正文或笔记，也不扩大 Key 的正文读取权限。响应提供可分页词表和明确的生成规则：标题＋内容，优先复用，允许新主题，内容不足时留空。
- `normalizeTags()` 处理名称变体与去重；同义词是否相同由采集 LLM 判断。`planTaggingMedia()` 只规划预算，不请求模型：多图、超过 60 秒或未知时长视频禁止主动分析；必要单图最多 1 张／768 px，短视频最多 2 帧。SDK 文档、接入协议和私有 Bot 初始指令已同步。
- 正式 HTTPS 聚合与筛选 36 项、阅读与标签 14 项、SDK 单元 17 项、词表端到端 14 项、最终 PWA／下载哈希 16 项通过；另从公网 tgz 全新安装 0.2.0 并实际调用词表、规范化与媒体规划。前端 TypeScript／生产构建和 Python 编译通过。日志在 `.local/analytics-verification.json`、`final-reader-tests.log`、`tagging-live-verification.log` 和 `final-pwa-verification.log`。
- 浏览器验证词云跳转、日期范围保留、标签交集 1 份／并集 4 份、图表类型下钻；1440 × 1160 桌面与 390 × 844 手机均无横向溢出。数据概览截图为 `.local/screenshots/insights-desktop.png`、`insights-mobile.png`，截图使用隔离测试账号的资料，不是主账号统计。

## 扁平文章阅读修复

同日依据用户给定的 X 文章修复阅读展示。原件只有 Markdown 与 TXT，没有正文配图，无法凭空恢复图片。

- 通过已有章节编号、前言／结语等明确线索恢复标题和自然段，将连续字段式要点恢复为列表，并区分话术／提示词标题；不重写原文、不自动执行文中命令。保留原有代码、表格、引用和链接；正常 Markdown 不进行无依据的全篇重排。
- 清理开头重复的作者、来源、时间、互动 JSON 与收录记录，保留文章和开源资源链接。修正 CSS 层加载顺序导致段距被 reset 清零的问题。
- 这篇内容在隔离账号内的相同正文预览生成 41 个原有章节、231 个自然段。检查了正文文字顺序与完整性，原账号的 revision ID 和原始 Markdown SHA-256 均保持一致。原始材料、历史版本和导出仍保留采集内容。
- 桌面目录跳转后章节位于 y=110、标题栏 y=0；手机在减少动态效果下目录精确定位 y=145、标题栏 y=59，视口和页面宽度均为 390。阅读截图为 `.local/screenshots/reader-format-desktop.png` 和 `reader-format-mobile.png`。采集指令已补充真实 Markdown 段落、章节及配图归档规则，以减少后续入库丢失格式。


## X 富文本长文恢复与数字章节补充

2026-10-29，根据用户反馈的《GitHub 小白入门教程》核对原帖与入库记录。原解析把富文本压为 273 行纯文本，额外拼上截断预览标题和元数据；读取来源的转换器还跳过了全部 atomic 嵌入节点。此前仅识别中文章节的阅读恢复没有覆盖这类数字章节。

- 从原帖取得 261 个结构块。12 个嵌入节点实际为 9 张图片、2 段 Markdown 代码示例和 1 条分隔线；均按来源位置恢复。原有标题层级、加粗与超链接一并保留，没有通过看图或模型猜测内容。
- 增加离线适配脚本 `scripts/restore_x_article.py`，复用当前 twitter-cli 的标题／段落／列表转换器，补齐嵌入节点与字体、链接。UTF-16 字体偏移与中文标点的 CommonMark 边界分别处理；未知嵌入、未归档图片或非图片媒体会明确失败，防止静默丢失。
- 原图总计 985,337 字节，仅下载、验证文件和存档，不调用视觉或转写模型。原件 SHA-256 完整核对，并生成等比例 WebP 展示版本。富文本原始 JSON 同时作为私有原件归档，包含来源结构、不包含鉴权头。
- 为原资料追加解析版本，没有覆盖旧版本或原始 TXT。标题、作者、标签、摘要、笔记、收藏、已读、阅读进度、原有时间及封面字段保持不变。新版本还原 13 个原有章节、9 个正文配图及 2 个原先漏掉的代码示例，逐个非空文字块核对，无遗漏。
- 阅读页增加长篇数字章节恢复，保留短编号列表、缩进续段、代码、引用和正常 Markdown。完整证据匹配时移除截断预览标题及重复作者／链接／时间；纯命令引文以代码块展示。原帖本身 6 处疑似粘连命令保持原样，并提示复制前核对，没有猜改命令。
- 阅读／标签回归 18 项、来源适配 5 项、实际 API 与原图／WebP／权限／旧版本检查 17 项、正式 HTTPS PWA／SDK 分发 16 项通过。前端 TypeScript 和生产构建通过，来源适配测试加入 GitHub CI。
- 浏览器实际核对同篇内容的隔离预览：13 个章节、9 个图片节点、17 个代码块、6 处源命令提示；1440 × 1000 桌面及 390 × 844 手机无横向溢出。手机跳到第 10 章位于 y=145，固定标题栏 y=59。截图为 `.local/reader-layout-qa/after-desktop.png` 和 `after-mobile.png`，只展示文字区域，没有为界面检查逐张分析配图。

本机证据位于 `.local/reader-layout-qa/`：`source-verification.json`、`live-verification.json`、`tests.log`、`source-tests.log`、`pwa.log`，升级前数据库快照为 `before-source-recovery.dump`。Bot 指令及接入协议已补充富文本原始结构、嵌入完整性和数字章节规范；私有指令保留原有 Key，远端机器人需加载新指令才会执行新规范。

## X 串文归档与连续阅读

2026-10-29，增加 `parsed.structured.x_thread` 与 Node SDK 0.3.0 的 `saveThread()`。中间件按实际回复关系取得同作者串文，整串作为一份资料归档；每帖保存字符串 ID、回复关系、来源、实际时间、原文、附件与独立引用。服务端排序去重、校验作者与附件所属关系；缺失首帖、断链及不可读帖明确保留，不能据此宣称完整。补采合并旧帖并追加解析版本，原始请求、原始来源 JSON、手动标题、摘要、笔记和收藏继续保留。

- 私有及公开阅读页使用连续时间线、逐帖目录和原帖入口。图片完整居中显示，视频及音频保留在对应帖子中，默认不预加载和自动播放；引用保留实际作者。检索、Markdown 导出和 Copy for LLM 使用整串正文，公开与临时链接继续采用明确发布的固定快照。
- 隔离账号经正式 HTTPS 完成 29 项检查，覆盖旧首帖归并、补采、旧版本、手动字段、排序、媒体归属、原帖时间、幂等、仅写 Key 权限、跨账号隔离、公开与 LLM 快照、撤销、错误输入和缺帖。一次视频 PUT 遇到连接中断，复用同一上传 ID 续传，跳过已接受分块后完成 SHA-256 校验，没有重复创建未知状态的上传。
- 阅读／标签／目录单元 21 项、SDK 单元 24 项、Python 来源与串文规则 14 项通过。原有公开分享／密码恢复 50 项和 LLM 临时授权 36 项回归通过，TypeScript、生产构建及 Python 编译通过。
- 正式 HTTPS PWA 与下载 16 项通过。从公网 tgz 全新安装 0.3.0，并实际完成两帖串文写入与读取。修正 npm 打包文件权限导致的下载 403：发布脚本将公开 tgz 设为 0644，Web 镜像保证静态文件可读；包内容校验哈希保持一致。
- 浏览器核对隔离的五帖示例、引用、图片、单个视频与缺帖提示。桌面目录定位 y=110、固定标题 y=0；390px 手机目录定位 y=145、固定标题 y=59，页面无横向溢出。未登录公开页包含全部五帖、引用与同一个视频，没有额外重复播放器。桌面与公开页截图位于 `.local/screenshots/thread-desktop.png` 和 `thread-public.png`。

本机证据为 `.local/thread-live-verification.json`、`thread-live-resumed.log`、`thread-installed-sdk-verification.json`、`thread-final-*-tests.log`、`thread-sharing-regression.log`、`thread-llm-regression.log` 和 `thread-pwa.log`；升级前数据库快照为 `.local/before-x-threads.dump`。检查使用合成内容，没有把真实私有资料公开，也没有调用媒体理解模型。已验证 SDK 接收已采集串文的流程；X 实际抓取仍由现有 Bot／中间件执行，远端 Bot 需升级 SDK 并加载更新后的指令，不能把合成验证当作真实 X 抓取验收。
