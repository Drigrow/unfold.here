import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import build_cache
from file_lock import acquire_lock


class BuildCacheTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.site = self.root / 'site'; self.site.mkdir()
        (self.site / 'package.json').write_text('{"dependencies":{"astro":"7.4.13"}}')
        (self.site / 'package-lock.json').write_text('{"lockfileVersion":3}')
        self.calls = []
        for mock in [patch.dict(os.environ, UNFOLD_BUILD_CACHE=str(self.root / 'cache')),
                     patch.object(build_cache.shutil, 'which', return_value='npm'),
                     patch.object(build_cache.subprocess, 'check_output', return_value='v24.0.0')]:
            mock.start(); self.addCleanup(mock.stop)

    def install(self, command, directory, environment):
        self.calls.append(command)
        astro = directory / 'node_modules/astro'
        astro.mkdir(parents=True, exist_ok=True)
        (astro / 'package.json').write_text('{"name":"astro"}')

    def test_second_build_reuses_install_without_mutating_source(self):
        original = (self.site / 'package-lock.json').read_bytes()
        first = build_cache.prepare_dependencies(self.site, self.install)
        second = build_cache.prepare_dependencies(self.site, self.install)
        self.assertEqual(first, second)
        self.assertEqual(len(self.calls), 1)
        self.assertIn('ci', self.calls[0])
        self.assertEqual((self.site / 'package-lock.json').read_bytes(), original)
        self.assertFalse((self.site / 'node_modules').exists())
        self.assertTrue((first / '.ready').is_file())

    def test_changed_lock_or_package_manifest_installs_new_dependencies(self):
        first = build_cache.prepare_dependencies(self.site, self.install)
        (self.site / 'package-lock.json').write_text('{"lockfileVersion":3,"updated":true}')
        second = build_cache.prepare_dependencies(self.site, self.install)
        (self.site / 'package.json').write_text('{"dependencies":{"astro":"7.4.14"}}')
        third = build_cache.prepare_dependencies(self.site, self.install)
        self.assertEqual(len({first, second, third}), 3)
        self.assertEqual(len(self.calls), 3)

    def test_changed_toolchain_invalidates_install(self):
        first = build_cache.prepare_dependencies(self.site, self.install)
        with patch.object(build_cache.subprocess, 'check_output', return_value='v25.0.0'):
            second = build_cache.prepare_dependencies(self.site, self.install)
        self.assertNotEqual(first, second)
        self.assertEqual(len(self.calls), 2)

    def test_network_failure_does_not_retry_or_publish_partial_cache(self):
        def offline(command, directory, environment):
            self.calls.append(command)
            raise RuntimeError('npm error code ETIMEDOUT')
        with self.assertRaisesRegex(RuntimeError, 'ETIMEDOUT'):
            build_cache.prepare_dependencies(self.site, offline)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(list((self.root / 'cache').rglob('.ready')), [])
        self.assertEqual(list((self.root / 'cache/dependencies').glob('.install-*')), [])
        build_cache.prepare_dependencies(self.site, self.install)
        self.assertEqual(len(self.calls), 2)

    def test_old_lockfile_fallback_runs_only_on_first_install(self):
        def legacy(command, directory, environment):
            if command[1] == 'ci':
                self.calls.append(command)
                raise RuntimeError('npm error code EUSAGE: package.json and package-lock.json are out of sync')
            self.install(command, directory, environment)
            (directory / 'package-lock.json').write_text('{"resolved":true}')
        first = build_cache.prepare_dependencies(self.site, legacy)
        second = build_cache.prepare_dependencies(self.site, legacy)
        self.assertEqual(first, second)
        self.assertEqual([command[1] for command in self.calls], ['ci', 'install'])
        self.assertEqual((self.site / 'package-lock.json').read_text(), '{"lockfileVersion":3}')

    def test_incomplete_install_is_not_reused(self):
        def incomplete(command, directory, environment): pass
        with self.assertRaisesRegex(RuntimeError, 'did not provide Astro'):
            build_cache.prepare_dependencies(self.site, incomplete)
        self.assertFalse(list((self.root / 'cache').rglob('.ready')))

    def test_process_lock_is_exclusive_and_released_after_close(self):
        path = self.root / 'worker.lock'
        with acquire_lock(path, 'already running'):
            with self.assertRaisesRegex(RuntimeError, 'already running'):
                acquire_lock(path, 'already running')
        with acquire_lock(path, 'already running'): pass

    def test_concurrent_processes_install_only_once(self):
        script = '''
import os, sys, time
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import build_cache
def install(command, directory, environment):
    with open(sys.argv[3], 'a') as log: log.write('install\\n')
    time.sleep(.3)
    target=directory/'node_modules/astro'; target.mkdir(parents=True)
    (target/'package.json').write_text('{}')
with patch.object(build_cache.shutil, 'which', return_value='npm'), patch.object(build_cache.subprocess, 'check_output', return_value='v24.0.0'):
    build_cache.prepare_dependencies(Path(sys.argv[2]), install)
'''
        log = self.root / 'installs.log'
        command = [sys.executable, '-c', script, str(ROOT / 'scripts'), str(self.site), str(log)]
        processes = [subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(2)]
        try:
            for process in processes:
                out, err = process.communicate(timeout=15)
                self.assertEqual(process.returncode, 0, out + err)
        finally:
            for process in processes:
                if process.poll() is None: process.kill(); process.wait()
        self.assertEqual(log.read_text().splitlines(), ['install'])


if __name__ == '__main__': unittest.main()
