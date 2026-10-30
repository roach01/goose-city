#!/usr/bin/env python3
"""Retain X Article embeds before using twitter-cli's Markdown formatter.

This is an offline adapter: it never downloads media or executes article text.
Run with the Python environment containing twitter-cli. Image IDs must already
map to uploaded Goose City assets; missing/unknown embeds stop conversion.
"""
import argparse
from copy import deepcopy
import json
from pathlib import Path
import re
import string
import unicodedata
from urllib.parse import urlsplit


def utf16_index(text, offset):
    return len(text.encode("utf-16-le")[:offset * 2].decode("utf-16-le"))


def inline_markdown(block, entities):
    text = block.get("text", "")
    marks = []
    for style in block.get("inlineStyleRanges", []):
        if style.get("style", "").lower() in {"bold", "italic", "strikethrough"}:
            start = utf16_index(text, style["offset"])
            end = utf16_index(text, style["offset"] + style["length"])
            marks.append((start, end, style["style"].lower(), None))
    for span in block.get("entityRanges", []):
        entity = entities.get(str(span["key"]), {})
        url = entity.get("data", {}).get("url", "")
        if entity.get("type") == "LINK" and urlsplit(url).scheme in {"https", "http"}:
            start = utf16_index(text, span["offset"])
            end = utf16_index(text, span["offset"] + span["length"])
            marks.append((start, end, "link", url))
    if not marks:
        return text
    points = sorted({0, len(text), *(point for mark in marks for point in mark[:2])})
    output = []
    for start, end in zip(points, points[1:]):
        segment = text[start:end]
        active = [mark for mark in marks if mark[0] <= start and mark[1] >= end]
        leading = segment[:len(segment) - len(segment.lstrip())]
        trailing = segment[len(segment.rstrip()):]
        value = segment.strip()
        if not value:
            output.append(segment)
            continue
        # CommonMark cannot close ** after punctuation immediately followed by
        # a word, e.g. **名称：**内容. Keep that punctuation outside emphasis.
        before = after = ""
        emphasized = any(mark[2] in {"bold", "italic", "strikethrough"} for mark in active)
        def punctuation(character):
            return unicodedata.category(character).startswith("P") or character in string.punctuation
        if emphasized:
            while value and (punctuation(value[0]) or value[0].isspace()):
                before += value[0]
                value = value[1:]
            while value and (punctuation(value[-1]) or value[-1].isspace()):
                after = value[-1] + after
                value = value[:-1]
        if not value:
            output.append(segment)
            continue
        link = next((mark[3] for mark in active if mark[2] == "link"), None)
        if link:
            value = f"[{value}](<{link}>)"
        for name, delimiter in [("italic", "*"), ("bold", "**"), ("strikethrough", "~~")]:
            if any(mark[2] == name for mark in active):
                value = delimiter + value + delimiter
        output.append(leading + before + value + after + trailing)
    return "".join(output)


def prepare_article(article, media_assets):
    result = deepcopy(article)
    state = result["content_state"]
    entity_map = state.get("entityMap", [])
    entities = ({str(row["key"]): row["value"] for row in entity_map}
                if isinstance(entity_map, list) else entity_map)
    image_count = markdown_count = divider_count = tweet_count = empty_count = 0
    supported = {"unstyled", "header-one", "header-two", "header-three", "blockquote",
                 "unordered-list-item", "ordered-list-item", "code-block", "atomic"}
    for block in state["blocks"]:
        if block["type"] not in supported or block.get("depth", 0):
            raise ValueError("Unsupported block type or nesting; do not flatten the source")
        if block["type"] != "atomic":
            if block["type"] == "unstyled" and not block.get("text", "").strip():
                # Plain Markdown discards additional blank paragraphs. Retain a
                # harmless, explicit marker consumed by Goose City's renderer.
                block["text"] = "<!-- goose:empty-paragraph -->"
                empty_count += 1
            elif block["type"] != "code-block":
                block["text"] = inline_markdown(block, entities)
                block["text"] = block["text"].replace("\n", "\n> " if block["type"] == "blockquote" else "  \n")
            continue
        parts = []
        for reference in block.get("entityRanges", []):
            entity = entities[str(reference["key"])]
            kind, data = entity["type"], entity.get("data", {})
            if kind == "MEDIA":
                for media in data.get("mediaItems", []):
                    if media.get("mediaCategory") != "DraftTweetImage":
                        raise ValueError("This adapter only restores image embeds; archive other media explicitly")
                    media_id = str(media["mediaId"])
                    asset_id = media_assets.get(media_id)
                    if not asset_id or not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", asset_id):
                        raise ValueError(f"Original media has no archived asset: {media_id}")
                    image_count += 1
                    parts.append(f"![原文配图 {image_count}](asset://{asset_id})")
            elif kind == "MARKDOWN":
                parts.append(data["markdown"])
                markdown_count += 1
            elif kind == "DIVIDER":
                parts.append("---")
                divider_count += 1
            elif kind == "TWEET":
                tweet_id = str(data.get("tweetId", ""))
                if not re.fullmatch(r"[0-9]{1,30}", tweet_id):
                    raise ValueError("Embedded tweet has no valid source ID")
                parts.append(f"> [原文引用的 X 帖子](https://x.com/i/status/{tweet_id})")
                tweet_count += 1
            else:
                raise ValueError(f"Unsupported embedded content: {kind}")
        if not parts:
            raise ValueError("Empty embedded content must be checked against its source")
        block.update(type="unstyled", text="\n\n".join(parts), inlineStyleRanges=[], entityRanges=[])
    return result, {"images": image_count, "markdown_embeds": markdown_count, "dividers": divider_count,
                    "tweet_embeds": tweet_count, "empty_paragraphs": empty_count, "source_blocks": len(state["blocks"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True)
    parser.add_argument("--assets", required=True, help="JSON object: source media ID to uploaded asset ID")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    article = json.loads(Path(args.source).read_text())
    prepared, report = prepare_article(article, json.loads(Path(args.assets).read_text()))
    # Reuse the installed provider's formatter for headings, paragraphs and lists.
    from twitter_cli.parser import _parse_article
    rendered = _parse_article({"article": {"article_results": {"result": prepared}}})
    if not rendered.get("article_text"):
        raise ValueError("Source has no article body")
    Path(args.output).write_text(rendered["article_text"] + "\n")
    print(json.dumps({"title": rendered["article_title"], **report}, ensure_ascii=False))


if __name__ == "__main__":
    main()
