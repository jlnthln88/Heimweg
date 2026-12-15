"""Four independent phones with simulated GPS and a synthetic microphone."""
import math
import os
import struct
import tempfile
import wave
from playwright.sync_api import sync_playwright, expect

def phone(browser, latitude, automatic=False):
    # Use isolated browser profiles and synthetic GPS.
    url = 'http://localhost:' + str(int(os.environ.get('PORT','3000')))
    page = browser.new_page(viewport=dict(width=375, height=800), has_touch=True,
                            permissions=['geolocation','microphone'],
                            geolocation=dict(latitude=latitude, longitude=13))
    page.test_latitude = latitude
    page.set_default_timeout(12000)
    page.on('pageerror', lambda e: print('Page error:', e))
    page.route('https://tile.openstreetmap.org/**', lambda route: route.abort())
    # Count decoded non-silent frames scheduled for playback and track mic release.
    page.add_init_script("""
        window.WebSocket = class extends WebSocket {
            constructor(...args) {
                super(...args)
                window.testSocket = this
            }
        }
        window.framesPlayed = 0
        window.audioStarts = []
        const mediaPlay = HTMLMediaElement.prototype.play
        HTMLMediaElement.prototype.play = function(...args) {
            audioStarts.push(this.id)
            return mediaPlay.apply(this, args)
        }
        window.mics = []
        window.torchTest = {calls: 0, on: false, deny: false}
        const start = AudioBufferSourceNode.prototype.start
        AudioBufferSourceNode.prototype.start = function(...args) {
            audioStarts.push('Web Audio')
            start.apply(this,args)
            if (this.loop && this.buffer?.duration === 6 &&
                this.buffer.getChannelData(0).some(x => Math.abs(x) > 0.9)) {
                window.radarPlaying = true
                this.addEventListener('ended', () => { window.radarPlaying = false })
            }
            if (this.buffer?.sampleRate === 16000 &&
                this.buffer.getChannelData(0).some(x => Math.abs(x) > 0.01))
                window.framesPlayed++
        }
        const mic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
        navigator.mediaDevices.getUserMedia = async options => {
            if (options.video) {
                torchTest.calls++
                if (torchTest.deny) throw new DOMException('Denied', 'NotAllowedError')
                const track = {
                    getCapabilities: () => ({torch: true}),
                    getSettings: () => ({torch: torchTest.on}),
                    async applyConstraints({advanced}) { torchTest.on = advanced[0].torch },
                    stop() { torchTest.on = false }
                }
                return {getTracks: () => [track], getVideoTracks: () => [track]}
            }
            const stream = await mic(options)
            window.mics.push(...stream.getAudioTracks())
            return stream
        }
    """)
    if automatic:
        page.add_init_script("""
            window.batteryTest = Object.assign(new EventTarget(), {level: 0.81, charging: false})
            Object.defineProperty(navigator, 'getBattery', {value: async () => batteryTest})
        """)
    else:
        page.add_init_script("Object.defineProperty(navigator, 'getBattery', {value: undefined})")
    response = page.goto(url + ('/?from=old#' + 'a'*64 if automatic else ''))
    assert response.ok, f"Startseite nicht erreichbar (HTTP {response.status})"
    assert page.locator('#home img').evaluate('img => img.naturalWidth > 0')
    expect(page.locator('.notice')).to_have_text('Bildschirm nicht schließen, sonst keine Standortübertragung.')
    assert page.evaluate("getComputedStyle(document.documentElement).colorScheme") == "dark"
    if automatic:
        page.click('#lightTest')
        expect(page.locator('#lightHint')).to_contain_text('Lichttest läuft')
        assert page.evaluate('torchTest.on')
        page.click('#lightTest')
        assert not page.evaluate('torchTest.on')
    assert page.evaluate('!window.testSocket')
    expect(page.locator('#privacy')).to_contain_text('Private Familiengruppe')
    expect(page.locator('#createFamily')).to_be_visible()
    expect(page.locator('#start')).to_be_hidden()
    expect(page.locator('#joinFamily')).to_be_hidden()
    expect(page.locator('#pairCode,#pairNumber')).to_have_count(0)
    if automatic:
        page.evaluate('''() => {
            Object.defineProperty(navigator, 'share', {configurable:true, value:async data => {window.shared = data}})
        }''')
        page.click('#inviteApp')
        assert page.evaluate('shared.url') == url + '/'
        assert page.evaluate('!window.testSocket')
        assert 'private Familie' in page.evaluate('shared.text')
    return page


def invitation(host):
    host.evaluate("""() => {
        window.shared = null
        Object.defineProperty(navigator,'share',{configurable:true,value:async data => { window.shared = data }})
    }""")
    expect(host.locator('#pairShare')).to_be_visible(timeout=12000)
    host.click('#pairShare')
    link = host.evaluate('shared.url')
    assert link.startswith(host.evaluate('location.origin')+'/#familie=')
    assert 'Einladung annehmen' in host.evaluate('shared.text')
    return link


def request_pair(guest, link):
    guest.goto(link)
    expect(guest.locator('#joinFamily')).to_be_visible()
    assert guest.evaluate("!location.hash && !group")
    expect(guest.locator('#start')).to_be_hidden()
    guest.click('#joinFamily')


def pair(host,guest,deny=False):
    host.click('#addDevice')
    link = invitation(host)
    # Model the phone suspending its socket while sharing via a messenger.
    host.evaluate("""() => {
        Object.defineProperty(document,'hidden',{value:true,configurable:true})
        document.dispatchEvent(new Event('visibilitychange'))
    }""")
    request_pair(guest,link)
    expect(guest.locator('#pairTitle')).to_have_text('Anfrage gesendet',timeout=12000)
    host.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
    expect(host.locator('#pairTitle')).to_have_text('Handy freigeben?',timeout=12000)
    expect(guest.locator('#start')).to_be_hidden()
    assert guest.evaluate('!group && !mics.length && !audioStarts.length')
    if deny:
        host.click('#pairCancel')
        expect(guest.locator('#pairTitle')).to_have_text('Nicht gekoppelt')
        guest.click('#pairCancel')
        request_pair(guest,link)
        expect(guest.locator('#pairTitle')).to_have_text('Nicht gekoppelt')
        guest.click('#pairCancel')
        expect(guest.locator('#start')).to_be_hidden()
        return
    host.click('#pairApprove')
    expect(host.locator('#pairTitle')).to_have_text('Handy freigegeben')
    expect(guest.locator('#pairTitle')).to_have_text('Handy gekoppelt')
    for page in (host,guest):
        page.click('#pairCancel')
    expect(guest.locator('#addDevice')).to_be_hidden()
    expect(guest.locator('#start')).to_be_visible()


def found(page):
    page.click('#createFamily')
    expect(page.locator('#pairShare')).to_be_visible(timeout=12000)
    page.evaluate("""() => {
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async url => {window.copied=url}}})
    }""")
    page.click('#pairCopy')
    expect(page.locator('#pairFeedback')).to_contain_text('Einladung kopiert')
    assert page.evaluate("copied.startsWith(location.origin+'/#familie=')")
    page.click('#pairCancel')
    expect(page.locator('#addDevice')).to_be_visible()


def start(page, name, automatic=False):
    url = page.evaluate('location.origin')
    page.reload()
    expect(page.locator('#start')).to_be_visible()
    assert page.evaluate('!window.testSocket && !mics.length && !audioStarts.length')
    if name:
        page.fill('#nickname',name)
    # Browser contexts can have been open for more than 20 seconds during
    # the invitation scenarios. Simulate a fresh GPS fix when walking starts.
    page.context.set_geolocation(dict(latitude=page.test_latitude,longitude=13))
    page.click('#start')
    if automatic:
        page.evaluate('''() => {
            Object.defineProperty(navigator, 'share', {value:undefined})
            Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText:async url => {window.copied=url}}})
        }''')
        page.click('#inviteApp')
        expect(page.locator('#inviteHint')).to_contain_text('Adresse kopiert')
        assert page.evaluate('copied') == url + '/'
        page.click('#inviteDone')
        page.evaluate("Object.defineProperty(navigator,'clipboard',{value:undefined})")
        page.click('#inviteApp')
        expect(page.locator('#appURL')).to_have_value(url + '/')
        page.click('#inviteDone')
        print('Generic app sharing only uses the public address', flush=True)
    expect(page.locator('.notice')).to_be_visible()
    return page


def hold(page):
    page.locator('#talk').hover()
    page.mouse.down()
    expect(page.locator('#talk')).to_have_attribute('data-mode', 'send', timeout=10000)


def check_mic_off(page):
    assert page.evaluate('mics.length > 0 && mics.every(t => t.readyState === "ended")')


def talk(sender, receiver):
    before = receiver.evaluate('framesPlayed')
    hold(sender)
    expect(receiver.locator('#talk')).to_have_attribute('data-mode', 'listen')
    for _ in range(50):
        if receiver.evaluate('framesPlayed') >= before + 4:
            break
        receiver.wait_for_timeout(100)
    assert receiver.evaluate('framesPlayed') >= before + 4, 'Kein Ton angekommen'
    sender.mouse.up()
    check_mic_off(sender)
    expect(sender.locator('#voiceHint')).to_have_attribute('data-kind','arrived', timeout=5000)
    expect(receiver.locator('#talk')).to_have_attribute('data-mode', 'idle')
    print('Audio and microphone release OK', flush=True)


def check_battery(a, b):
    expect(a.locator('#ownBattery')).to_have_text('Akku 81 %')
    expect(b.locator('.peer .value')).to_have_text('Akku 81 %')
    a.evaluate("batteryTest.level = 0.17; batteryTest.dispatchEvent(new Event('levelchange'))")
    expect(b.locator('.peer .value')).to_have_text('Akku 17 %')
    expect(b.locator('.peer .value')).to_have_attribute('data-low', '')
    a.evaluate("batteryTest.charging = true; batteryTest.dispatchEvent(new Event('chargingchange'))")
    expect(b.locator('.peer .value')).to_have_text('Akku 17 % · lädt')
    expect(a.locator('.peer .value')).to_have_text('Keine Akkuangabe')
    b.click('#editBattery')
    b.fill('#percent', '105')
    b.click('#batteryForm [type=submit]')
    expect(b.locator('#batteryDialog')).to_be_visible()
    b.fill('#percent', '64')
    b.click('#batteryForm [type=submit]')
    expect(a.locator('.peer .value')).to_have_text('Akku 64 %')
    expect(a.locator('.peer .stamp')).to_contain_text('Manuell')
    b.click('#editBattery')
    b.click('#clearBattery')
    expect(a.locator('.peer .value')).to_have_text('Keine Akkuangabe')
    expect(a.locator('.peer .stamp')).to_be_empty()
    print('Battery and screen notice OK', flush=True)


def check_alarm_audio(page):
    # No test tap or other interaction on the receiving phone.
    audio = page.locator('#alarmSound')
    for _ in range(50):
        if audio.evaluate('el => el.currentTime > 0.25 && !el.paused'):
            break
        page.wait_for_timeout(100)
    assert audio.evaluate('''(el) => el.loop && !el.paused && !el.muted &&
                          el.volume === 1 && el.currentTime > 0.25 && el.duration === 6''')
    print('Automatic full-volume SOS playback OK', flush=True)


def check_quiet_connection(a, b):
    for page in (a, b):
        expect(page.locator('#statusText')).to_have_text('● 2 verbunden', timeout=10000)
        expect(page.locator('#talk')).to_have_attribute('data-mode', 'idle')
        assert page.evaluate('audioStarts') == [], 'Ton beim Verbinden gestartet'
        assert page.evaluate('mics.length === 0')


def check_simulated_call(page):
    page.tap('#simulate')
    expect(page.locator('#simulate')).to_contain_text('Abbrechen')
    page.tap('#simulate')
    assert page.locator('#ringSound').evaluate('el => el.paused')
    page.tap('#simulate')
    page.wait_for_timeout(6000)
    expect(page.locator('#callScreen')).to_be_hidden()
    expect(page.locator('#acceptCall')).to_be_visible(timeout=3000)
    expect(page.locator('#callerName')).to_have_text('Zuhause')
    page.tap('#acceptCall')
    assert page.locator('#ringSound').evaluate('el => el.paused')
    expect(page.locator('#callStatus')).to_have_text('00:01')
    page.tap('#endCall')
    expect(page.locator('#callScreen')).to_be_hidden()
    assert page.evaluate('mics.length === 0 && !audioStarts.includes("alarmSound")')
    print('Local simulated call, answer and hang up OK', flush=True)


def check_blocked_autoplay(a, b):
    # No interaction on the receiving device since joining, even for audio setup.
    b.evaluate("""() => {
        document.querySelector('#alarmSound').play = async () => {
            throw new DOMException('Denied', 'NotAllowedError')
        }
    }""")
    a.click('#sos')
    b.wait_for_selector('#ack')
    for _ in range(50):
        if b.evaluate('window.radarPlaying && ctx.state === "running"'):
            break
        b.wait_for_timeout(100)
    assert b.evaluate('window.radarPlaying && ctx.state === "running"')
    b.click('#ack')
    for _ in range(50):
        if not b.evaluate('window.radarPlaying'):
            break
        b.wait_for_timeout(100)
    assert b.evaluate('window.radarPlaying === false')
    expect(a.locator('#feedback')).to_contain_text('Persönlich bestätigt · Kim')
    a.click('#lightOff')
    b.evaluate("delete document.querySelector('#alarmSound').play")
    print('Web Audio takes over when autoplay is denied and stops on confirmation', flush=True)


def check_group(a, b, c):
    # The initial simulated GPS measurements can now be over 20 seconds old.
    a.context.set_geolocation(dict(latitude=52.0001,longitude=13))
    b.context.set_geolocation(dict(latitude=52.0011,longitude=13))
    c.context.set_geolocation(dict(latitude=52.0021,longitude=13))
    start(c,'Lou')
    for page in (a, b, c):
        expect(page.locator('#statusText')).to_have_text('● 3 verbunden')
        expect(page.locator('#people article')).to_have_count(3)
        expect(page.locator('path.leaflet-interactive')).to_have_count(3)
        assert page.evaluate('audioStarts') == []
        assert page.evaluate('document.body.scrollWidth <= innerWidth')
    expect(a.locator('.peer .name')).to_have_text(['Kim','Lou'])
    assert sorted(c.locator('.peer .name').all_text_contents()) == ['Kim','Sam']
    hold(c)
    for listener in (a,b):
        for _ in range(50):
            if listener.evaluate('framesPlayed') >= 4:
                break
            listener.wait_for_timeout(100)
        assert listener.evaluate('framesPlayed') >= 4
        expect(listener.locator('#talkLabel')).to_contain_text('Lou')
    c.mouse.up()
    check_mic_off(c)
    expect(c.locator('#voiceHint')).to_have_attribute('data-kind','arrived')
    c.click('#sos')
    for listener in (a,b):
        expect(listener.locator('#alertFrom')).to_have_text('SOS von Lou')
        check_alarm_audio(listener)
    expect(c.locator('#feedback')).to_contain_text('2/2')
    b.click('#ack')
    expect(c.locator('#feedback')).to_contain_text('Persönlich bestätigt · Kim')
    assert a.locator('#alarmSound').evaluate('el => !el.paused')
    a.click('#ack')
    expect(c.locator('#feedback')).to_contain_text('Persönlich bestätigt · Sam, Kim')
    c.click('#stop')
    for page in (a,b):
        expect(page.locator('#statusText')).to_have_text('● 2 verbunden')
        expect(page.locator('path.leaflet-interactive')).to_have_count(2)
        expect(page.locator('.peer')).to_have_count(1)
    expect(c.locator('#home')).to_be_visible()
    print('Group map, live speech, SOS, receipts and leave OK', flush=True)


def check_android_mic(sender, receiver):
    # Simulate the first Android permission dialog interrupting the gesture.
    sender.add_init_script("""
        Object.defineProperty(navigator,'userAgent',{value:'Android Chrome'})
        const query = navigator.permissions.query.bind(navigator.permissions)
        navigator.permissions.query = async opts => opts.name === 'microphone'
           ? {state:'prompt'} : query(opts)
        const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
        let denied = true
        navigator.mediaDevices.getUserMedia = async opts => {
            if (denied) {
                denied = false
                throw new DOMException('Denied','NotAllowedError')
            }
            if (!mics.length) {
                window.dispatchEvent(new Event('blur'))
                await new Promise(resolve => setTimeout(resolve,200))
            }
            return capture(opts)
        }
    """)
    before = receiver.evaluate('framesPlayed')
    start(sender,'Kim')
    expect(sender.locator('#talk')).to_have_attribute('data-mode','permit')
    sender.tap('#talk')
    expect(sender.locator('#micHelp')).to_contain_text('Android')
    sender.tap('#talk')
    expect(sender.locator('#talk')).to_have_attribute('data-mode','idle')
    check_mic_off(sender)
    assert receiver.evaluate('framesPlayed') == before
    # Hold the real touch target using Chromium's touch input.
    button = sender.locator('#talk')
    button.scroll_into_view_if_needed()
    box = button.bounding_box()
    touch = sender.context.new_cdp_session(sender)
    point = dict(x=box['x']+box['width']/2, y=box['y']+box['height']/2)
    touch.send('Input.dispatchTouchEvent',dict(type='touchStart',touchPoints=[point]))
    try:
        expect(button).to_have_attribute('data-mode','send')
        expect(sender.locator('#voiceHint')).to_have_attribute('data-kind','arrived')
    finally:
        touch.send('Input.dispatchTouchEvent',dict(type='touchEnd',touchPoints=[]))
        touch.detach()
    check_mic_off(sender)
    assert receiver.evaluate('framesPlayed') > before
    expect(receiver.locator('#talk')).to_have_attribute('data-mode','idle')
    print('Mic denial, permission interrupted by blur and touch-to-talk recovery OK', flush=True)


def check_session(browser):
    a = phone(browser, 52, automatic=True)
    b = phone(browser, 52.001)
    c = phone(browser, 52.002)
    outsider = phone(browser, 48)
    found(a)
    found(outsider)
    pair(a,b,deny=True)
    pair(a,b)
    pair(a,c)
    print('Pairing requires approval, a rejected invitation cannot be reused', flush=True)
    start(outsider,'Sam')
    start(a,'Sam',automatic=True)
    expect(a.locator('#statusText')).to_have_text('Nur du hier')
    start(b,'Kim')
    for page in (a, b):
        expect(page.locator('path.leaflet-interactive')).to_have_count(2, timeout=10000)
    check_quiet_connection(a, b)
    for page in (a,b):
        page.context.set_geolocation(dict(latitude=page.test_latitude+0.00005,longitude=13))
    # Keep both WebSockets open and keep server membership intact, but
    # drop encrypted traffic in one direction, as on a stalled mobile link.
    b.evaluate("""() => {
        testSocket.send = function(data) {
            if (typeof data === "string") WebSocket.prototype.send.call(this, data)
        }
    }""")
    for page in (a,b):
        expect(page.locator('#alone')).to_be_visible(timeout=14500)
        expect(page.locator('.peer')).to_have_count(0)
        expect(page.locator('path.leaflet-interactive')).to_have_count(1)
    b.evaluate('delete testSocket.send')
    check_quiet_connection(a,b)
    print('One-way failure detected on both open sockets and recovered', flush=True)
    b.evaluate('testSocket.close()')
    expect(a.locator('#statusText')).to_have_text('Nur du hier')
    check_quiet_connection(a, b)
    b.evaluate("""() => {
        Object.defineProperty(document,'hidden',{value:true,configurable:true})
        document.dispatchEvent(new Event('visibilitychange'))
    }""")
    expect(a.locator('#statusText')).to_have_text('Nur du hier')
    expect(a.locator('.peer')).to_have_count(0)
    b.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
    check_quiet_connection(a,b)
    print('Silent join, reconnect and background/resume OK on both devices', flush=True)
    check_simulated_call(a)
    assert b.evaluate('audioStarts') == []
    check_blocked_autoplay(a, b)
    check_battery(a, b)
    for page in (a,b):
        page.evaluate('audioStarts.length = 0')
    check_group(a,b,c)
    expect(outsider.locator('#statusText')).to_have_text('Nur du hier')
    assert outsider.evaluate('!group.active().length && !audioStarts.length && !pending')
    expect(outsider.locator('.peer')).to_have_count(0)
    print('Unrelated family receives no position, voice or SOS', flush=True)
    outsider.close()
    b.evaluate('ctx.suspend()')
    b.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(b.locator('#talk')).to_have_attribute('data-mode','idle')
    expect(a.locator('#talk')).to_have_attribute('data-mode','idle')
    a.click('#outputOpen')
    expect(a.locator('#outputDialog')).to_be_visible()
    a.click('#outputDone')
    talk(a, b)
    talk(b, a)
    check_android_mic(b, a)
    hold(b)
    a.click('#sos')
    b.wait_for_selector('#ack')
    check_alarm_audio(b)
    check_mic_off(b)
    b.mouse.up()
    expect(a.locator('#lightState')).to_contain_text('SOS-Licht aktiv')
    assert a.evaluate('torchTest.on')
    assert b.evaluate('torchTest.calls') == 0
    a.click('#lightOff')
    assert not a.evaluate('torchTest.on')
    expect(a.locator('#feedback')).to_contain_text('1/1')
    b.click('#ack')
    assert b.locator('#alarmSound').evaluate('el => el.paused')
    expect(a.locator('#feedback')).to_contain_text('Persönlich bestätigt · Kim')
    expect(a.locator('#talk')).to_have_attribute('data-mode','idle')
    b.evaluate('torchTest.deny = true')
    b.click('#sos')
    expect(b.locator('#lightState')).to_contain_text('Kamerazugriff fehlt')
    check_alarm_audio(a)
    a.click('#ack')
    expect(b.locator('#feedback')).to_contain_text('Persönlich bestätigt · Sam')
    expect(a.locator('#talk')).to_have_attribute('data-mode','idle')
    hold(a)
    b.click('#stop')
    expect(a.locator('#statusText')).to_have_text('Nur du hier')
    check_mic_off(a)
    expect(a.locator('.peer')).to_have_count(0)
    a.mouse.up()
    b.click('#familyOptions summary')
    b.click('#forgetDevice')
    b.click('#confirmForget')
    expect(b.locator('#createFamily')).to_be_visible()
    expect(b.locator('#start')).to_be_hidden()
    print('SOS and disconnect during speech OK', flush=True)


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    path = os.path.join(tmp, 'mic.wav')
    with wave.open(path, 'wb') as sound:
        sound.setparams((1, 2, 48000, 0, 'NONE', ''))
        sound.writeframes(b''.join(struct.pack('<h', int(12000*math.sin(2*math.pi*i/80)))
                                   for i in range(48000)))
    browser = p.chromium.launch(executable_path='/usr/bin/chromium',
        args=['--mute-audio', '--use-fake-device-for-media-stream',
              '--use-file-for-fake-audio-capture='+path])
    check_session(browser)
    browser.close()
