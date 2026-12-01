"""Disposable localhost check of Go -> queue -> Python worker -> Astro -> release."""
import io, json, os, pathlib, secrets, socket, subprocess, sys, tempfile, time, urllib.request, zipfile

def main():
    project=pathlib.Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory(prefix='unfold-smoke-') as temp:
        root=pathlib.Path(temp)
        binary=root/('unfold.exe' if os.name=='nt' else 'unfold')
        subprocess.run(['go','build','-o',str(binary),'./cmd/unfold'],cwd=project,check=True)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
        server=f'http://127.0.0.1:{port}'
        token=secrets.token_hex(24)
        environment={**os.environ,'ADMIN_TOKEN':token,'PUBLIC_ORIGIN':server,'COOKIE_SECURE':'false','DATA_DIR':str(root/'data'),'LISTEN':f'127.0.0.1:{port}'}
        def request(path,method='GET',value=None):
            data=json.dumps(value).encode() if value is not None else None
            req=urllib.request.Request(server+path,data=data,method=method,headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
            with urllib.request.urlopen(req,timeout=120) as r:return r.read()
        with open(root/'server.log','w') as logs:
            process=subprocess.Popen([str(binary)],cwd=project,env=environment,stdout=logs,stderr=logs)
            try:
                for _ in range(100):
                    try:request('/api/jobs');break
                    except Exception:
                        if process.poll() is not None:raise RuntimeError('Go service exited')
                        time.sleep(.1)
                doc=json.loads(request('/api/entries','POST',{'title':'Worker smoke test','slug':'worker-smoke','kind':'post','tags':['测试'],'body':'## Published\n\nworker-sentinel\n\n$E=mc^2$'}))
                job=json.loads(request(f"/api/entries/{doc['id']}/publish",'POST',{'expectedRevision':doc['revision']}))
                subprocess.run([sys.executable,str(project/'scripts/build_worker.py'),'--server',server,'--once'],env=environment,check=True,timeout=900)
                status=json.loads(request('/api/jobs'))
                assert status['deployed']==job['id'], status
                page=request('/posts/worker-smoke/').decode()
                assert 'worker-sentinel' in page and 'katex' in page
                assert 'worker-sentinel' in request('/search.json').decode()
                with zipfile.ZipFile(io.BytesIO(request('/api/backup'))) as backup:
                    assert 'content/index.json' in backup.namelist()
                    assert any('/.git/' in '/'+n for n in backup.namelist())
                print('PASS: HTTP create, queue polling, real Astro build, install, article, full-text index, Git backup')
            finally:
                process.terminate()
                process.wait(timeout=15)
                if process.returncode not in (0,1,-15):pass

if __name__=='__main__':main()
