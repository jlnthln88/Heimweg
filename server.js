const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { WebSocketServer } = require('ws')

// Only serve these files. Paths are relative to the script even if the
// service is started from a different working directory.
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/call.js', ['call.js', 'application/javascript']],
  ['/voice.js', ['voice.js', 'application/javascript']],
  ['/mic.js', ['mic.js', 'application/javascript']],
  ['/app.js', ['app.js', 'application/javascript']],
  ['/night.svg', ['night.svg', 'image/svg+xml']],
  ['/leaflet.js', ['node_modules/leaflet/dist/leaflet.js', 'application/javascript']],
  ['/leaflet.css', ['node_modules/leaflet/dist/leaflet.css', 'text/css']]
])

const server = http.createServer((req, res) => {
  const route = req.url.split('?')[0]
  const file = files.get(route)
  if (!file) return res.writeHead(404).end()
  const [name, type] = file
  // Check for I/O errors before sending status 200. A missing file must
  // never crash the server or interrupt active WebSocket sessions.
  fs.readFile(path.join(__dirname, name), (err, body) => {
    if (err) {
      console.error('Heimweg:', name, err.code)
      if (route !== '/night.svg') {
        res.writeHead(err.code === 'ENOENT' ? 404 : 500, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store'
        })
        return res.end('Datei nicht verfügbar: ' + name)
      }
      body = defaultIllustration
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'strict-origin',
      'Content-Security-Policy': "default-src 'self'; media-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; frame-ancestors 'none'"
    })
    res.end(body)
  })
})

const rooms=new Map(), hub=new WebSocketServer({server,maxPayload:1024})
hub.on('connection',s=>{
 let room,key,peer=()=>room?.find(x=>x!==s)
 s.alive=true
 s.on('pong',()=>s.alive=true)
 s.on('message',(buf,binary)=>{
 if(binary){
   // A voice frame holds 24 ms of PCM plus the AES-GCM nonce and tag.
   // Drop delayed audio so it cannot build up ahead of an SOS.
   const target=peer()
   if(target?.readyState===1 && target.bufferedAmount<4096 && buf.length===796)
     target.send(buf,{binary:true})
   return
 }
 const msg=buf.toString()
 if(!room){
 if(!/^[a-f0-9]{64}$/.test(msg))return s.close(4001)
 key=msg
 const list=rooms.get(key)||[]
 if(list.length>=2)return s.close(4002)
 room=list
 room.push(s)
 rooms.set(key,room)
 s.send('ready')
 if(peer())room.forEach(x=>x.send('online'))
 }else if(/^[A-Za-z0-9+/=]+$/.test(msg))peer()?.send(msg)
 })
 s.on('error',()=>s.terminate())
 s.on('close',()=>{
 if(!room)return
 room.splice(room.indexOf(s),1)
 if(room.length)room[0].send('offline')
 else rooms.delete(key)
 })
})
setInterval(()=>{for(const s of hub.clients){
 if(!s.alive)s.terminate()
 else{s.alive=false;s.ping()}
}},5000)
server.listen(process.env.PORT||3000)

// Don't let a missing decoration break an active session.
const defaultIllustration = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 180">
  <rect width="600" height="180" fill="#13234c"/>
  <circle cx="430" cy="68" r="36" fill="#ffefc0"/>
  <circle cx="446" cy="54" r="33" fill="#13234c"/>
  <path d="M0 75Q260 198 600 110V180H0Z" fill="#36456b"/>
</svg>`
