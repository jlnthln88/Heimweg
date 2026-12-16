function createGroup({family, status, joined, left, receive, audio, note, profile, rejected}) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const hex = bytes => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('')
  const peers = new Map()
  const active = () => [...peers.values()].filter(peer => peer.online)
  const period = 3000
  let socket, self, keys, lastSync, pulse, retry, stopped = false

  const tag = (from, to, kind) => encoder.encode('heimweg/group/1/'+from+'/'+to+'/'+kind)
  const current = peer => peers.get(peer.id) === peer
  const usable = () => !stopped && !document.hidden && navigator.onLine !== false
  function report() {
    status(self, active(), peers.size)
  }

  async function seal(peer, kind, data, valid, sent) {
    const ws = socket
    if (!usable() || ws?.readyState !== 1 || !current(peer)) return
    if (kind === 1 && ws.bufferedAmount > 16384) return
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const params = {name:'AES-GCM',iv,additionalData:tag(self,peer.id,kind)}
    const encrypted = await crypto.subtle.encrypt(params, await peer.key, data)
    if (socket !== ws || ws.readyState !== 1 || !usable() || !current(peer) || !valid()) return
    const packet = new Uint8Array(17 + encrypted.byteLength)
    new DataView(packet.buffer).setUint32(0,peer.id)
    packet[4] = kind
    packet.set(iv,5)
    packet.set(new Uint8Array(encrypted),17)
    ws.send(packet)
    if (sent) sent(hex(iv))
    return true
  }

  function sendTo(peer, message) {
    const bytes = encoder.encode(JSON.stringify(message))
    return seal(peer,0,bytes,() => true).catch(() => {})
  }
  function send(message) {
    for (const peer of active()) sendTo(peer,message)
  }
  function sendAudio(frame, valid, sent) {
    return Promise.all(active().filter(p => p.walkie).map(p =>
      seal(p,1,frame,() => p.online && valid(),sent)))
  }

  // Unlike live audio, recorded speech must arrive in full. Pace writes
  // so that location updates and SOS can still get through on slow links.
  async function sendNote(peer, chunk, valid) {
    const ws = socket
    while (ws && socket === ws && ws.bufferedAmount > 32768 && valid() && peer.online) {
      await new Promise(resolve => setTimeout(resolve,25))
    }
    if (!peer.online || !valid()) return false
    return seal(peer,2,chunk,() => peer.online && valid())
  }

  // Check membership and the signature on the ephemeral ECDH key before
  // sending even the first encrypted probe to a device in the directory.
  async function keyFor(identity) {
    const priv = keys.privateKey
    const encoded = await family.checkPeer(identity)
    const raw = Uint8Array.from(encoded.match(/../g), code => parseInt(code,16))
    const pub = await crypto.subtle.importKey('raw',raw,{name:'ECDH',namedCurve:'P-256'},false,[])
    return crypto.subtle.deriveKey({name:'ECDH',public:pub},priv,
      {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  }

  function unlist(peer) {
    if (!peer.online) return
    peer.online = false
    left(peer)
  }
  function probe(peer) {
    const now = Date.now()
    for (const [nonce, time] of peer.sent) {
      if (now - time >= period * 3) peer.sent.delete(nonce)
    }
    if (peer.online && now - peer.lastReply >= period * 3) {
      unlist(peer)
      report()
    }
    const ping = hex(crypto.getRandomValues(new Uint8Array(12)))
    peer.sent.set(ping,now)
    sendTo(peer,{ping})
  }

  async function packet(data) {
    const id = new DataView(data).getUint32(0)
    const peer = peers.get(id)
    if (!peer) return
    const kind = new Uint8Array(data)[4]
    const iv = data.slice(5,17)
    const params = {name:'AES-GCM',iv,additionalData:tag(id,self,kind)}
    const clear = await crypto.subtle.decrypt(params,await peer.key,data.slice(17))
    if (!usable() || !current(peer)) return
    if (kind === 1) {
      if (peer.online) audio(peer,clear,hex(iv))
      return
    }
    if (kind === 2) {
      if (peer.online) note(peer,clear)
      return
    }
    const msg = JSON.parse(decoder.decode(clear))
    if (!msg || typeof msg !== 'object') return
    if (typeof msg.ping === 'string' && /^[a-f0-9]{24}$/.test(msg.ping)) {
      sendTo(peer,{pong:msg.ping,...profile()})
    } else if (peer.sent.has(msg.pong)) {
      const sentAt = peer.sent.get(msg.pong)
      peer.sent.delete(msg.pong)
      if (Date.now() - sentAt >= period * 3) return
      peer.lastReply = Date.now()
      if (!peer.online) {
        peer.online = true
        joined(peer,msg)
        report()
      }
      receive(peer,msg)
    } else if (peer.online || msg.sos) {
      // A genuine SOS may arrive just before our first round trip completes.
      receive(peer,msg)
    }
  }

  function sync(directory) {
    lastSync = Date.now()
    self = directory.self
    const ids = new Map(directory.members)
    ids.delete(self)
    for (const [id, peer] of peers) {
      if (!ids.has(id)) {
        peers.delete(id)
        unlist(peer)
      }
    }
    for (const [id, pub] of ids) {
      if (peers.has(id)) continue
      const peer = {id, sent:new Map(), key:keyFor(pub), online:false}
      peers.set(id,peer)
      probe(peer)
    }
    report()
  }

  function reset() {
    clearInterval(pulse)
    clearTimeout(retry)
    const previous = socket
    socket = null
    previous?.close()
    for (const peer of peers.values()) unlist(peer)
    peers.clear()
    self = null
    report()
  }

  function connect() {
    if (socket || !usable()) return
    clearTimeout(retry)
    const ws = socket = new WebSocket(family.endpoint)
    ws.binaryType = 'arraybuffer'
    lastSync = Date.now()
    function reconnect() {
      if (socket !== ws) return
      reset()
      if (usable()) retry = setTimeout(connect,1500)
    }
    ws.onclose = event => {
      if (ws !== socket) return
      if (event.code === 4003 || event.code === 4010) {
        stopped = true
        reset()
        rejected(event.code)
      } else reconnect()
    }
    async function login(nonce) {
      try {
        const pair = await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveKey'])
        const pub = await crypto.subtle.exportKey('raw',pair.publicKey)
        if (socket !== ws || ws.readyState !== 1) return
        const proof = await family.authenticate(nonce,hex(pub))
        if (socket !== ws || ws.readyState !== 1) return
        keys = pair
        ws.send(JSON.stringify(proof))
      } catch { reconnect() }
    }
    ws.onmessage = ({data}) => {
      if (ws !== socket || !usable()) return
      if (typeof data === 'string') {
        const message = JSON.parse(data)
        if (message.challenge) login(message.challenge)
        else sync(message)
      } else packet(data).catch(() => {}) // Discard damaged or unauthenticated messages.
    }
    pulse = setInterval(() => {
      if (Date.now() - lastSync > (self ? 10000 : 30000)) return reconnect()
      if (!self || ws.readyState !== 1) return
      ws.send('here')
      for (const peer of peers.values()) probe(peer)
    },period)
  }

  function resume() {
    if (!usable()) return reset()
    if (socket && Date.now() - lastSync > 10000) reset()
    connect()
  }
  document.addEventListener('visibilitychange',resume)
  window.addEventListener('pageshow',resume)
  window.addEventListener('pagehide',reset)
  window.addEventListener('online',resume)
  window.addEventListener('offline',reset)
  return {start:resume, stop() { stopped = true; reset() }, active, send, sendTo, sendAudio, sendNote}
}
