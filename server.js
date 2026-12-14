const http=require('node:http'), fs=require('node:fs'), {WebSocketServer}=require('ws')
const files={'/':'index.html','/app.js':'app.js','/night.svg':'night.svg','/leaflet.js':'node_modules/leaflet/dist/leaflet.js','/leaflet.css':'node_modules/leaflet/dist/leaflet.css'}
const server=http.createServer((req,res)=>{
 const f=files[req.url]
 if(typeof f!=='string')return res.writeHead(404).end()
 res.writeHead(200,{'Content-Type':{html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml'}[f.split('.').pop()],'Cache-Control':'no-store','Referrer-Policy':'strict-origin','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; frame-ancestors 'none'"})
 fs.createReadStream(f).pipe(res)
})
const rooms=new Map(), hub=new WebSocketServer({server,maxPayload:1024})
hub.on('connection',s=>{
 let room,key,peer=()=>room?.find(x=>x!==s)
 s.alive=true
 s.on('pong',()=>s.alive=true)
 s.on('message',buf=>{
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
