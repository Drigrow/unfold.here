"""Start the local admin server and build worker together. Stop with Ctrl+C."""
import argparse
import hashlib
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser

from build_worker import acquire_lock

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=0, help='Listen port; default lets the operating system choose a free port')
    parser.add_argument('--data-dir', type=Path, help='Content directory (default: data/)')
    parser.add_argument('--open', action='store_true', help='Open the admin page in the default browser')
    args=parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error('--port must be between 0 and 65535')
    root=Path(__file__).resolve().parents[1]
    runtime=root/'.runtime';runtime.mkdir(exist_ok=True)
    for tool in ('git', 'go', 'node'):
        if not shutil.which(tool):parser.error(f'{tool} is required and was not found on PATH.')
    if not (root/'site/node_modules/astro/package.json').is_file():
        parser.error('Astro dependencies are missing. Run npm ci in site/ once, then restart.')
    data=(args.data_dir or root/'data').resolve()
    lock_id=hashlib.sha256(os.path.normcase(str(data)).encode()).hexdigest()[:20]
    try:
        lock=acquire_lock(runtime/f'local-{lock_id}.lock', f'Unfold is already running with {data}. Stop the old terminal before starting another instance.')
    except RuntimeError as error:
        parser.error(str(error))
    with lock:
        run_local(args, root, runtime, data, lock_id, parser)


def run_local(args, root, runtime, data, lock_id, parser):
    suffix='.exe' if os.name=='nt' else ''
    binary=root/'bin'/f'unfold-local-{lock_id}{suffix}'
    binary.parent.mkdir(exist_ok=True)
    subprocess.run(['go','build','-o',str(binary),'./cmd/unfold'],cwd=root,check=True)
    with socket.socket() as sock:
        try:sock.bind(('127.0.0.1', args.port))
        except OSError as error:parser.error(f'Cannot bind local port {args.port}: {error}. Omit --port to choose a free port.')
        port=sock.getsockname()[1]
    keyfile=runtime/'admin-token'
    if not keyfile.exists():keyfile.write_text(secrets.token_hex(32),encoding='utf-8')
    token=keyfile.read_text(encoding='utf-8').strip()
    origin=f'http://127.0.0.1:{port}'
    env={**os.environ,'ADMIN_TOKEN':token,'PUBLIC_ORIGIN':origin,'LISTEN':f'127.0.0.1:{port}',
         'DATA_DIR':str(data),'COOKIE_SECURE':'false','SITE_URL':origin}
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    children=[]
    try:
        with open(runtime/'server.log','a',encoding='utf-8') as serverlog,open(runtime/'worker.log','a',encoding='utf-8') as workerlog:
            flags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0
            server=subprocess.Popen([str(binary)],cwd=root,env=env,stdout=serverlog,stderr=serverlog,creationflags=flags)
            children.append(server)
            ready=False
            for _ in range(60):
                if server.poll() is not None:break
                try:
                    with opener.open(origin+'/admin/',timeout=.3) as response:
                        ready=response.status==200
                    if ready:break
                except Exception:time.sleep(.1)
            if not ready:raise RuntimeError('Server could not start. Check .runtime/server.log')
            worker=subprocess.Popen([sys.executable,'-u',str(root/'scripts/build_worker.py'),'--server',origin,'--use-local-deps'],cwd=root,env=env,stdout=workerlog,stderr=workerlog,creationflags=flags)
            children.append(worker)
            print(f'Admin: {origin}/admin/\nAccess key: {token}\nLogs: {runtime}\nKeep this window open. Press Ctrl+C to stop.',flush=True)
            if args.open:webbrowser.open(origin+'/admin/')
            while all(p.poll() is None for p in children):time.sleep(.5)
            raise RuntimeError('A local process stopped. Check .runtime/server.log and .runtime/worker.log')
    except KeyboardInterrupt:
        print('\nStopping Unfold…',flush=True)
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
                try:child.wait(timeout=10)
                except subprocess.TimeoutExpired:child.kill();child.wait()

if __name__=='__main__':main()
