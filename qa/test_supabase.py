"""Integration test for a disposable, empty LOCAL Supabase project and a Next production build."""
import os
from pathlib import Path
import secrets
import sqlite3
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
host = urllib.parse.urlparse(os.environ['SUPABASE_URL'])
if host.hostname != '127.0.0.1' or not os.environ.get('SUPABASE_SECRET_KEY'):
    raise RuntimeError('Run only against a disposable local Supabase project')
key = secrets.token_hex(32)
codes = {'Mr': '5' + str(secrets.randbelow(1000)).zfill(3), 'Mrs': '0' + str(secrets.randbelow(1000)).zfill(3)}
env = {**os.environ, 'JUST_US_LINK_KEY': key, 'JUST_US_CLOUD': '1', 'VERCEL': '',
       'RED_HEART_PASSCODE': codes['Mr'], 'BLUE_HEART_PASSCODE': codes['Mrs']}
servers = []
urls = ['http://127.0.0.1:3021', 'http://127.0.0.1:3022']


def start(port):
    server = subprocess.Popen(['node', 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', str(port)],
                              cwd=root, env=env)
    servers.append(server)
    for _ in range(40):
        if server.poll() is not None:
            break
        try:
            urllib.request.urlopen('http://127.0.0.1:' + str(port), timeout=2)
            return
        except OSError:
            time.sleep(.4)
    raise RuntimeError('Next unavailable')


def button(page, label):
    return page.get_by_role('button', name=label, exact=True)


def login(browser, role, origin):
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    page.set_default_timeout(12000)
    page.goto(origin + '/#' + key)
    page.get_by_role('radio', name=role, exact=True).check()
    page.get_by_label('Passcode', exact=True).fill(codes[role])
    button(page, 'Unlock our space').click()
    expect(page.get_by_role('tab', name='My space')).to_be_visible()
    assert key not in page.content() and env['SUPABASE_SECRET_KEY'] not in page.content()
    return page


def send(page, box, text='', file=None):
    button(page, 'Add ' + ('message' if box == 'Message' else 'status')).click()
    modal = page.get_by_role('dialog')
    if box != 'Message':
        button(modal, box).click()
    if file:
        modal.locator('input[type=file]').set_input_files(file)
    if text:
        modal.locator('textarea').fill(text)
    button(modal, 'Send to Mrs').click()
    expect(modal).to_have_count(0, timeout=20000)


try:
    start(3021)
    start(3022)
    with sync_playwright() as p, tempfile.TemporaryDirectory() as directory:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        guest = p.request.new_context()
        a, b = (url + '/api/space' for url in urls)
        assert guest.get(urls[0] + '/api/health').status == 204
        assert guest.post(a, data={'heart': 'blue', 'passcode': codes['Mrs']}).status == 403
        mr = login(browser, 'Mr', urls[0])
        mrs = login(browser, 'Mrs', urls[1])
        cookie = next(c for c in mr.context.cookies() if c['name'] == 'just-us-session')
        assert cookie['httpOnly'] and cookie['secure']
        red = p.request.new_context(extra_http_headers={'Cookie': cookie['name'] + '=' + cookie['value']})
        route = b + '?as=red'
        assert red.get(route).json() == [], 'Expected an empty local Supabase test database'
        assert red.get(b + '?as=blue').status == 401
        bad = {'action': 'prepare', 'kind': 'photo', 'text': '', 'size': 4000000, 'type': 'image/png'}
        assert red.put(route, data=bad).status == 400
        mr.get_by_role('tab', name='My space').click()
        send(mr, 'Message', 'Our test message')
        assert red.put(route, multipart={'kind': 'message', 'text': 'Second'}).status == 409
        send(mr, 'Text', 'One')
        send(mr, 'Text', 'Two')
        send(mr, 'Photo', 'Sunset', root / 'public/sunset.webp')
        mr.wait_for_function('document.querySelector(".media img")?.naturalWidth > 0')
        sample = (root / 'public/flower.mp4').read_bytes()
        send(mr, 'Video', file={'name': 'clip.mp4', 'mimeType': 'video/mp4', 'buffer': sample.ljust(10 * 1024**2, b'\0')})
        expect(mr.locator('.status-count')).to_have_text('4 / 4')
        button(mr, 'Play video').click()
        mr.wait_for_function('document.querySelector("video")?.currentTime > 0')
        rows = red.get(route).json()
        assert [r['kind'] for r in rows] == ['message', 'text', 'text', 'photo', 'video']
        clip = rows[-1]
        assert guest.get(urls[1] + clip['url']).status == 401
        redirect = red.get(urls[1] + clip['url'], max_redirects=0)
        assert redirect.status == 307 and 'no-store' in redirect.headers['cache-control']
        part = guest.get(redirect.headers['location'], headers={'Range': 'bytes=0-31'})
        assert part.status == 206 and part.body() == sample[:32]
        mrs.bring_to_front()
        expect(button(mrs, 'Show status 4')).to_be_visible(timeout=12000)
        button(mrs, 'Show status 4').click()
        button(mrs, 'Play video').click()
        mrs.wait_for_function('document.querySelector("video")?.currentTime > 0')
        mrs.get_by_label('Reply to status').fill('Lovely')
        mrs.get_by_label('Reply to status').press('Enter')
        expect(mrs.locator('.card-status .sent-reply p')).to_have_text('Lovely')
        assert red.get(route).json()[-1]['reactions'][0]['reply'] == 'Lovely'
        assert red.patch(route, data={'id': clip['id'], 'reply': 'Self'}).status == 400
        # Import an isolated legacy snapshot twice. Only one copy of the active post is expected.
        db = sqlite3.connect(Path(directory) / 'moments.sqlite')
        db.execute('create table moments(id text, kind text, author_id text, text text, created_at text, mime text, media blob, reply text, archived integer)')
        db.execute("insert into moments values ('old','photo','blue','Imported','2025-01-01','image/webp',?,'Reply',0)",
                   ((root / 'public/sunset.webp').read_bytes(),))
        db.execute("insert into moments values ('hidden','text','red','Old','2025-01-01',null,null,null,1)")
        db.commit()
        db.close()
        for _ in range(2):
            subprocess.run(['node', 'deploy/import-sqlite.mjs', '--apply'], cwd=root, check=True,
                           env={**env, 'JUST_US_DATA_DIR': directory})
        rows = red.get(route).json()
        assert len(rows) == 6 and rows[0]['text'] == 'Imported' and rows[0]['reactions'][0]['reply'] == 'Reply'
        assert red.delete(route + '&id=' + rows[0]['id']).status == 403
        for row in rows[1:]:
            assert red.delete(route + '&id=' + row['id']).status == 204
        assert red.get(urls[1] + clip['url']).status == 404
        assert red.delete(route).status == 204
        assert red.get(a + '?as=red').status == 401
        for i in range(6):
            assert guest.post([a,b][i%2], data={'heart':'red','passcode':'9999','linkKey':key}).status == 401
        assert guest.post(a, data={'heart':'red','passcode':codes['Mr'],'linkKey':key}).status == 429
        browser.close()
        print('PASS: two Next instances, shared sessions and rate limit, 10 MB direct upload, both players, range, permissions, replies, import and deletion')
finally:
    for server in servers:
        server.terminate()
        server.wait(timeout=15)
