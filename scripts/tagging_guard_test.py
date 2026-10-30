import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('tagging', Path(__file__).resolve().parents[1] / 'backend/app/tagging.py')
tagging = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tagging)


class TaggingGuardTests(unittest.TestCase):
    def test_collection_metadata_is_never_a_topic(self):
        tags, ignored = tagging.topic_tags(['bookmark', 'x', 'oh_Roach', '@fanxing321', '沟通表达', '语用学'], content='严格遵守格赖斯语用准则进行高效沟通。', platform='x', author='FanXing (@fanxing321)')
        self.assertEqual(tags, ['沟通表达', '语用学'])
        self.assertEqual(ignored, ['bookmark', 'x', 'oh_Roach', '@fanxing321'])

    def test_existing_spelling_is_reused_but_new_subjects_are_allowed(self):
        tags, ignored = tagging.topic_tags(['＃ＡＩ 编程', 'AI编程', '语用学', 'X运营'], [('AI编程', 1), ('AI 编程', 8)], content='介绍人工智能编程，并分析语用学与X运营。')
        self.assertEqual(tags, ['AI 编程', '语用学', 'X运营'])
        self.assertEqual(ignored, [])

    def test_link_or_image_only_content_cannot_produce_title_based_tags(self):
        tags, _ = tagging.topic_tags(['AI视频'], content='![截图](asset://abc) https://example.com')
        self.assertEqual(tags, [])

    def test_source_identity_and_tag_limit_do_not_delete_real_topic_text(self):
        tags, ignored = tagging.topic_tags(['collecting_account', 'Fan Xing'] + list('abcdefghi'), content='This is the actual body of the captured article.', account_id='collecting_account', author='Fan Xing')
        self.assertEqual(tags, list('abcdef'))
        self.assertEqual(ignored, ['collecting_account', 'Fan Xing', 'g', 'h', 'i'])


if __name__ == '__main__':
    unittest.main()
