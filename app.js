const $=id=>document.getElementById(id)
// Discard private links from previous releases without using their secret.
if (location.hash || location.search) history.replaceState(null,'','/')
const family = createFamily()
let ctx, group, radio, map, watch, lastFix, pending, online = false
function enable(){
 ctx??=new AudioContext()
 return ctx.resume()
}

// Locally generated PCM WAV. The same sound is used by the test and SOS,
// including when the connection drops after an alarm arrives.
function radarSound(){
 const rate = 22050
 const samples = new Int16Array(rate * 6)
 for(let i=0; i<samples.length; i++){
   const t = (i / rate) % 0.75 - 0.12
   if(t <= 0 || t >= 0.56) continue
   const phase = 2 * Math.PI * (1520*t - 620*t*t)
   const envelope = Math.min(1, t/0.015, (0.56-t)/0.055)
   // Sustain the audible sweep near full scale, with headroom and no clipping.
   const wave = Math.sin(phase) + 0.16*Math.sin(phase*2)
   samples[i] = Math.round(32400 * envelope * Math.tanh(1.7*wave) / Math.tanh(1.8))
 }
 return {url:wavUrl(samples,rate), samples, rate}
}

function wavUrl(samples, rate) {
 const wav = new Uint8Array(44 + samples.byteLength)
 const view = new DataView(wav.buffer)
 const tag = (offset, name) => wav.set(new TextEncoder().encode(name), offset)
 const u32 = (offset, n) => view.setUint32(offset, n, true)
 const u16 = (offset, n) => view.setUint16(offset, n, true)
 tag(0,'RIFF'); u32(4,wav.length-8); tag(8,'WAVEfmt ')
 u32(16,16); u16(20,1); u16(22,1); u32(24,rate)
 u32(28,rate*2); u16(32,2); u16(34,16)
 tag(36,'data'); u32(40,samples.byteLength)
 for(let i=0; i<samples.length; i++) u16(44 + i*2,samples[i])
 let binary = ''
 for(let i=0; i<wav.length; i+=8192) binary += String.fromCharCode(...wav.subarray(i,i+8192))
 return 'data:audio/wav;base64,'+btoa(binary)
}

function createAlarm(){
 const media = $('alarmSound')
 const tone = radarSound()
 media.src = tone.url
 let active
 const advice = 'Nichts gehört? Prüfe die Medienlautstärke und die Bluetooth-Ausgabe.'

 function stop(){
   const job = active
   if(!job) return
   active = null
   clearTimeout(job.timeout)
   clearInterval(job.watch)
   media.onended = media.onerror = media.onpause = null
   media.pause()
   job.source?.stop()
   if(job.session) {
     try { navigator.audioSession.type = job.session } catch {}
   }
   $('testLabel').textContent = 'Alarmton testen'
   $('test').setAttribute('aria-pressed','false')
   $('soundRetry').hidden = true
   if(job.kind === 'test') $('testHint').textContent = advice
 }

 function blocked(job) {
   if(active !== job) return
   stop()
   if(job.kind === 'alarm') {
     $('soundRetry').hidden = false
     replyToAlarms('soundBlocked')
   }
   if(job.kind === 'test') $('testHint').textContent = 'Ton konnte nicht starten. Bitte erneut tippen und die Website-Einstellungen prüfen.'
 }

 // play() can resolve even when a mobile player then stalls. Watch the
 // playback clock until the user actually acknowledges the incoming SOS.
 function monitor(job, clock, fail){
   clearInterval(job.watch)
   let last = clock()
   job.watch = setInterval(() => {
     if (active !== job) return
     const now = clock()
     if (Math.abs(now - last) < 0.02) fail(job)
     last = now
   }, 1000)
 }

 async function fallback(job){
   if(active !== job || job.fallback) return
   job.fallback = true
   clearInterval(job.watch)
   clearTimeout(job.timeout)
   media.onerror = media.onpause = media.onended = null
   media.pause()
   // Keep the visual SOS and receipt working even if both audio APIs fail.
   job.timeout = setTimeout(() => blocked(job), 1200)
   try {
     await enable()
     if(active !== job) return
     if(ctx.state !== 'running') return blocked(job)
     const buffer = ctx.createBuffer(1,tone.samples.length,tone.rate)
     const channel = buffer.getChannelData(0)
     for(let i=0; i<channel.length; i++) channel[i] = tone.samples[i] / 32768
     const source = job.source = ctx.createBufferSource()
     source.buffer = buffer
     source.loop = job.kind === 'alarm'
     source.connect(ctx.destination)
     source.onended = () => { if(active === job) stop() }
     source.start()
     clearTimeout(job.timeout)
     if (source.loop) monitor(job, () => ctx.currentTime, blocked)
   } catch { blocked(job) }
 }

 function play(kind){
   stop()
   const job = active = {kind}
   if(kind === 'test'){
     $('testLabel').textContent = 'Test stoppen'
     $('test').setAttribute('aria-pressed','true')
     $('testHint').textContent = 'Tontest · 6 Sekunden. Jetzt mit der Lauter-Taste am Handy einstellen.'
   }
   $('soundRetry').hidden = true
   if(navigator.audioSession){
     try {
       job.session = navigator.audioSession.type
       navigator.audioSession.type = 'playback'
     } catch {}
   }
   // iOS controls the output volume with the hardware buttons.
   media.muted = false
   try { media.volume = 1 } catch {}
   media.loop = kind === 'alarm'
   media.onended = () => { if(active === job) stop() }
   media.onpause = () => { if(media.paused && !media.ended) fallback(job) }
   media.onerror = () => fallback(job)
   job.timeout = setTimeout(() => fallback(job), 1800)
   try {
     media.currentTime = 0
     media.play().then(() => {
       if(active !== job || job.fallback) return
       clearTimeout(job.timeout)
       monitor(job, () => media.currentTime, fallback)
     }).catch(() => fallback(job))
   } catch { fallback(job) }
 }

 $('test').onclick = () => active?.kind === 'test' ? stop() : play('test')
 $('soundRetry').onclick = () => play('alarm')
 window.addEventListener('pagehide',stop)
 return {stop, play}
}
const alarm = createAlarm()

// Keep vibration independent of speaker routing and playback permission.
let buzzing
function vibrateSOS(active) {
 clearInterval(buzzing)
 function vibrate(pattern) {
   try { navigator.vibrate?.(pattern) } catch {}
 }
 if (!active) return vibrate(0)
 if (!navigator.vibrate) return
 const pulse = () => vibrate([450,150,450,150,450])
 pulse()
 buzzing = setInterval(pulse,3000)
}
window.addEventListener('pagehide', () => vibrateSOS(false))

// Some browsers expose a speaker picker. Otherwise the OS owns routing.
// Keep the choice in this page only. Never open a microphone to list outputs.
function setupOutput() {
 const panel = $('outputDialog')
 const list = $('outputList')
 const media = $('alarmSound')
 const devices = navigator.mediaDevices
 const supported = typeof media.setSinkId === 'function'
 const picker = supported && typeof devices?.selectAudioOutput === 'function'
 const status = $('outputStatus')
 let target = ''

 async function apply(id, label) {
   const previous = media.sinkId
   try {
     await media.setSinkId(id)
     if (ctx?.setSinkId) await ctx.setSinkId(id)
     target = id
     status.textContent = (ctx?.setSinkId ? 'Tonausgabe' : 'Alarmton') + ' · ' + (label || 'Systemstandard')
     if (!ctx?.setSinkId) status.textContent += '. Sprache und Ersatzton verwenden die Systemausgabe.'
   } catch {
     if (media.sinkId !== previous) await media.setSinkId(previous).catch(() => {})
     status.textContent = 'Ausgabe nicht verfügbar. Bitte am Handy wählen.'
   }
 }

 async function refresh() {
   list.hidden = true
   if (!supported || !devices?.enumerateDevices) return
   const outputs = (await devices.enumerateDevices().catch(() => []))
     .filter(d => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default')
   list.replaceChildren(new Option('Systemstandard',''))
   for (const [i, device] of outputs.entries()) {
     list.add(new Option(device.label || 'Ausgang ' + (i+1), device.deviceId))
   }
   list.value = target
   list.hidden = !outputs.length && !target
 }

 $('outputOpen').onclick = () => {
   $('outputPick').hidden = !picker
   panel.showModal()
   refresh()
 }
 $('outputPick').onclick = async () => {
   try {
     const device = await devices.selectAudioOutput()
     await apply(device.deviceId, device.label)
     refresh()
   } catch {
     status.textContent = 'Keine neue Ausgabe gewählt.'
   }
 }
 list.onchange = () => apply(list.value, list.selectedOptions[0].textContent)
 $('outputDone').onclick = () => panel.close()
 devices?.addEventListener?.('devicechange', async () => {
   if (target && devices.enumerateDevices) {
     const available = await devices.enumerateDevices().catch(() => null)
     if (available && !available.some(device => device.deviceId === target)) await apply('','')
   }
   if (panel.open) refresh()
 })
}
setupOutput()

const simulatedCall = typeof createSimulatedCall === 'function' ? createSimulatedCall({
 wavUrl,
 enableAudio: async () => { await enable(); return ctx },
 pauseRadio: paused => radio?.alarm(paused),
 stopTest: alarm.stop
}) : null
$('test').addEventListener('click', () => simulatedCall?.finish(), true)

// Share only the public landing page. Never forward a fragment, a query,
// a position, a nickname or a session key.
$('inviteApp').onclick = async () => {
 const url = location.origin + '/'
 if (navigator.share) {
   try {
     await navigator.share({title:'Heimweg',url,
       text:'Öffne Heimweg und wähle „Mit Code beitreten“. Für unsere private Familie koppeln wir die Handys einmal gemeinsam.'})
     return
   } catch (error) {
     if (error.name === 'AbortError') return
   }
 }
 let copied = false
 try {
   await navigator.clipboard.writeText(url)
   copied = true
 } catch {}
 if ($('alertBox').open || $('callScreen').open) return
 $('appURL').value = url
 $('inviteHint').textContent = copied ? 'Adresse kopiert. Du kannst sie jetzt in eine Nachricht einfügen.' :
   'Kopiere die Adresse und schicke sie als Nachricht weiter.'
 $('inviteDialog').showModal()
 if (!copied) $('appURL').select()
}
$('appURL').onclick = () => $('appURL').select()
$('inviteDone').onclick = () => $('inviteDialog').close()

function report(s){$('feedback').textContent=s}
// The last reading exists only for this session. A manual value keeps its
// original timestamp, even when a phone reconnects.
let battery = null
function showBattery(reading, peer = null) {
 const self = !peer
 const manual = Number.isSafeInteger(reading?.manualAt) &&
   Number.isFinite(new Date(reading.manualAt).getTime())
 const valid = Number.isInteger(reading?.percent) && reading.percent >= 0 && reading.percent <= 100
 const editable = self && (!valid || manual)
 const output = self ? $('ownBattery') : peer.row.querySelector('.value')
 const value = editable ? $('editBattery') : output
 if (self) {
   output.hidden = editable
   $('editBattery').hidden = !editable
 }
 const stamp = (self ? $('ownPower') : peer.row).querySelector('.stamp')
 stamp.textContent = ''
 value.classList.add('value')
 value.toggleAttribute('data-level', valid)
 value.toggleAttribute('data-low', valid && reading.percent <= 20 && !reading.charging)
 if (!valid) {
   value.textContent = self ? 'Akku angeben' : 'Keine Akkuangabe'
   return
 }
 value.style.setProperty('--level', reading.percent + '%')
 value.textContent = 'Akku ' + reading.percent + ' %' + (reading.charging && !manual ? ' · lädt' : '')
 if (manual) {
   stamp.textContent = 'Manuell · ' + new Date(reading.manualAt).toLocaleTimeString('de-DE', {
     hour:'2-digit', minute:'2-digit'
   })
 }
}

function updateBattery(reading) {
 battery = reading
 showBattery(battery)
 if (online) group.send({battery})
}

async function startBattery() {
 if (!navigator.getBattery) return updateBattery(null)
 try {
   const manager = await navigator.getBattery()
   function refresh() {
     const {level, charging} = manager
     if (!Number.isFinite(level) || level < 0 || level > 1) return updateBattery(null)
     updateBattery({percent: Math.round(level * 100), charging})
   }
   manager.addEventListener('levelchange', refresh)
   manager.addEventListener('chargingchange', refresh)
   refresh()
 } catch {
   updateBattery(null)
 }
}

$('editBattery').onclick = () => {
 $('percent').value = battery?.percent ?? ''
 $('clearBattery').hidden = !battery
 $('batteryDialog').showModal()
 $('percent').focus()
}
$('batteryForm').onsubmit = event => {
 event.preventDefault()
 updateBattery({percent: $('percent').valueAsNumber, manualAt: Date.now()})
 $('batteryDialog').close()
}
$('cancelBattery').onclick = () => $('batteryDialog').close()
$('clearBattery').onclick = () => {
 updateBattery(null)
 $('batteryDialog').close()
}

const palette = ['#c4a4ff','#ffc175','#86c5ff','#ff91ac','#dcdf78']
const me = {name:'Ich', color:'#66dbc4'}
const incoming = new Map()
const label = peer => peer === me ? 'Ich' : peer.name || 'Person ' + peer.id

function makeRow(peer) {
 const row = $('personTemplate').content.firstElementChild.cloneNode(true)
 peer.row = row
 row.style.setProperty('--person',peer.color)
 row.style.order = peer.id
 row.querySelector('.num').textContent = peer.id
 row.querySelector('.name').textContent = label(peer)
 $('people').append(row)
}

function joined(peer,profile) {
 peer.name = typeof profile.name === 'string' ? profile.name.slice(0,20) : ''
 peer.color = palette[(peer.id-1)%palette.length]
 makeRow(peer)
 transmit(peer)
}

function left(peer) {
 if (peer.marker) {
   peer.marker.remove()
   peer.marker = null
   frameGroup()
 }
 peer.row?.remove()
 peer.walkie = false
 const recipient = pending?.recipients.get(peer)
 if (recipient && !recipient.ack) {
   recipient.gone = true
   showDelivery()
 }
}

function setGroupStatus(id, peers, candidates) {
 if (me.id !== id) {
   me.id = id
   $('selfId').textContent = id || '–'
   if (me.marker && id) me.marker.setTooltipContent(String(id))
 }
 const connected = peers.length > 0
 const header = $('statusText')
 const state = document.hidden ? 'Pausiert' : navigator.onLine === false ? 'Offline' :
   !id ? 'Verbinde …' : connected ? '● ' + (peers.length+1) + ' verbunden' :
   candidates ? 'Prüfe Verbindung …' : 'Nur du hier'
 if (header.textContent !== state) header.textContent = state
 header.classList.toggle('connected',connected)
 $('alone').hidden = connected
 if (online !== connected) {
   online = connected
   if (online) radio?.connect()
   else radio?.disconnect()
 }
 updateVoice()
}

function updateVoice() {
 if (online) radio?.peer(group.active().some(p => p.walkie))
}

function draw(person,fix) {
 if (!Array.isArray(fix?.xy) || fix.xy.length !== 2 ||
     !fix.xy.every(Number.isFinite) || Math.abs(fix.xy[0]) > 90 || Math.abs(fix.xy[1]) > 180) return
 const age = fix.age ?? 0
 if (!Number.isFinite(age) || age < 0 || age >= 20000) return
 person.seen = Date.now() - age
 const speed = Number.isFinite(fix.speed) && fix.speed >= 0 && fix.speed < 1000 ?
   fix.speed.toFixed(1).replace('.',',') : '–'
 person.row.querySelector('.speed').textContent = speed + ' km/h'
 if (person.marker) {
   if (person.marker.getLatLng().equals(fix.xy)) return
   person.marker.setLatLng(fix.xy)
 } else {
   person.marker = L.circleMarker(fix.xy,{radius:13,color:'#071620',weight:2,
     fillColor:person.color,fillOpacity:1}).addTo(map)
   person.marker.bindTooltip(String(person.id || '–'),{permanent:true,direction:'center',className:'markerId'})
 }
 frameGroup()
}

function frameGroup() {
 const points = [me,...group.active()].filter(p => p.marker).map(p => p.marker.getLatLng())
 if (points.length > 1) map.fitBounds(points,{padding:[25,25],maxZoom:17})
 else if (points.length) map.setView(points[0],16)
}

function transmit(peer) {
 if (!lastFix || Date.now()-lastFix.time >= 20000) return
 const fix = {xy:lastFix.xy,speed:lastFix.speed,age:Date.now()-lastFix.time}
 if (peer) group.sendTo(peer,fix)
 else group.send(fix)
}

function showDelivery() {
 const recipients = [...pending.recipients.values()]
 const received = recipients.filter(r => r.received || r.ack)
 const confirmed = recipients.filter(r => r.ack)
 const count = recipients.length
 const messages = [received.length ? 'SOS empfangen · ' + received.length + '/' + count :
   'SOS ausgelöst · Empfang noch unbestätigt']
 if (confirmed.length) messages.push('Persönlich bestätigt · ' + confirmed.map(r => r.name).join(', '))
 else if (received.length) messages.push('Noch keine persönliche Bestätigung.')
 for (const r of recipients) {
   if (r.ack) continue
   if (r.blocked) messages.push(r.name + ' · Ton blockiert')
   if (r.gone) messages.push(r.name + ' · Verbindung verloren')
 }
 report(messages.join(' · '))
 if (confirmed.length === count) pending = null
}

function receive(peer, p) {
 if (peer.online) {
   if ('battery' in p) showBattery(p.battery,peer)
   if (typeof p.voiceReceipt === 'string') radio?.confirm(p.voiceReceipt,label(peer))
   if (typeof p.walkie === 'boolean' && peer.walkie !== p.walkie) {
     peer.walkie = p.walkie
     updateVoice()
   }
   if (p.xy) draw(peer,p)
 }
 if (typeof p.sos === 'string' && /^[a-f0-9-]{36}$/.test(p.sos)) {
   const first = !incoming.size
   incoming.set(peer,p.sos)
   $('alertFrom').textContent = 'SOS von ' + [...incoming.keys()].map(label).join(', ')
   group.sendTo(peer,{received:p.sos})
   if (first) {
     simulatedCall?.finish()
     $('batteryDialog').close()
     $('outputDialog').close()
     $('inviteDialog').close()
     radio?.alarm(true)
     $('alertBox').showModal()
     vibrateSOS(true)
     alarm.play('alarm')
   } else if (!$('soundRetry').hidden) {
     group.sendTo(peer,{soundBlocked:p.sos})
   }
 }
 const target = pending?.recipients.get(peer)
 if (!target) return
 if (p.received === pending.id) target.received = true
 else if (p.soundBlocked === pending.id) target.blocked = true
 else if (p.ack === pending.id) target.ack = true
 else return
 showDelivery()
}

function replyToAlarms(field) {
 for (const [peer,id] of incoming) group.sendTo(peer,{[field]:id})
}

function createLiveGroup() {
 return createGroup({
   family, status:setGroupStatus, joined, left, receive,
   rejected(code) {
     $('statusText').textContent = 'Getrennt'
     report(code === 4010 ? 'Heimweg ist in einem anderen Tab aktiv. Bitte wechsle dorthin.' :
       'Kopplung konnte nicht bestätigt werden. Bitte Heimweg neu öffnen.')
   },
   audio: (peer,frame,token) => radio?.play(frame,token,label(peer),
     voiceReceipt => group.sendTo(peer,{voiceReceipt})),
   profile: () => ({name:me.nickname, battery, walkie:radio?.ready() || false})
 })
}

// The torch is a local accessory to SOS. No incoming message can request
// camera access and no camera track is ever attached to a player or sender.
function createSosLight() {
 let current = null
 const unsupported = 'Kein Kameralicht verfügbar. Bei Bedarf die Taschenlampe am Handy einschalten.'

 function show(test, message, active) {
   if (test) {
     $('lightHint').textContent = message
     $('lightTestLabel').textContent = active ? 'Test beenden' : 'SOS-Licht testen'
     $('lightTest').setAttribute('aria-pressed', String(active))
   } else {
     $('lightPanel').hidden = !message
     $('lightState').textContent = message
     $('lightOff').hidden = !active
   }
 }

 function stop(message = '') {
   const job = current
   if (!job) return
   current = null
   clearTimeout(job.timer)
   if (job.track) {
     job.track.onended = null
     // Releasing the camera also switches off the continuous LED.
     job.stream.getTracks().forEach(track => track.stop())
   }
   show(job.test, message, false)
 }

 async function start(test) {
   if (current) return
   const devices = navigator.mediaDevices
   if (!devices?.getUserMedia || document.hidden) {
     show(test, unsupported, false)
     return
   }
   const job = current = {test}
   show(test, 'Kameralicht wird angefordert …', true)
   job.timer = setTimeout(() => {
     if (current === job) stop('Kameralicht nicht gestartet. Bitte erneut versuchen.')
   }, 30000)
   try {
     const stream = await devices.getUserMedia({
       video: {facingMode: {exact: 'environment'}}, audio: false
     })
     // Permission may arrive after stopping, leaving or starting another test.
     const track = stream.getVideoTracks()[0]
     if (current !== job || document.hidden || !track) {
       stream.getTracks().forEach(t => t.stop())
       if (current === job) stop(unsupported)
       return
     }
     job.stream = stream
     job.track = track
     track.onended = () => {
       if (current === job) stop('Kameralicht wurde unterbrochen.')
     }
     const torch = track.getCapabilities?.().torch
     if (!(torch === true || (Array.isArray(torch) && torch.includes(true)))) {
       stop(unsupported)
       return
     }
     await track.applyConstraints({advanced: [{torch: true}]})
     if (current !== job) return
     if (track.readyState === 'ended' || track.getSettings?.().torch === false) {
       stop(unsupported)
       return
     }
     clearTimeout(job.timer)
     show(test, test ? 'Lichttest läuft · 3 Sekunden' : 'SOS-Licht aktiv · bis zu 60 Sekunden', true)
     job.timer = setTimeout(() => {
       if (current === job) stop(test ? 'Lichttest beendet.' : 'SOS-Licht ausgeschaltet.')
     }, test ? 3000 : 60000)
   } catch (error) {
     if (current !== job) return
     stop(error.name === 'NotAllowedError' ?
       'Kamerazugriff fehlt. Das Licht bleibt aus. Erlaube die Kamera in den Website-Einstellungen.' :
       unsupported)
   }
 }

 $('lightTest').onclick = () => current ? stop('Lichttest beendet.') : start(true)
 $('lightOff').onclick = () => stop('SOS-Licht ausgeschaltet.')
 document.addEventListener('visibilitychange', () => {
   if (document.hidden) stop('Kameralicht ausgeschaltet.')
 })
 window.addEventListener('pagehide', () => stop())
 return {stop, activate: () => start(false)}
}
const sosLight = createSosLight()

$('alertBox').oncancel = event => event.preventDefault()
$('ack').onclick = () => {
 vibrateSOS(false)
 alarm.stop()
 $('alertBox').close()
 radio?.alarm(false)
 replyToAlarms('ack')
 incoming.clear()
}
$('sos').onclick = () => {
 simulatedCall?.finish()
 radio?.interrupt()
 const peers = group.active()
 if (peers.length) {
   pending = {id:crypto.randomUUID(),recipients:new Map(peers.map(p => [p,{name:label(p)}]))}
   group.send({sos:pending.id})
   showDelivery()
 } else {
   report('SOS nicht gesendet. Niemand verbunden!')
 }
 // Do not wait for camera permission before notifying the group.
 sosLight.activate()
}

function endSharing() {
 group.stop()
 vibrateSOS(false)
 simulatedCall?.finish()
 alarm.stop()
 sosLight.stop()
 radio?.disconnect()
 clearInterval(refreshGPS)
 if (watch != null) navigator.geolocation?.clearWatch(watch)
 location.replace('/')
}
$('stop').onclick = $('leaveAlert').onclick = endSharing

let refreshGPS
function followPosition() {
 clearInterval(refreshGPS)
 if (watch != null) navigator.geolocation?.clearWatch(watch)
 lastFix = null
 if (document.hidden) return
 $('gps').textContent = 'Suche Standort …'
 const update = ({coords:c,timestamp}) => {
   if (document.hidden || watch !== current) return
   // Some WebKit providers return microseconds instead of milliseconds.
   if (timestamp > 1e14) timestamp /= 1000
   const now = Date.now()
   timestamp = Math.min(now,timestamp)
   if (!Number.isFinite(timestamp) || now - timestamp >= 20000 ||
       (lastFix && timestamp < lastFix.time)) return
   const xy = [c.latitude,c.longitude]
   let speed = c.speed == null ? null : c.speed*3.6
   if (speed === null && lastFix && timestamp > lastFix.time+3000) {
     speed = L.latLng(xy).distanceTo(lastFix.xy)*3600/(timestamp-lastFix.time)
   }
   lastFix = {xy,speed,time:timestamp}
   draw(me,{...lastFix,age:now-timestamp})
   transmit()
   $('gps').textContent = 'GPS ±'+Math.round(c.accuracy)+' m'
 }
 const failed = () => { $('gps').textContent = 'Kein GPS. Standortfreigabe prüfen.' }
 const current = watch = navigator.geolocation?.watchPosition(update,failed,
   {enableHighAccuracy:true,timeout:15000})
 // A stationary phone may receive no watch updates. Ask for a fresh fix
 // instead of extending the lifetime of an old measurement.
 refreshGPS = setInterval(() => {
   if (!document.hidden && lastFix && Date.now()-lastFix.time > 10000) {
     navigator.geolocation?.getCurrentPosition(update,failed,{enableHighAccuracy:true,timeout:7000})
   }
 },12000)
 navigator.wakeLock?.request('screen').catch(()=>{})
}

// Remembering an approved browser never starts location sharing by itself.
$('start').onclick = () => {
 if (group || !family.ready() || typeof createGroup !== 'function') return
 simulatedCall?.finish()
 $('liveActions').prepend($('simulate'))
 sosLight.stop()
 alarm.stop()
 try { enable().catch(()=>{}) } catch { report('Walkie-Talkie nicht verfügbar') }
 me.nickname = $('nickname').value.trim().slice(0,20)
 me.row = $('self')
 group = createLiveGroup()
 if (typeof createRadio === 'function') radio = createRadio(ctx,group.send,group.sendAudio)
 $('home').hidden = true
 $('live').hidden = false
 $('outputOpen').before($('inviteApp'))
 $('statusText').hidden = false
 $('statusText').textContent = 'Verbinde …'
 window.scrollTo(0,0)
 startBattery()
 map = L.map('map').setView([51,10],5)
 L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map)
 group.start()
 followPosition()
 document.addEventListener('visibilitychange',followPosition)
 setInterval(() => {
   for (const person of [me,...group.active()]) {
     if (!person.marker || Date.now()-person.seen <= 20000) continue
     person.marker.remove()
     person.marker = null
     person.row.querySelector('.speed').textContent = 'Kein GPS'
     frameGroup()
   }
   transmit()
 },2000)
}
