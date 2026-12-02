import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch, Mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('unfold_deploy', ROOT / 'deploy/manage.py')
deploy = importlib.util.module_from_spec(spec); spec.loader.exec_module(deploy)

class DeploymentTests(unittest.TestCase):
    def test_dry_run_has_no_side_effects(self):
        with patch.object(deploy, 'Manager', side_effect=AssertionError('Dry-run created a manager')), patch.object(deploy, 'run', side_effect=AssertionError('Dry-run executed a command')):
            deploy.main(['setup', '--domain', 'example.com', '--dry-run'])

    def test_paths_cannot_overlap_or_target_system_roots(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with self.assertRaises(ValueError): deploy.check_paths(root / 'app', root / 'app/data', root / 'config', root / 'backups')
            with self.assertRaises(ValueError): deploy.safe_path('/')
            with self.assertRaises(ValueError): deploy.safe_path(root / 'has spaces')
            result = deploy.check_paths(root / 'app', root / 'data', root / 'config', root / 'backups')
            self.assertEqual(len(set(result)), 4)

    def test_archive_rejects_traversal_and_links(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name, kind in [('../outside', tarfile.REGTYPE), ('link', tarfile.SYMTYPE), ('hard', tarfile.LNKTYPE)]:
                archive = root / 'bad.tar.gz'
                with tarfile.open(archive, 'w:gz') as tar:
                    info = tarfile.TarInfo(name); info.type = kind; info.linkname = '/etc/passwd'
                    tar.addfile(info)
                with self.assertRaises(ValueError): deploy.extract_archive(archive, root / 'out')
            self.assertFalse((root / 'outside').exists())

    def test_archive_roundtrip_and_binary_architecture(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary); archive = root / 'good.tar.gz'
            with tarfile.open(archive, 'w:gz') as tar:
                info = tarfile.TarInfo('admin/index.html'); raw = b'<h1>Unfold</h1>'; info.size = len(raw)
                tar.addfile(info, io.BytesIO(raw))
            deploy.extract_archive(archive, root / 'out')
            self.assertEqual((root / 'out/admin/index.html').read_bytes(), raw)
            header = bytearray(20); header[:6] = b'\x7fELF\x02\x01'; header[18:20] = (62).to_bytes(2, 'little')
            binary = root / 'unfold'; binary.write_bytes(header)
            deploy.validate_binary(binary, 'amd64')
            with self.assertRaises(ValueError): deploy.validate_binary(binary, 'arm64')

    def test_verified_toolchain_links_stay_inside_extraction_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary); archive = root / 'tool.tar.gz'
            with tarfile.open(archive, 'w:gz') as tar:
                info = tarfile.TarInfo('lib/npm.js'); raw = b'console.log(1)'; info.size = len(raw)
                tar.addfile(info, io.BytesIO(raw))
                info = tarfile.TarInfo('bin/npm'); info.type = tarfile.SYMTYPE; info.linkname = '../lib/npm.js'; tar.addfile(info)
            deploy.extract_archive(archive, root / 'out', allow_links=True)
            self.assertEqual((root / 'out/bin/npm').read_bytes(), raw)
            with tarfile.open(archive, 'w:gz') as tar:
                info = tarfile.TarInfo('bin/npm'); info.type = tarfile.SYMTYPE; info.linkname = '../../outside'; tar.addfile(info)
            with self.assertRaises(ValueError): deploy.extract_archive(archive, root / 'bad', allow_links=True)

    def make_manager(self, root, **extra):
        paths = {key: str(root / key) for key in ['prefix', 'data', 'config', 'backups']}
        for p in paths.values(): Path(p).mkdir()
        state = {**paths, 'id': 'owned-install', 'installed': True, 'user': 'unfold', 'origin': 'https://example.com', 'listen': '127.0.0.1:8080', 'with_worker': True, 'repo': 'https://example.invalid/repo', 'ref': 'main', 'proxy': False, **extra}
        (Path(paths['prefix']) / '.unfold-managed').write_text(state['id'])
        (Path(paths['config']) / 'install.json').write_text(json.dumps(state))
        (Path(paths['config']) / 'unfold.env').write_text('ADMIN_TOKEN=keep-this-key\nPUBLIC_ORIGIN=https://example.com\nLISTEN=127.0.0.1:8080\n')
        args = deploy.parser().parse_args(['update', '--config-dir', paths['config']])
        return deploy.Manager(args)

    def test_failed_update_restores_previous_code_and_restarts_services(self):
        with tempfile.TemporaryDirectory() as temporary:
            manager = self.make_manager(Path(temporary)); prefix = Path(manager.state['prefix'])
            old = prefix / 'current'; old.mkdir(); candidate = prefix / 'releases/new'; candidate.mkdir(parents=True)
            manager.ensure_packages = Mock(); manager.ensure_node = Mock(); manager.stage = Mock(return_value=candidate)
            manager.switch = Mock(); manager.backup = Mock(); manager.write_units = Mock(); manager.health = Mock(side_effect=RuntimeError('unhealthy'))
            with patch.object(deploy, 'run') as commands, patch.object(deploy.subprocess, 'run') as restart:
                with self.assertRaisesRegex(RuntimeError, 'unhealthy'): manager.update()
                self.assertEqual(manager.switch.call_args_list[0].args[0], candidate)
                self.assertEqual(manager.switch.call_args_list[1].args[0], old)
                self.assertTrue(any(c.args[0] == ['systemctl', 'restart', 'unfold'] for c in restart.call_args_list))
                manager.backup.assert_called_once()
                self.assertIn('ADMIN_TOKEN=keep-this-key', (manager.config / 'unfold.env').read_text())

    def test_access_modes_are_explicit_and_caddy_is_opt_in(self):
        for flags, mode, listen in [(['--domain', 'example.com'], 'proxy', '127.0.0.1:8080'), (['--mode', 'direct', '--origin', 'http://203.0.113.10:8080'], 'direct', '0.0.0.0:8080'), (['--mode', 'caddy', '--domain', 'example.com'], 'caddy', '127.0.0.1:8080')]:
            args = deploy.parser().parse_args(['setup', *flags]); deploy.configure_access(args)
            self.assertEqual(args.mode, mode); self.assertEqual(args.listen, listen)
        self.assertEqual(deploy.local_address('[::]:8080'), '[::1]:8080')
        self.assertEqual(deploy.valid_origin('http://[2001:db8::1]:8080'), 'http://[2001:db8::1]:8080')

    def test_later_caddy_configuration_preserves_credentials_without_fetching_code(self):
        with tempfile.TemporaryDirectory() as temporary:
            manager = self.make_manager(Path(temporary), with_worker=False, access_mode='proxy')
            prefix = Path(manager.state['prefix']); (prefix / 'current').mkdir()
            manager.args.configure_only = True; manager.args.mode = 'caddy'; manager.args.domain = 'blog.example.com'
            for method in ['ensure_packages', 'switch', 'backup', 'write_units', 'health', 'proxy', 'rebuild', 'print_commands']:
                setattr(manager, method, Mock())
            manager.stage = Mock(side_effect=AssertionError('Configuration must not fetch code'))
            with patch.object(deploy, 'run'):
                manager.update()
            self.assertTrue(manager.state['proxy']); manager.proxy.assert_called_once()
            manager.rebuild.assert_called_once()
            env = (manager.config / 'unfold.env').read_text()
            self.assertIn('ADMIN_TOKEN=keep-this-key', env)
            self.assertIn('PUBLIC_ORIGIN=https://blog.example.com', env)
            self.assertIn('COOKIE_SECURE=true', env)

    def test_uninstall_requires_marker_and_explicit_purge_confirmation(self):
        with tempfile.TemporaryDirectory() as temporary:
            manager = self.make_manager(Path(temporary)); manager.args.purge = True
            with self.assertRaisesRegex(RuntimeError, '--yes'): manager.uninstall()
            manager.args.purge = False
            (Path(manager.state['prefix']) / '.unfold-managed').write_text('another-app')
            with self.assertRaisesRegex(ValueError, 'unmarked'): manager.uninstall()

    def test_backup_failure_aborts_uninstall_and_restores_service(self):
        with tempfile.TemporaryDirectory() as temporary:
            manager = self.make_manager(Path(temporary))
            manager.backup = Mock(side_effect=RuntimeError('disk full'))
            with patch.object(deploy.subprocess, 'run') as commands:
                with self.assertRaisesRegex(RuntimeError, 'disk full'): manager.uninstall()
            self.assertTrue(Path(manager.state['prefix']).exists())
            self.assertTrue(any(c.args[0] == ['systemctl', 'enable', '--now', 'unfold'] for c in commands.call_args_list))

    def test_units_include_restart_isolation_and_worker_lifecycle(self):
        state = dict(prefix='/opt/unfold', data='/var/lib/unfold', config='/etc/unfold', user='unfold', listen='127.0.0.1:8080', with_worker=True)
        service = deploy.unit_file(state); worker = deploy.unit_file(state, True)
        self.assertIn('Restart=on-failure', service)
        self.assertIn('ProtectSystem=strict', service)
        self.assertIn('MemoryMax=192M', service)
        self.assertIn('Wants=network-online.target unfold-worker.service', service)
        self.assertIn('PartOf=unfold.service', worker)
        self.assertIn('--server http://127.0.0.1:8080', worker)

if __name__ == '__main__': unittest.main()
