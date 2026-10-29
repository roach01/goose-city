import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("x_threads", Path(__file__).resolve().parents[1] / "backend/app/threads.py")
threads = importlib.util.module_from_spec(spec)
spec.loader.exec_module(threads)


class XThreadTests(unittest.TestCase):
    who = {"id": "900", "handle": "goose", "name": "小鹅"}

    def post(self, identifier, parent=None, **extra):
        return {"id": identifier, "reply_to_id": parent, "text": "帖子 " + identifier, **extra}

    def thread(self, posts=None, **extra):
        return {"root_id": "100", "author": self.who, "complete": True,
                "posts": posts or [self.post("100"), self.post("200", "100"), self.post("300", "200")], **extra}

    def test_reply_order_uses_edges_and_large_ids_without_numeric_precision_loss(self):
        value = threads.normalize_thread(self.thread([self.post("300", "200"), self.post("100"), self.post("200", "100")]))
        self.assertEqual([row["id"] for row in value["posts"]], ["100", "200", "300"])
        self.assertTrue(value["complete"])
        self.assertEqual(threads.identifier("2113525221374488901"), "2113525221374488901")

    def test_identical_duplicates_are_removed_but_conflicting_copies_are_rejected(self):
        root = self.post("100")
        self.assertEqual(len(threads.normalize_thread(self.thread([root, root]))["posts"]), 1)
        with self.assertRaises(ValueError):
            threads.normalize_thread(self.thread([root, self.post("100", text="另一份不同的正文")]))

    def test_missing_root_parent_and_unavailable_posts_force_partial(self):
        value = threads.normalize_thread(self.thread([self.post("300", "200")]))
        self.assertEqual(value["missing_ids"], ["100", "200"])
        self.assertEqual(value["posts"][0]["status"], "unavailable")
        self.assertFalse(value["complete"])
        value = threads.normalize_thread(self.thread([self.post("100"), self.post("200", status="unavailable", text="", reason="原帖无法读取")]))
        self.assertFalse(value["complete"])

    def test_comments_are_excluded_from_chain_but_explicit_quotes_keep_their_author(self):
        other = {"handle": "other", "name": "其他作者"}
        with self.assertRaises(ValueError):
            threads.normalize_thread(self.thread([self.post("100"), self.post("200", "100", author=other)]))
        value = threads.normalize_thread(self.thread([self.post("100", quote=self.post("500", author=other))]))
        self.assertEqual(value["posts"][0]["quote"]["author"]["handle"], "other")

    def test_partial_updates_retain_previous_posts_and_do_not_replace_root_with_placeholder(self):
        old = threads.normalize_thread(self.thread())
        incoming = threads.normalize_thread(self.thread([self.post("400", "300")], complete=False))
        merged = threads.merge_threads(old, incoming)
        self.assertEqual([row["id"] for row in merged["posts"]], ["100", "200", "300", "400"])
        self.assertEqual(merged["posts"][0]["text"], "帖子 100")
        complete = threads.merge_threads(merged, self.thread([self.post("100"), self.post("200", "100"), self.post("300", "200"), self.post("400", "300")]))
        self.assertTrue(complete["complete"])

    def test_cycles_unbounded_posts_and_mismatched_source_links_are_rejected(self):
        for value in [self.thread([self.post("100"), self.post("200", "300"), self.post("300", "200")]),
                      self.thread([self.post("100", url="https://x.com/user/status/999")]),
                      self.thread([self.post(str(n)) for n in range(101)])]:
            with self.assertRaises(ValueError):
                threads.normalize_thread(value)

    def test_known_timestamps_keep_seconds_and_unknown_dates_are_not_invented(self):
        value = threads.normalize_thread(self.thread([self.post("100", published_at="2026-10-29T09:10:11+08:00")]))
        self.assertEqual(value["posts"][0]["published_at"], "2026-10-29T01:10:11+00:00")
        self.assertIn("2026-10-29 09:10:11", threads.thread_markdown(value))
        for invalid in ["2026-10-29", {}, True]:
            with self.assertRaises(ValueError):
                threads.normalize_thread(self.thread([self.post("100", published_at=invalid)]))

    def test_public_projection_drops_unknown_fields_and_foreign_media_references(self):
        row = self.post("100", assets=[{"asset_id": "image-one", "role": "image"}, {"asset_id": "other-image", "role": "image"}],
                        private_notes="PRIVATE_SENTINEL", parser={"secret": "PRIVATE_SENTINEL"})
        value = threads.public_thread(self.thread([row], raw_request="PRIVATE_SENTINEL"), {"image-one"})
        self.assertNotIn("PRIVATE_SENTINEL", str(value))
        self.assertEqual([ref["asset_id"] for ref in value["posts"][0]["assets"]], ["image-one"])

    def test_export_and_llm_fallback_include_every_post_and_media(self):
        value = threads.normalize_thread(self.thread([self.post("100", assets=[{"asset_id": "image-one", "role": "image"}]), self.post("200", "100")]))
        markdown = threads.thread_markdown(value)
        self.assertIn("帖子 100", markdown)
        self.assertIn("帖子 200", markdown)
        self.assertIn("asset://image-one", markdown)
        self.assertIn("https://x.com/i/status/200", markdown)


if __name__ == "__main__":
    unittest.main()
