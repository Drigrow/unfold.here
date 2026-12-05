"""Build a self-contained Linux server bundle on a development computer."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
IGNORED = {'.git', '.runtime', 'data', 'node_modules', '.astro', 'preview', '__pycache__', 'dist', 'dist-preview', 'dist-preview-v2', '.env', '.env.local'}

def copy_source(destination):
    for name in ['admin', 'site', 'scripts', 'deploy', 'cmd']:
        shutil.copytree(ROOT / name, destination / name, ignore=lambda folder, names: set(names) & IGNORED)
    for name in ['setup.sh', 'update.sh', 'uninstall.sh', 'go.mod', 'LICENSE', 'README.md', 'README.zh-CN.md', 'USAGE.md', 'USAGE.zh-CN.md', 'RELEASE.md', 'TODO.md']:
        shutil.copy2(ROOT / name, destination / name)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--arch', choices=['amd64', 'arm64'], default='amd64')
    parser.add_argument('--output')
    parser.add_argument('--skip-frontend', action='store_true', help='Omit the initial empty bilingual site; first publication then requires a worker')
    args = parser.parse_args()
    output = Path(args.output).resolve() if args.output else ROOT / 'artifacts' / ('unfold-server-linux-' + args.arch + '.tar.gz')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='unfold-server-') as temporary:
        stage = Path(temporary) / 'package'; stage.mkdir(); copy_source(stage)
        (stage / 'bin').mkdir()
        binary = stage / 'bin/unfold'
        environment = {**os.environ, 'GOOS': 'linux', 'GOARCH': args.arch, 'CGO_ENABLED': '0'}
        subprocess.run(['go', 'build', '-trimpath', '-ldflags=-s -w', '-o', str(binary), './cmd/unfold'], cwd=ROOT, env=environment, check=True)
        if not args.skip_frontend:
            empty = ROOT / 'site/.astro/bundle-empty-content'; empty.mkdir(parents=True, exist_ok=True)
            # Keep Astro's temporary build output on the same filesystem as the source.
            build = ROOT / 'site/.bundle-bootstrap'
            env = {**os.environ, 'CONTENT_SNAPSHOT': str(empty), 'BUILD_OUTPUT': str(build), 'BASE_PATH': '/', 'SITE_URL': 'https://unfold.here', 'PREVIEW_BUILD': 'false'}
            try:
                subprocess.run(['node', 'scripts/build.mjs'], cwd=ROOT / 'site', env=env, check=True)
                shutil.copytree(build, stage / 'bootstrap')
            finally:
                if build.exists() and build.resolve() == (ROOT / 'site/.bundle-bootstrap').resolve(): shutil.rmtree(build)
        revision = subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
        if subprocess.run(['git','diff','--quiet','HEAD'],cwd=ROOT).returncode: revision += '-dirty'
        manifest = {'source_revision':revision, 'schema': 1, 'arch': args.arch, 'binary_sha256': hashlib.sha256(binary.read_bytes()).hexdigest(), 'bootstrap_site_url': 'https://unfold.here'}
        (stage / 'server-bundle.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
        with tarfile.open(output, 'w:gz') as archive:
            for file in sorted(stage.rglob('*')):
                if file.is_file():
                    info = archive.gettarinfo(str(file), arcname=file.relative_to(stage).as_posix())
                    info.uid = info.gid = 0; info.uname = info.gname = 'root'
                    info.mode = 0o755 if file == binary or file.suffix == '.sh' else 0o644
                    with file.open('rb') as source: archive.addfile(info, source)
    checksum = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_suffix(output.suffix + '.sha256').write_text(checksum + '  ' + output.name + '\n', encoding='utf-8')
    print(str(output) + '\nSHA256 ' + checksum)

if __name__ == '__main__': main()
