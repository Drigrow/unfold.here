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

from build_runner import request


def lock_worker(server):
    """Prevent accidental duplicate workers for this origin on the same computer."""
    name = hashlib.sha256(server.rstrip('/').encode()).hexdigest()[:20]
    handle = open(pathlib.Path(tempfile.gettempdir()) / f'unfold-worker-{name}.lock', 'a+b')
    handle.seek(0)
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
    except OSError:
        handle.close()
        raise RuntimeError('A worker for this server is already running on this computer')
    return handle


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', required=True)
    parser.add_argument('--interval', type=float, default=5)
    parser.add_argument('--once', action='store_true', help='Process the current queue then exit')
    args = parser.parse_args()
    if not os.environ.get('ADMIN_TOKEN'):
        parser.error('ADMIN_TOKEN is required')
    lock = lock_worker(args.server)
    runner = pathlib.Path(__file__).with_name('build_runner.py')
    try:
        while True:
            try:
                state = json.loads(request(args.server, '/api/jobs'))
                jobs = [j for j in state['jobs'] if j['status'] == 'waiting_external'
                        and (j['kind'] == 'preview' or j['id'] == state['target'])]
                failed = False
                for job in reversed(jobs):
                    print(f"Building {job['kind']} {job['id']}", flush=True)
                    result = subprocess.run([sys.executable, str(runner), '--server', args.server, '--job', job['id']])
                    if result.returncode:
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
            time.sleep(max(1, args.interval))
    finally:
        lock.close()


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
