"""Run one worker on a build-capable computer; serving host needs no Node runtime."""
import argparse
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import urllib.error

from build_runner import request


def acquire_lock(path, message):
    """Keep an exclusive lock until the returned handle is closed."""
    handle = open(path, 'a+b')
    if not handle.seek(0, os.SEEK_END):
        handle.write(b'0')
        handle.flush()
    handle.seek(0)
    try:
        if os.name == 'nt':
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as error:
        handle.close()
        raise RuntimeError(message) from error
    return handle


def lock_worker(server):
    name = hashlib.sha256(server.rstrip('/').encode()).hexdigest()[:20]
    return acquire_lock(pathlib.Path(tempfile.gettempdir()) / f'unfold-worker-{name}.lock',
                        'A worker for this server is already running on this computer')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', required=True)
    parser.add_argument('--interval', type=float, default=5)
    parser.add_argument('--once', action='store_true', help='Process the current queue then exit')
    parser.add_argument('--use-local-deps', action='store_true', help='Use the development checkout’s installed Node dependencies')
    args = parser.parse_args()
    if not os.environ.get('ADMIN_TOKEN'):
        parser.error('ADMIN_TOKEN is required')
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
