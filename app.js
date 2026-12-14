const $=id=>document.getElementById(id)
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('')
const invited=/^#[a-f0-9]{64}$/.test(location.hash)
const secret=invited?location.hash.slice(1):hex(crypto.getRandomValues(new Uint8Array(32)))
const link=location.origin+'/#'+secret
history.replaceState(null,'','/')
if(invited){
 $('titleText').textContent='Heimweg zu zweit'
 $('start').textContent='Standort teilen & beitreten'
 $('intro').textContent='Tritt nur bei, wenn du der Person vertraust, die dir den Link geschickt hat. Ihr seht dann gegenseitig euren Standort.'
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
function clearPeer(){
 online=false
 pairing++
 radio?.disconnect()
 remote?.remove();remote=null
 $('other').textContent='– km/h'
 $('invite').hidden=invited
 if(pending)report('Verbindung verloren. SOS unbestätigt!')
}
function draw(p,self){
 const color=self?'#00756e':'#7541bb'
 let marker=self?own:remote
 if(!marker)marker=L.circleMarker(p.xy,{radius:11,color:'white',weight:3,fillColor:color,fillOpacity:1}).addTo(map).bindTooltip(self?'Ich':'Gegenüber')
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
 if(data==='online'){online=true;$('invite').hidden=true;$('statusText').textContent='● Verbunden';radio?.connect();transmit();return}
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
 if(typeof p.walkie==='boolean') radio?.peer(p.walkie)
 if(p.xy){draw(p,false);seen-=p.age}
 if(p.sos){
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
$('alertBox').oncancel=e=>e.preventDefault()
$('ack').onclick=()=>{clearInterval(timer);$('alertBox').close();radio?.alarm(false);send({ack:alarmId})}
$('sos').onclick=()=>{
 if(!online)return report('SOS nicht gesendet. Keine Verbindung!')
 radio?.interrupt()
 pending=crypto.randomUUID()
 send({sos:pending});report('SOS ausgelöst · Empfang noch unbestätigt')
}
$('stop').onclick=()=>{ended=true;radio?.disconnect();navigator.geolocation?.clearWatch(watch);ws?.close();location.replace('/')}
$('start').onclick=async()=>{
 try{enable()}catch{report('Ton nicht verfügbar')}
 // A failed optional script must not prevent location sharing or SOS.
 if(typeof createRadio==='function') radio=createRadio(ctx,walkie=>send({walkie}),transmitFrame)
 $('home').hidden=true;$('live').hidden=false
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
