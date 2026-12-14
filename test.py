import os
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--mute-audio'])
 def phone(url,x):
  a=b.new_page(viewport=dict(width=375,height=800),permissions=['geolocation'],geolocation=dict(latitude=x,longitude=13))
  a.set_default_timeout(4000)
  a.on('pageerror',lambda e: print(e))
  a.route('https://tile.openstreetmap.org/**',lambda r:r.abort())
  response = a.goto(url)
  assert response.ok, f"Startseite nicht erreichbar (HTTP {response.status})"
  assert a.locator('#home img').evaluate('img => img.naturalWidth > 0'), 'Titelbild nicht geladen'
  a.click('#start')
  return a
 a=phone(os.environ.get('HEIMWEG_TEST_URL', 'http://localhost:3000'),52)
 c=phone(a.evaluate('link'),52.001)
 for t in (a,c):t.wait_for_function('document.querySelectorAll("path.leaflet-interactive").length===2')
 a.click('#sos')
 c.wait_for_selector('#ack')
 a.get_by_text('SOS auf dem anderen Gerät eingegangen.').wait_for()
 c.click('#ack')
 a.get_by_text('SOS persönlich bestätigt.').wait_for()
 c.click('#stop')
 a.get_by_text('Warte auf Verbindung').wait_for()
 print('OK')
