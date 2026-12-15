const $=id=>document.getElementById(id)
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('')
const invited=/^#[a-f0-9]{64}$/.test(location.hash)
const secret=invited?location.hash.slice(1):hex(crypto.getRandomValues(new Uint8Array(32)))
const link=location.origin+'/#'+secret
history.replaceState(null,'','/')
if(invited){
 $('titleText').textContent='Heimweg zu zweit'
 $('start').textContent='Standort teilen & beitreten'
 $('intro').textContent='Tritt nur bei, wenn du der Person vertraust, die dir den Link geschickt hat.'
}
let ctx,ws,online=false,key,room,map,watch,own,remote,lastFix,seen,alarmId,pending,ended=false
let radio, pairing = 0
const voiceTag = new TextEncoder().encode('heimweg/voice/pcm16/v1')
async function transmitFrame(frame, valid, sent) {
 const socket = ws
 if (!online || socket.readyState !== 1 || socket.bufferedAmount > 4096) return
 const iv = crypto.getRandomValues(new Uint8Array(12))
 const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:voiceTag}, key, frame)
 if (!valid() || socket !== ws || socket.readyState !== 1) return
 const packet = new Uint8Array(iv.length + encrypted.byteLength)
 packet.set(iv)
 packet.set(new Uint8Array(encrypted), iv.length)
 socket.send(packet)
 sent(hex(iv))
}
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
     send({soundBlocked:alarmId})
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

$('share').onclick=async()=>{
 try{
 if(navigator.share)return await navigator.share({title:'Heimweg',url:link})
 await navigator.clipboard.writeText(link)
 $('share').textContent='Link kopiert'
 }catch(e){if(e.name!=='AbortError'){$('linkBox').hidden=false;$('linkBox').value=link;$('linkBox').select()}}
}
function report(s){$('feedback').textContent=s}
async function send(data){
 const socket=ws, session=pairing
 if(!online||socket.readyState!==1)return
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(data)))
 if(online&&session===pairing&&socket.readyState===1)socket.send(btoa(String.fromCharCode(...iv,...new Uint8Array(bytes))))
}
// The last reading exists only for this session. A manual value keeps its
// original timestamp, even when a phone reconnects.
let battery = null
function showBattery(reading, self) {
 const manual = Number.isSafeInteger(reading?.manualAt) &&
   Number.isFinite(new Date(reading.manualAt).getTime())
 const valid = Number.isInteger(reading?.percent) && reading.percent >= 0 && reading.percent <= 100
 const editable = self && (!valid || manual)
 const output = $(self ? 'ownBattery' : 'peerBattery')
 const value = editable ? $('editBattery') : output
 if (self) {
   output.hidden = editable
   $('editBattery').hidden = !editable
 }
 const stamp = $(self ? 'ownPower' : 'peerPower').querySelector('.stamp')
 stamp.textContent = ''
 value.classList.add('value')
 value.toggleAttribute('data-level', valid)
 value.toggleAttribute('data-low', valid && reading.percent <= 20 && !reading.charging)
 if (!valid) {
   value.textContent = self ? 'Akku angeben' : (online ? 'Keine Akkuangabe' : 'Akku –')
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
 showBattery(battery, true)
 if (online) send({battery})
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

function clearPeer(){
 online=false
 pairing++
 radio?.disconnect()
 remote?.remove();remote=null
 $('other').textContent='– km/h'
 showBattery(null, false)
 $('invite').hidden=invited
 if(pending)report('Verbindung verloren. SOS unbestätigt!')
}
function draw(p,self){
 const color=self?'#66dbc4':'#c4a4ff'
 let marker=self?own:remote
 if(!marker)marker=L.circleMarker(p.xy,{radius:11,color:'#071620',weight:3,fillColor:color,fillOpacity:1}).addTo(map).bindTooltip(self?'Ich':'Gegenüber')
 marker.setLatLng(p.xy)
 if(self)own=marker
 else{remote=marker;seen=Date.now()}
 $(self?'mine':'other').textContent=(p.speed==null?'–':p.speed.toFixed(1).replace('.',','))+' km/h'
 if(own&&remote)map.fitBounds([own.getLatLng(),remote.getLatLng()],{padding:[35,35],maxZoom:17})
 else map.setView(p.xy,16)
}
function transmit(){
 if(lastFix&&Date.now()-lastFix.time<20000)send({...lastFix,age:Date.now()-lastFix.time})
}
function connect(){
 const socket=ws=new WebSocket(location.origin.replace(/^http/,'ws')+'/')
 socket.binaryType='arraybuffer'
 socket.onopen=()=>socket.send(room)
 socket.onclose=e=>{
 clearPeer()
 $('statusText').textContent=e.code===4002?'Sitzung voll':'Getrennt'
 if(!ended&&e.code!==4002)setTimeout(connect,1800)
 }
 socket.onmessage=async({data})=>{
 if(data==='ready'||data==='offline'){clearPeer();$('statusText').textContent='Warte auf Verbindung';return}
 if(data==='online'){online=true;$('invite').hidden=true;$('statusText').textContent='● Verbunden';radio?.connect();send({battery});transmit();return}
 const session=pairing
 if (data instanceof ArrayBuffer) {
   if (!online || data.byteLength !== 796) return
   try {
     const frame=await crypto.subtle.decrypt({
       name:'AES-GCM',iv:data.slice(0,12),additionalData:voiceTag
     },key,data.slice(12))
     if (session===pairing && socket===ws && online) radio?.play(frame,hex(data.slice(0,12)))
   } catch { /* Ignore damaged or unauthenticated audio. */ }
   return
 }
 const b=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
 const p=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12)},key,b.slice(12))))
 if(!online||socket!==ws||session!==pairing)return
 if('battery' in p)showBattery(p.battery, false)
 if(typeof p.voiceReceipt==='string')radio?.confirm(p.voiceReceipt)
 if(typeof p.walkie==='boolean') radio?.peer(p.walkie)
 if(p.xy){draw(p,false);seen-=p.age}
 if(p.sos){
 simulatedCall?.finish()
 $('batteryDialog').close()
 $('outputDialog').close()
 radio?.alarm(true)
 alarmId=p.sos
 $('alertBox').showModal()
 send({received:alarmId})
 vibrateSOS(true)
 alarm.play('alarm')
 }
 if(p.received&&p.received===pending)report('SOS auf dem anderen Gerät eingegangen.')
 if(p.soundBlocked && p.soundBlocked===pending)report('SOS angekommen, aber der Alarmton konnte nicht starten.')
 if(p.ack&&p.ack===pending){pending=null;report('SOS persönlich bestätigt.')}
 }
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

$('alertBox').oncancel=e=>e.preventDefault()
$('ack').onclick=()=>{vibrateSOS(false);alarm.stop();$('alertBox').close();radio?.alarm(false);send({ack:alarmId})}
$('sos').onclick=()=>{
 simulatedCall?.finish()
 radio?.interrupt()
 if (online && ws?.readyState === 1) {
   pending=crypto.randomUUID()
   send({sos:pending})
   report('SOS ausgelöst · Empfang noch unbestätigt')
 } else {
   report('SOS nicht gesendet. Keine Verbindung!')
 }
 // Do not wait for camera permission before notifying the other phone.
 sosLight.activate()
}
$('stop').onclick=()=>{ended=true;simulatedCall?.finish();alarm.stop();sosLight.stop();radio?.disconnect();navigator.geolocation?.clearWatch(watch);ws?.close();location.replace('/')}
$('start').onclick=async()=>{
 simulatedCall?.finish()
 $('liveActions').prepend($('simulate'))
 sosLight.stop()
 // The join gesture may resume the audio context, but must never start a sound.
 alarm.stop()
 try{enable().catch(()=>{})}catch{report('Walkie-Talkie nicht verfügbar')}
 // A failed optional script must not prevent location sharing or SOS.
 if(typeof createRadio==='function') radio=createRadio(ctx,send,transmitFrame)
 $('home').hidden=true;$('live').hidden=false
 window.scrollTo(0, 0)
 startBattery()
 map=L.map('map').setView([51,10],5)
 L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map)
 const raw=Uint8Array.from(secret.match(/../g),v=>parseInt(v,16))
 key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
 room=hex(await crypto.subtle.digest('SHA-256',raw))
 connect()
 $('gps').textContent='Suche Standort …'
 watch=navigator.geolocation?.watchPosition(({coords:c,timestamp})=>{
 const xy=[c.latitude,c.longitude]
 let speed=c.speed==null?null:c.speed*3.6
 if(speed===null&&lastFix&&timestamp>lastFix.time+3000)speed=L.latLng(xy).distanceTo(lastFix.xy)*3600/(timestamp-lastFix.time)
 lastFix={xy,speed,time:timestamp}
 draw(lastFix,true);transmit()
 $('gps').textContent='GPS ±'+Math.round(c.accuracy)+' m'
 },()=>{$('gps').textContent='Kein GPS. Standortfreigabe prüfen.'},{enableHighAccuracy:true,timeout:15000})
 setInterval(()=>{
 if(remote&&Date.now()-seen>20000){remote.remove();remote=null;$('other').textContent='Kein GPS'}
 if(own&&Date.now()-lastFix.time>20000){own.remove();own=null;$('mine').textContent='Kein GPS'}
 transmit()
 },2000)
 navigator.wakeLock?.request('screen').catch(()=>{})
}
