"""Run on a development machine/CI, never on the 256 MB serving host.
python scripts/build_runner.py --server https://example.com --job JOB_ID
Set ADMIN_TOKEN, SITE_URL in the environment. Requires Node 22+, npm and Python 3.11+.
"""
import argparse, io, json, os, pathlib, shutil, subprocess, tempfile, urllib.request, zipfile
from urllib.parse import urlsplit

def run_build(command, site, environment):
    result = subprocess.run(command, cwd=site, env=environment, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, encoding='utf-8', errors='replace', timeout=600)
    print(result.stdout, end='', flush=True)
    if result.returncode:
        out = result.stdout or ''
        summary = out if len(out) <= 3500 else out[:1500] + '\n...\n' + out[-2000:]
        raise RuntimeError('Build command failed:\n' + summary)

def request(server, path, method='GET', data=None, content_type='application/json', timeout=120):
    req=urllib.request.Request(server.rstrip('/')+path,data=data,method=method,headers={'Authorization':'Bearer '+os.environ['ADMIN_TOKEN'],'Content-Type':content_type})
    host = urlsplit(server).hostname
    # Local publishing must work even when the host has a system HTTP proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({})) if host in {'127.0.0.1', '::1', 'localhost'} else urllib.request.build_opener()
    with opener.open(req,timeout=timeout) as response:return response.read()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--server',required=True);parser.add_argument('--job',required=True)
    parser.add_argument('--use-local-deps', action='store_true', help='Use the development checkout’s installed Node dependencies');args=parser.parse_args()
    if len(args.job)!=32 or any(c not in '0123456789abcdef' for c in args.job):raise ValueError('Invalid job ID')
    project=pathlib.Path(__file__).resolve().parents[1]
    try:
        payload=request(args.server,f'/api/jobs/{args.job}/snapshot')
        parent = None
        if args.use_local_deps:
            if not (project/'site/node_modules/astro/package.json').is_file():
                raise RuntimeError('Local Astro dependencies are missing. Run npm ci in site/ before starting Unfold.')
            # Node resolves dependencies in ancestor directories. This keeps job inputs
            # separate while avoiding an npm download on every local publish.
            parent = project/'site/.astro/local-builds'
            parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='unfold-build-', dir=parent) as temporary:
            root=pathlib.Path(temporary);snapshot=root/'snapshot';snapshot.mkdir();output=root/'dist'
            with zipfile.ZipFile(io.BytesIO(payload)) as archive:
                total=0
                for info in archive.infolist():
                    target=(snapshot/info.filename).resolve()
                    if not target.is_relative_to(snapshot.resolve()):raise ValueError('Unsafe snapshot path')
                    total+=info.file_size
                    if total>200*1024*1024:raise ValueError('Snapshot too large')
                archive.extractall(snapshot)
            job=json.loads((snapshot/'job.json').read_text())
            if job['id']!=args.job:raise ValueError('Snapshot mismatch')
            (snapshot/'content').mkdir(exist_ok=True)
            base=f'/preview/{args.job}/' if job['kind']=='preview' else '/'
            # Media are build inputs, not globally copied into the serving host's public directory.
            # Use a clean per-job site copy so concurrent jobs cannot mix private assets.
            site=root/'site';shutil.copytree(project/'site',site,ignore=shutil.ignore_patterns('node_modules','dist','dist-preview','dist-preview-v2','.bundle-bootstrap','.astro','media'))
            if (snapshot/'media').exists():shutil.copytree(snapshot/'media',site/'public/media',dirs_exist_ok=True)
            environment={**os.environ,'CONTENT_SNAPSHOT':str(snapshot/'content'),'BUILD_OUTPUT':str(output),'BUILD_CACHE':str(root/'astro-cache'),'SITE_URL':os.environ.get('SITE_URL',args.server),'BASE_PATH':base,'PREVIEW_BUILD':str(job['kind']=='preview').lower()}
            if (snapshot/'site.json').is_file():
                environment['SITE_SETTINGS_PATH']=str(snapshot/'site.json')
            if not args.use_local_deps:
                npm=shutil.which('npm.cmd' if os.name=='nt' else 'npm')
                if not npm:raise RuntimeError('npm not installed')
                try:
                    run_build([npm,'ci','--no-fund','--no-audit'],site,environment)
                except RuntimeError:
                    run_build([npm,'install','--no-save','--no-fund','--no-audit'],site,environment)
            run_build(['node','scripts/build.mjs'],site,environment)
            (output/'release.json').write_text(json.dumps({'jobId':args.job}),encoding='utf-8')
            artifact=io.BytesIO()
            with zipfile.ZipFile(artifact,'w',zipfile.ZIP_DEFLATED) as archive:
                for file in output.rglob('*'):
                    if file.is_file():archive.write(file,file.relative_to(output).as_posix())
            print(request(args.server,f'/api/jobs/{args.job}/artifact','PUT',artifact.getvalue(),'application/zip').decode())
    except Exception as error:
        try:request(args.server,f'/api/jobs/{args.job}/failed','POST',json.dumps({'error':str(error)}).encode())
        except Exception:pass
        raise

if __name__=='__main__':main()
