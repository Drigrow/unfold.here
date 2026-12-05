"""Linux/systemd lifecycle manager. All commands support --help and --dry-run."""
import argparse
from contextlib import contextmanager
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import platform
try:
    import pwd
except ImportError:
    pwd = None
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

REPOSITORY = 'https://github.com/Drigrow/unfold.here.git'
SOURCE = Path(__file__).resolve().parents[1]
SOURCE_IGNORES = {'.git', '.runtime', 'data', 'node_modules', '.astro', 'preview',
                  'artifacts', '__pycache__', '.env', '.env.local', 'dist', 'dist-preview', 'dist-preview-v2', 'toolchains', 'build-cache'}
RESERVED = {'/', '/etc', '/usr', '/var', '/opt', '/home', '/root', '/tmp', '/var/lib', '/usr/local', '/var/backups'}

def local_address(listen):
    port = listen.rsplit(':', 1)[1]
    return ('[::1]:' if listen.startswith('[') else '127.0.0.1:') + port

def valid_origin(value):
    value = value.rstrip('/')
    parsed = urllib.parse.urlsplit(value)
    if parsed.scheme not in {'http', 'https'} or not parsed.hostname or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
        raise ValueError('Use a public site origin, e.g. https://example.com or http://203.0.113.10:8080')
    try:
        ipaddress.ip_address(parsed.hostname)
    except ValueError:
        if not re.fullmatch(r'[A-Za-z0-9.-]+', parsed.hostname): raise ValueError('Invalid site hostname')
    if parsed.port is not None and not 1 <= parsed.port <= 65535: raise ValueError('Invalid public port')
    return value

def configure_access(args, interactive=False):
    if args.command != 'setup': return
    chosen = args.mode
    if not chosen and interactive:
        print('How should visitors reach Unfold?\n  1. I will configure my own reverse proxy (loopback only)\n  2. Expose the server directly at IP:port')
        choice = input('Choose [1]: ').strip() or '1'
        if choice not in {'1', '2'}: raise ValueError('Choose 1 or 2, or use --mode proxy/direct')
        chosen = 'direct' if choice == '2' else 'proxy'
        if not args.no_proxy and input('Configure Caddy and a domain automatically instead? [y/N]: ').strip().lower() in {'y', 'yes'}:
            chosen = 'caddy'
    args.mode = chosen or 'proxy'
    if args.no_proxy and args.mode == 'caddy': raise ValueError('--no-proxy conflicts with --mode caddy')
    args.listen = args.listen or ('0.0.0.0:8080' if args.mode == 'direct' else '127.0.0.1:8080')
    if args.mode == 'caddy':
        if not args.domain and interactive: args.domain = input('Domain name (e.g. blog.example.com): ').strip()
        if not args.domain or not re.fullmatch(r'[A-Za-z0-9.-]+', args.domain): raise ValueError('--mode caddy requires --domain example.com')
        try: ipaddress.ip_address(args.domain)
        except ValueError: pass
        else: raise ValueError('Use a DNS domain with automatic Caddy, or select --mode direct for IP access')
        args.origin = 'https://' + args.domain
    elif not args.origin:
        if args.domain: args.origin = 'https://' + args.domain
        elif interactive:
            if args.mode == 'direct':
                host = input('Public server IP or hostname (put IPv6 in brackets): ').strip()
                args.origin = 'http://' + host + ':' + args.listen.rsplit(':', 1)[1]
            else: args.origin = input('Public site origin (e.g. https://blog.example.com): ').strip()
        else: raise ValueError('Provide --origin; choose --mode direct for IP:port, --mode proxy for your own proxy, or --mode caddy --domain example.com')
    args.origin = valid_origin(args.origin)

def run(*command, **kwargs):
    return subprocess.run([str(c) for c in command], check=True, **kwargs)

def capture(*command):
    return subprocess.check_output([str(c) for c in command], text=True).strip()

def atomic(path, text, mode=0o600):
    path = Path(path); path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.new-' + secrets.token_hex(4))
    try:
        temporary.write_text(text, encoding='utf-8'); temporary.chmod(mode)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)

def safe_path(value):
    path = Path(value)
    if not path.is_absolute() or any(c.isspace() or c == '\x00' for c in str(path)):
        raise ValueError('Installation paths must be absolute and contain no control characters')
    path = path.resolve()
    if str(path) in RESERVED or len(path.parts) < 3:
        raise ValueError('Refusing an unsafe installation path: ' + str(path))
    return path

def nested(child, parent):
    try: child.relative_to(parent); return True
    except ValueError: return False

def check_paths(prefix, data, config, backups):
    paths = [safe_path(p) for p in [prefix, data, config, backups]]
    for i, first in enumerate(paths):
        for second in paths[i + 1:]:
            if nested(first, second) or nested(second, first):
                raise ValueError('Application, data, configuration and backup directories must be separate')
    return paths

def architecture():
    arch = {'x86_64': 'amd64', 'amd64': 'amd64', 'aarch64': 'arm64', 'arm64': 'arm64'}.get(platform.machine().lower())
    if not arch: raise RuntimeError('Supported server architectures: amd64 and arm64')
    return arch

def extract_archive(archive, destination, allow_links=False):
    destination = Path(destination).resolve(); destination.mkdir(parents=True, exist_ok=True); destination.chmod(0o755)
    with tarfile.open(archive, 'r:*') as tar:
        members = tar.getmembers()
        if sum(m.size for m in members) > 2 * 1024**3: raise ValueError('Archive is too large')
        for member in members:
            name = Path(member.name)
            target = (destination / name).resolve()
            if name.is_absolute() or '..' in name.parts or not nested(target, destination):
                raise ValueError('Unsafe archive path')
            if member.issym() and allow_links:
                link = Path(member.linkname)
                if link.is_absolute() or not nested((target.parent / link).resolve(), destination): raise ValueError('Unsafe archive link')
            elif not (member.isdir() or member.isfile()): raise ValueError('Links and special archive entries are not allowed')
        for member in members:
            target = destination / member.name
            if member.issym(): continue
            if member.isdir(): target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with tar.extractfile(member) as source, target.open('wb') as out: shutil.copyfileobj(source, out)
                target.chmod(0o755 if member.mode & 0o111 else 0o644)
    for directory, _, _ in os.walk(destination): Path(directory).chmod(0o755)
    if allow_links:
        for member in members:
            if member.issym():
                target = destination / member.name
                target.parent.mkdir(parents=True, exist_ok=True)
                if not nested((target.parent / member.linkname).resolve(), destination): raise ValueError('Unsafe archive link')
                target.symlink_to(str(Path(member.linkname)))

def download(url, output, checksum=None):
    with urllib.request.urlopen(url, timeout=90) as source, Path(output).open('wb') as out:
        shutil.copyfileobj(source, out)
    if checksum and hashlib.sha256(Path(output).read_bytes()).hexdigest() != checksum:
        raise ValueError('Download checksum mismatch: ' + url)

def validate_binary(binary, arch):
    with Path(binary).open('rb') as source: header = source.read(20)
    machine = {'amd64': 62, 'arm64': 183}[arch]
    if len(header) < 20 or header[:4] != b'\x7fELF' or header[4:6] != b'\x02\x01' or int.from_bytes(header[18:20], 'little') != machine:
        raise ValueError('Expected a Linux ' + arch + ' ELF binary')

def env_value(path, key):
    if Path(path).exists():
        for line in Path(path).read_text(encoding='utf-8').splitlines():
            if line.startswith(key + '='): return line.partition('=')[2].strip().strip('"')
    return ''

def unit_file(state, worker=False):
    current = Path(state['prefix']) / 'current'; data = state['data']; config = Path(state['config']) / 'unfold.env'
    if worker:
        node_path = state.get('node_path', '/usr/local/bin:/usr/bin:/bin')
        extra = f'Environment="PATH={node_path}"\nEnvironment="HOME={data}"\nEnvironment="npm_config_cache={data}/worker-cache/npm"\nEnvironment="UNFOLD_BUILD_CACHE={data}/worker-cache/builds"\nNice=10\nCPUWeight=20\n'
        python = state.get('python_path', sys.executable)
        command = f'"{python}" -u "{current}/scripts/build_worker.py" --server http://{local_address(state["listen"])}'
        memory, description = '1G', 'Unfold build worker'
    else:
        extra = ''; command = f'"{current}/bin/unfold"'; memory, description = '192M', 'Unfold publishing service'
    dependencies = 'After=network-online.target unfold.service\nRequires=unfold.service\nPartOf=unfold.service\n' if worker else 'After=network-online.target\n'
    wanted = 'network-online.target' + (' unfold-worker.service' if not worker and state.get('with_worker') else '')
    return f'''[Unit]
Description={description}
Wants={wanted}
{dependencies}[Service]
Type=simple
User={state['user']}
Group={state.get('group', state['user'])}
WorkingDirectory={current}
EnvironmentFile={config}
Environment=GOMEMLIMIT=128MiB
{extra}ExecStart={command}
Restart=always
RestartSec=3
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths={data}
UMask=0077
MemoryMax={memory}
TasksMax={128 if worker else 64}
[Install]
WantedBy=multi-user.target
'''

class Manager:
    def __init__(self, args):
        self.args = args
        self.config = safe_path(args.config_dir)
        self.state_file = self.config / 'install.json'
        self.state = json.loads(self.state_file.read_text()) if self.state_file.exists() else None
        self.temporary = []

    def save_state(self): atomic(self.state_file, json.dumps(self.state, indent=2) + '\n')

    def require_state(self):
        if not self.state: raise RuntimeError('No managed installation found; specify the correct --config-dir')
        paths = check_paths(*(self.state[k] for k in ['prefix', 'data', 'config', 'backups']))
        if paths[2] != self.config: raise ValueError('Configuration path does not match installation state')
        return paths

    def ensure_packages(self, proxy=False):
        required = ['git', 'curl', 'tar', 'openssl'] + (['caddy'] if proxy else [])
        missing = [tool for tool in required if not shutil.which(tool)]
        if not missing: return
        if self.args.no_install_deps: raise RuntimeError('Missing tools: ' + ', '.join(missing))
        if not shutil.which('apt-get'): raise RuntimeError('Automatic dependency installation supports Debian/Ubuntu. Install: ' + ', '.join(missing))
        print('Installing server dependencies...')
        run('apt-get', 'update')
        run('apt-get', 'install', '-y', 'ca-certificates', 'git', 'curl', 'tar', 'openssl', 'python3', *(['caddy'] if proxy else []))

    def managed_tool(self, tool):
        candidates = list((Path(self.state['prefix']) / 'toolchains' / tool).glob('*/bin/' + tool))
        found = str(sorted(candidates)[-1]) if candidates else shutil.which(tool)
        return found

    def ensure_go(self):
        existing = self.managed_tool('go')
        if existing:
            version = capture(existing, 'env', 'GOVERSION')
            match = re.search(r'go(\d+)\.(\d+)', version)
            if match and tuple(map(int, match.groups())) >= (1, 22): return existing
        if self.args.no_install_deps: raise RuntimeError('Go 1.22+ is required to build; use --binary or a server bundle instead')
        print('Installing an isolated Go toolchain from go.dev...')
        with urllib.request.urlopen('https://go.dev/dl/?mode=json', timeout=30) as response: releases = json.load(response)
        selected = next(f for release in releases if release.get('stable') for f in release['files'] if f['os'] == 'linux' and f['arch'] == architecture() and f['kind'] == 'archive')
        version = selected['version']; directory = Path(self.state['prefix']) / 'toolchains/go' / version
        with tempfile.TemporaryDirectory(prefix='unfold-go-') as temporary:
            archive = Path(temporary) / 'go.tar.gz'; download('https://go.dev/dl/' + selected['filename'], archive, selected['sha256'])
            extract_archive(archive, Path(temporary) / 'extract')
            directory.parent.mkdir(parents=True, exist_ok=True); shutil.move(str(Path(temporary) / 'extract/go'), directory)
        return str(directory / 'bin/go')

    def ensure_node(self):
        existing = self.managed_tool('node')
        if existing:
            match = re.match(r'v(\d+)\.(\d+)', capture(existing, '--version'))
            if match and (int(match[1]) > 22 or (int(match[1]) == 22 and int(match[2]) >= 12)):
                self.state['node_path'] = str(Path(existing).parent) + ':/usr/local/bin:/usr/bin:/bin'; return
        if self.args.no_install_deps: raise RuntimeError('Node 22.12+ is required for --with-worker')
        print('Installing an isolated Node.js LTS toolchain...')
        with urllib.request.urlopen('https://nodejs.org/dist/index.json', timeout=30) as response: releases = json.load(response)
        release = next(r for r in releases if r.get('lts') and int(r['version'].split('.')[0][1:]) >= 22)
        arch = 'x64' if architecture() == 'amd64' else 'arm64'; folder = 'node-' + release['version'] + '-linux-' + arch
        filename = folder + '.tar.xz'; url = 'https://nodejs.org/dist/' + release['version'] + '/'
        with urllib.request.urlopen(url + 'SHASUMS256.txt', timeout=30) as response: sums = response.read().decode()
        checksum = next(line.split()[0] for line in sums.splitlines() if line.split()[-1] == filename)
        directory = Path(self.state['prefix']) / 'toolchains/node' / release['version']
        with tempfile.TemporaryDirectory(prefix='unfold-node-') as temporary:
            archive = Path(temporary) / filename; download(url + filename, archive, checksum)
            extract_archive(archive, Path(temporary) / 'extract', allow_links=True); directory.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(Path(temporary) / 'extract' / folder), directory)
        self.state['node_path'] = str(directory / 'bin') + ':/usr/local/bin:/usr/bin:/bin'

    def stage(self, initial=False):
        releases = Path(self.state['prefix']) / 'releases'; releases.mkdir(parents=True, exist_ok=True)
        name = time.strftime('%Y%m%d-%H%M%S') + '-' + secrets.token_hex(4)
        stage = releases / name; stage.mkdir(); self.temporary.append(stage)
        if self.args.bundle:
            extract_archive(Path(self.args.bundle).resolve(), stage)
        elif initial or self.args.source:
            source = Path(self.args.source).resolve() if self.args.source else SOURCE
            if not (source / 'go.mod').is_file(): raise RuntimeError('Expected an Unfold source checkout or extracted server bundle')
            for item in source.iterdir():
                if item.name in SOURCE_IGNORES or item.name.startswith('dist'): continue
                target = stage / item.name
                if item.is_dir(): shutil.copytree(item, target, ignore=lambda directory, names: set(names) & SOURCE_IGNORES)
                elif item.is_file(): shutil.copy2(item, target)
        else:
            run('git', 'clone', '--depth', '1', '--branch', self.args.ref or self.state['ref'], self.state['repo'], stage)
        if not (stage / 'admin/index.html').is_file() or not (stage / 'go.mod').is_file(): raise RuntimeError('Bundle/source is missing required application files')
        binary = stage / 'bin/unfold'; binary.parent.mkdir(exist_ok=True)
        if self.args.binary: shutil.copy2(Path(self.args.binary).resolve(), binary)
        elif not binary.exists() or self.args.build:
            go = self.ensure_go(); print('Building Go service (one compiler process)...')
            env = {**os.environ, 'CGO_ENABLED': '0', 'GOMAXPROCS': '1', 'GOGC': '50', 'GOCACHE': str(Path(self.state['prefix']) / 'build-cache/go')}
            run(go, 'build', '-p', '1', '-trimpath', '-ldflags=-s -w', '-o', binary, './cmd/unfold', cwd=stage, env=env)
        validate_binary(binary, architecture()); binary.chmod(0o755)
        for script in ['setup.sh', 'update.sh', 'uninstall.sh']:
            if (stage / script).exists(): (stage / script).chmod(0o755)
        manifest = stage / 'server-bundle.json'
        if manifest.exists():
            expected = json.loads(manifest.read_text()).get('binary_sha256')
            if expected and hashlib.sha256(binary.read_bytes()).hexdigest() != expected: raise ValueError('Bundle binary checksum mismatch')
        for directory, _, names in os.walk(stage):
            Path(directory).chmod(0o755)
            for filename in names:
                path = Path(directory) / filename
                if not path.is_symlink(): path.chmod(0o755 if path.stat().st_mode & 0o111 else 0o644)
        return stage

    def marker(self):
        prefix = Path(self.state['prefix']); marker = prefix / '.unfold-managed'
        if marker.exists() and marker.read_text().strip() != self.state['id']: raise ValueError('Installation ownership marker mismatch')
        if not marker.exists(): atomic(marker, self.state['id'] + '\n')

    def switch(self, release):
        prefix = Path(self.state['prefix']); release = Path(release).resolve()
        if not nested(release, prefix / 'releases') or release == prefix / 'releases': raise ValueError('Invalid application release path')
        temporary = prefix / ('.current-' + secrets.token_hex(4))
        temporary.symlink_to(release, target_is_directory=True)
        os.replace(temporary, prefix / 'current')

    def write_units(self):
        atomic('/etc/systemd/system/unfold.service', unit_file(self.state), 0o644)
        if self.state['with_worker']: atomic('/etc/systemd/system/unfold-worker.service', unit_file(self.state, True), 0o644)
        elif Path('/etc/systemd/system/unfold-worker.service').exists():
            subprocess.run(['systemctl', 'disable', '--now', 'unfold-worker'], check=False)
            Path('/etc/systemd/system/unfold-worker.service').unlink()
        run('systemctl', 'daemon-reload')

    def seed_bootstrap(self, release, account):
        data = Path(self.state['data']); bootstrap = release / 'bootstrap'
        if not (bootstrap / 'index.html').exists() or (data / 'current.json').exists() or (data / 'content/index.json').exists(): return
        release_id = secrets.token_hex(16)
        installed = data / 'releases' / release_id
        installed.parent.mkdir(exist_ok=True); shutil.copytree(bootstrap, installed)
        manifest = release / 'server-bundle.json'
        old_origin = json.loads(manifest.read_text()).get('bootstrap_site_url', 'https://unfold.here') if manifest.exists() else 'https://unfold.here'
        for file in installed.rglob('*'):
            if file.is_file() and file.suffix in {'.html', '.xml', '.json', '.txt'}:
                text = file.read_text(encoding='utf-8').replace(old_origin, self.state['origin'])
                file.write_text(text, encoding='utf-8')
        for directory, _, names in os.walk(data / 'releases'):
            os.chown(directory, account.pw_uid, account.pw_gid); Path(directory).chmod(0o700)
            for name in names:
                file = Path(directory) / name; os.chown(file, account.pw_uid, account.pw_gid); file.chmod(0o600)
        atomic(data / 'current.json', json.dumps({'release': release_id}) + '\n')
        os.chown(data / 'current.json', account.pw_uid, account.pw_gid)

    def health(self, worker=False):
        if worker: print('Waiting for the build worker to connect...')
        url = 'http://' + local_address(self.state['listen']) + '/api/jobs'
        token = env_value(self.config / 'unfold.env', 'ADMIN_TOKEN')
        for _ in range(30):
            try:
                request = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + token})
                with urllib.request.urlopen(request, timeout=2) as response:
                    if response.status == 200:
                        if not worker: return
                        if json.load(response).get('worker', {}).get('online'):
                            print('Build worker connected.'); return
            except (OSError, urllib.error.URLError): pass
            time.sleep(.5)
        if worker: raise RuntimeError('Build worker did not connect; inspect journalctl -u unfold-worker -n 100 --no-pager')
        raise RuntimeError('Service health check failed; inspect journalctl -u unfold')

    def rebuild(self):
        request = urllib.request.Request('http://' + local_address(self.state['listen']) + '/api/site/rebuild', data=b'{}', headers={'Authorization': 'Bearer ' + env_value(self.config / 'unfold.env', 'ADMIN_TOKEN'), 'Content-Type': 'application/json'})
        with urllib.request.urlopen(request, timeout=20) as response: job = json.load(response)
        print('Frontend rebuild queued:', job['id'])
        if not self.state['with_worker']: print('Start/update the build worker on your build computer to complete this rebuild.')

    def backup(self):
        if self.args.no_backup: return None
        destination = Path(self.state['backups']); destination.mkdir(parents=True, exist_ok=True)
        data = Path(self.state['data'])
        sources = [item for item in data.iterdir() if item.name not in {'jobs', 'releases', 'worker-cache'}]
        required = sum(f.stat().st_size for item in sources for f in ([item] if item.is_file() else item.rglob('*')) if f.is_file())
        if shutil.disk_usage(destination).free < required + 64 * 1024**2: raise RuntimeError('Insufficient backup space. Move backups, free space, or explicitly use --no-backup.')
        target = destination / ('unfold-' + time.strftime('%Y%m%d-%H%M%S') + '-' + secrets.token_hex(3) + '.tar.gz')
        temporary = target.with_suffix('.partial')
        try:
            with tarfile.open(temporary, 'w:gz') as tar:
                for item in sources: tar.add(item, arcname='data/' + item.name, recursive=True)
                tar.add(self.config, arcname='config', recursive=True)
            temporary.chmod(0o600); os.replace(temporary, target)
        finally: temporary.unlink(missing_ok=True)
        print('Private backup:', target); return target

    def proxy(self):
        if not self.state['proxy']: return
        main = Path('/etc/caddy/Caddyfile'); fragment = Path('/etc/caddy/unfold.caddy')
        original = main.read_text() if main.exists() else ''
        previous = fragment.read_text() if fragment.exists() else None
        block = '# BEGIN UNFOLD\nimport /etc/caddy/unfold.caddy\n# END UNFOLD'
        if '# BEGIN UNFOLD' not in original: atomic(main, original.rstrip() + '\n\n' + block + '\n', 0o644)
        atomic(fragment, self.state['origin'].split('://', 1)[1] + ' {\n    encode zstd gzip\n    reverse_proxy ' + self.state['listen'] + '\n}\n', 0o644)
        try:
            run('caddy', 'validate', '--config', main, '--adapter', 'caddyfile')
            run('systemctl', 'enable', '--now', 'caddy'); run('systemctl', 'reload', 'caddy')
        except Exception:
            atomic(main, original, 0o644)
            if previous is None: fragment.unlink(missing_ok=True)
            else: atomic(fragment, previous, 0o644)
            raise

    def remove_proxy(self):
        main = Path('/etc/caddy/Caddyfile'); fragment = Path('/etc/caddy/unfold.caddy')
        if main.exists():
            text = re.sub(r'\n?# BEGIN UNFOLD\n.*?# END UNFOLD\n?', '\n', main.read_text(), flags=re.S)
            atomic(main, text, 0o644)
        fragment.unlink(missing_ok=True)
        if shutil.which('caddy'): run('systemctl', 'reload', 'caddy')

    def update_environment(self):
        path = self.config / 'unfold.env'
        values = {'LISTEN': self.state['listen'], 'PUBLIC_ORIGIN': self.state['origin'], 'SITE_URL': self.state['origin'], 'COOKIE_SECURE': str(self.state['origin'].startswith('https://')).lower()}
        lines = path.read_text().splitlines(); output = []
        for line in lines:
            key = line.partition('=')[0]
            if key in values: output.append(key + '=' + values.pop(key))
            else: output.append(line)
        output.extend(key + '=' + value for key, value in values.items())
        atomic(path, '\n'.join(output) + '\n')

    def setup(self):
        if self.state and self.state.get('installed'):
            print('Already installed. Use update.sh to update or --rollback to restore the previous code release.'); self.print_commands(); return
        prefix, data, config, backups = check_paths(self.args.prefix, self.args.data_dir, self.args.config_dir, self.args.backup_dir)
        if prefix.exists() and any(prefix.iterdir()) and not self.state: raise RuntimeError('Refusing to adopt a nonempty application directory without an installation record')
        origin = valid_origin(self.args.origin)
        if not re.fullmatch(r'(?:127\.0\.0\.1|0\.0\.0\.0|\[::\]|\[::1\]):[0-9]{2,5}', self.args.listen): raise ValueError('--listen must use 127.0.0.1, 0.0.0.0, [::1] or [::] and a port')
        if self.args.mode != 'direct' and not self.args.listen.startswith(('127.0.0.1:', '[::1]:')): raise ValueError('Proxy mode listens on loopback; choose --mode direct to expose a public port')
        if not 1024 <= int(self.args.listen.rsplit(':', 1)[1]) <= 65535: raise ValueError('Use an unprivileged listen port between 1024 and 65535')
        if not re.fullmatch(r'[a-z_][a-z0-9_-]{0,30}', self.args.user): raise ValueError('Invalid service user name')
        self.state = self.state or {'id': secrets.token_hex(16)}
        self.state.update(prefix=str(prefix), data=str(data), config=str(config), backups=str(backups), user=self.args.user, repo=self.args.repo, ref=self.args.ref or 'main', origin=origin, listen=self.args.listen, access_mode=self.args.mode, proxy=self.args.mode == 'caddy', with_worker=not self.args.without_worker, python_path=sys.executable)
        if self.state['proxy'] and not origin.startswith('https://'): raise ValueError('Automatic HTTPS requires an https origin; use --no-proxy for a local HTTP origin')
        self.ensure_packages(self.state['proxy'])
        prefix.mkdir(parents=True, exist_ok=True); prefix.chmod(0o755); self.marker()
        release = self.stage(initial=True)
        try:
            pwd.getpwnam(self.state['user'])
        except KeyError:
            run('useradd', '--system', '--user-group', '--home-dir', data, '--shell', '/usr/sbin/nologin', self.state['user']); self.state['created_user'] = True
        data.mkdir(parents=True, exist_ok=True); account = pwd.getpwnam(self.state['user'])
        self.state['group'] = str(account.pw_gid)
        os.chown(data, account.pw_uid, account.pw_gid); data.chmod(0o700)
        self.seed_bootstrap(release, account)
        env = config / 'unfold.env'
        if not env.exists():
            atomic(env, f'LISTEN={self.state["listen"]}\nDATA_DIR={data}\nPUBLIC_ORIGIN={origin}\nSITE_URL={origin}\nADMIN_TOKEN={secrets.token_hex(32)}\nBUILD_TOKEN={secrets.token_hex(32)}\nCOOKIE_SECURE={str(origin.startswith("https://")).lower()}\n')
        elif env_value(env, 'DATA_DIR') != str(data) or env_value(env, 'PUBLIC_ORIGIN') != origin:
            raise RuntimeError('Retained configuration has different paths/origin. Reuse its original --origin and --data-dir or edit the configuration explicitly.')
        if self.state['with_worker']: self.ensure_node()
        self.switch(release); self.write_units(); self.save_state()
        try:
            run('systemctl', 'enable', '--now', 'unfold'); self.health(); self.proxy()
            if self.state['with_worker']:
                run('systemctl', 'enable', '--now', 'unfold-worker'); self.health(worker=True)
        except Exception:
            subprocess.run(['systemctl', 'disable', '--now', 'unfold-worker', 'unfold'], check=False)
            raise
        self.state['installed'] = True; self.save_state(); self.temporary.remove(release)
        self.rebuild(); self.print_commands()

    def update(self):
        prefix, data, _, _ = self.require_state()
        if not self.state.get('installed'): raise RuntimeError('Application is uninstalled; use setup.sh to reinstall')
        if (prefix / '.unfold-managed').read_text().strip() != self.state['id']: raise ValueError('Installation ownership marker mismatch')
        old = (prefix / 'current').resolve()
        original_state = json.loads(json.dumps(self.state))
        original_env = (self.config / 'unfold.env').read_text()
        restore_env = None
        if not self.args.rollback and not env_value(self.config / 'unfold.env', 'BUILD_TOKEN'):
            atomic(self.config / 'unfold.env', original_env.rstrip('\n') + '\nBUILD_TOKEN=' + secrets.token_hex(32) + '\n')
        if self.args.rollback:
            release = (prefix / 'previous').resolve()
            if not (prefix / 'previous').is_symlink() or not (release / 'bin/unfold').is_file(): raise RuntimeError('No previous code release is available')
            if (self.config / 'previous.json').exists():
                self.state = json.loads((self.config / 'previous.json').read_text())
                self.require_state()
                if any(self.state[k] != original_state[k] for k in ['prefix', 'data', 'config', 'backups']): raise ValueError('Rollback cannot change installation directories')
                restore_env = (self.config / 'previous.env').read_text()
        else:
            if self.args.mode or self.args.origin or self.args.domain or self.args.configure_only:
                options = argparse.Namespace(**vars(self.args)); options.command = 'setup'
                options.mode = self.args.mode or self.state.get('access_mode', 'proxy')
                options.origin = self.args.origin or (None if self.args.domain else self.state['origin'])
                options.listen = self.args.listen or (self.state['listen'] if options.mode == self.state.get('access_mode', 'proxy') else None)
                configure_access(options, interactive=sys.stdin.isatty())
                if options.mode != 'direct' and not options.listen.startswith(('127.0.0.1:', '[::1]:')): raise ValueError('Proxy mode must listen on loopback')
                if not re.fullmatch(r'(?:127\.0\.0\.1|0\.0\.0\.0|\[::\]|\[::1\]):[0-9]{2,5}', options.listen) or not 1024 <= int(options.listen.rsplit(':', 1)[1]) <= 65535: raise ValueError('Invalid listen address/port')
                self.state.update(origin=options.origin, listen=options.listen, access_mode=options.mode, proxy=options.mode == 'caddy')
            if self.args.with_worker: self.state['with_worker'] = True
            if self.args.without_worker: self.state['with_worker'] = False
            self.state['python_path'] = sys.executable
            self.ensure_packages(self.state.get('proxy', False))
            if self.state.get('with_worker'): self.ensure_node()
            release = old if self.args.configure_only else self.stage()
        if original_state.get('with_worker'): run('systemctl', 'stop', 'unfold-worker')
        run('systemctl', 'stop', 'unfold')
        try:
            self.backup()
            if restore_env is not None: atomic(self.config / 'unfold.env', restore_env)
            else: self.update_environment()
            self.switch(release); self.write_units()
            run('systemctl', 'start', 'unfold'); self.health()
            if self.state.get('proxy'): self.proxy()
            elif original_state.get('proxy'): self.remove_proxy()
            if self.state.get('with_worker'):
                run('systemctl', 'enable', '--now', 'unfold-worker'); self.health(worker=True)
        except Exception:
            attempted_proxy = self.state.get('proxy', False)
            self.state = original_state; atomic(self.config / 'unfold.env', original_env)
            self.switch(old); self.write_units(); subprocess.run(['systemctl', 'restart', 'unfold'], check=False)
            if self.state.get('with_worker'): subprocess.run(['systemctl', 'enable', '--now', 'unfold-worker'], check=False)
            try:
                if self.state.get('proxy'): self.proxy()
                elif attempted_proxy: self.remove_proxy()
            except Exception: print('Check the reverse proxy configuration after rollback.', file=sys.stderr)
            print('Update failed; the previous application release was restored.', file=sys.stderr); raise
        previous = prefix / 'previous'; previous.unlink(missing_ok=True); previous.symlink_to(old, target_is_directory=True)
        atomic(self.config / 'previous.json', json.dumps(original_state, indent=2) + '\n')
        atomic(self.config / 'previous.env', original_env)
        if release in self.temporary: self.temporary.remove(release)
        if self.args.ref: self.state['ref'] = self.args.ref
        self.save_state()
        if not self.args.configure_only or original_state['origin'] != self.state['origin']: self.rebuild()
        self.print_commands()

    def uninstall(self):
        prefix, data, config, _ = self.require_state()
        if self.args.purge and not self.args.yes: raise RuntimeError('--purge deletes content and credentials; pass --yes to confirm, or omit --purge to retain data')
        if prefix.exists() and (not (prefix / '.unfold-managed').is_file() or (prefix / '.unfold-managed').read_text().strip() != self.state['id']): raise ValueError('Refusing to remove an unmarked application directory')
        for unit in ['unfold-worker', 'unfold']: subprocess.run(['systemctl', 'disable', '--now', unit], check=False)
        try: self.backup()
        except Exception:
            subprocess.run(['systemctl', 'enable', '--now', 'unfold'], check=False)
            if self.state.get('with_worker'): subprocess.run(['systemctl', 'enable', '--now', 'unfold-worker'], check=False)
            raise
        for unit in ['unfold.service', 'unfold-worker.service']: Path('/etc/systemd/system', unit).unlink(missing_ok=True)
        run('systemctl', 'daemon-reload')
        if self.state.get('proxy'): self.remove_proxy()
        if prefix.exists(): shutil.rmtree(prefix)
        if self.args.purge:
            if data.exists(): shutil.rmtree(data)
            shutil.rmtree(config)
            if self.state.get('created_user'): subprocess.run(['userdel', self.state['user']], check=False)
            print('Application, content and credentials removed. Private backups are retained at ' + self.state['backups'])
        else:
            self.state['installed'] = False; self.save_state()
            print('Application removed. Data, credentials and backups retained at:\n' + str(data) + '\n' + str(config) + '\n' + self.state['backups'])
        print('Shared system packages were left installed.')

    def print_commands(self):
        current = str(Path(self.state['prefix']) / 'current'); flag = ' --config-dir ' + self.state['config']
        print('\nWebsite: ' + self.state['origin'] + '\nAdmin: ' + self.state['origin'] + '/admin/')
        print('Access key: sudo grep ^ADMIN_TOKEN= ' + str(self.config / 'unfold.env'))
        print('Start:   sudo systemctl start unfold\nStop:    sudo systemctl stop unfold\nRestart: sudo systemctl restart unfold\nStatus:  sudo systemctl status unfold --no-pager\nLogs:    sudo journalctl -u unfold -f')
        print('Update:  sudo bash ' + current + '/update.sh' + flag + '\nRollback: sudo bash ' + current + '/update.sh --rollback' + flag + '\nUninstall (retain data): sudo bash ' + current + '/uninstall.sh' + flag)
        if self.state.get('with_worker'): print('Build worker: managed by systemd; starts at boot and follows the main service.\nBuild worker: sudo systemctl {start|stop|restart|status} unfold-worker\nWorker logs: sudo journalctl -u unfold-worker -f')
        else: print('External builder selected. Enable on-server builds: sudo bash ' + current + '/update.sh --configure-only --with-worker' + flag)
        if self.state.get('proxy'): print('Caddy is managed. Point the domain DNS at this server and allow inbound TCP 80/443.')
        elif self.state.get('access_mode') == 'direct': print('Direct IP:port access is enabled. Allow the chosen port in your server/cloud firewall as needed.')
        else: print('No reverse proxy was installed. Forward your own proxy to http://' + local_address(self.state['listen']))
        print('No firewall or DNS settings were changed.')

    def cleanup(self):
        for path in self.temporary:
            prefix = Path(self.state['prefix']) / 'releases'
            if nested(path.resolve(), prefix) and path != prefix and path.exists(): shutil.rmtree(path)

def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('command', choices=['setup', 'update', 'uninstall'])
    p.add_argument('--config-dir', default='/etc/unfold')
    p.add_argument('--prefix', default='/opt/unfold'); p.add_argument('--data-dir', default='/var/lib/unfold')
    p.add_argument('--backup-dir', default='/var/backups/unfold'); p.add_argument('--user', default='unfold')
    p.add_argument('--mode', choices=['proxy', 'direct', 'caddy'], help='Choose your own proxy, public IP:port, or explicitly opt into managed Caddy')
    p.add_argument('--domain'); p.add_argument('--origin'); p.add_argument('--listen')
    p.add_argument('--repo', default=REPOSITORY); p.add_argument('--ref')
    p.add_argument('--source', help='Use a local source checkout instead of cloning the configured repository')
    p.add_argument('--bundle', help='Install/update from a locally supplied server tar.gz bundle')
    p.add_argument('--binary', help='Use a prebuilt Linux service binary')
    p.add_argument('--build', action='store_true', help='Rebuild even if the source contains a binary')
    p.add_argument('--with-worker', action='store_true', help='Enable on-server builds on an existing installation (default for new installations)')
    p.add_argument('--without-worker', action='store_true', help='Use an external build computer instead of installing the local build worker')
    p.add_argument('--configure-only', action='store_true', help='Change access mode/worker settings without downloading or updating application code')
    p.add_argument('--no-proxy', action='store_true', help='Skip the optional Caddy question during interactive setup')
    p.add_argument('--no-install-deps', action='store_true'); p.add_argument('--no-backup', action='store_true')
    p.add_argument('--rollback', action='store_true'); p.add_argument('--purge', action='store_true'); p.add_argument('--yes', action='store_true')
    p.add_argument('--dry-run', action='store_true', help='Print the plan without writing files, installing packages or contacting the network')
    return p

def main(argv=None):
    args = parser().parse_args(argv)
    if args.with_worker and args.without_worker: raise ValueError('Choose either --with-worker or --without-worker')
    if args.dry_run:
        configure_access(args)
        worker = not args.without_worker if args.command == 'setup' else True if args.with_worker else False if args.without_worker else 'preserve existing setting'
        print(json.dumps({'command': args.command, 'mode': args.mode, 'origin': args.origin, 'listen': args.listen, 'prefix': args.prefix, 'data': args.data_dir, 'config': args.config_dir, 'backups': args.backup_dir, 'caddy': args.mode == 'caddy', 'with_worker': worker, 'purge': args.purge, 'rollback': args.rollback, 'changes_made': False}, indent=2)); return
    if platform.system() != 'Linux' or not hasattr(os, 'geteuid') or os.geteuid() != 0: raise RuntimeError('Run on a Linux server as root (sudo); use --dry-run to inspect the plan elsewhere')
    if not shutil.which('systemctl') or not Path('/run/systemd/system').is_dir(): raise RuntimeError('A running systemd installation is required')
    configure_access(args, interactive=sys.stdin.isatty())
    manager = Manager(args)
    try: getattr(manager, args.command)()
    finally: manager.cleanup()

if __name__ == '__main__':
    try: main()
    except (Exception, KeyboardInterrupt) as error: print('Unfold: ' + str(error), file=sys.stderr); sys.exit(1)
