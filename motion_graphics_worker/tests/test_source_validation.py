import hashlib
import io
import tempfile
import unittest
import zipfile
from pathlib import Path

from app.main import _validated_source


def make_zip(files: dict[str, bytes | str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return buffer.getvalue()


class SourceArchiveTests(unittest.TestCase):
    def test_accepts_generated_entrypoints_and_narration_asset(self):
        data = make_zip({
            "src/index.ts": "registerRoot(Root);",
            "src/Root.tsx": "export const Root = () => null;",
            "public/assets/narration.m4a": b"a" * (3 * 1024 * 1024),
        })
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "project"
            _validated_source(data, hashlib.sha256(data).hexdigest(), destination)
            self.assertTrue((destination / "src/Root.tsx").is_file())
            self.assertEqual((destination / "public/assets/narration.m4a").stat().st_size, 3 * 1024 * 1024)

    def test_rejects_path_traversal(self):
        data = make_zip({
            "src/index.ts": "registerRoot(Root);",
            "src/Root.tsx": "export const Root = () => null;",
            "../escape.ts": "bad",
        })
        with tempfile.TemporaryDirectory() as temporary, self.assertRaisesRegex(ValueError, "unsafe path"):
            _validated_source(data, hashlib.sha256(data).hexdigest(), Path(temporary) / "project")

    def test_rejects_bad_checksum(self):
        data = make_zip({"src/index.ts": "x", "src/Root.tsx": "x"})
        with tempfile.TemporaryDirectory() as temporary, self.assertRaisesRegex(ValueError, "checksum"):
            _validated_source(data, "0" * 64, Path(temporary) / "project")

    def test_requires_both_remotion_entrypoints(self):
        data = make_zip({"src/index.ts": "registerRoot(Root);"})
        with tempfile.TemporaryDirectory() as temporary, self.assertRaisesRegex(ValueError, "must include"):
            _validated_source(data, hashlib.sha256(data).hexdigest(), Path(temporary) / "project")


if __name__ == "__main__":
    unittest.main()
