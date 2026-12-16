// Device identities are non-exportable signing keys scoped to this browser.
// The normal action always starts a new pair, even on previously paired phones.
function createFamily({prepare, start}) {
  const ui = id => document.getElementById(id)
  const encoder = new TextEncoder()
  const hex = data => Array.from(new Uint8Array(data),x=>x.toString(16).padStart(2,'0')).join('')
  const bytes = value => Uint8Array.from(value.match(/../g),n=>parseInt(n,16))
  const algorithm = {name:'ECDSA',namedCurve:'P-256'}
  const signing = {name:'ECDSA',hash:'SHA-256'}
  const proofText = (role,nonce,device,value) => ['heimweg:v1',role,nonce,device,value].join(':')
  const permission = (root,device) => ['heimweg:v1:member',root,device].join(':')
  const endpoint = location.origin.replace(/^http/,'ws') + '/familie'
  const dialog = ui('pairDialog')
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('heimweg-device') : null
  let db, identity, pairing

  async function sign(key,text) {
    return hex(await crypto.subtle.sign(signing,key,encoder.encode(text)))
  }
  async function verify(pub,text,signature) {
    if (!/^04[a-f0-9]{128}$/.test(pub) || !/^[a-f0-9]{128}$/.test(signature)) return false
    const key = await crypto.subtle.importKey('raw',bytes(pub),algorithm,false,['verify'])
    return crypto.subtle.verify(signing,key,bytes(signature),encoder.encode(text))
  }
  async function newIdentity() {
    const keys = await crypto.subtle.generateKey(algorithm,false,['sign','verify'])
    const device = hex(await crypto.subtle.exportKey('raw',keys.publicKey))
    return {device,privateKey:keys.privateKey}
  }
  async function authorized({device,root,grant}) {
    return device === root ? grant === '' : verify(root,permission(root,device),grant)
  }
  async function authenticate(nonce,session) {
    const {device,root,grant,privateKey} = identity
    const signature = await sign(privateKey,proofText('join',nonce,device,root+session))
    return {role:'join',device,root,session,grant,signature}
  }
  async function checkPeer({device,grant,session,signature,nonce}) {
    const root = identity.root
    if (device === identity.device || !await authorized({device,root,grant}) ||
        !await verify(device,proofText('join',nonce,device,root+session),signature)) {
      throw new Error('Unbekanntes Handy')
    }
    return session
  }

  function store(action,value) {
    return new Promise((resolve,reject) => {
      const tx = db.transaction('devices',action === 'get' ? 'readonly' : 'readwrite')
      const table = tx.objectStore('devices')
      const request = action === 'put' ? table.put(value,'current') : table[action]('current')
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  }
  function showIdentity() {
    ui('familyStatus').textContent = ''
    ui('familySetup').hidden = false
    ui('start').hidden = ui('familyOptions').hidden = !identity
    ui('pairPhones').classList.toggle('light',!!identity)
    ui('setupHint').textContent = identity
      ? 'Beim Start teilst du deinen Standort mit deiner gespeicherten Gruppe.'
      : 'Tippt auf beiden Handys auf „Handys verbinden“. Das braucht ihr nur beim ersten Mal.'
    ui('addDevice').hidden = !identity || identity.device !== identity.root
    ui('restore').hidden = !identity?.previous
  }
  async function save(record) {
    await store('put',record)
    identity = record
    showIdentity()
    channel?.postMessage('changed')
  }
  if (channel) channel.onmessage = () => location.reload()
  async function load() {
    try {
      db = await new Promise((resolve,reject) => {
        const open = indexedDB.open('heimweg-family',1)
        open.onupgradeneeded = () => open.result.createObjectStore('devices')
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      identity = await store('get')
      if (identity && !await authorized(identity)) throw new Error()
      showIdentity()
    } catch {
      identity = null
      ui('familyStatus').textContent = 'Öffne Heimweg im normalen Browser und erlaube Website-Daten, damit die Verbindung gespeichert werden kann.'
      return
    }
    try {
      if (sessionStorage.getItem('heimweg:search')) {
        sessionStorage.removeItem('heimweg:search')
        startPairing()
      }
    } catch { /* The regular button also works without sessionStorage. */ }
  }

  // Treat old bookmarks exactly like the home page.
  function cleanAddress() {
    if (location.hash || location.search) history.replaceState(null,'','/')
  }
  cleanAddress()
  window.addEventListener('hashchange',cleanAddress)

  function cancel() {
    const job = pairing
    pairing = null
    if (!job) return
    clearTimeout(job.timer)
    if (job.ws?.readyState === 1) job.ws.send(JSON.stringify({cancel:true}))
    job.ws?.close()
  }
  function view(title,hint,stage='search') {
    ui('pairTitle').textContent = title
    ui('pairHint').textContent = hint
    ui('pairPictures').hidden = stage !== 'approve' && stage !== 'accepted'
    ui('pairApprove').hidden = stage !== 'approve'
    ui('pairRetry').hidden = stage !== 'failed'
    ui('pairCancel').textContent = stage === 'approve' ? 'Nein, abbrechen' : 'Abbrechen'
    if (!dialog.open) dialog.showModal()
  }
  function failed(reason) {
    const mode = pairing?.mode
    cancel()
    ui('pairRetry').onclick = () => startPairing(mode)
    const messages = {
      busy:'Auf einem Handy „Handys verbinden“ wählen und auf dem anderen erneut versuchen.',
      limit:'Zu viele Anfragen. Bitte in einer Minute erneut versuchen.',
      expired:'Die Zeit ist abgelaufen. Startet die Suche auf beiden Handys noch einmal.',
      cancelled:'Das andere Handy hat die Suche beendet. Ihr könnt direkt neu suchen.',
      storage:'Die Verbindung konnte nicht gespeichert werden. Erlaube Website-Daten im Browser.'
    }
    view('Nicht verbunden',messages[reason] || 'Verbindung unterbrochen. Versucht es bitte auf beiden Handys erneut.','failed')
  }
  function timeout(job) {
    clearTimeout(job.timer)
    job.timer = setTimeout(() => { if (pairing === job) failed('expired') },95000)
  }
  async function startPairing(mode='new') {
    cancel()
    prepare()
    const job = pairing = {mode}
    view('Handy suchen','Verbindung wird aufgebaut …')
    timeout(job)
    try {
      job.local = mode === 'add' ? identity : await newIdentity()
      if (pairing !== job) return
      const ws = job.ws = new WebSocket(endpoint)
      let pending = Promise.resolve()
      ws.onmessage = event => {
        pending = pending.then(() => handle(job,JSON.parse(event.data))).catch(() => {
          if (pairing === job) failed(job.saving ? 'storage' : 'invalid')
        })
      }
      ws.onclose = () => pending.then(() => { if (pairing === job) failed('offline') })
    } catch { if (pairing === job) failed('invalid') }
  }
  const pictures = Array.from('🐶🐱🐭🐰🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🐔🐧🐦🦆🦉🐝🐢🐙🐠🐳🐘🐪🦒🦔🦋🐞🌵🌲🌻🌈🌙⭐🔥⛄🍎🍐🍊🍋🍉🍇🍓🍒🥕🍄🍕🍔🍦🍩🎂⚽🏀🎈🎸🎁🚗🚀🚂⛵🏠🔑')
  async function showMatch(job,match) {
    const {root,device,first,second,mode} = match
    const host = root === job.local.device
    if (![root,device].every(key => /^04[a-f0-9]{128}$/.test(key)) || root === device ||
        ![first,second].every(n => /^[a-f0-9]{64}$/.test(n)) ||
        (host ? first : second) !== job.nonce || (!host && device !== job.local.device) ||
        !['new','add'].includes(mode) || (host ? mode : 'new') !== job.mode) return failed('invalid')
    const consent = ['heimweg:v2:accept',root,device,first,second,mode].join(':')
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(consent)))
    if (job !== pairing) return
    Object.assign(job,{match,host,consent})
    timeout(job)
    ui('pairPictures').textContent = Array.from(hash.slice(0,3),n => pictures[n % pictures.length]).join(' ')
    const sharing = mode === 'add' ? (host
      ? 'Das andere Handy erhält Zugriff auf deine bestehende Gruppe. Du teilst deinen Standort mit der Gruppe.'
      : 'Du trittst einer bestehenden Gruppe bei und teilst deinen Standort mit allen aktiven Mitgliedern.')
      : 'Nach eurer Bestätigung teilt ihr eure Standorte miteinander.'
    view('Gleiche Bilder auf beiden Handys?', 'Bestätigt nur, wenn alle drei Bilder übereinstimmen. ' + sharing,'approve')
  }
  function send(job,message) {
    if (job === pairing && job.ws.readyState === 1) job.ws.send(JSON.stringify(message))
  }
  async function handle(job,msg) {
    if (job !== pairing) return
    const {local,mode,match,consent,host} = job
    if (msg.error) return failed(msg.error)
    if (msg.challenge && !job.nonce) {
      job.nonce = msg.challenge
      const signature = await sign(local.privateKey,proofText('find',job.nonce,local.device,mode))
      return send(job,{role:'find',mode,device:local.device,signature})
    }
    if (msg.waiting && !match) {
      return view('Warte auf das zweite Handy','Tippt dort jetzt auf „Handys verbinden“. Lasst beide Bildschirme offen.')
    }
    if (msg.match && !match) return showMatch(job,msg.match)
    if (!match || !job.accepted) return failed('invalid')
    const {root,device} = match
    if (msg.issue && host && !job.grant) {
      if (!await verify(device,consent,msg.issue)) throw new Error()
      if (job !== pairing) return
      job.grant = await sign(local.privateKey,permission(root,device))
      return send(job,{grant:job.grant})
    }
    if (msg.ready && job.stored) {
      cancel()
      dialog.close()
      if (!document.hidden) start()
      return
    }
    if (!msg.approved || job.stored || (host && msg.approved !== job.grant) ||
        !await verify(root,consent,msg.consent) || !await verify(root,permission(root,device),msg.approved)) {
      throw new Error()
    }
    if (job !== pairing) return
    if (mode === 'new') {
      job.saving = true
      // Only one family is active. Retain the last one for an explicit undo.
      const previous = identity && {...identity,previous:undefined}
      await save({...local,root,grant:host ? '' : msg.approved,previous})
    }
    job.saving = false
    job.stored = true
    send(job,{stored:true})
  }
  ui('pairPhones').onclick = () => startPairing()
  ui('addDevice').onclick = () => {
    if (identity && identity.device === identity.root) startPairing('add')
  }
  ui('pairApprove').onclick = async () => {
    const job = pairing
    if (!job?.match || job.accepted) return
    job.accepted = true
    view('Deine Bestätigung ist da','Sobald ihr beide bestätigt habt, öffnet sich die Karte.','accepted')
    try {
      const accept = await sign(job.local.privateKey,job.consent)
      send(job,{accept})
    } catch { if (pairing === job) failed('invalid') }
  }
  ui('pairCancel').onclick = () => { cancel(); dialog.close() }
  dialog.oncancel = () => cancel()
  ui('restore').onclick = async () => {
    const previous = identity?.previous
    if (!previous || pairing) return
    try {
      await save({...previous,previous:{...identity,previous:undefined}})
      location.replace('/')
    } catch { ui('familyStatus').textContent = 'Wechsel fehlgeschlagen. Versuche es erneut.' }
  }
  ui('forgetDevice').onclick = () => ui('forgetDialog').showModal()
  ui('keepDevice').onclick = () => ui('forgetDialog').close()
  ui('confirmForget').onclick = async () => {
    try {
      await store('delete')
      channel?.postMessage('changed')
      location.replace('/')
    } catch { ui('forgetWarning').textContent = 'Entkoppeln fehlgeschlagen. Bitte erneut versuchen.' }
  }
  window.addEventListener('pagehide',() => { cancel(); dialog.close() })
  document.addEventListener('visibilitychange',() => {
    if (document.hidden && pairing) { cancel(); dialog.close() }
  })
  load()
  return {endpoint,authenticate,checkPeer,ready:() => !!identity}
}
