import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('retention', Path(__file__).parents[1] / 'retain-vps.py')
retention = importlib.util.module_from_spec(spec)
spec.loader.exec_module(retention)

class RetentionTests(unittest.TestCase):
    def test_only_old_clipweave_tags_are_deleted(self):
        current = 'clipweave-web:' + 'a' * 40
        previous = 'clipweave-web:' + 'b' * 40
        old = 'clipweave-web:' + 'c' * 40
        other = 'spacivo-web:' + 'c' * 40
        tags = [(current, 'sha256:1'), (previous, 'sha256:2'), (old, 'sha256:3'), (other, 'sha256:4'), ('clipweave-web:manual', 'sha256:5')]
        self.assertEqual(retention.plan(tags, {current, previous}, [{'Image': 'sha256:1'}, {'Image': 'sha256:2'}], {'clipweave-web'}), [old])

    def test_referenced_images_without_retained_alias_are_protected(self):
        old = 'clipweave-web:' + 'c' * 40
        self.assertEqual(retention.plan([(old, 'sha256:3')], set(), [{'Image': 'sha256:3'}], {'clipweave-web'}), [])

    def test_shared_layers_do_not_prevent_removing_obsolete_alias(self):
        current = 'clipweave-web:' + 'a' * 40
        old = 'clipweave-web:' + 'c' * 40
        self.assertEqual(retention.plan([(current, 'sha256:1'), (old, 'sha256:1')], {current}, [{'Image': 'sha256:1'}], {'clipweave-web'}), [old])

    def test_processor_repositories_are_separate_from_website_and_spacivo(self):
        repo = 'clipweave-processor-api'
        current = repo + ':latest'
        previous = repo + ':rollback-' + 'a' * 40
        old = repo + ':rollback-' + 'b' * 40
        tags = [(current, 'sha256:1'), (previous, 'sha256:2'), (old, 'sha256:3'), ('spacivo-web:' + 'b' * 40, 'sha256:4')]
        self.assertEqual(retention.plan(tags, {current, previous}, [], {repo}), [old])

if __name__ == '__main__':
    unittest.main()
