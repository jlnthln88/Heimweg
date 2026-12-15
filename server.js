const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { WebSocketServer } = require('ws')

// Only serve these files. Paths are relative to the script even if the
// service is started from a different working directory.
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/group.js', ['group.js', 'application/javascript']],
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

// The public group has its own endpoint. Old private sessions must never
// be upgraded to public sharing. Keep only the live connection directory.
const hub = new WebSocketServer({server, path:'/gruppe', maxPayload:1024})
const members = new Map()
let nextId = 1

function roster() {
  return Array.from(members, ([id, socket]) => [id, socket.publicKey])
}

function sync(socket, list) {
  if (socket.readyState === 1) socket.send(JSON.stringify({self:socket.id, members:list}))
}

function updateGroup() {
  const list = roster()
  for (const member of members.values()) sync(member, list)
}

hub.on('connection', socket => {
  socket.lastSeen = Date.now()
  socket.on('error', () => socket.terminate())
  socket.on('close', () => {
    if (members.delete(socket.id)) updateGroup()
  })
  socket.on('message', (data, binary) => {
    if (socket.readyState !== 1) return
    if (!socket.id) {
      // Uncompressed P-256 public key, generated anew on each join.
      if (binary || !/^04[a-f0-9]{128}$/.test(data.toString())) return socket.close(4001)
      socket.id = nextId++
      socket.publicKey = data.toString()
      socket.lastSeen = Date.now()
      members.set(socket.id, socket)
      updateGroup()
      return
    }
    if (!binary) {
      if (data.toString() !== 'here') return socket.close(4001)
      socket.lastSeen = Date.now()
      sync(socket, roster())
      return
    }
    // Replace the target with the actual sender. Everything following
    // the five-byte routing header is an AES-GCM nonce and ciphertext.
    if (data.length < 34 || data[4] > 1 || (data[4] === 1 && data.length !== 801)) return
    const target = members.get(data.readUInt32BE(0))
    if (!target || target === socket || target.readyState !== 1) return
    if (data[4] === 1 && target.bufferedAmount > 8192) return
    data.writeUInt32BE(socket.id, 0)
    target.send(data, {binary:true})
  })
})

// Require the page itself to respond. Browsers can pong on behalf of a
// frozen tab long after the person has stopped using the app.
setInterval(() => {
  for (const socket of hub.clients) {
    if (Date.now() - socket.lastSeen > 12000) socket.terminate()
  }
}, 2000)
server.listen(process.env.PORT||3000)

// Don't let a missing decoration break an active session.
const defaultIllustration = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 180">
  <rect width="600" height="180" fill="#13234c"/>
  <circle cx="430" cy="68" r="36" fill="#ffefc0"/>
  <circle cx="446" cy="54" r="33" fill="#13234c"/>
  <path d="M0 75Q260 198 600 110V180H0Z" fill="#36456b"/>
</svg>`
