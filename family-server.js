// The relay holds pending pairings and live sockets only. Device certificates
// are issued by the founder's browser and stay valid across server restarts.
const {randomBytes, randomInt, createPublicKey, verify} = require('node:crypto')
const {WebSocketServer} = require('ws')

const publicKey = value => typeof value === 'string' && /^04[a-f0-9]{128}$/.test(value)
const proofText = (role, nonce, device, value) => ['heimweg:v1',role,nonce,device,value].join(':')
const permission = (root, device) => ['heimweg:v1:member',root,device].join(':')

function verified(key, message, signature) {
  if (!publicKey(key) || typeof signature !== 'string' || !/^[a-f0-9]{128}$/.test(signature)) return false
  try {
    const raw = Buffer.from(key,'hex')
    const jwk = {kty:'EC',crv:'P-256',x:raw.subarray(1,33).toString('base64url'),
      y:raw.subarray(33).toString('base64url')}
    const signingKey = createPublicKey({key:jwk,format:'jwk'})
    return verify('sha256',Buffer.from(message),{key:signingKey,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'hex'))
  } catch { return false }
}

function authorized({root,device,grant,session,signature},nonce) {
  return publicKey(root) && publicKey(session) &&
    (device === root ? grant === '' : verified(root,permission(root,device),grant)) &&
    verified(device,proofText('join',nonce,device,root+session),signature)
}

function serveFamilies(server) {
  // Retire /gruppe entirely. The old public clients must never enter a family.
  const hub = new WebSocketServer({server,path:'/familie',maxPayload:1536})
  const families = new Map()
  const offers = new Map()
  const attempts = new Map()
  const send = (s, data) => {
    if (s?.readyState === 1) s.send(JSON.stringify(data))
  }
  function finish(pair, result) {
    if (pair.done) return
    pair.done = true
    clearTimeout(pair.timeout)
    offers.delete(pair.code)
    for (const s of [pair.host,pair.guest]) {
      if (!s) continue
      s.phase = 'closed'
      send(s,result)
      s.close()
    }
  }

  function pairDevice(s, data) {
    if (data.role === 'host') {
      if (!verified(data.device,proofText('host',s.nonce,data.device,''),data.signature)) return s.close(4003)
      let code
      do { code = String(randomInt(10000000,100000000)) } while (offers.has(code))
      const pair = {code,host:s,root:data.device}
      pair.timeout = setTimeout(() => finish(pair,{error:'expired'}),300000)
      offers.set(code,pair)
      s.pair = pair
      s.phase = 'waiting'
      return send(s,{code})
    }
    const count = (attempts.get(s.address) || 0) + 1
    attempts.set(s.address,count)
    if (count > 30) {
      send(s,{error:'limit'})
      return s.close()
    }
    const {code,device,signature} = data
    const pair = offers.get(code)
    if (!pair || pair.guest || device === pair.root ||
        !verified(device,proofText('request',s.nonce,device,code),signature)) {
      send(s,{error:'invalid'})
      return s.close()
    }
    // Consume on first use, including if either participant later cancels.
    offers.delete(code)
    pair.guest = s
    pair.device = device
    s.pair = pair
    s.phase = 'waiting'
    pair.host.phase = 'approve'
    const match = {root:pair.root,device,nonce:s.nonce}
    send(s,{match})
    send(pair.host,{match})
  }

  function roster(room) {
    return Array.from(room.members, ([id, s]) => [id, s.identity])
  }
  function sync(s,list) {
    send(s,{self:s.id,members:list})
  }
  function update(room) {
    const list = roster(room)
    for (const s of room.members.values()) sync(s,list)
  }
  function join(s,data) {
    if (!authorized(data,s.nonce)) return s.close(4003)
    const {root,device,session,grant,signature} = data
    const room = families.get(root) || {key:root,members:new Map(),next:1}
    families.set(root,room)
    // Only one live copy per browser identity. Retire a stale tab atomically.
    for (const old of room.members.values()) {
      if (old.identity.device !== device) continue
      room.members.delete(old.id)
      old.phase = 'closed'
      old.close(4010)
    }
    s.phase = 'live'
    s.room = room
    s.id = room.next++
    s.identity = {device,session,grant,signature,nonce:s.nonce}
    s.lastSeen = Date.now()
    room.members.set(s.id,s)
    update(room)
  }

  hub.on('connection',(s,req) => {
    s.phase = 'hello'
    s.nonce = randomBytes(32).toString('hex')
    s.lastSeen = Date.now()
    s.address = req.socket.remoteAddress
    s.on('error',() => s.terminate())
    s.on('close',() => {
      if (s.pair) finish(s.pair,{error:'cancelled'})
      if (s.room?.members.delete(s.id)) {
        if (s.room.members.size) update(s.room)
        else families.delete(s.room.key)
      }
    })
    send(s,{challenge:s.nonce})
    s.on('message',(buf,binary) => {
      if (s.readyState !== 1) return
      if (s.phase !== 'live') {
        if (binary) return s.close(4003)
        let data
        try { data = JSON.parse(buf.toString()) } catch { return s.close(4003) }
        if (!data || typeof data !== 'object') return s.close(4003)
        if (s.phase === 'hello') {
          if (data.role === 'join') return join(s,data)
          if (data.role === 'host' || data.role === 'request') return pairDevice(s,data)
        }
        if (s.phase === 'approve') {
          const pair = s.pair
          if (data.reject) return finish(pair,{error:'denied'})
          if (verified(pair.root,permission(pair.root,pair.device),data.grant)) {
            return finish(pair,{approved:data.grant})
          }
        }
        return s.close(4003)
      }
      if (!binary) {
        if (buf.toString() !== 'here') return s.close(4001)
        s.lastSeen = Date.now()
        return sync(s,roster(s.room))
      }
      // Only address devices in the verified family, enforcing sender identity.
      if (buf.length < 34 || buf.length > 1024 || buf[4] > 1 || (buf[4] === 1 && buf.length !== 801)) return
      const target = s.room.members.get(buf.readUInt32BE(0))
      if (!target || target === s || target.readyState !== 1) return
      if (buf[4] === 1 && target.bufferedAmount > 8192) return
      buf.writeUInt32BE(s.id,0)
      target.send(buf,{binary:true})
    })
  })

  setInterval(() => attempts.clear(),60000).unref()
  setInterval(() => {
    for (const socket of hub.clients) {
      if (socket.pair) {
        if (Date.now() - socket.lastSeen > 20000 && socket.readyState === 1) {
          socket.ping()
          socket.lastSeen = Date.now()
        }
      } else if (Date.now() - socket.lastSeen > 12000) socket.terminate()
    }
  },2000).unref()
}

module.exports = {serveFamilies, authorized}
