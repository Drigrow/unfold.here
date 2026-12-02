"""Install frontend dependencies once per manifest, toolchain and platform."""
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile

from file_lock import acquire_lock

INPUTS = ('package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc')


def dependency_key(site, node_version, npm_version):
    digest = hashlib.sha256()
    identity = ['unfold-dependencies-v1', node_version, npm_version, platform.system(),
                platform.machine(), platform.libc_ver()]
    digest.update(json.dumps(identity).encode())
    for name in INPUTS:
        file = site / name
        digest.update(name.encode() + b'\0')
        if file.is_file(): digest.update(file.read_bytes())
        digest.update(b'\0')
    return digest.hexdigest()


def prepare_dependencies(site, run_build):
    """Return a reusable dependency directory; each job still gets fresh inputs."""
    npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
    if not npm: raise RuntimeError('npm not installed')
    node_version = subprocess.check_output(['node', '--version'], text=True).strip()
    npm_version = subprocess.check_output([npm, '--version'], text=True).strip()
    key = dependency_key(site, node_version, npm_version)
    base = os.environ.get('UNFOLD_BUILD_CACHE')
    if not base:
        base = Path(os.environ.get('XDG_CACHE_HOME', Path.home() / '.cache')) / 'unfold'
    directory = Path(base).resolve() / 'dependencies'
    directory.mkdir(parents=True, exist_ok=True)
    cached = directory / key
    with acquire_lock(directory / (key + '.lock'), 'Timed out waiting for the dependency installer', timeout=600):
        marker = cached / '.ready'
        if marker.is_file() and marker.read_text() == key and (cached / 'node_modules/astro/package.json').is_file():
            print('Reusing installed frontend dependencies.', flush=True)
            return cached
        if cached.exists(): shutil.rmtree(cached)
        print('Installing frontend dependencies (first build or changed dependencies)...', flush=True)
        with tempfile.TemporaryDirectory(prefix='.install-', dir=directory) as temporary:
            staging = Path(temporary)
            for name in INPUTS:
                if (site / name).is_file(): shutil.copy2(site / name, staging / name)
            try:
                run_build([npm, 'ci', '--no-fund', '--no-audit'], staging, os.environ.copy())
            except RuntimeError as error:
                # Keep compatibility with old bundles whose manifests and lockfiles differ.
                # Network, permission and resource failures must not trigger a second install.
                if 'EUSAGE' not in str(error) or 'lock' not in str(error).lower(): raise
                print('Lockfile is out of sync; resolving dependencies once for this cache.', flush=True)
                run_build([npm, 'install', '--no-save', '--no-fund', '--no-audit'], staging, os.environ.copy())
            if not (staging / 'node_modules/astro/package.json').is_file():
                raise RuntimeError('Frontend dependency installation did not provide Astro')
            (staging / '.ready').write_text(key)
            os.replace(staging, cached)
    return cached
