"""Verify the exact public static build without network access."""
import hashlib
import json
import re
import sys
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit, urljoin, unquote

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
BASE = "https://example.github.io/cropmix-simulator/"
def asset(path, base=BASE):
    u = urlsplit(urljoin(base, path))
    assert u.netloc == "example.github.io" and u.path.startswith("/cropmix-simulator/"), path
    f = DIST / unquote(u.path.removeprefix("/cropmix-simulator/"))
    assert f.is_file() and f.resolve().is_relative_to(DIST.resolve()), str(f)
    return f

class Assets(HTMLParser):
    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        for k in ("src", "href"):
            v = d.get(k, "")
            if v and not v.startswith(("#", "http://", "https://", "mailto:", "data:")):
                asset(v)

html = (DIST/"index.html").read_text(encoding="utf-8")
Assets().feed(html)
for f in DIST.glob("*.release-*"):
    assert re.search(r"\.release-([a-f0-9]{16})\.",f.name)[1] == hashlib.sha256(f.read_bytes()).hexdigest()[:16], f
app_f = asset(re.search(r'src="(app\.release-[a-f0-9]{16}\.js)"',html)[1])
app = app_f.read_text(encoding="utf-8")
worker_f = asset(re.search(r"new Worker\('([^']+)'\)",app)[1])
worker = worker_f.read_text(encoding="utf-8")
for filename in re.findall(r"read\('([^']+)'\)",app):
    asset(filename)
for filename in re.findall(r"resource\('([^']+)'\)",worker):
    asset(filename)
for filename in re.findall(r"importScripts\(([^\n]+)\)",worker):
    for path in re.findall(r"'([^']+)'",filename):
        asset(path)
for f in DIST.glob("model_config*.json"):
    config = json.loads(f.read_text(encoding="utf-8"))
    assert set(config) == {"kernels", "maps", "version", "params"}
    assert config["version"] == "0.2.0"
    assert len(config["kernels"]) == 8
for token in ("Reference results", "preflight", "archiveNote", "refOpen", "Simulations execute locally in your browser"):
    assert token.lower() not in html.lower(), token
for token in ("archive()", "config.archive", "archived_200_run", "refOpen"):
    assert token not in app, token
assert not list(DIST.glob("*preflight*"))
assert not list(ROOT.glob("engine/summary.csv"))
assert not list(ROOT.glob("engine/movement.csv"))
wheel = DIST/"python/cropmix-0.2.0-py3-none-any.whl"
assert hashlib.sha256(wheel.read_bytes()).hexdigest() == "193bcaa757136d7ae8dba6991317b66ed803a83ae0e3ed84ad7008214c81b9ab"
geo = json.loads((DIST/"geometry.json").read_text())
for n in (10,20,30,50,100):
    maps = geo["maps"][str(n)]
    assert len(maps) == 6 and len({tuple(m) for m in maps.values()}) == 6
    for m in maps.values():
        assert len(m) == n*n and set(m) == {0,1} and sum(m) == n*n//2
    for a,d in geo["diagnostics"][str(n)].items():
        assert 0 < d["meanStep"] and 0 <= d["maxRowError"] < 1e-8
        if n != 10:
            asset(f"kernels/{n}-{a}.json")
for f in DIST.glob("**/*"):
    if f.is_file():
        assert f.stat().st_size < 100 * 1024**2, f
assert sum(f.stat().st_size for f in DIST.rglob("*") if f.is_file()) < 1024**3
assert (DIST/".nojekyll").is_file()
print("Verified static subpath URLs, all runtime asset hashes, pinned Cropmix wheel, 30 balanced canonical layouts, kernel files, and exclusion of archived research data.")
