// The relay holds pending pairings and live sockets only. Device certificates
// are issued by the founder's browser and stay valid across server restarts.
const {randomBytes, createPublicKey, verify} = require('node:crypto')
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
  let waiting
  const attempts = new Map()
  const send = (s, data) => {
    if (s?.readyState === 1) s.send(JSON.stringify(data))
  }
  function finish(s, result) {
    for (const phone of s.pair ? [s.pair.host,s.pair.guest] : [s]) {
      if (phone.phase === 'closed') continue
      if (waiting === phone) waiting = null
      clearTimeout(phone.timeout)
      phone.phase = 'closed'
      send(phone,result)
      phone.close()
    }
  }
  function expire(s) {
    clearTimeout(s.timeout)
    s.timeout = setTimeout(() => finish(s,{error:'expired'}),90000)
  }

  // Discovery is opt-in and separate from live rooms. Only two searching
  // sockets can see a proposal. It contains no profile or location data.
  function find(s,{device,mode,signature}) {
    const count = (attempts.get(s.address) || 0) + 1
    attempts.set(s.address,count)
    if (count > 30) return finish(s,{error:'limit'})
    if (!['new','add'].includes(mode) ||
        !verified(device,proofText('find',s.nonce,device,mode),signature)) {
      return finish(s,{error:'invalid'})
    }
    s.device = device
    s.mode = mode
    s.phase = 'waiting'
    if (waiting?.readyState !== 1) waiting = null
    if (!waiting) {
      waiting = s
      expire(s)
      return send(s,{waiting:true})
    }
    if (waiting.device === device || (mode === 'add' && waiting.mode === 'add')) {
      return finish(s,{error:'busy'})
    }
    // Only the explicit "add" action may extend an existing family.
    const [host,guest] = mode === 'add' ? [s,waiting] : [waiting,s]
    waiting = null
    const match = {root:host.device,device:guest.device,first:host.nonce,second:guest.nonce,mode:host.mode}
    const consent = ['heimweg:v2:accept',match.root,match.device,match.first,match.second,match.mode].join(':')
    const pair = {host,guest,consent}
    for (const phone of [host,guest]) {
      phone.pair = pair
      phone.phase = 'approve'
      expire(phone)
      send(phone,{match})
    }
  }
  function accept(s,signature) {
    const {host,guest,consent} = s.pair
    if (!verified(s.device,consent,signature)) return finish(s,{error:'invalid'})
    s.approval = signature
    s.phase = 'accepted'
    if (!host.approval || !guest.approval) return
    host.phase = 'issue'
    send(host,{issue:guest.approval})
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
      if (s.phase === 'waiting' || s.pair) finish(s,{error:'cancelled'})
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
          if (data.role === 'find') return find(s,data)
        }
        if (data.cancel) return finish(s,{error:'cancelled'})
        if (s.phase === 'approve') return accept(s,data.accept)
        if (s.phase === 'issue') {
          const {guest} = s.pair
          if (!verified(s.device,permission(s.device,guest.device),data.grant)) {
            return finish(s,{error:'invalid'})
          }
          // Do not open the map on just one phone if the other browser
          // rejects the key write (e.g. unavailable device storage).
          for (const phone of [s,guest]) {
            phone.phase = 'saving'
            send(phone,{approved:data.grant,consent:s.approval})
          }
          return
        }
        if (s.phase === 'saving' && data.stored === true) {
          s.phase = 'stored'
          const {host,guest} = s.pair
          if (host.phase === 'stored' && guest.phase === 'stored') finish(s,{ready:true})
          return
        }
        return s.close(4003)
      }
      if (!binary) {
        if (buf.toString() !== 'here') return s.close(4001)
        s.lastSeen = Date.now()
        return sync(s,roster(s.room))
      }
      // Only address devices in the verified family, enforcing sender identity.
      if (buf.length < 34 || buf.length > 1024 || buf[4] > 2 || (buf[4] === 1 && buf.length !== 801)) return
      const target = s.room.members.get(buf.readUInt32BE(0))
      if (!target || target === s || target.readyState !== 1) return
      if (buf[4] === 1 && target.bufferedAmount > 8192) return
      // Voice notes are bounded chunks, distinct from time-critical live audio.
      if (buf[4] === 2 && (buf.length < 51 || target.bufferedAmount > 1048576)) return
      buf.writeUInt32BE(s.id,0)
      target.send(buf,{binary:true})
    })
  })

  setInterval(() => attempts.clear(),60000).unref()
  setInterval(() => {
    for (const socket of hub.clients) {
      if (socket.phase === 'waiting' || socket.pair) {
        if (Date.now() - socket.lastSeen > 20000 && socket.readyState === 1) {
          socket.ping()
          socket.lastSeen = Date.now()
        }
      } else if (Date.now() - socket.lastSeen > 12000) socket.terminate()
    }
  },2000).unref()
}

module.exports = {serveFamilies, authorized}
