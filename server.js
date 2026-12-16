const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { serveFamilies } = require('./family-server')

// Only serve these files. Paths are relative to the script even if the
// service is started from a different working directory.
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/family.js', ['family.js', 'application/javascript']],
  ['/group.js', ['group.js', 'application/javascript']],
  ['/call.js', ['call.js', 'application/javascript']],
  ['/notes.js', ['notes.js', 'application/javascript']],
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
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; media-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'"
    })
    res.end(body)
  })
})

serveFamilies(server)
server.listen(process.env.PORT||3000)

// Don't let a missing decoration break an active session.
const defaultIllustration = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 180">
  <rect width="600" height="180" fill="#13234c"/>
  <circle cx="430" cy="68" r="36" fill="#ffefc0"/>
  <circle cx="446" cy="54" r="33" fill="#13234c"/>
  <path d="M0 75Q260 198 600 110V180H0Z" fill="#36456b"/>
</svg>`
