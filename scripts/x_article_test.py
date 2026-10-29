import unittest
from restore_x_article import prepare_article, inline_markdown


class ArticleRecoveryTests(unittest.TestCase):
    def article(self, kind, data):
        return {"content_state": {"blocks": [{"type": "atomic", "entityRanges": [{"key": 1}], "text": " "}],
                "entityMap": [{"key": "1", "value": {"type": kind, "data": data}}]}}

    def test_media_keeps_original_position_and_requires_archived_asset(self):
        source = self.article("MEDIA", {"mediaItems": [{"mediaId": "123", "mediaCategory": "DraftTweetImage"}]})
        with self.assertRaises(ValueError):
            prepare_article(source, {})
        result, report = prepare_article(source, {"123": "asset-id"})
        self.assertEqual(result["content_state"]["blocks"][0]["text"], "![原文配图 1](asset://asset-id)")
        self.assertEqual(report["images"], 1)
        self.assertEqual(source["content_state"]["blocks"][0]["type"], "atomic")

    def test_markdown_code_is_verbatim_and_unknown_embeds_fail(self):
        code = '```markdown\n# 原文示例\n- 项目\n```'
        result, report = prepare_article(self.article("MARKDOWN", {"markdown": code}), {})
        self.assertEqual(result["content_state"]["blocks"][0]["text"], code)
        self.assertEqual(report["markdown_embeds"], 1)
        with self.assertRaises(ValueError):
            prepare_article(self.article("UNKNOWN", {}), {})

    def test_inline_styles_use_utf16_offsets_after_emoji(self):
        block = {"text": "鹅 🪿 保留原文", "inlineStyleRanges": [{"offset": 5, "length": 4, "style": "Bold"}]}
        self.assertEqual(inline_markdown(block, {}), "鹅 🪿 **保留原文**")

    def test_links_keep_safe_protocols_and_inline_text(self):
        block = {"text": "查看文档", "entityRanges": [{"offset": 0, "length": 4, "key": 1}]}
        self.assertEqual(inline_markdown(block, {"1": {"type": "LINK", "data": {"url": "https://example.com"}}}), "[查看文档](<https://example.com>)")
        self.assertEqual(inline_markdown(block, {"1": {"type": "LINK", "data": {"url": "javascript:alert(1)"}}}), "查看文档")

    def test_emphasis_punctuation_does_not_leak_literal_markdown_markers(self):
        block = {"text": "名称：内容", "inlineStyleRanges": [{"offset": 0, "length": 3, "style": "Bold"}]}
        self.assertEqual(inline_markdown(block, {}), "**名称**：内容")
        block = {"text": "可以下载的软件。README 提供安装步骤。", "inlineStyleRanges": [{"offset": 0, "length": 8, "style": "Bold"}]}
        self.assertEqual(inline_markdown(block, {}), "**可以下载的软件**。README 提供安装步骤。")


if __name__ == "__main__":
    unittest.main()
