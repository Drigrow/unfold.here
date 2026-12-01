"""Start the local admin server and build worker together. Stop with Ctrl+C."""
import argparse
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
import urllib.request

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port',type=int,default=8080)
    args=parser.parse_args()
    root=Path(__file__).resolve().parents[1]
    runtime=root/'.runtime';runtime.mkdir(exist_ok=True)
    with socket.socket() as sock:
        if sock.connect_ex(('127.0.0.1',args.port))==0:
            parser.error(f'Port {args.port} is already in use. Stop the previous server window, or use --port 8081.')
    keyfile=runtime/'admin-token'
    if not keyfile.exists():keyfile.write_text(secrets.token_hex(32),encoding='utf-8')
    token=keyfile.read_text(encoding='utf-8').strip()
    origin=f'http://127.0.0.1:{args.port}'
    env={**os.environ,'ADMIN_TOKEN':token,'PUBLIC_ORIGIN':origin,'LISTEN':f'127.0.0.1:{args.port}',
         'DATA_DIR':str(root/'data'),'COOKIE_SECURE':'false','SITE_URL':origin}
    binary=root/'bin'/('unfold-local.exe' if os.name=='nt' else 'unfold-local')
    binary.parent.mkdir(exist_ok=True)
    subprocess.run(['go','build','-o',str(binary),'./cmd/unfold'],cwd=root,check=True)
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
                    with urllib.request.urlopen(origin+'/admin/',timeout=1) as response:
                        ready=response.status==200
                    if ready:break
                except Exception:time.sleep(.1)
            if not ready:raise RuntimeError('Server could not start. Check .runtime/server.log')
            worker=subprocess.Popen([sys.executable,'-u',str(root/'scripts/build_worker.py'),'--server',origin],cwd=root,env=env,stdout=workerlog,stderr=workerlog,creationflags=flags)
            children.append(worker)
            print(f'Admin: {origin}/admin/\nAccess key: {token}\nLogs: {runtime}\nKeep this window open. Press Ctrl+C to stop.',flush=True)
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
