import tempfile
import unittest
from pathlib import Path

from backend.paths import default_db


class DataLocationTests(unittest.TestCase):
    def test_fresh_install_and_existing_data(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            current = root / "data" / "deepflow.sqlite3"
            self.assertEqual(default_db(root=root), current)
            self.assertTrue(current.parent.is_dir())
            legacy = root / "src" / "dailyImporter" / current.name
            legacy.parent.mkdir(parents=True)
            legacy.write_bytes(b"original")
            self.assertEqual(default_db(root=root), legacy)
            self.assertEqual(default_db(True, root=root), current.with_name("demo.sqlite3"))
            current.write_bytes(b"new")
            with self.assertRaises(SystemExit):
                default_db(root=root)
            self.assertEqual(legacy.read_bytes(), b"original")
            self.assertEqual(current.read_bytes(), b"new")
