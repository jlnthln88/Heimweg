"""Two independent phones with simulated GPS and a synthetic microphone."""
import math
import os
import struct
import tempfile
import wave
from playwright.sync_api import sync_playwright, expect

def phone(browser, url, latitude, automatic=False):
    page = browser.new_page(viewport=dict(width=375, height=800), has_touch=True,
                            permissions=['geolocation','microphone'],
                            geolocation=dict(latitude=latitude, longitude=13))
    page.set_default_timeout(12000)
    page.on('pageerror', lambda e: print('Page error:', e))
    page.route('https://tile.openstreetmap.org/**', lambda route: route.abort())
    # Count decoded non-silent frames scheduled for playback and track mic release.
    page.add_init_script("""
        window.framesPlayed = 0
        window.mics = []
        window.torchTest = {calls: 0, on: false, deny: false}
        const start = AudioBufferSourceNode.prototype.start
        AudioBufferSourceNode.prototype.start = function(...args) {
            start.apply(this,args)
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
    response = page.goto(url)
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
    page.click('#start')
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
    expect(receiver.locator('#talk')).to_have_attribute('data-mode', 'idle')
    print('Audio and microphone release OK', flush=True)


def check_battery(a, b):
    expect(a.locator('#ownBattery')).to_have_text('Akku 81 %')
    expect(b.locator('#peerBattery')).to_have_text('Akku 81 %')
    a.evaluate("batteryTest.level = 0.17; batteryTest.dispatchEvent(new Event('levelchange'))")
    expect(b.locator('#peerBattery')).to_have_text('Akku 17 %')
    expect(b.locator('#peerBattery')).to_have_attribute('data-low', '')
    a.evaluate("batteryTest.charging = true; batteryTest.dispatchEvent(new Event('chargingchange'))")
    expect(b.locator('#peerBattery')).to_have_text('Akku 17 % · lädt')
    expect(a.locator('#peerBattery')).to_have_text('Keine Akkuangabe')
    b.click('#editBattery')
    b.fill('#percent', '105')
    b.click('#batteryForm [type=submit]')
    expect(b.locator('#batteryDialog')).to_be_visible()
    b.fill('#percent', '64')
    b.click('#batteryForm [type=submit]')
    expect(a.locator('#peerBattery')).to_have_text('Akku 64 %')
    expect(a.locator('#peerPower .stamp')).to_contain_text('Manuell')
    b.click('#editBattery')
    b.click('#clearBattery')
    expect(a.locator('#peerBattery')).to_have_text('Keine Akkuangabe')
    expect(a.locator('#peerPower .stamp')).to_be_empty()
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


def check_session(browser):
    a = phone(browser, os.environ.get('HEIMWEG_TEST_URL','http://localhost:3000'), 52, automatic=True)
    b = phone(browser, a.evaluate('link'), 52.001)
    for page in (a, b):
        expect(page.locator('path.leaflet-interactive')).to_have_count(2, timeout=10000)
        expect(page.locator('#talk')).to_have_attribute('data-mode', 'idle')
        assert page.evaluate('mics.length === 0')
    check_battery(a, b)
    talk(a, b)
    talk(b, a)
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
    a.get_by_text('SOS auf dem anderen Gerät eingegangen.').wait_for()
    b.click('#ack')
    assert b.locator('#alarmSound').evaluate('el => el.paused')
    a.get_by_text('SOS persönlich bestätigt.').wait_for()
    expect(a.locator('#talk')).to_have_attribute('data-mode','idle')
    b.evaluate('torchTest.deny = true')
    b.click('#sos')
    expect(b.locator('#lightState')).to_contain_text('Kamerazugriff fehlt')
    check_alarm_audio(a)
    a.click('#ack')
    b.get_by_text('SOS persönlich bestätigt.').wait_for()
    expect(a.locator('#talk')).to_have_attribute('data-mode','idle')
    hold(a)
    b.click('#stop')
    a.get_by_text('Warte auf Verbindung').wait_for()
    check_mic_off(a)
    expect(a.locator('#peerBattery')).to_have_text('Akku –')
    a.mouse.up()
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
