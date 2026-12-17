"""Generate a content-addressed runtime so cached old JS/Python/WASM files cannot mix.

The original dist source files remain editable and usable in local tests.
The HTML entry point references hashed assets, the app references its matching
worker, and the worker references its matching simulation and data resources.
"""
import hashlib
from pathlib import Path
import re
dist=Path(__file__).resolve().parents[1]/'dist'
for old in dist.glob('*.release-*'):
    old.unlink()
def write_hashed(name, data=None):
    f=dist/name
    if data is None:data=f.read_bytes()
    if isinstance(data,str):data=data.encode('utf-8')
    digest=hashlib.sha256(data).hexdigest()[:16]
    out=f'{f.stem}.release-{digest}{f.suffix}'
    (dist/out).write_bytes(data)
    return out
# Immutable resources are content addressed. Keep the Pyodide distribution and
# the pinned wheel at their original version-specific paths.
resources={name:write_hashed(name) for name in ('engine.js','ssa.wasm','browser.py','general.py','model_defaults.py','model_config.json','geometry.json','initial.json','style.css')}
# Rewrite only URL arguments. Python virtual-filesystem names stay unchanged.
worker=(dist/'worker.js').read_text()
for name in ('engine.js','ssa.wasm','browser.py','general.py','model_defaults.py','model_config.json'):
    old = "'./engine.js'" if name=='engine.js' else f"resource('{name}')"
    new = f"'./{resources[name]}'" if name=='engine.js' else f"resource('{resources[name]}')"
    assert worker.count(old)==1,(name,old)
    worker=worker.replace(old,new)
worker_name=write_hashed('worker.js',worker)
app=(dist/'app.js').read_text()
assert app.count("new Worker('worker.js')")==1
app=app.replace("new Worker('worker.js')",f"new Worker('{worker_name}')")
for name in ('geometry.json','initial.json'):
    old=f"read('{name}')"
    assert app.count(old)==1
    app=app.replace(old,f"read('{resources[name]}')")
app_name=write_hashed('app.js',app)
index=(dist/'index.html').read_text()
index,n=re.subn(r'src="app(?:\.release-[a-f0-9]{16})?\.js"',f'src="{app_name}"',index)
assert n==1
index,n=re.subn(r'href="style(?:\.release-[a-f0-9]{16})?\.css"',f'href="{resources["style.css"]}"',index)
assert n==1
(dist/'index.html').write_text(index)
print('Hashed release:',app_name,worker_name)
