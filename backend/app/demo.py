import json
from datetime import timedelta
from pathlib import Path
from sqlalchemy import select
from . import models as m, storage, services
from .schemas import IngestInput


ARTICLE = """## 让收集成为理解的起点

我们每天保存许多东西：一篇文章、一张截图、一段视频。真正有用的资料库，应该让这些内容在需要时重新出现。

### 先保留上下文

一条信息的价值，不只在正文里。它来自哪里、由谁发表、是什么时候被你发现的，同样值得保存。

把**原始材料**和**解析正文**放在一起。阅读时保持安静，追溯时又能找到完整证据。

> 让资料容易进入，也让想法容易回来。

### 用几个维度整理

| 维度 | 用途 |
| --- | --- |
| 来源 | 找回某个作者或平台的内容 |
| 主题 | 把分散的信息串在一起 |
| 时间 | 区分内容发表和自己收集的时间 |
| 合集 | 服务于一个具体项目 |

### 给未来的自己留一个入口

- 给关键段落做摘录，写一句自己的理解。
- 用专题集合保存一组有关联的材料。
- 将常用筛选保存为智能视图。

不必一次整理完所有内容。从一条笔记开始，资料才会逐渐变成自己的知识。

```json
{
  "original": "immutable",
  "revisions": "append-only",
  "notes": "your own"
}
```
"""


def seed(db, principal):
    services.lock(db, "demo:" + principal.owner_id)
    existing = list(db.scalars(select(m.Item).where(m.Item.owner_id == principal.owner_id)))
    demos = [i for i in existing if i.extra.get("is_demo")]
    if demos:
        for item in demos:
            item.deleted_at = None
        return {"count": len(demos), "existing": True}
    names = [("创作灵感", "sage"), ("设计与体验", "blue"), ("留给周末", "amber")]
    collections = []
    for name, color in names:
        row = m.Collection(owner_id=principal.owner_id, name=name, color=color)
        db.add(row)
        db.flush()
        collections.append(row)
    saved = m.Collection(owner_id=principal.owner_id, name="本周未读", color="gray", filters={"past_days": 7, "read": False})
    db.add(saved)
    dest = Path(__file__).parent / "demo_assets"
    definitions = [
        ("让收集成为理解的起点", "article", "wechat", "阅读手记", "forest.jpg", ["知识管理", "思考"], 0),
        ("建筑里的秩序，与留白", "image", "instagram", "空间观察", "architecture.jpg", ["建筑", "设计"], 0),
        ("山间十二秒，给眼睛放个假", "video", "upload", "影像手记", "mountain.mp4", ["影像", "自然"], 2),
        ("界面应该让内容先说话", "article", "web", "设计札记", "desk.jpg", ["产品设计", "体验"], 1),
        ("一份可迁移的个人资料库", "pdf", "upload", "归档笔记", "archive-notes.pdf", ["知识管理", "资料"], 1),
        ("海岸线，和没写完的想法", "image", "instagram", "日常观察", "ocean.jpg", ["摄影", "灵感"], 0),
        ("好的工具，把复杂留在背后", "article", "x", "产品观察", None, ["产品设计", "思考"], 1),
        ("留一点安静的声音", "audio", "upload", "声音采样", "sound.mp3", ["声音", "灵感"], 2),
        ("阅读，是一场缓慢的整理", "article", "wechat", "阅读手记", "library.jpg", ["阅读", "知识管理"], 2),
        ("夜色里的山，像一封未寄出的信", "image", "instagram", "影像手记", "night.jpg", ["摄影", "自然"], 0),
        ("下一次做项目时，想试试这些", "note", "note", "随手记", None, ["想法", "创作"], 0),
        ("让资料在需要时，重新出现", "article", "web", "归档笔记", "mountain.jpg", ["搜索", "知识管理"], 1),
    ]
    for index, (title, kind, platform, author, filename, tags, collection_index) in enumerate(definitions):
        assets = []
        if filename and (dest / filename).exists():
            asset = storage.put_bytes(db, principal.owner_id, (dest / filename).read_bytes(), filename)
            assets = [{"asset_id": asset.id, "role": "video" if kind == "video" else "audio" if kind == "audio" else "original" if kind in {"pdf", "image"} else "cover"}]
        body = ARTICLE if kind in {"article", "pdf"} else "## 下一步\n\n- 先把真正需要的材料整理到一起。\n- 给原始文件保留清楚的来源。\n- 在阅读时写下自己的判断。" if kind == "note" else ""
        payload = {"title": title, "kind": kind, "source": {"platform": platform, "author": author, "external_id": f"datacenter-demo-{index}"},
            "published_at": (m.now() - timedelta(days=index+3)).isoformat(), "captured_at": (m.now()-timedelta(hours=index*5)).isoformat(),
            "parsed": {"markdown": body, "parser": {"name": "DataCenter 示例", "version": "1"}},
            "assets": assets, "tags": tags, "summary": "" if kind in {"image", "video", "audio"} else "把原件、来源和自己的思考放在一起，慢慢形成一份真正属于自己的知识。",
            "collection_ids": [collections[collection_index].id], "metadata": {"is_demo": True, "provenance": "DataCenter authored sample; imagery via Unsplash, see demo_assets/provenance.json"}}
        if kind == "video":
            payload["parsed"]["structured"] = {"transcript": [{"start": 0, "end": 4, "text": "留一点时间，看看远处。"}, {"start": 4, "end": 8, "text": "山不需要解释自己。"}, {"start": 8, "end": 12, "text": "这是一段用于测试播放与拖动的演示影像。"}]}
        result = services.ingest(db, principal, IngestInput.model_validate(payload), json.dumps(payload, ensure_ascii=False).encode(), "demo-v1-" + str(index))
        item = db.get(m.Item, result["item_id"])
        item.received_at = m.now() - timedelta(hours=index*4)
        item.favorite = index in {0, 2, 5, 9}
        item.read = index in {1, 3, 6}
    return {"count": len(definitions), "existing": False}
