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
        block = {"text": "说明 / video …", "inlineStyleRanges": [{"offset": 0, "length": 12, "style": "Italic"}]}
        self.assertEqual(inline_markdown(block, {}), "*说明 / video* …")

    def test_empty_paragraphs_and_source_soft_breaks_are_not_flattened(self):
        source = {"content_state": {"blocks": [
            {"type": "unstyled", "text": "第一行\n第二行"},
            {"type": "unstyled", "text": ""},
            {"type": "unstyled", "text": "下一段"},
        ]}}
        result, report = prepare_article(source, {})
        self.assertEqual(result["content_state"]["blocks"][0]["text"], "第一行  \n第二行")
        self.assertEqual(result["content_state"]["blocks"][1]["text"], "<!-- goose:empty-paragraph -->")
        self.assertEqual(report["empty_paragraphs"], 1)
        self.assertEqual(source["content_state"]["blocks"][1]["text"], "")

    def test_embedded_tweets_keep_a_real_source_link_without_recursive_fetching(self):
        result, report = prepare_article(self.article("TWEET", {"tweetId": "123456789"}), {})
        self.assertIn("https://x.com/i/status/123456789", result["content_state"]["blocks"][0]["text"])
        self.assertEqual(report["tweet_embeds"], 1)
        with self.assertRaises(ValueError):
            prepare_article(self.article("TWEET", {"tweetId": "javascript:bad"}), {})

    def test_unsupported_source_structure_stops_instead_of_silently_losing_layout(self):
        for block in [{"type": "unknown", "text": "正文"},
                      {"type": "ordered-list-item", "depth": 2, "text": "嵌套步骤"}]:
            with self.assertRaises(ValueError):
                prepare_article({"content_state": {"blocks": [block]}}, {})


if __name__ == "__main__":
    unittest.main()
