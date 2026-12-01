"""Package tracked source plus the optional static sample; exclude private runtime data."""
import hashlib
import pathlib
import subprocess
import zipfile

def main():
    root=pathlib.Path(__file__).resolve().parents[1]
    names=subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z'],cwd=root).decode().split('\0')
    files={root/name for name in names if name and (root/name).is_file()}
    files.update(p for p in (root/'preview').rglob('*') if p.is_file())
    forbidden={'.git','node_modules','data','__pycache__','.astro','.env'}
    for p in files:
        if forbidden.intersection(p.relative_to(root).parts):
            raise RuntimeError(f'Private/build input selected: {p.relative_to(root)}')
    output=root/'artifacts'/'unfold-blog-v1.zip'
    output.parent.mkdir(exist_ok=True)
    manifest=[]
    with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as archive:
        for p in sorted(files):
            name='unfold/'+p.relative_to(root).as_posix()
            data=p.read_bytes()
            archive.writestr(name,data)
            manifest.append(hashlib.sha256(data).hexdigest()+'  '+name)
        archive.writestr('SHA256SUMS.txt','\n'.join(manifest)+'\n')
    with zipfile.ZipFile(output) as archive:
        assert archive.testzip() is None
        assert 'unfold/README.md' in archive.namelist()
        assert 'unfold/preview/index.html' in archive.namelist()
        assert not any('book-reader' in n and '/preview/' in n for n in archive.namelist())
    print(f'{output}\n{output.stat().st_size} bytes\nSHA256 {hashlib.sha256(output.read_bytes()).hexdigest()}')

if __name__=='__main__':main()
