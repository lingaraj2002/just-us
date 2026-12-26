"""Exercise the Linux image and proxy on loopback, with isolated test volumes."""
import os
from pathlib import Path
import secrets
import sqlite3
import subprocess
import tempfile
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
name = 'just-us-test-' + secrets.token_hex(6)
key = secrets.token_hex(32)
codes = {'Mr': '2' + str(secrets.randbelow(1000)).zfill(3), 'Mrs': '0' + str(secrets.randbelow(1000)).zfill(3)}
env = {**os.environ, 'JUST_US_HOST': 'localhost', 'JUST_US_LINK_KEY': key,
       'RED_HEART_PASSCODE': codes['Mr'], 'BLUE_HEART_PASSCODE': codes['Mrs']}

with tempfile.TemporaryDirectory() as directory:
    overrides = Path(directory) / 'test.yaml'
    overrides.write_text('''services:
  app:
    image: just-us-qa:local
  caddy:
    ports: !override
      - "127.0.0.1:0:443"
''', encoding='utf-8')

    def compose(*args, **options):
        return subprocess.run(['docker', 'compose', '--project-name', name, '-f', 'compose.yaml',
                               '-f', str(overrides), *args], env=env, cwd=root, check=True, **options)

    try:
        compose('up', '-d', '--build', '--wait', '--wait-timeout', '120')
        port = compose('port', 'caddy', '443', stdout=subprocess.PIPE).stdout.decode().strip().split(':')[-1]
        home = 'https://localhost:' + port
        endpoint = home + '/api/space'
        compose('exec', '-T', 'app', 'sh', '-ec',
                'test "$(id -u)" != 0 && test ! -e .env.local && test ! -e .just-us && test ! -e public/flower.mp4')
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
            for label, other in [('Mr', 'Mrs'), ('Mrs', 'Mr')]:
                # The test proxy issues its own local certificate for localhost only.
                page = browser.new_page(ignore_https_errors=True, viewport={'width': 390, 'height': 844})
                api = page.request
                assert api.get(home + '/api/health').status == 404
                assert api.get(home + '/.env').status == 404
                assert api.get(endpoint + '?as=red').status == 401
                for bad in [None, 'f' * 64]:
                    assert api.post(endpoint, data={'heart': 'red', 'passcode': codes['Mr'], 'linkKey': bad}).status == 403
                response = page.goto(home + '/#' + key)
                assert response.headers.get('x-frame-options') == 'DENY'
                assert key not in page.content()
                page.get_by_role('radio', name=label, exact=True).check()
                page.get_by_label('Passcode', exact=True).fill(codes[label])
                page.get_by_role('button', name='Unlock our space').click()
                expect(page.get_by_role('tab', name='From ' + other, exact=True)).to_be_visible()
                cookie = next(c for c in page.context.cookies() if c['name'] == 'just-us-session')
                assert cookie['secure'] and cookie['httpOnly'] and cookie['sameSite'] == 'Strict'
                if label == 'Mr':
                    media = (root / 'public/flower.mp4').read_bytes()
                    # Exercise the full upload limit through the HTTPS proxy.
                    upload = {'name': 'clip.mp4', 'mimeType': 'video/mp4', 'buffer': media.ljust(10 * 1024**2, b'\0')}
                    assert api.put(endpoint + '?as=red', multipart={'kind': 'video', 'file': upload}).status == 201
                    compose('restart', 'app')
                    compose('up', '-d', '--no-build', '--wait')
                    assert api.get(endpoint + '?as=red').status == 401
                else:
                    post, = api.get(endpoint + '?as=blue').json()
                    part = api.get(home + post['url'], headers={'Range': 'bytes=0-31'})
                    assert part.status == 206 and part.body() == media[:32]
                    assert api.patch(endpoint + '?as=blue', data={'id': post['id'], 'reply': 'Saved'}).status == 204
                page.context.close()
            browser.close()

        snapshot = compose('exec', '-T', 'app', 'node', 'data.mjs', 'backup', stdout=subprocess.PIPE).stdout
        path = Path(directory) / 'backup.sqlite'
        path.write_bytes(snapshot)
        with sqlite3.connect(path) as db:
            assert db.execute('SELECT reply, length(media) FROM moments').fetchone() == ('Saved', 10 * 1024**2)
        db.close()
        compose('run', '--rm', '-T', '--no-deps', '-e', 'JUST_US_DATA_DIR=/tmp', 'app', 'sh', '-ec',
                'node data.mjs restore && node data.mjs backup /tmp/roundtrip.sqlite && test -s /tmp/roundtrip.sqlite',
                input=snapshot)
        print('PASS: private link, both logins, HTTPS cookies, 10 MB upload, restart, byte ranges, backup and restore')
    finally:
        compose('down', '--volumes')
