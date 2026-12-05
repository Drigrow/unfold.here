"""Run one worker on a build-capable computer; serving host needs no Node runtime."""
import argparse
import hashlib
import json
import os
import pathlib
import shlex
import subprocess
import sys
import tempfile
import time
import urllib.error
from urllib.parse import urlsplit

from build_runner import request
from file_lock import acquire_lock


def load_environment(server, env_file=None):
    """Read managed credentials as data, preserving explicit environment values."""
    if env_file is None and (os.environ.get('BUILD_TOKEN') or os.environ.get('ADMIN_TOKEN')):
        return
    path = pathlib.Path(env_file or '/etc/unfold/unfold.env')
    if env_file is None and not path.exists():
        return
    values = {}
    for line in path.read_text(encoding='utf-8').splitlines():
        key, separator, value = line.strip().partition('=')
        if separator and key in {'ADMIN_TOKEN', 'BUILD_TOKEN', 'SITE_URL', 'PUBLIC_ORIGIN', 'LISTEN'}:
            parts = shlex.split(value, comments=True)
            if len(parts) > 1:
                raise ValueError(f'Invalid {key} in {path}')
            values[key] = parts[0] if parts else ''
    if env_file is None:
        # Never send automatically discovered credentials to an unrelated server.
        target = urlsplit(server)
        listen = values.get('LISTEN', '')
        local = target.scheme == 'http' and target.hostname in {'127.0.0.1', 'localhost', '::1'} and str(target.port or 80) == listen.rsplit(':', 1)[-1]
        if server.rstrip('/') != values.get('PUBLIC_ORIGIN', '').rstrip('/') and not local:
            return
    for key in ('BUILD_TOKEN', 'ADMIN_TOKEN', 'SITE_URL'):
        value = values.get(key) or (values.get('PUBLIC_ORIGIN') if key == 'SITE_URL' else '')
        if value and not os.environ.get(key):
            os.environ[key] = value


def lock_worker(server):
    name = hashlib.sha256(server.rstrip('/').encode()).hexdigest()[:20]
    return acquire_lock(pathlib.Path(tempfile.gettempdir()) / f'unfold-worker-{name}.lock',
                        'A worker for this server is already running on this computer')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', required=True)
    parser.add_argument('--env-file', help='Read credentials from a configuration file; matching local installations are detected automatically')
    parser.add_argument('--interval', type=float, default=5)
    parser.add_argument('--once', action='store_true', help='Process the current queue then exit')
    parser.add_argument('--use-local-deps', action='store_true', help='Use the development checkout’s installed Node dependencies')
    args = parser.parse_args()
    try:
        load_environment(args.server, args.env_file)
    except (OSError, ValueError) as error:
        parser.error(f'Cannot load worker configuration: {error}')
    if not (os.environ.get('BUILD_TOKEN') or os.environ.get('ADMIN_TOKEN')):
        parser.error('Set BUILD_TOKEN and SITE_URL (ADMIN_TOKEN is a legacy fallback), or use --env-file /etc/unfold/unfold.env. '
                     'For a managed server, run: sudo bash /opt/unfold/current/update.sh --configure-only --with-worker')
    lock = lock_worker(args.server)
    runner = pathlib.Path(__file__).with_name('build_runner.py')
    heartbeat_supported = True

    def heartbeat(job_id=''):
        nonlocal heartbeat_supported
        if not heartbeat_supported:
            return
        try:
            request(args.server, '/api/worker/heartbeat', 'POST', json.dumps({'jobId': job_id}).encode(), timeout=3)
        except urllib.error.HTTPError as error:
            if error.code == 404:
                heartbeat_supported = False
        except OSError:
            pass

    try:
        while True:
            heartbeat()
            try:
                state = json.loads(request(args.server, '/api/jobs'))
                jobs = [j for j in state['jobs'] if j['status'] == 'waiting_external'
                        and (j['kind'] == 'preview' or j['id'] == state['target'])]
                failed = False
                for job in reversed(jobs):
                    print(f"Building {job['kind']} {job['id']}", flush=True)
                    command = [sys.executable, str(runner), '--server', args.server, '--job', job['id']]
                    if args.use_local_deps:
                        command.append('--use-local-deps')
                    heartbeat(job['id'])
                    with subprocess.Popen(command) as process:
                        while True:
                            try:
                                result = process.wait(timeout=5)
                                break
                            except subprocess.TimeoutExpired:
                                heartbeat(job['id'])
                    heartbeat()
                    if result:
                        failed = True
                        print(f"Build failed: {job['id']}; see admin to retry", file=sys.stderr, flush=True)
                if args.once:
                    if failed:
                        raise SystemExit(1)
                    return
            except Exception as error:
                if args.once:
                    raise
                print(f'Worker: {error}', file=sys.stderr, flush=True)
            delay = max(1, args.interval)
            while delay > 5:
                time.sleep(5)
                delay -= 5
                heartbeat()
            time.sleep(delay)
    finally:
        lock.close()


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
