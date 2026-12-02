import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
with patch.object(sys, 'path', [str(ROOT / 'scripts'), *sys.path]):
    spec = importlib.util.spec_from_file_location('unfold_worker', ROOT / 'scripts/build_worker.py')
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)


class WorkerConfigurationTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.config = Path(self.directory.name) / 'unfold.env'
        self.config.write_text('ADMIN_TOKEN="test-key"\nPUBLIC_ORIGIN=https://example.com\n'
                               'LISTEN=127.0.0.1:8080\nDATA_DIR=/private/data\n')
        self.environment = patch.dict(os.environ, {}, clear=True)
        self.environment.start()
        self.addCleanup(self.environment.stop)

    def test_explicit_config_loads_credentials_without_unrelated_settings(self):
        worker.load_environment('https://example.com', self.config)
        self.assertEqual(os.environ['ADMIN_TOKEN'], 'test-key')
        self.assertEqual(os.environ['SITE_URL'], 'https://example.com')
        self.assertNotIn('DATA_DIR', os.environ)

    def test_explicit_environment_wins(self):
        os.environ.update(ADMIN_TOKEN='override', SITE_URL='https://override.example')
        worker.load_environment('https://example.com', self.config)
        self.assertEqual(os.environ['ADMIN_TOKEN'], 'override')
        self.assertEqual(os.environ['SITE_URL'], 'https://override.example')

    def test_automatic_config_only_authenticates_matching_servers(self):
        for server, expected in [('https://example.com/', True), ('http://127.0.0.1:8080', True),
                                 ('http://[::1]:8080', True), ('https://other.example', False),
                                 ('http://127.0.0.1:9999', False)]:
            with self.subTest(server=server), patch.dict(os.environ, {}, clear=True), patch.object(worker.pathlib, 'Path', return_value=self.config):
                worker.load_environment(server)
                self.assertEqual('ADMIN_TOKEN' in os.environ, expected)

    def test_missing_explicit_config_is_reported(self):
        with self.assertRaises(FileNotFoundError):
            worker.load_environment('https://example.com', self.config.with_name('missing'))

    def test_missing_automatic_config_leaves_environment_unchanged(self):
        with patch.object(worker.pathlib, 'Path', return_value=self.config.with_name('missing')):
            worker.load_environment('https://example.com')
        self.assertNotIn('ADMIN_TOKEN', os.environ)

    def test_config_is_never_executed(self):
        marker = Path(self.directory.name) / 'executed'
        self.config.write_text(f'ADMIN_TOKEN="$(touch {marker})"\nSITE_URL=https://example.com\n')
        worker.load_environment('https://example.com', self.config)
        self.assertEqual(os.environ['ADMIN_TOKEN'], f'$(touch {marker})')
        self.assertFalse(marker.exists())


if __name__ == '__main__':
    unittest.main()
