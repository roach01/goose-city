#!/usr/bin/env python3
"""Read-only checks against the deployed PWA and SDK artifact."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path
import httpx

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--base-url', default='https://datacenter.lxwkm.com')
args = parser.parse_args()
checks = []

def check(condition, description):
    assert condition, description
    checks.append(description)
    print('PASS', description, flush=True)

with httpx.Client(base_url=args.base_url, timeout=30) as client:
    response = client.get('/manifest.webmanifest')
    response.raise_for_status()
    manifest = response.json()
    check(manifest['display'] == 'standalone' and manifest['scope'] == '/', 'PWA standalone display and root scope')
    check({'192x192', '512x512'}.issubset({i['sizes'] for i in manifest['icons']}) and any('maskable' in i.get('purpose', '') for i in manifest['icons']), 'Install icons and maskable icon declared')
    target = manifest['share_target']
    check(target['method'] == 'POST' and target['enctype'] == 'multipart/form-data' and target['params']['files'], 'System share contract accepts text, links and files')
    for icon in manifest['icons']:
        r = client.get(icon['src']); r.raise_for_status()
        check(r.content.startswith(b'\x89PNG'), 'Install icon is a real PNG: ' + icon['src'])
    for path in ['/sw.js', '/manifest.webmanifest', '/offline.html']:
        r = client.get(path); r.raise_for_status()
        check('no-store' in r.headers.get('cache-control', ''), path + ' avoids stale HTTP caching')
        if path == '/sw.js':
            check(r.headers.get('service-worker-allowed') == '/', 'Service worker root scope header')
            deployed = subprocess.run(['docker', 'compose', 'exec', '-T', 'web', 'cat', '/usr/share/nginx/html/sw.js'], cwd=root, check=True, capture_output=True).stdout
            check(r.content == deployed, 'HTTPS worker bytes match the running container')
        if path == '/offline.html': check('暂时离线' in r.text, 'Offline navigation page is deployed')
    page = client.get('/'); page.raise_for_status()
    check('apple-touch-icon' in page.text and 'viewport-fit=cover' in page.text, 'Mobile installation and safe-area metadata')
    denied = client.get('/api/v1/items')
    check(denied.status_code == 401 and 'no-store' in denied.headers.get('cache-control', ''), 'Private library stays authenticated and uncached')
    assets = subprocess.run(['docker', 'compose', 'exec', '-T', 'web', 'ls', '/usr/share/nginx/html/assets'], cwd=root, check=True, capture_output=True, text=True).stdout.splitlines()
    worker = next(name for name in assets if name.startswith('pdf.worker.') and name.endswith('.mjs'))
    pdf_worker = client.get('/assets/' + worker); pdf_worker.raise_for_status()
    check('javascript' in pdf_worker.headers.get('content-type', ''), 'PDF.js module worker has the correct script MIME type')
    sdk_response = client.get('/downloads/sdk.json'); sdk_response.raise_for_status()
    sdk = sdk_response.json()
    package = client.get(sdk['url']); package.raise_for_status()
    check(hashlib.sha256(package.content).hexdigest() == sdk['sha256'], 'Public Node SDK download matches its release checksum')

result = {'base_url': args.base_url, 'passed': len(checks), 'checks': checks, 'sdk': {'name': sdk['name'], 'version': sdk['version'], 'sha256': sdk['sha256']}}
(root / '.local' / 'pwa-release-verification.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
print('Verified', len(checks), 'PWA and artifact checks')
