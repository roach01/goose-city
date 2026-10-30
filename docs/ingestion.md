# 中间件接入协议

基址：`https://datacenter.lxwkm.com/api/v1`。创建资料需要 `ingest` 权限，读取内容需要 `read`；管理 Key 和模型配置必须账号登录。

```http
Authorization: Bearer YOUR_API_KEY
Idempotency-Key: 每次采集事件的唯一标识
Content-Type: application/json
```

## 提交资料

`POST /ingestions`：原始 JSON 字节单独保存在对象存储；鉴权头不进入原始档案。收到 202 表示原始材料、元数据和任务已持久化，后续处理状态从回执查询。

```json
{
  "title": "一篇值得留下的文章",
  "kind": "article",
  "source": {
    "platform": "wechat",
    "author": "公众号名称",
    "account_id": "可选的账号标识",
    "external_id": "原平台内容 ID",
    "url": "https://mp.weixin.qq.com/s/example",
    "metadata": {}
  },
  "published_at": "2026-10-27T09:00:00+08:00",
  "captured_at": "2026-10-28T12:00:00+08:00",
  "raw_text": "采集到的原始文字",
  "assets": [
    { "asset_id": "上传接口返回的ID", "role": "original" },
    { "asset_id": "正文配图ID", "role": "image" }
  ],
  "parsed": {
    "markdown": "## 正文\n\n解析内容\n\n![配图](asset://正文配图ID)",
    "text": "供检索的纯文本，可选",
    "structured": {},
    "parser": { "name": "你的中间件", "version": "1.0" }
  },
  "summary": "可选摘要",
  "tags": ["设计", "知识管理"],
  "collection_ids": [],
  "metadata": {}
}
```

`kind`：`article`、`video`、`audio`、`image`、`pdf`、`note`、`link`、`document`、`file`。平台名称是开放字符串，不限现有菜单列出的平台。

发布时间未知时省略；仅知道日期时提交 `YYYY-MM-DD`，服务端保留 day 精度。带时分秒的时间必须包含时区。`received_at` 由服务端生成，不接受客户端伪造为入库时间。

资料身份优先取平台＋外部 ID，其次是保守规范化后的 URL；URL 查询参数保持原样。没有这两者的本地媒体／文档以平台、类型和原件 SHA-256 去重。再次采集增加采集记录；正文或解析器版本变化增加解析版本。手动修改的标题、分类与摘要优先保留。

同一 Key 下重试同一次采集，使用相同 `Idempotency-Key` 和相同 JSON 语义内容，返回原回执。相同 Key 提交不同内容返回 409。主动再次采集使用新的 Key。标识最长 200 字符。

响应：

```json
{
  "ingestion_id": "采集回执ID",
  "item_id": "资料ID",
  "state": "stored",
  "replayed": false
}
```

`GET /ingestions/{id}` 返回接收状态和 `processing_state`。写入型 Key 只能查询自己产生的回执和上传会话。

## 现有标签与归档规则

`GET /tag-vocabulary?q=设计&limit=50&offset=0` 接受 `ingest` 或 `read` Key，返回当前账号活动资料中使用的标签，不包含正文、笔记或资料 ID。`q` 为名称的字面子串，`limit` 默认 50、最大 200；按使用次数和名称稳定排序。返回格式：

```json
{
  "items": [{ "name": "设计", "count": 12 }],
  "total": 1,
  "offset": 0,
  "limit": 50,
  "next_offset": null,
  "policy": {
    "version": 2,
    "basis": ["title", "content"],
    "reuse_existing": true,
    "allow_new_tags": true,
    "max_tags": 6,
    "insufficient_content": "leave_tags_empty"
  }
}
```

示例省略了 `policy.media`、`excluded_tags` 与文字说明；实际响应同时提供媒体上限。采集助手必须用标题和实际正文确定主题，再查相关现有名称。相同语义优先复用，允许新增没有被覆盖的主题。通常 1–4 个，短文 1–2 个，最多 6 个，不凑数量；文字不足时传空数组，不只凭标题猜。SDK 的 `getTagVocabulary()`、`prepareTags()`、`normalizeTags()` 和 `planTaggingMedia()` 对应此流程。

默认只用已有文本、OCR 和字幕。两张及以上图片、超过 60 秒或时长未知的视频禁止主动视觉查看，不通过抽帧或分段绕过。必要的单图最多 1 张、长边 768 px；已知不超过 60 秒的短视频最多 2 帧，不自动语音转写。存档上传可继续，SDK 不调用模型。

策略 2 在自动入库与智能整理时过滤 bookmark／x／oh_Roach、作者账号、格式和采集动作，复用本人词表中的名称变体并限制 6 个主题。原始请求仍完整归档，回执 `tagging` 返回 `policy_version`、实际 `tags`、`ignored` 与 `manual`；SDK 转为 `policyVersion`。人工修改的标签不会被覆盖，也不强制合并含义不同的主题。幂等回放返回原事件的标签处理结果，不根据新词表改写旧请求。

正文使用真正的 Markdown 标题、段落空行、列表和代码围栏，保持原文章节顺序。作者、来源、日期和互动数据放结构化字段；图片在对应位置引用已上传的 `asset://ID`。阅读页可以恢复部分带明确章节编号的扁平文本，原始归档和版本导出保持不变。

富文本来源需要保留源结构 JSON，不能仅保存 `plain_text` 或截断预览。X Article 的 `content_state.blocks` 和 `entityMap` 包含标题、字体、链接和嵌入节点；其中 `atomic` 可能是图片、Markdown 代码示例或分隔线，跳过会丢失正文。采集转换器输出 Markdown 并不代表所有嵌入都已保留，应核对节点数和原文顺序。

提供离线适配脚本 `scripts/restore_x_article.py`：先上传图片，再传入原始 Article JSON 及“来源媒体 ID → 鹅城 Asset ID”的 JSON 映射，用安装了 `twitter-cli` 的 Python 运行。脚本复用其标题／段落／列表转换器，补齐嵌入内容与字体、链接；缺少附件映射或遇到未知嵌入会报错，不静默丢弃。脚本不下载媒体、不调用模型、不执行正文命令，也不直接修改数据库。

`twitter article --json` 已经过转换，会跳过 atomic 嵌入，不能用它验证原始媒体。`scripts/fetch_x_article.py` 复用同一已登录客户端，在转换前保存 Article 对象；只保存来源内容，不导出 Cookie／请求头。图片从 Article 的 `media_entities` 读取，不能根据帖子外层 `media_types: []` 判定无图。两个脚本可从 `/downloads/fetch_x_article.py` 与 `/downloads/restore_x_article.py` 下载。

转换器同时保留原有标题与列表、内联换行和显式空段。空段以 `<!-- goose:empty-paragraph -->` 表示，阅读页将其转为不含文本的段间留白，其他 HTML 仍被禁用。TWEET 嵌入保留对应位置的来源链接。报告包含图片、来源节点、引用帖、空段等计数；原始 JSON 需作为 original 附件，图片以 image 附件关联，正文用 `asset://ID`。提交前检查计数和文字顺序；缺失媒体映射、未知节点或不支持的嵌套不能作为完整图文提交。

```sh
python scripts/fetch_x_article.py --tweet https://x.com/example/status/123 --output article.json
python scripts/restore_x_article.py --source article.json --assets media-assets.json --output article.md
```

新结果通过 `POST /items/{id}/revisions` 追加；采集的原始文件和旧解析版本继续保留。不要把无换行的命令强行猜成多条可执行命令，阅读页会提示核对这类源文本。

## X 串文

X 串文由 SDK `saveThread()` 提交，底层仍为同一 `POST /ingestions`：`kind=article`、`source.platform=x`、`source.external_id=首帖ID`，`parsed.structured.x_thread` 保存 `version:1`、`root_id`、`author:{id?,name,handle}`、`posts`、`complete`。每帖使用 `id`、`reply_to_id`、`published_at`、`url`、`markdown`／`text`、`assets:[{asset_id,role,alt}]`，可选 `quote` 保留引用者及其正文。附件必须已关联到本次资料。

服务端按回复关系排序和去重，同首帖补采合并旧帖并追加版本；生成完整 Markdown 供检索、导出及 LLM 读取。缺失首帖补占位，回复断点与不可读帖保留记录，完整性不足时 `complete` 强制为 false。只归并同作者链，其他人的回复不能当串文正文；跨作者内容需要显式 `quote`。未知时间省略，不改写原文。SDK 示例及限制见 [串文接入](../sdk/node/README.md#x-串文)。

## 上传原件

32 MiB 以内：`POST /assets`，`multipart/form-data` 的 `file` 字段，返回 `id`、`sha256`、`size` 等。不要把大文件编码成 Base64 塞进 JSON。

大文件：

1. `POST /uploads`，JSON：`filename`、`mime_type`、`size`、可选 `sha256`，返回上传 ID 和 `part_size`。
2. `PUT /uploads/{id}/parts/{number}`，从 1 开始上传二进制分块。除最后一块外大小必须严格等于 `part_size`。相同序号和内容可重试，不同内容返回 409。
3. `GET /uploads/{id}` 查询已完成的分块，以恢复上传。
4. `POST /uploads/{id}/complete`。缺少分块返回 422；完整时排入持久任务，返回 202。
5. 轮询 `GET /uploads/{id}`，直到 `state=completed`，使用 `asset.id` 提交资料。`failed` 时读取错误；原件哈希不一致不会被接受为完成的附件。
6. 放弃尚未完成的上传：`DELETE /uploads/{id}`。

`/uploads/{id}/s3-*` 是 Uppy 的内部适配接口，外部中间件使用上述 JSON 协议即可。

## 视频、音频与字幕

把原片以 `role=video` 或 `role=audio` 提交，可另附 `cover`、`transcript`、`attachment`。字幕支持 SRT／VTT，也可直接传时间轴：

```json
{
  "parsed": {
    "structured": {
      "transcript": [
        {"start": 0.0, "end": 4.2, "text": "第一段转写文字"},
        {"start": 4.2, "end": 8.1, "text": "第二段转写文字"}
      ]
    }
  }
}
```

时间单位是秒，点击转写会定位媒体。转写内容进入正文检索。源视频与生成的播放版本分别保存，生成播放版本不会修改原片。

## 追加解析结果

`POST /items/{id}/revisions`，请求为 `parsed` 对象的内容：`markdown`、`text`、`structured`、`parser`。历史版本保留，可通过 `GET /items/{id}/revisions/{revision_id}` 读取。

对未知格式仍可提交 `file` 与原件，并在中间件完成解析后追加版本。网页正文图片应作为附件上传，Markdown 使用 `asset://ID`；未归档的外链图片不会被偷偷请求。
