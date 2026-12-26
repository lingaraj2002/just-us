"""Exercise a local production build with isolated credentials, storage and browsers."""
from pathlib import Path
import base64
import os
import secrets
import sqlite3
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
url = 'http://127.0.0.1:3012'
endpoint = url + '/api/space'
youtube_origin = '&origin=' + urllib.parse.quote(url, safe='')
storage = tempfile.TemporaryDirectory()
blue_code = f'00{secrets.randbelow(100):02}'
red_code = f'2{secrets.randbelow(1000):03}'
errors = []
display_names = {'Blue': 'Mrs', 'Red': 'Mr'}
# Simulate the on-disk schema from before linked statuses.
with sqlite3.connect(Path(storage.name) / 'moments.sqlite') as legacy:
    legacy.execute('''CREATE TABLE moments (id TEXT PRIMARY KEY, author_id TEXT NOT NULL,
        kind TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL,
        mime TEXT, media BLOB, reaction TEXT)''')
    legacy.execute("INSERT INTO moments VALUES ('previous', 'blue', 'message', 'Hidden note', '2024-01-01', NULL, NULL, NULL)")
    legacy.execute("INSERT INTO moments VALUES ('old', 'blue', 'message', 'Old note', '2025-01-01', NULL, NULL, '❤️')")
legacy.close()


def start(code1, code2):
    process = subprocess.Popen(
        ['node', 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3012'],
        cwd=root, env={**os.environ, 'JUST_US_DATA_DIR': storage.name, 'VERCEL': '', 'JUST_US_CLOUD': '',
                       'SUPABASE_URL': '', 'SUPABASE_SECRET_KEY': '', 'JUST_US_LINK_KEY': '', 'JUST_US_HOSTED': '',
                       'BLUE_HEART_PASSCODE': code1, 'RED_HEART_PASSCODE': code2},
    )
    for _ in range(40):
        if process.poll() is not None:
            break
        try:
            urllib.request.urlopen(url, timeout=1)
            return process
        except OSError:
            time.sleep(.3)
    process.terminate()
    raise RuntimeError('Server unavailable')


def stop(process):
    process.terminate()
    process.wait(timeout=10)


def button(container, name):
    return container.get_by_role('button', name=name, exact=True)


def sizes(page):
    for width, height in [(320, 568), (568, 320), (390, 844), (768, 1024), (1024, 768), (1440, 900)]:
        page.set_viewport_size({'width': width, 'height': height})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert page.locator('body').evaluate('''body => {
            const box = body.getBoundingClientRect()
            const screen = document.documentElement.clientWidth
            return box.width === Math.min(screen, 440) && Math.abs(box.left + box.right - screen) < 1
        }'''), width
        if page.locator('.feed').count():
            assert page.locator('header h1').evaluate('el => Math.abs(el.getBoundingClientRect().x + el.getBoundingClientRect().width / 2 - document.documentElement.clientWidth / 2) < 2')
            cards = page.locator('article').evaluate_all('els => els.map(el => el.getBoundingClientRect().toJSON())')
            for prev, card in zip(cards, cards[1:]):
                assert abs(prev['left'] + prev['right'] - card['left'] - card['right']) < 1, width
                assert prev['bottom'] < card['top'], width
            if page.locator('.card-status .player').count():
                player_fits(page.locator('.card-status video, .card-status iframe'))
        else:
            pad = page.locator('.keypad')
            assert page.evaluate('document.documentElement.scrollHeight <= innerHeight'), (width, height)
            assert pad.locator('button').all_text_contents() == list('123456789') + ['', '0', '']
            expect(pad.locator('button').nth(9)).to_have_accessible_name('Delete digit')
            expect(pad.locator('button').nth(11)).to_have_accessible_name('Unlock our space')
            keys = pad.locator('button').evaluate_all('buttons => buttons.map(b => b.getBoundingClientRect().toJSON())')
            for index, key in enumerate(keys):
                assert key['width'] >= 44 and key['height'] >= 44 and key['bottom'] <= height
                assert abs(key['x'] - keys[index % 3]['x']) < 1
                assert abs(key['y'] - keys[3 * (index // 3)]['y']) < 1


def login(page, color, passcode):
    page.get_by_role('radio', name=display_names[color], exact=True).check()
    page.get_by_label('Passcode', exact=True).fill(passcode)
    button(page, 'Unlock our space').click()
    expect(page.get_by_role('tab')).to_have_count(2)
    expect(page.get_by_role('tab').first).to_have_attribute('aria-selected', 'true')


def mine(page):
    page.get_by_role('tab', name='My space').click()


add_buttons = {'Status': 'Add status', 'Message': 'Add message'}


def count_statuses(page):
    counter = page.locator('.status-count')
    return int(counter.inner_text().split('/')[-1]) if counter.count() else 0


def remove(page, kind):
    count = count_statuses(page)
    page.once('dialog', lambda dialog: dialog.accept())
    button(page, 'Delete ' + kind.lower()).click()
    if kind == 'Status' and count > 1:
        expect(page.locator('.status-count')).to_contain_text('/ ' + str(count - 1))
    else:
        expect(button(page, 'Delete ' + kind.lower())).to_have_count(0)
        expect(button(page, add_buttons[kind])).to_be_visible()


def send(page, kind, text='', path=None, link=None, partner='Red'):
    count = count_statuses(page)
    box = 'Message' if kind == 'Message' else 'Status'
    button(page, add_buttons[box]).click()
    dialog = page.get_by_role('dialog')
    expect(dialog).to_have_accessible_name('Add ' + box.lower())
    if box == 'Status':
        button(dialog, kind).click()
    else:
        expect(dialog.locator('.source-picker')).to_have_count(0)
    if link:
        dialog.get_by_label('Link URL').fill(link)
        expect(dialog.locator('iframe, .link-card')).to_have_count(1)
    if path:
        dialog.locator('input[type=file]').set_input_files(root / 'public' / path)
        expect(dialog.locator('.attachment img, .attachment video')).to_be_visible()
    if text:
        dialog.locator('textarea').fill(text)
    button(dialog, 'Send to ' + display_names[partner]).click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_role('tab', name='My space')).to_have_attribute('aria-selected', 'true')
    if box == 'Status':
        expect(page.locator('.status-count')).to_have_text(f'{count + 1} / {count + 1}')
    if text:
        expect(page.locator('article').get_by_text(text, exact=True)).to_be_visible()


def player_fits(player):
    assert player.evaluate('''element => {
        const container = element.closest("article, fieldset")
        const box = element.closest('.player').getBoundingClientRect()
        const left = container.getBoundingClientRect().left + container.clientLeft
        if (Math.abs(box.left - left) > 1 || Math.abs(box.width - container.clientWidth) > 1) return false
        if (container.matches("article") && box.width >= document.body.clientWidth) return false
        if (element.videoWidth) return Math.abs(box.width - element.clientWidth) < 1
            && Math.abs(box.height - box.width * element.videoHeight / element.videoWidth) < 1
        return true
    }''')


def expect_frame_size(page, ratio, extra=0):
    page.wait_for_function('''([ratio, extra]) => {
        const box = document.querySelector('.embed')?.getBoundingClientRect()
        return box && Math.abs(box.height - box.width / ratio - extra) < 1
    }''', arg=[ratio, extra])
    player_fits(page.locator('iframe'))
    box = page.locator('.embed').bounding_box()
    frame = page.locator('iframe').element_handle().content_frame()
    frame.wait_for_function('''([width, height]) =>
        Math.abs(innerWidth - width) < 2 && Math.abs(innerHeight - height) < 2
    ''', arg=[box['width'], box['height']])


def youtube_fixture(route):
    route.fulfill(content_type='text/html', body='''<!doctype html>
        <style>body { display: grid; place-items: center; background: #33aa77; margin: 0; height: 100vh; }</style>
        <body onclick="this.textContent='Playing'">Play</body>
        <script>
            addEventListener('message', e => {
                if (JSON.parse(e.data).event === "listening") {
                    const size = {width: innerWidth, height: innerHeight}
                    parent.postMessage(JSON.stringify({event: 'initialDelivery', info: {size}}), e.origin)
                }
            })
        </script>''')


def check_mobile_frame(browser, color, code, density):
    page = browser.new_page(viewport={'width': 405, 'height': 950}, device_scale_factor=density,
                            is_mobile=True, has_touch=True)
    page.route('https://www.youtube-nocookie.com/**', youtube_fixture)
    page.route('https://www.youtube.com/oembed*', lambda r: r.fulfill(
        headers={'Access-Control-Allow-Origin': '*'}, json={'width': 1080, 'height': 1920}))
    page.goto(url)
    login(page, color, code)
    if color == 'Blue':
        mine(page)
    expect_frame_size(page, 9/16)
    # Checking iframe dimensions alone misses clipping inside Chromium's compositor.
    page.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
    image = base64.b64encode(page.screenshot(scale='css')).decode()
    assert page.evaluate('''async png => {
        const image = new Image()
        image.src = 'data:image/png;base64,' + png
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0)
        const box = document.querySelector('.embed').getBoundingClientRect()
        for (const x of [box.left + 8, box.right - 8]) {
            for (const y of [box.top + 8, box.bottom - 8]) {
                const [r,g,b] = ctx.getImageData(x, y, 1, 1).data
                if (r !== 51 || g !== 170 || b !== 119) return false
            }
        }
        return true
    }''', image), density
    box = page.locator('.embed').bounding_box()
    page.touchscreen.tap(box['x'] + box['width']/2, box['y'] + box['height']/2)
    expect(page.frame_locator('iframe').locator('body')).to_have_text('Playing')
    page.get_by_role('tab', name='My space' if color == 'Red' else 'From Mr', exact=True).click()
    expect(page.locator('iframe')).to_have_count(0)
    assert page.evaluate('document.documentElement.scrollWidth === 405')
    page.context.close()


def play_inline(page):
    card = page.locator('.card-status')
    clip = card.locator('video')
    expect(clip).to_be_visible(timeout=10000)
    expect(clip).to_have_js_property('playsInline', True)
    expect(clip).to_have_js_property('controls', True)
    if page.evaluate('navigator.maxTouchPoints'):
        button(card, 'Play video').tap()
    else:
        button(card, 'Play video').click()
    page.wait_for_function('''() => {
        const video = document.querySelector(".card-status video")
        return video && !video.paused && video.currentTime > 0
    }''')
    player_fits(clip)
    assert clip.evaluate('''video => {
        const player = video.getBoundingClientRect()
        const card = video.closest("article").getBoundingClientRect()
        return !document.fullscreenElement && player.left >= card.left && player.right <= card.right
            && player.top >= card.top && player.bottom <= card.bottom
    }''')
    expect(page.get_by_role('dialog')).to_have_count(0)


server = start(blue_code, '')
try:
    with sync_playwright() as p:
        api = p.request.new_context()
        for code in ['', blue_code, '12abc', '98765']:
            if code:
                stop(server)
                server = start(blue_code, code)
            assert api.post(endpoint, data={'heart': 'blue', 'passcode': blue_code}).status == 503
        stop(server)
        server = start(blue_code, red_code)
        assert api.post(endpoint, data={'heart': 'green', 'passcode': red_code}).status == 400
        for malformed in ['123', 'abcd', '12345', '12 3', 1234]:
            assert api.post(endpoint, data={'heart': 'red', 'passcode': malformed}).status == 400
        assert api.post(endpoint, data={'heart': 'blue', 'passcode': '1234'}).status == 401
        api.dispose()
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), headless=True)
        blue = browser.new_page()
        red = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True).new_page()
        for page in [blue, red]:
            page.set_default_timeout(9000)
            # Test generated player URLs and in-page placement without sending sample IDs to providers.
            page.route('https://www.youtube-nocookie.com/**', youtube_fixture)
            page.route('https://www.youtube.com/oembed*', lambda r: r.fulfill(
                headers={'Access-Control-Allow-Origin': '*'}, json={'width': 1200, 'height': 900}))
            page.route('https://www.instagram.com/**', lambda r: r.fulfill(content_type='text/html', body='''<script>
                function measure() {
                    parent.postMessage(JSON.stringify({type: 'MEASURE', details: {height: innerWidth + 134}}), '*')
                }
                addEventListener('resize', measure)
                addEventListener('load', measure)
            </script>'''))
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.goto(url)
            expect(page.get_by_role('radio')).to_have_count(2)
            expect(page.locator('article')).to_have_count(0)
            assert page.request.get(endpoint + '?as=blue').status == 401

        sizes(blue)
        button(blue, 'Unlock our space').click()
        expect(blue.locator('#login-error')).to_contain_text('Choose a heart')
        blue.get_by_role('radio', name='Mrs', exact=True).check()
        pin = blue.get_by_label('Passcode', exact=True)
        expect(pin).to_have_attribute('inputmode', 'none')
        expect(pin).to_have_attribute('maxlength', '4')
        expect(blue.locator('.passcode input')).to_have_count(1)
        expect(pin).to_have_attribute('type', 'password')
        expect(blue.locator('.passcode button')).to_have_count(0)
        expect(button(blue, 'Show passcode')).to_have_count(0)
        dots = blue.locator('.pin-dots > span')
        filled = blue.locator('.pin-dots > [data-filled=true]')
        expect(dots).to_have_count(4)
        expect(filled).to_have_count(0)
        expect(button(blue, 'Delete digit')).to_be_disabled()
        for digit in '01239':
            button(blue, digit).click()
        expect(pin).to_have_value('0123')
        expect(filled).to_have_count(4)
        expect(dots).to_have_text([''] * 4)
        button(blue, 'Delete digit').click()
        expect(pin).to_have_value('012')
        expect(filled).to_have_count(3)
        blue.get_by_role('radio', name='Mr', exact=True).check()
        expect(pin).to_have_value('')
        expect(filled).to_have_count(0)
        blue.get_by_role('radio', name='Mrs', exact=True).check()
        pin.click()
        blue.keyboard.type('012')
        expect(filled).to_have_count(3)
        expect(dots.nth(3)).to_have_attribute('data-active', 'true')
        blue.keyboard.press('Backspace')
        expect(pin).to_have_value('01')
        expect(filled).to_have_count(2)
        expect(dots.nth(2)).to_have_attribute('data-active', 'true')
        pin.evaluate("""el => {
            const data = new DataTransfer()
            data.setData('text/plain', '0123')
            el.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, cancelable: true, bubbles: true}))
        }""")
        expect(pin).to_have_value('0123')
        expect(filled).to_have_count(4)
        # The paste handler places the caret in the next animation frame.
        blue.evaluate('new Promise(resolve => requestAnimationFrame(resolve))')
        second = dots.nth(1).bounding_box()
        blue.mouse.click(second['x'] + second['width'] / 2, second['y'] + second['height'] / 2)
        expect(pin).to_have_js_property('selectionStart', 1)
        expect(pin).to_have_js_property('selectionEnd', 2)
        blue.keyboard.type('7')
        expect(pin).to_have_value('0723')
        expect(filled).to_have_count(4)
        pin.fill('a1b0')
        expect(pin).to_have_value('10')
        button(blue, 'Unlock our space').click()
        expect(blue.locator('#login-error')).to_contain_text('4-digit')
        blue.get_by_label('Passcode', exact=True).fill(red_code)
        expect(pin).to_have_attribute('type', 'password')
        button(blue, 'Unlock our space').click()
        expect(blue.locator('#login-error')).to_contain_text('doesn’t match')
        expect(filled).to_have_count(0)
        expect(pin).to_be_focused()
        expect(blue.locator('article')).to_have_count(0)

        for digit in blue_code:
            button(blue, digit).click()
        expect(pin).to_have_value(blue_code)
        expect(blue.get_by_role('tab')).to_have_count(0)
        button(blue, 'Unlock our space').click()
        expect(blue.get_by_role('tab')).to_have_count(2)
        login(red, 'Red', red_code)
        expect(blue.get_by_role('tab', name='From Mr', exact=True)).to_be_visible()
        expect(red.get_by_role('tab', name='From Mrs', exact=True)).to_be_visible()
        expect(blue.locator('.empty-space p')).to_have_count(1)
        expect(blue.locator('article')).to_have_count(0)
        expect(red.locator('article')).to_have_count(1)
        expect(red.get_by_text('Old note')).to_be_visible()
        expect(red.get_by_label('Reply to message')).to_have_attribute('placeholder', 'Reply to this message…')
        expect(red.locator('.card-message .feedback button')).to_have_count(1)
        expect(red.locator('.card-message .lucide-mail, .card-message .lucide-heart, .reactions')).to_have_count(0)
        expect(button(blue, 'Profile menu')).to_have_count(0)
        expect(button(blue, 'Sign out')).to_have_count(0)
        expect(button(blue, 'Add yours')).to_have_count(0)
        sizes(blue)
        blue.get_by_role('tab').first.focus()
        blue.keyboard.press('ArrowRight')
        expect(blue.get_by_role('tab', name='My space')).to_be_focused()
        expect(blue.get_by_text('Old note')).to_be_visible()
        # A legacy emoji by itself must not render a response or its empty wrapper.
        expect(blue.locator('.card-message .response')).to_have_count(0)
        blue.keyboard.press('Home')
        expect(blue.locator('.empty-space')).to_be_visible()
        mine(red)
        expect(red.locator('article h2')).to_have_text(['Status', 'Message'])
        expect(red.locator('.add-item')).to_have_count(2)
        expect(button(red, 'Add photo')).to_have_count(0)
        for label in add_buttons.values():
            expect(button(red, label)).to_be_visible()
        sizes(red)
        red.set_viewport_size({'width': 390, 'height': 844})
        red.get_by_role('tab').first.click()
        assert blue.request.get(endpoint + '?as=red').status == 401
        assert red.request.put(endpoint + '?as=red', multipart={'kind': 'message', 'text': '  '}).status == 400
        for invalid in ['javascript:alert(1)', 'https://youtube.com.example.com/watch?v=12345678901',
                        'https://www.instagram.com/user/', 'https://youtu.be/short', 'not a link']:
            assert blue.request.put(endpoint + '?as=blue', multipart={'kind': 'video', 'videoUrl': invalid}).status == 400
        assert blue.request.put(endpoint + '?as=blue', multipart={'kind': 'photo', 'videoUrl': 'https://youtu.be/12345678901'}).status == 400
        both = {'kind': 'video', 'videoUrl': 'https://youtu.be/12345678901',
                'file': {'name': 'video.mp4', 'mimeType': 'video/mp4', 'buffer': b'test'}}
        assert blue.request.put(endpoint + '?as=blue', multipart=both).status == 400
        for invalid in ['javascript:alert(1)', 'data:text/plain,hi', 'https://a:b@example.com', 'not a link', '']:
            assert blue.request.put(endpoint + '?as=blue', multipart={'kind': 'link', 'videoUrl': invalid}).status == 400
        for invalid in ['  ', 'x' * 601]:
            assert blue.request.put(endpoint + '?as=blue', multipart={'kind': 'text', 'text': invalid}).status == 400
        mine(blue)
        expect(button(blue, 'Add message')).to_have_count(0)
        assert blue.request.put(endpoint + '?as=blue', multipart={'kind': 'message', 'text': 'Duplicate'}).status == 409
        button(blue, 'Add status').click()
        dialog = blue.get_by_role('dialog')
        expect(dialog.locator('.source-picker button')).to_have_text(['Link', 'Photo', 'Video', 'Text'])
        expect(button(dialog, 'Profile')).to_have_count(0)
        expect(button(dialog, 'Message')).to_have_count(0)
        for raw, player in [
            ('https://youtube.com/shorts/AbCde12_f-3?si=abc', 'https://www.youtube-nocookie.com/embed/AbCde12_f-3?playsinline=1&enablejsapi=1'),
            ('https://m.youtube.com/watch?v=AbCde12_f-3&t=50', 'https://www.youtube-nocookie.com/embed/AbCde12_f-3?playsinline=1&enablejsapi=1&start=50'),
            ('https://www.instagram.com/p/SomeCode_10/?igsh=sensitive', 'https://www.instagram.com/p/SomeCode_10/embed/'),
        ]:
            dialog.get_by_label('Link URL').fill(raw)
            expect(dialog.locator('iframe')).to_have_attribute('src', player + (youtube_origin if 'youtube' in raw else ''))
            if 'youtube' in raw:
                # A URL that looks like a Short can still have 4:3 metadata.
                expect_frame_size(blue, 4/3)
                frame = dialog.locator('iframe').element_handle().content_frame()
                frame.evaluate("""parent.postMessage(JSON.stringify({event: 'infoDelivery',
                    info: {videoContentRect: {width: 320, height: 320}}}), '*')""")
                expect_frame_size(blue, 1)
            else:
                expect_frame_size(blue, 1, 134)
            expect(button(dialog, 'Send to Mr')).to_be_in_viewport()
            button(dialog, 'Send to Mr').click(trial=True)
        blue.set_viewport_size({'width': 320, 'height': 568})
        expect_frame_size(blue, 1, 134)
        expect(button(dialog, 'Send to Mr')).to_be_in_viewport()
        assert dialog.locator('iframe').evaluate('''frame => {
            const fields = frame.closest("fieldset")
            const send = fields.nextElementSibling.getBoundingClientRect()
            const rect = frame.getBoundingClientRect()
            const center = rect.y + rect.height / 2
            if (document.elementFromPoint(rect.x + rect.width / 2, center) !== frame) return false
            fields.scrollTop = fields.scrollHeight
            const fits = frame.getBoundingClientRect().bottom <= send.top
            fields.scrollTop = 0
            return fits
        }''')
        blue.set_viewport_size({'width': 1440, 'height': 900})
        dialog.get_by_label('Link URL').fill('javascript:alert(1)')
        button(dialog, 'Send to Mr').click()
        expect(dialog.get_by_role('alert')).to_contain_text('YouTube')
        expect(dialog.locator('iframe')).to_have_count(0)
        button(dialog, 'Video').click()
        chooser = dialog.locator('input[type=file]')
        chooser.set_input_files(root / 'public/sunset.webp')
        expect(dialog.get_by_role('alert')).to_contain_text('10 MB')
        chooser.set_input_files({'name': 'broken.mp4', 'mimeType': 'video/mp4', 'buffer': b'not a video'})
        expect(dialog.get_by_role('alert')).to_contain_text('couldn’t play')
        expect(button(dialog, 'Send to Mr')).to_be_disabled()
        chooser.set_input_files(root / 'public/flower.mp4')
        expect(button(dialog, 'Send to Mr')).to_be_enabled()
        expect(dialog.locator('video')).to_have_js_property('playsInline', True)
        button(dialog, 'Play video').click()
        blue.wait_for_function('document.querySelector("dialog video")?.currentTime > 0')
        player_fits(dialog.locator('video'))
        expect(dialog.get_by_role('alert')).to_have_count(0)
        blue.keyboard.press('Escape')
        button(blue, 'Add status').click()
        button(dialog, 'Photo').click()
        blue.locator('input[type=file]').set_input_files(root / 'public' / 'flower.mp4')
        expect(dialog.get_by_role('alert')).to_contain_text('3 MB')
        blue.keyboard.press('Escape')
        remove(blue, 'Message')
        expect(blue.get_by_text('Hidden note')).to_have_count(0)
        send(blue, 'Message', 'x' * 600)
        assert blue.locator('.letter').evaluate('el => el.scrollHeight <= el.clientHeight + 1')
        remove(blue, 'Message')
        send(blue, 'Message', 'A note from blue')
        expect(blue.locator('.add-item')).to_have_count(1)
        send(blue, 'Photo', 'Our photo', 'sunset.webp')
        send(blue, 'Video', path='flower.mp4')
        expect(blue.locator('article h2')).to_have_text(['Status', 'Message'])
        expect(blue.locator('.reactions, .add-item')).to_have_count(0)
        sizes(blue)
        play_inline(blue)
        button(blue, 'Add status').click()
        expect(blue.locator('.card-status video')).to_have_js_property('paused', True)
        button(dialog, 'Close').click()
        blue.get_by_role('tab').first.click()
        expect(blue.locator('video')).to_have_count(0)
        expect(blue.locator('.empty-space')).to_be_visible()

        # The partner starts on the first status and can pause and zoom.
        red.bring_to_front()
        status = red.locator('.card-status')
        expect(status.locator('.status-count')).to_have_text('1 / 2', timeout=10000)
        button(red, 'Pause statuses').tap()
        expect(button(red, 'Resume statuses')).to_be_visible()
        expect(red.locator('article h2')).to_have_text(['Status', 'Message'])
        expect(red.get_by_text('A note from blue', exact=True)).to_be_visible()
        expect(red.get_by_text('Our photo', exact=True)).to_be_visible()
        red.wait_for_function('document.querySelector(".media img")?.naturalWidth > 0')
        button(red, 'View status photo').tap()
        expect(red.get_by_role('dialog', name='Status photo')).to_be_visible()
        red.keyboard.press('Escape')
        button(red, 'Resume statuses').tap()
        expect(status.locator('.status-count')).to_have_text('2 / 2', timeout=10000)
        play_inline(red)
        expect(red.locator('article .reactions, article .lucide-heart, article .lucide-mail')).to_have_count(0)
        expect(red.locator('article .reply input')).to_have_count(2)
        clip = red.locator('.card-status video')
        clip.evaluate('video => { video.pause(); video.currentTime = video.duration / 2 }')
        red.wait_for_function('!document.querySelector(".card-status video").seeking')
        assert clip.evaluate('video => Math.abs(video.currentTime - video.duration / 2) < 0.2')
        clip.evaluate('video => { video.currentTime = video.duration - 0.1; return video.play() }')
        expect(button(red, 'Play video')).to_be_visible()
        play_inline(red)
        rows = red.request.get(endpoint + '?as=red').json()
        photo = next(row for row in rows if row['text'] == 'Our photo')
        video = next(row for row in rows if row['kind'] == 'video')
        assert video['text'] == ''
        assert red.request.patch(endpoint + '?as=red', data={'id': video['id'], 'emoji': '❤️'}).status == 400
        assert red.request.delete(endpoint + '?as=red&id=' + video['id']).status == 403
        sample = red.request.get(url + video['url'], headers={'Range': 'bytes=0-15'})
        assert sample.status == 206 and sample.body() == (root / 'public/flower.mp4').read_bytes()[:16]
        assert sample.headers['content-type'] == 'video/mp4' and sample.headers['accept-ranges'] == 'bytes'
        end = red.request.get(url + video['url'], headers={'Range': 'bytes=-16'})
        assert end.status == 206 and end.body() == (root / 'public/flower.mp4').read_bytes()[-16:]
        assert red.request.get(url + video['url'], headers={'Range': 'bytes=99999999-'}).status == 416
        assert red.request.get(url + photo['url']).body() == (root / 'public/sunset.webp').read_bytes()
        assert red.request.delete(endpoint + '?as=red&id=' + photo['id']).status == 403
        assert blue.request.patch(endpoint + '?as=blue', data={'id': photo['id'], 'emoji': '❤️'}).status == 400
        assert blue.request.patch(endpoint + '?as=blue', data={'id': photo['id'], 'reply': 'Self'}).status == 400
        for invalid in ['   ', 'a' * 601, 1]:
            assert red.request.patch(endpoint + '?as=red', data={'id': photo['id'], 'reply': invalid}).status == 400

        card = red.locator('.card-message')
        for item, reply in [(card, 'You made my day!'), (status, 'Love this video!')]:
            field = item.locator('.reply input')
            submit = button(item, 'Send reply')
            expect(submit).to_be_disabled()
            field.fill(reply)
            submit.click()
            expect(item.locator('.sent-reply p')).to_have_text(reply)
        button(status, 'Previous status').tap()
        expect(status.locator('.sent-reply')).to_have_count(0)
        status.get_by_label('Reply to status').fill('What a sunset!')
        status.get_by_label('Reply to status').press('Enter')
        expect(status.locator('.sent-reply p')).to_have_text('What a sunset!')
        button(status, 'Show status 2').tap()
        expect(status.locator('.sent-reply p')).to_have_text('Love this video!')
        button(card, 'Remove reply').click()
        card.get_by_label('Reply to message').fill('My reply')
        card.get_by_label('Reply to message').press('Enter')
        button(card, 'Edit reply').click()
        card.get_by_label('Reply to message').fill('Edited reply 💗')
        button(card, 'Send reply').click()
        expect(card.locator('.sent-reply')).to_have_text('Edited reply 💗')
        mine(blue)
        expect(blue.locator('.card-message .response p')).to_have_text('Edited reply 💗', timeout=10000)
        expect(blue.locator('.response .emoji, .response .jewel')).to_have_count(0)
        expect(blue.get_by_text('Love this video!')).to_be_visible()
        button(blue, 'Previous status').click()
        expect(blue.get_by_text('What a sunset!')).to_be_visible()
        blue.keyboard.press('ArrowRight')
        expect(blue.get_by_text('Love this video!')).to_be_visible()
        button(status, 'Edit reply').click()
        status.get_by_label('Reply to status').fill('New reply')
        status.get_by_label('Reply to status').press('Enter')
        expect(blue.locator('.card-status .response p')).to_have_text('New reply', timeout=10000)
        button(status, 'Remove reply').click()
        expect(status.get_by_label('Reply to status')).to_be_visible()
        expect(blue.locator('.card-status .response')).to_have_count(0, timeout=10000)
        remove(blue, 'Status')
        assert red.request.get(url + video['url']).status == 404
        expect(blue.get_by_text('What a sunset!')).to_be_visible()
        expect(red.locator('.status-count')).to_have_text('1 / 1', timeout=10000)
        expect(red.get_by_text('Our photo')).to_be_visible()
        remove(blue, 'Status')
        assert red.request.get(url + photo['url']).status == 404
        send(blue, 'Link', link='https://youtu.be/AbCde12_f-3?si=omit&t=1m14s')
        expect(red.locator('iframe')).to_have_attribute('src', 'https://www.youtube-nocookie.com/embed/AbCde12_f-3?playsinline=1&enablejsapi=1&start=74' + youtube_origin, timeout=10000)
        for page in [red, blue]:
            expect_frame_size(page, 4/3)
        check_mobile_frame(browser, 'Blue', blue_code, 2)
        check_mobile_frame(browser, 'Red', red_code, 3)
        expect(red.get_by_role('link', name='Open on YouTube')).to_have_attribute('href', 'https://www.youtube.com/watch?v=AbCde12_f-3&t=74')
        expect(red.locator('.card-status .reactions, .card-status video')).to_have_count(0)
        expect(red.get_by_label('Reply to status')).to_be_visible()
        expect(blue.get_by_text('Love this video!')).to_have_count(0)
        button(blue, 'Add status').click()
        dialog.get_by_label('Link URL').fill('https://youtu.be/AbCde12_f-3')
        expect(blue.locator('iframe')).to_have_count(1)
        expect(dialog.locator('iframe')).to_be_visible()
        button(dialog, 'Close').click()
        expect_frame_size(blue, 4/3)
        send(blue, 'Link', link='example.com/sunday')
        expect(blue.locator('.link-card')).to_have_attribute('href', 'https://example.com/sunday')
        expect(red.locator('.status-count')).to_have_text('1 / 2', timeout=10000)
        red.bring_to_front()
        red.locator('iframe').scroll_into_view_if_needed()
        red.locator('iframe').element_handle().content_frame().evaluate("""parent.postMessage(JSON.stringify({
            event: 'infoDelivery', info: {playerState: 0}}), '*')""")
        expect(red.locator('.link-card')).to_have_attribute('target', '_blank')
        button(blue, 'Previous status').click()
        remove(blue, 'Status')
        expect(red.locator('.status-count')).to_have_text('1 / 1', timeout=10000)
        expect(red.locator('.link-card')).to_have_attribute('href', 'https://example.com/sunday')
        remove(blue, 'Status')
        send(blue, 'Link', link='https://www.instagram.com/reels/SomeCode_10/?igsh=private')
        expect(red.locator('iframe')).to_have_attribute('src', 'https://www.instagram.com/reel/SomeCode_10/embed/', timeout=10000)
        expect(red.get_by_role('link', name='Open on Instagram')).to_have_attribute('href', 'https://www.instagram.com/reel/SomeCode_10/')
        expect(blue.locator('iframe')).to_have_attribute('src', 'https://www.instagram.com/reel/SomeCode_10/embed/')
        sizes(blue)
        send(blue, 'Photo', 'Our photo', 'sunset.webp')
        send(blue, 'Text', 'Thinking of you')
        send(blue, 'Text', 'One more')
        expect(red.locator('.status-count')).to_have_text('1 / 4', timeout=10000)
        rows = red.request.get(endpoint + '?as=red').json()
        assert [r['kind'] for r in rows] == ['message', 'link', 'photo', 'text', 'text']
        photo = rows[2]
        stop(server)
        rotated = f'5{secrets.randbelow(1000):03}'
        server = start(rotated, red_code)
        assert blue.request.get(endpoint + '?as=blue').status == 401
        assert blue.request.post(endpoint, data={'heart': 'blue', 'passcode': blue_code}).status == 401
        blue.reload()
        red.reload()
        login(blue, 'Blue', rotated)
        login(red, 'Red', red_code)
        expect(red.locator('.status-count')).to_have_text('1 / 4')
        expect(red.locator('.card-status iframe')).to_have_attribute('src', 'https://www.instagram.com/reel/SomeCode_10/embed/')
        assert red.request.get(url + photo['url']).body() == (root / 'public/sunset.webp').read_bytes()
        mine(blue)
        expect(blue.locator('.card-message .response .emoji')).to_have_count(0)
        expect(blue.get_by_text('Edited reply 💗')).to_be_visible()
        expect(blue.get_by_text('One more')).to_be_visible()
        button(red, 'Next status').tap()
        button(red, 'Pause statuses').tap()
        expect(red.get_by_text('Our photo')).to_be_visible()
        # A real touch swipe and edge tap move exactly one slide each.
        client = red.context.new_cdp_session(red)
        for op, x in [('touchStart', 250), ('touchMove', 155), ('touchMove', 85), ('touchEnd', 0)]:
            client.send('Input.dispatchTouchEvent', {'type': op, 'touchPoints': [{'x': x, 'y': 325}] if x else []})
        expect(status.locator('.status-note')).to_have_text('Thinking of you')
        status.locator('.status-note').tap(position={'x': 312, 'y': 100})
        expect(status.locator('.status-note')).to_have_text('One more')
        button(red, 'Next status').tap()
        expect(red.locator('.status-count')).to_have_text('1 / 4')
        for _ in range(4):
            remove(blue, 'Status')
        remove(blue, 'Message')
        expect(red.locator('.empty-space p')).to_have_count(1, timeout=10000)
        expect(red.locator('article')).to_have_count(0)
        expect(blue.locator('.add-item')).to_have_count(2)
        assert red.request.get(url + photo['url']).status == 404

        # Swap roles, change the source before sending, then finish a real video.
        blue.get_by_role('tab').first.click()
        mine(red)
        button(red, 'Add status').click()
        composer = red.get_by_role('dialog')
        composer.get_by_label('Link URL').fill('https://youtu.be/AbCde12_f-3')
        button(composer, 'Video').click()
        expect(composer.locator('iframe')).to_have_count(0)
        composer.locator('input[type=file]').set_input_files(root / 'public/flower.mp4')
        expect(composer.locator('video')).to_be_visible()
        button(composer, 'Send to Mrs').click()
        expect(composer).to_have_count(0)
        expect(red.locator('.add-item')).to_have_count(1)
        expect(blue.locator('article')).to_have_count(1, timeout=10000)
        for page in [red, blue]:
            expect(page.locator('iframe')).to_have_count(0)
            play_inline(page)
        expect(blue.locator('.reactions')).to_have_count(0)
        expect(blue.get_by_label('Reply to status')).to_be_visible()
        blue.locator('video').evaluate('video => video.pause()')
        raw_status = 'A second status\n  Two spaces ✨'
        raw_message = '  My message\n<Hello> 💗  '
        send(red, 'Text', raw_status, partner='Blue')
        send(red, 'Message', raw_message, partner='Blue')
        blue.bring_to_front()
        expect(blue.locator('.status-count')).to_have_text('1 / 2', timeout=10000)
        blue.locator('video').evaluate('video => { video.currentTime = video.duration - 0.1; return video.play() }')
        for page in [red, blue]:
            expect(page.locator('.status-note')).to_be_visible()
            expect(page.locator('.letter p')).to_be_visible(timeout=10000)
            assert page.locator('.status-note').text_content() == raw_status
            assert page.locator('.letter').text_content() == raw_message
            expect(page.locator('article .lucide-heart, article .lucide-mail, .status-note svg, .letter svg, .reactions')).to_have_count(0)
        expect(blue.get_by_label('Reply to message')).to_be_visible()

        red.reload()
        expect(red.get_by_role('radio')).to_have_count(2)
        expect(red.get_by_label('Passcode', exact=True)).to_have_value('')
        assert red.request.get(endpoint + '?as=red').status == 401
        login(red, 'Red', red_code)
        context = red.context
        reopened = context.new_page()
        red.close()
        reopened.goto(url)
        expect(reopened.get_by_role('radio')).to_have_count(2)
        expect(reopened.locator('article')).to_have_count(0)
        for _ in range(6):
            assert reopened.request.post(endpoint, data={'heart': 'red', 'passcode': '1234'}).status == 401
        assert reopened.request.post(endpoint, data={'heart': 'red', 'passcode': '1234'}).status == 429
        blue.reload()
        expect(blue.get_by_role('radio')).to_have_count(2)
        assert not errors, errors
        browser.close()
        print('PASS: four-digit login, refresh, close, centered mobile layout, two boxes, schema upgrade, mixed status carousel, swipe, auto-advance, full-width video, touch playback, embeds, replies, deletion, rotation, persistence, 320-1440px.')
finally:
    stop(server)
    storage.cleanup()
