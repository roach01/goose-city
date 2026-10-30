"""Deterministic guard for automatic topic tags; raw ingestions stay unchanged."""
import re
import unicodedata

POLICY_VERSION = 2
NON_TOPICS = {
    'bookmark', 'bookmarks', '收藏', '已收藏', '收录', '采集', '我的收藏',
    'oh_roach', 'ohroach', 'x', 'twitter', 'wechat', '微信', '微信公众号',
    'instagram', 'youtube', 'web', '网页', 'upload', 'link', 'url', 'article',
    'video', 'audio', 'image', 'pdf', 'screenshot', 'note', 'file',
}


def tag_key(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', value).strip().lstrip('#')).casefold()


def has_topic_text(content):
    text = re.sub(r'!\[[^\]]*\]\([^)]*\)|https?://\S+|asset://\S+', '', content or '')
    return sum(2 if '\u3400' <= char <= '\u9fff' else 1 for char in text if char.isalpha()) >= 8


def topic_tags(candidates, vocabulary=(), *, content='', platform='', account_id='', author=''):
    """Reuse spelling, drop collection/source markers, cap automatic tags at six.

    This does not infer topics or claim semantic equivalence. The collector must
    choose candidates from the title and actual body. Manual edits are separate.
    """
    identities = {tag_key(value) for value in [platform, account_id, author] if value}
    identities.update(tag_key(value) for value in re.findall(r'@([\w.]+)', author or ''))
    canonical = {}
    for name, count in sorted(vocabulary, key=lambda row: (-row[1], row[0])):
        key = tag_key(name)
        if key not in NON_TOPICS and key not in identities and not name.strip().startswith('@'):
            canonical.setdefault(key, name)
    result, ignored, seen = [], [], set()
    useful = has_topic_text(content)
    for value in candidates:
        name = re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', value).strip().lstrip('#').strip())[:100]
        key = tag_key(name)
        if not useful or not key or key in NON_TOPICS or key in identities or name.startswith('@'):
            if value not in ignored:
                ignored.append(value)
            continue
        if key in seen:
            continue
        seen.add(key)
        if len(result) < 6:
            result.append(canonical.get(key, name))
        else:
            ignored.append(value)
    return result, ignored
