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
let ctx,timer,ws,online=false,key,room,map,watch,own,remote,lastFix,seen,alarmId,pending,ended=false
let radio, pairing = 0
const voiceTag = new TextEncoder().encode('heimweg/voice/pcm16/v1')
async function transmitFrame(frame, valid) {
 const socket = ws
 if (!online || socket.readyState !== 1 || socket.bufferedAmount > 4096) return
 const iv = crypto.getRandomValues(new Uint8Array(12))
 const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:voiceTag}, key, frame)
 if (!valid() || socket !== ws || socket.readyState !== 1) return
 const packet = new Uint8Array(iv.length + encrypted.byteLength)
 packet.set(iv)
 packet.set(new Uint8Array(encrypted), iv.length)
 socket.send(packet)
}
function enable(){
 ctx??=new AudioContext()
 ctx.resume()
}
function ping(){
 if(!ctx)return
 const o=ctx.createOscillator(),g=ctx.createGain(),t=ctx.currentTime
 o.connect(g).connect(ctx.destination)
 o.frequency.value=1150
 o.frequency.exponentialRampToValueAtTime(620,t+.45)
 g.gain.setValueAtTime(.85,t)
 g.gain.exponentialRampToValueAtTime(.001,t+.6)
 o.start();o.stop(t+.62)
}
$('test').onclick=()=>{enable();ping();setTimeout(ping,700)}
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
     if (session===pairing && socket===ws && online) radio?.play(frame)
   } catch { /* Ignore damaged or unauthenticated audio. */ }
   return
 }
 const b=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
 const p=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12)},key,b.slice(12))))
 if(!online||socket!==ws||session!==pairing)return
 if('battery' in p)showBattery(p.battery, false)
 if(typeof p.walkie==='boolean') radio?.peer(p.walkie)
 if(p.xy){draw(p,false);seen-=p.age}
 if(p.sos){
 $('batteryDialog').close()
 radio?.alarm(true)
 alarmId=p.sos
 $('alertBox').showModal()
 clearInterval(timer);ping();timer=setInterval(ping,750)
 navigator.vibrate?.([400,100,400])
 send({received:alarmId})
 }
 if(p.received&&p.received===pending)report('SOS auf dem anderen Gerät eingegangen.')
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
$('ack').onclick=()=>{clearInterval(timer);$('alertBox').close();radio?.alarm(false);send({ack:alarmId})}
$('sos').onclick=()=>{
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
$('stop').onclick=()=>{ended=true;sosLight.stop();radio?.disconnect();navigator.geolocation?.clearWatch(watch);ws?.close();location.replace('/')}
$('start').onclick=async()=>{
 sosLight.stop()
 try{enable()}catch{report('Ton nicht verfügbar')}
 // A failed optional script must not prevent location sharing or SOS.
 if(typeof createRadio==='function') radio=createRadio(ctx,walkie=>send({walkie}),transmitFrame)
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
