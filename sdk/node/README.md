# 鹅城 Node SDK

Node.js 22+，支持 ESM、CommonJS 与 TypeScript。用于自己的 Bot、采集脚本和中间件；不包含网页抓取器。

```sh
npm install https://datacenter.lxwkm.com/downloads/lxwkm-datacenter-sdk-0.3.1.tgz
```

在 Bot 的私有环境变量中设置 `DATACENTER_API_KEY`。可选：

```sh
export DATACENTER_API_URL=https://datacenter.lxwkm.com/api/v1
export DATACENTER_STATE_DIR=./.datacenter-state
```

## 几行调用

```js
import { DataCenter } from '@lxwkm/datacenter-sdk';
const dc = DataCenter.fromEnv();

const result = await dc.save({
  url: 'https://mp.weixin.qq.com/s/example',
  title: '文章标题',
  kind: 'article',
  author: '公众号名称',
  markdown: '# 解析后的正文\n\n内容……',
  rawText: '采集到的原始文字',
  tags: ['设计', '阅读'],
  files: ['./original.html', { file: './cover.jpg', role: 'cover' }],
  publishedAt: '2026-10-28',
  parser: { name: 'grok-bot', version: '1' },
}, { idempotencyKey: 'telegram:chat:message:42' });

console.log(result.itemUrl);
```

将 `kind: 'article'` 显式用于有 HTML／PDF 原件的文章；未指定时按主要文件类型推断。`url` 只指定来源，SDK 不会替你抓正文、下载受限视频或伪造转写。

常见调用：

```js
await dc.saveUrl('https://x.com/example/status/123');
await dc.saveText('# 一条笔记\n\n支持 Markdown', { tags: ['灵感'] });
await dc.saveFile('./document.pdf', { tags: ['资料'] });
await dc.saveFile('./video.mp4', { title: '视频', platform: 'instagram' });
```

CommonJS：

```js
const { DataCenter } = require('@lxwkm/datacenter-sdk');
const dc = new DataCenter();
```

## 方法

| 方法 | 返回／用途 |
| --- | --- |
| `save(input, options?)` | 上传附件，再提交一份资料，返回回执 |
| `saveThread(input, options?)` | 将已采集的 X 同作者回复链作为一份串文归档，逐帖上传附件 |
| `saveUrl(url, metadata?, options?)` | 保存来源链接；有正文可放进 metadata.markdown |
| `saveText(markdown, metadata?, options?)` | 保存原始文字与 Markdown |
| `saveFile(pathOrData, metadata?, options?)` | 上传并归档文件 |
| `uploadFile(pathOrData, options?)` | 只上传，返回带 SHA-256 的 Asset |
| `ingest(payload, options?)` | 使用与 HTTP 接口完全一致的 snake_case 结构 |
| `getIngestion(id)`／`waitFor(receiptOrId)` | 查询自己的回执／等待处理结束 |
| `getUpload(id)`／`cancelUpload(id)` | 查看上传状态／取消未完成上传 |
| `addRevision(itemId, parsed)` | 追加解析版本 |
| `getItem(id)`／`listItems(filters?)` | 需要额外的 read 权限 |
| `health()` | 检查服务、数据库与对象存储是否就绪 |
| `getTagVocabulary({ q?, limit?, offset? })` | 查询当前账号现有标签和次数；ingest 写入 Key 也能调用，不开放正文 |
| `prepareTags({ candidates, content, platform?, author?, accountId? })` | 首次创建事件时查词表、规范主题并过滤采集标记；不调用模型，返回 tags／ignored／policyVersion |

## X 串文

`saveThread()` 接收中间件已经取得的原帖，不代替 X 抓取工具，也不会自动读图、播放视频或调用模型。先找到首帖，按实际回复关系收集同作者的后续帖子；其他人的评论不混入串文，明确引用的内容放在 `quote`。

```js
const result = await dc.saveThread({
  title: '把收藏整理成自己的知识',
  rootId: '2110000000000000000',
  entryId: '2110000000000000001', // 用户可能从中间帖进入
  author: { id: '900', name: '作者名称', handle: 'example' },
  complete: false, // 只有确认整条回复链已取得，才设置 true
  posts: [
    { id: '2110000000000000000', text: '第一条原文。', publishedAt: '2026-10-29T09:10:11+08:00' },
    { id: '2110000000000000001', replyToId: '2110000000000000000', markdown: '第二条，保留 **原文格式**。',
      publishedAt: '2026-10-29T09:12:13+08:00',
      files: [{ file: './original-image.jpg', role: 'image', alt: '原文配图' }],
      quote: { id: '2110000000000000100', author: { name: '被引用者', handle: 'another' }, text: '已取得的引用内容。' } },
  ],
  tags: ['知识管理', '归档'], // 根据标题及整串正文生成，先查已有词表
  rawSource: originalProviderResponse, // 可选，作为私有 JSON 原件另存，不含凭据
}, { idempotencyKey: messageId });
```

- 所有 X ID 使用字符串，避免 JavaScript 大整数精度丢失。每帖保留 `replyToId`、实际作者、时间和原链接；缺少 `url` 时按 ID 生成原帖链接。未知时间省略，不伪造。
- 同一首帖再次提交会更新同一份资料并追加解析版本；未在本次返回的旧帖会保留。重试同一次事件使用同一幂等 Key；主动补采使用新 Key。已单独收藏的首帖按原链接归并，笔记、收藏和人工编辑的标题／摘要优先保留。
- 输入不要求已排序，服务端按回复关系整理。完全相同的重复帖去重，冲突副本和循环关系报错。最多 100 帖，包含缺失首帖占位；一份串文最多关联 200 个附件，正文总量不超过 100 万字符。
- 无法读取的帖子传 `{ id, status: 'unavailable', reason: '实际失败原因' }`。首帖缺失、回复断点、未知顺序或缺帖会强制标记为未完整收录；不要因工具只返回一页就宣称完整。
- `posts[].files` 和 `posts[].quote.files` 的本地原件由 SDK 上传并关联到对应帖子。已上传附件可用 `assets: [{ asset_id, role, alt }]`；正文内仍支持 `asset://ID`。只有链接但没有原件时如实说明，不伪造附件。
- 页面连续阅读，每条保留原帖入口，目录直接跳到对应条目。公开分享和 Copy for LLM 包含整串快照，私人笔记、原始请求及原始来源 JSON 不会因此公开。

## 标签归档规则

**标签必须由标题和正文共同生成。** 正文包括已经获取的文章文本、图片说明、OCR 或转写；不要只看标题猜主题。正文不足时暂不打标签，传 `tags: []`，先完成原始资料归档。

1. 先确定标题与内容实际讨论的主题，再调用 `getTagVocabulary()`。默认最多 50 个常用标签；可用 `q` 查主题相关名称，`next_offset` 非空时可继续分页。只把相关标签名称交给采集 LLM，避免反复塞入全量词表。
2. 同义主题优先复用已有标签的**原始名称**。例如已有 `AI`，不要另造 `人工智能`；但 `AI 编程` 和 `AI 绘画` 是不同主题，不应为了去重合并。
3. **允许新标签。** 现有词表确实没有覆盖的新主题可以新增，通常 1–4 个，短文 1–2 个，最多 6 个，不凑数量。来源平台、作者账号、文件扩展名和采集动作有独立字段，不使用 bookmark／x／oh_Roach 等标记。平台本身是主题时使用具体主题，如「X运营」。
4. `normalizeTags(candidates, vocabulary.items)` 复用常用名称的大小写／空格／全半角变体、去重，并限制最多 6 个。它不会冒充语义模型；同义词是否等价，由采集 LLM 结合标题、正文和已有词表判断。

SDK 0.3.1 的 `dc.prepareTags()` 会查词表并调用 `prepareTopicTags()` 检查实际正文、过滤采集元数据。它不生成语义标签。先由采集 LLM 根据标题＋正文选择 candidates，再在首次创建事件时准备 tags，将结果与 payload 一起落盘。之后 `save()` 的重试复用同一 payload，不能因词表更新重新计算标签。服务端策略 2 也会检查自动入库的标签，回执 `tagging` 返回实际 tags、ignored 和 policyVersion；人工修改的标签继续保留，原始采集 JSON 不变。

```js
import { DataCenter, normalizeTags, planTaggingMedia } from '@lxwkm/datacenter-sdk';
const dc = DataCenter.fromEnv();
const vocabulary = await dc.getTagVocabulary({ limit: 50 });
// 下面的候选来自采集助手阅读标题和正文后的判断，并非 SDK 自动生成。
const tags = normalizeTags(['AI', 'PPT', '工作流'], vocabulary.items);
await dc.save({
  title: '用 AI 制作并还原可编辑 PPT 的工作流',
  markdown: '先整理逐页文字与数据，再生成页面，最后逐页还原为可编辑 PPT 并验收。',
  tags,
});
const mediaPlan = planTaggingMedia({ hasUsefulText: true, imageCount: 8 });
// mediaPlan.mode === 'text'：禁止为了补标签继续查看这些图片。
```

### 媒体与 token 上限

默认只用文字；已有正文足够时，不调用视觉模型。`planTaggingMedia()` 是本地决策函数，不发网络请求，也不分析媒体：

- **两张及以上图片：禁止主动视觉查看。** 不以“只抽几张”为由绕过；只用现成文字、说明和已有 OCR。
- **超过 60 秒，或时长未知的视频：禁止主动视觉查看、整段转写。** 可以使用采集渠道已经给出的字幕、摘要和转写。
- 文字不足且确实必要时，单图最多看 1 张、长边不超过 768 px；已知不超过 60 秒的短视频最多看 2 帧，不整段播放分析，不自动语音转写。
- 内容仍不足就留空标签，不因缺信息扩大媒体预算。原件下载／上传存档按收录流程执行；上传不是视觉分析，SDK 不会自动调用模型。

接口响应中的 `policy` 同样提供这些规则。SDK 包保留原有 `DataCenter` 类名和包名，兼容已有采集脚本；应用名为「鹅城」。

回执字段：`ingestionId`、`itemId`、`itemUrl`、`state`、`replayed`。查询处理状态还会包含 `processingState`。`stored` 代表已经持久接收；`link_only` 代表仅有链接。`needs_attention` 会抛出包含资料 ID 的处理错误，已经接收的原件仍然保留。

## 文件、断点与进度

文件参数支持路径、`{ path, filename?, mimeType? }`、`{ data: Buffer | Uint8Array | Blob, filename, mimeType? }`。

```js
const dc = new DataCenter({ stateDir: './.datacenter-state' });
const controller = new AbortController();
const result = await dc.saveFile('./video.mp4', { title: '原片' }, {
  signal: controller.signal,
  idempotencyKey: 'event:123',
  onProgress: ({ phase, percent }) => console.log(phase, percent),
});
```

文件流式计算 SHA-256，按服务端给定大小分块；默认实例为 8 MiB。SDK 等待后台完整校验后才返回附件，并再次比对哈希与长度。路径上传不会把整个文件读进内存。

启用 `stateDir` 后，重新调用相同文件会复用已有上传会话，包括程序重启之后。断点按服务地址、Key、文件名、长度与内容哈希隔离；文件只保存会话 ID 和哈希，权限 `0600`，不保存 Key 或文件字节。也可直接指定 `resumeId`。主动中断保留上传，可稍后恢复；明确放弃时调用 `cancelUpload()`。

## 幂等、超时与失败

每条 Bot 消息使用稳定的 `idempotencyKey`，同一次采集的重试复用相同 JSON。采集时间、摘要、标签等内容也要保持不变。不同时间主动再次采集则使用新 Key。SDK 会为单次 `ingest()` 自动生成 Key，并在其内部重试中保持不变；跨进程的逻辑去重需要调用方提供消息 ID。

网络错误、408／425／429／5xx 使用有上限的退避重试；401／403／409／422 直接返回。新建上传会话不在结果未知时自动重试。超过 30 秒的 `Retry-After` 通过 `DataCenterError.retryAfterMs` 交还 Bot 队列，避免提前重试。请求不会跟随重定向携带 Key。

```js
import { DataCenterError } from '@lxwkm/datacenter-sdk';
try {
  await dc.saveText('内容', {}, { idempotencyKey: 'message:42' });
} catch (error) {
  if (error instanceof DataCenterError) {
    console.error(error.code, error.status, error.uploadId, error.ingestionId);
  }
  throw error;
}
```

默认每个请求超时 60 秒、最多重试 3 次、后台校验等待 15 分钟；可配置 `timeoutMs`、`retries`、`retryDelayMs`、`waitTimeoutMs`、`pollIntervalMs` 和 `AbortSignal`。`waitForProcessing: true` 会在入库之后继续等待解析；默认返回已持久化的接收回执。

完整的可用字段由包内 TypeScript 声明提供。HTTP 协议见项目的 `docs/ingestion.md`。

## 本地开发

```sh
npm ci
npm test
```

本包通过站点上的版本化 tgz 分发，当前没有发布到公共 npm registry。项目根目录运行 `node scripts/release_sdk.mjs` 可重新构建分发包；部署 Web 镜像后才会更新下载地址。
