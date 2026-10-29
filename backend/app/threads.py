"""Bounded, data-only X thread normalization. No network or model calls."""
from datetime import datetime, timezone
import heapq
import re
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

MAX_POSTS = 100
ROLES = {"image", "video", "audio", "cover", "attachment", "original", "transcript", "parsed"}


def identifier(value, field="帖子 ID"):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,30}", value):
        raise ValueError(f"{field}必须为数字字符串")
    return value


def author(value):
    if not isinstance(value, dict):
        raise ValueError("请提供串文作者")
    handle = str(value.get("handle") or "").strip().lstrip("@")
    name = str(value.get("name") or "").strip()
    if len(handle) > 100 or len(name) > 500 or any(c in handle for c in "\r\n /@"):
        raise ValueError("串文作者格式不正确")
    result = {"name": name, "handle": handle}
    if value.get("id"):
        result["id"] = identifier(value["id"], "作者 ID")
    return result


def same_author(one, two):
    if one.get("id") and two.get("id"):
        return one["id"] == two["id"]
    return bool(one.get("handle") and one["handle"].casefold() == two.get("handle", "").casefold())


def post_url(value, post_id):
    if value:
        if not isinstance(value, str):
            raise ValueError("原帖链接格式不正确")
        try:
            parsed = urlsplit(value)
            match = re.fullmatch(r"/(?:[A-Za-z0-9_]+|i)/status/([0-9]+)/?", parsed.path)
            if parsed.scheme != "https" or parsed.hostname not in {"x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"} or parsed.username or parsed.password or not match or match[1] != post_id:
                raise ValueError()
        except (TypeError, ValueError):
            raise ValueError("原帖链接与帖子 ID 不匹配") from None
    return f"https://x.com/i/status/{post_id}"


def timestamp(value):
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise ValueError("帖子发布时间必须为包含时区的时间")
    try:
        date = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if date.tzinfo is None:
            raise ValueError()
        return date.astimezone(timezone.utc).isoformat()
    except (ValueError, OverflowError):
        raise ValueError("帖子发布时间必须包含真实时区") from None


def post(value, default_author, quote=False):
    if not isinstance(value, dict):
        raise ValueError("串文中的帖子必须为对象")
    post_id = identifier(value.get("id"))
    if quote and not value.get("author"):
        raise ValueError("引用帖子必须保留实际作者")
    who = author(value.get("author") or default_author)
    status = value.get("status", "available")
    if status not in {"available", "unavailable"}:
        raise ValueError("帖子状态不正确")
    if not quote and status == "available" and not same_author(who, default_author):
        raise ValueError("串文只归并同一作者的回复；其他人的内容请放入 quote")
    markdown, text = value.get("markdown", ""), value.get("text", "")
    if not isinstance(markdown, str) or not isinstance(text, str) or len(markdown) + len(text) > 200_000:
        raise ValueError("单帖正文过长或格式不正确")
    refs = value.get("assets", [])
    if not isinstance(refs, list) or len(refs) > 20:
        raise ValueError("单帖最多关联 20 个附件")
    assets = []
    for ref in refs:
        if not isinstance(ref, dict) or not isinstance(ref.get("asset_id"), str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", ref["asset_id"]) or ref.get("role", "image") not in ROLES:
            raise ValueError("串文附件格式不正确")
        clean = {"asset_id": ref["asset_id"], "role": ref.get("role", "image"), "alt": str(ref.get("alt", ""))[:500]}
        if clean not in assets:
            assets.append(clean)
    if status == "available" and not (markdown.strip() or text.strip() or assets or value.get("quote")):
        raise ValueError("缺少正文的帖子请明确标记为 unavailable")
    reason = value.get("reason", "")
    if not isinstance(reason, str) or len(reason) > 500:
        raise ValueError("无法读取的原因最多 500 字符")
    result = {"id": post_id, "url": post_url(value.get("url"), post_id), "author": who,
              "published_at": timestamp(value.get("published_at")), "markdown": markdown, "text": text,
              "status": status, "reason": reason, "assets": assets}
    if value.get("placeholder") is True:
        result["placeholder"] = True
    if not quote:
        parent = value.get("reply_to_id")
        result["reply_to_id"] = identifier(parent, "上级帖子 ID") if parent else None
        if parent == post_id:
            raise ValueError("帖子不能回复自己")
        if value.get("quote"):
            result["quote"] = post(value["quote"], who, quote=True)
    return result


def normalize_thread(value):
    if not isinstance(value, dict) or value.get("version", 1) != 1:
        raise ValueError("不支持的 X 串文格式")
    root = identifier(value.get("root_id"), "串文首帖 ID")
    who = author(value.get("author"))
    if not (who["handle"] or who.get("id")):
        raise ValueError("请提供可识别的串文作者")
    raw = value.get("posts")
    if not isinstance(raw, list) or not raw or len(raw) > MAX_POSTS:
        raise ValueError(f"一份串文需要 1–{MAX_POSTS} 条帖子")
    posts = {}
    for row in raw:
        clean = post(row, who)
        if clean["id"] in posts and posts[clean["id"]] != clean:
            raise ValueError("同一帖子 ID 的内容互相冲突")
        posts[clean["id"]] = clean
    if root not in posts:
        posts[root] = post({"id": root, "status": "unavailable", "reason": "未取得首帖", "placeholder": True}, who)
    if len(posts) > MAX_POSTS:
        raise ValueError(f"包含首帖占位后最多 {MAX_POSTS} 条帖子")
    if posts[root]["reply_to_id"] in posts:
        raise ValueError("首帖不能回复串文中的后续帖子")
    if sum(len(p["markdown"]) + len(p["text"]) + len(p.get("quote", {}).get("markdown", "")) + len(p.get("quote", {}).get("text", "")) for p in posts.values()) > 1_000_000:
        raise ValueError("串文正文总量超过限制")
    children = {key: [] for key in posts}
    indegree = {key: 0 for key in posts}
    missing = {key for key, row in posts.items() if row["status"] == "unavailable"}
    unlinked = []
    for key, row in posts.items():
        if key == root:
            continue
        parent = row["reply_to_id"]
        if parent in posts:
            children[parent].append(key)
            indegree[key] += 1
        elif parent:
            missing.add(parent)
        else:
            unlinked.append(key)
    def priority(key):
        return (0 if key == root else 1, posts[key]["published_at"] or "9999", int(key), key)
    available = [priority(key) for key, count in indegree.items() if count == 0]
    heapq.heapify(available)
    ordered = []
    while available:
        key = heapq.heappop(available)[-1]
        ordered.append(posts[key])
        for child in children[key]:
            indegree[child] -= 1
            if not indegree[child]:
                heapq.heappush(available, priority(child))
    if len(ordered) != len(posts):
        raise ValueError("串文回复关系存在循环")
    result = {"version": 1, "root_id": root, "root_url": post_url(value.get("root_url"), root), "author": who,
              "posts": ordered, "complete": value.get("complete") is True and not missing and not unlinked,
              "missing_ids": sorted(missing, key=int), "unlinked_ids": sorted(unlinked, key=int)}
    if value.get("entry_id"):
        result["entry_id"] = identifier(value["entry_id"], "入口帖子 ID")
    if len(asset_ids(result)) > 200:
        raise ValueError("一份串文最多关联 200 个附件")
    return result


def merge_threads(previous, incoming):
    if not previous:
        return normalize_thread(incoming)
    previous, incoming = normalize_thread(previous), normalize_thread(incoming)
    if previous["root_id"] != incoming["root_id"] or not same_author(previous["author"], incoming["author"]):
        raise ValueError("不能合并不同作者或不同首帖的串文")
    posts = {row["id"]: row for row in previous["posts"]}
    posts.update({row["id"]: row for row in incoming["posts"] if not (row.get("placeholder") and row["id"] in posts)})
    return normalize_thread({**incoming, "posts": list(posts.values())})


def asset_ids(thread):
    refs = {ref["asset_id"] for row in thread["posts"] for content in [row, row.get("quote", {})] for ref in content.get("assets", [])}
    for row in thread["posts"]:
        for content in [row, row.get("quote", {})]:
            refs.update(re.findall(r"asset://([A-Za-z0-9_-]+)", content.get("markdown", "")))
    return refs


def safe_label(value):
    return str(value).replace("\n", " ").replace("\r", " ").replace("<", "&lt;").replace(">", "&gt;")


def thread_markdown(thread):
    lines = [f"共收录 {len(thread['posts'])} 条帖子。" + ("" if thread["complete"] else " 当前尚未确认收录完整。"), ""]
    for index, row in enumerate(thread["posts"], start=1):
        lines += [f"## 第 {index} 条", ""]
        name = row["author"]["name"] or row["author"]["handle"]
        lines.append(f"{safe_label(name)} · <{row['url']}>")
        if row["published_at"]:
            lines.append(datetime.fromisoformat(row["published_at"]).astimezone(ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d %H:%M:%S") + "（Asia/Shanghai）")
        if row["status"] == "unavailable":
            lines += ["", safe_label(row["reason"] or "此帖暂时无法读取")]
        lines += ["", row["markdown"] or row["text"], ""]
        if row.get("quote"):
            quote = row["quote"]
            lines += [f"引用：{safe_label(quote['author']['name'] or quote['author']['handle'])} · <{quote['url']}>", "",
                      "\n".join("> " + line for line in (quote["markdown"] or quote["text"]).splitlines()), ""]
        for content in [row, row.get("quote", {})]:
            for ref in content.get("assets", []):
                if f"asset://{ref['asset_id']}" in (content.get("markdown", "") + content.get("text", "")):
                    continue
                label = safe_label(ref.get("alt") or "附件").replace("[", "\\[").replace("]", "\\]")
                lines.append(f"{'!' if ref['role'] == 'image' else ''}[{label}](asset://{ref['asset_id']})")
        lines += ["", "---", ""]
    return "\n".join(lines).strip() + "\n"


def public_thread(thread, allowed_assets):
    result = normalize_thread(thread)
    for row in result["posts"]:
        for content in [row, row.get("quote", {})]:
            if content:
                content["assets"] = [ref for ref in content["assets"] if ref["asset_id"] in allowed_assets]
    return result
