// Device identities are non-exportable signing keys scoped to this browser.
// Invitations bind two device keys. Only explicit approval issues a certificate.
function createFamily() {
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
    const owner = identity?.device === identity?.root
    ui('familySetup').hidden = !!identity || !!invitation
    ui('invitedSetup').hidden = !!identity || !invitation
    ui('familyReady').hidden = !identity
    ui('familyStatus').textContent = ''
    if (!identity) return
    if (invitation) {
      ui('familyStatus').textContent = 'Dieses Handy gehört schon zu einer Familie. Die bestehende Kopplung bleibt erhalten.'
      invitation = null
    }
    ui('familyId').textContent = owner ? 'Meine Familie' : 'Handy gekoppelt'
    ui('addDevice').hidden = !owner
    ui('deviceRole').textContent = owner ?
      'Dieses Handy gibt neue Geräte frei.' : 'Neue Geräte gibt das Handy frei, auf dem ihr die Familie gegründet habt.'
    ui('forgetWarning').textContent = owner ?
      'Dieses Handy verwaltet die Familie. Wenn du es entkoppelst, musst du eine neue Familie gründen und alle Handys erneut koppeln. Die übrigen Handys bleiben in der bisherigen Familie.' :
      'Dieses Handy verliert den Zugang. Für die nächste Kopplung brauchst du wieder die Freigabe vom ersten Handy.'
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
      ui('familyStatus').textContent = 'Die Kopplung konnte nicht geladen werden. Öffne Heimweg im normalen Browser und erlaube Website-Daten.'
    }
  }

  // Only the intended browser receives the secret via the URL fragment.
  // Never send it in an HTTP request, WebSocket payload or generic app share.
  function readInvitation() {
    const found = /^#familie=([a-f0-9]{24})\.([a-f0-9]{64})$/.exec(location.hash)
    if (location.hash || location.search) history.replaceState(null,'','/')
    return found ? {ticket:found[1],secret:found[2]} : null
  }
  let invitation = readInvitation()
  window.addEventListener('hashchange',() => {
    const link = readInvitation()
    if (!link || pairing) return
    invitation = link
    if (db) showIdentity()
  })
  function proof(role,device) {
    return encoder.encode(['heimweg:invite:v1',role,device].join(':'))
  }
  function cancel(notify = false) {
    const job = pairing
    pairing = null
    if (job) {
      clearTimeout(job.timer)
      clearTimeout(job.retry)
      if (notify && job.ws?.readyState === 1) job.ws.send(JSON.stringify({cancel:true}))
      job.ws?.close()
    }
    ui('pairLink').value = ''
    ui('pairLink').hidden = true
    ui('pairFeedback').textContent = ''
  }
  function view(title,hint,options={}) {
    ui('pairTitle').textContent = title
    ui('pairHint').textContent = hint
    ui('pairActions').hidden = !options.share
    ui('pairApprove').hidden = !options.approve
    ui('pairCancel').textContent = options.done ? 'Fertig' : options.approve ? 'Ablehnen' : 'Abbrechen'
    if (!dialog.open) dialog.showModal()
  }
  function failed(reason) {
    cancel(true)
    const messages = {
      invalid:'Diese Einladung ist nicht mehr gültig. Bitte um eine neue Einladung.',
      limit:'Zu viele Anfragen. Bitte in einer Minute erneut versuchen.',
      expired:'Die Einladung ist abgelaufen. Schicke vom ersten Handy eine neue Einladung.',
      denied:'Das neue Handy wurde abgelehnt.',
      cancelled:'Das andere Handy hat die Kopplung beendet.',
      storage:'Das Handy konnte die Kopplung nicht speichern. Erlaube Website-Daten im Browser.'
    }
    view('Nicht gekoppelt',messages[reason] || 'Verbindung unterbrochen. Versucht es bitte mit einer neuen Einladung.',{done:true})
  }
  async function startPairing(invite) {
    cancel()
    const job = pairing = {
      role:invite ? 'request' : 'host',
      ticket:invite?.ticket || '',
      secret:invite?.secret || hex(crypto.getRandomValues(new Uint8Array(32)))
    }
    view('Handys koppeln','Verbindung wird aufgebaut …')
    job.timer = setTimeout(() => { if (pairing === job) failed('expired') },310000)
    try {
      job.local = invite ? await newIdentity() : identity
      job.key = await crypto.subtle.importKey('raw',bytes(job.secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
      job.tag = hex(await crypto.subtle.sign('HMAC',job.key,proof(job.role,job.local.device)))
      if (pairing === job) connectPair(job)
    } catch { if (pairing === job) failed('storage') }
  }
  async function handle(job,ws,msg) {
    const owner = job.role === 'host'
    const {role,local,ticket,tag} = job
    const current = () => job === pairing && job.ws === ws
    if (!current()) return
    if (msg.error) return failed(msg.error)
    if (msg.challenge) {
      const signature = await sign(local.privateKey,proofText(role,msg.challenge,local.device,ticket+tag))
      if (current()) ws.send(JSON.stringify({role,device:local.device,ticket,tag,signature}))
    } else if (owner && msg.ticket) {
      if (!/^[a-f0-9]{24}$/.test(msg.ticket) || (ticket && msg.ticket !== ticket)) return failed('invalid')
      job.ticket = msg.ticket
      job.url = location.origin + '/#familie=' + job.ticket + '.' + job.secret
      view('Handy einladen','Teile die Einladung privat mit einer Person. Sie gilt fünf Minuten. Kehre danach hierher zurück, um das Handy freizugeben.',{share:true})
    } else if (msg.match) {
      const {root,device,tag:otherTag} = msg.match
      const valid = (owner ? root : device) === local.device &&
        await crypto.subtle.verify('HMAC',job.key,bytes(otherTag),
          proof(owner ? 'request' : 'host',owner ? device : root))
      if (!current()) return
      if (!valid) return failed('invalid')
      job.match = msg.match
      job.url = null
      ui('pairLink').value = ''
      ui('pairFeedback').textContent = ''
      if (owner && job.grant) {
        ws.send(JSON.stringify({grant:job.grant}))
        return
      }
      view(owner ? 'Handy freigeben?' : 'Anfrage gesendet',owner ?
        'Ein Handy hat deine Einladung angenommen. Gib es nur frei, wenn die eingeladene Person gerade beitritt.' :
        'Lass Heimweg geöffnet. Auf dem ersten Handy muss die Anfrage noch bestätigt werden.',{approve:owner})
    } else if (msg.approved && job.match) {
      job.saving = true
      const {root,device} = job.match
      const valid = await verify(root,permission(root,device),msg.approved)
      if (!current()) return
      if (!valid) return failed('invalid')
      if (!owner) await save({...local,root,grant:msg.approved})
      if (!current()) return
      cancel()
      view(owner ? 'Handy freigegeben' : 'Handy gekoppelt',
        'Künftig reicht auf jedem Handy „Standort teilen & starten“. Nutzt dafür immer diesen Browser.',{done:true})
    }
  }
  function connectPair(job) {
    if (job !== pairing || job.saving || job.ws || document.hidden) return
    clearTimeout(job.retry)
    const ws = job.ws = new WebSocket(endpoint)
    // Keep approval behind verification even when both arrive together.
    let pending = Promise.resolve()
    ws.onmessage = event => {
      pending = pending.then(() => handle(job,ws,JSON.parse(event.data))).catch(() => {
        if (pairing === job && job.ws === ws) failed(job.saving ? 'storage' : 'invalid')
      })
    }
    ws.onclose = () => pending.then(() => {
      if (pairing !== job || job.ws !== ws || job.saving) return
      job.ws = null
      job.retry = setTimeout(() => connectPair(job),1200)
    })
  }
  document.addEventListener('visibilitychange',() => {
    if (!pairing || pairing.saving) return
    if (!document.hidden) connectPair(pairing)
    else if (pairing.ticket && !pairing.match) pairing.ws?.close()
  })
  async function copyInvitation(job) {
    if (!job?.url) return
    try {
      await navigator.clipboard.writeText(job.url)
      if (job === pairing && job.url) ui('pairFeedback').textContent = 'Einladung kopiert. Sende sie jetzt als private Nachricht.'
    } catch {
      if (job !== pairing || !job.url) return
      ui('pairLink').hidden = false
      ui('pairLink').value = job.url
      ui('pairLink').select()
      ui('pairFeedback').textContent = 'Kopiere den Link und sende ihn als private Nachricht.'
    }
  }
  ui('pairShare').onclick = async () => {
    const job = pairing
    if (!job?.url) return
    if (navigator.share) {
      try {
        await navigator.share({title:'Heimweg',url:job.url,
          text:'Ich lade dich zu meiner privaten Heimweg-Familie ein. Öffne den Link im Browser und tippe auf „Einladung annehmen“.'})
        return
      } catch (error) {
        if (error.name === 'AbortError') return
      }
    }
    if (job === pairing) await copyInvitation(job)
  }
  ui('pairCopy').onclick = () => copyInvitation(pairing)
  ui('pairLink').onclick = () => ui('pairLink').select()
  ui('createFamily').onclick = async () => {
    if (identity || invitation) return
    ui('createFamily').disabled = true
    try {
      const device = await newIdentity()
      await save({...device,root:device.device,grant:''})
      startPairing()
    } catch {
      ui('familyStatus').textContent = 'Bitte öffne Heimweg in einem normalen Browser mit erlaubten Website-Daten.'
    } finally { ui('createFamily').disabled = false }
  }
  ui('addDevice').onclick = () => {
    if (identity?.device && identity.device === identity.root) startPairing()
  }
  ui('joinFamily').onclick = () => {
    if (identity || !invitation) return
    const invite = invitation
    invitation = null
    showIdentity()
    startPairing(invite)
  }
  ui('skipInvite').onclick = () => {
    invitation = null
    showIdentity()
  }
  ui('pairApprove').onclick = async () => {
    const job = pairing
    if (job?.role !== 'host' || !job.match || job.approving) return
    job.approving = true
    try {
      job.grant = await sign(identity.privateKey,permission(identity.root,job.match.device))
      if (job === pairing && job.ws?.readyState === 1) job.ws.send(JSON.stringify({grant:job.grant}))
    } catch { if (job === pairing) failed('invalid') }
  }
  ui('pairCancel').onclick = () => {
    if (pairing?.role === 'host' && pairing.match && pairing.ws?.readyState === 1) {
      pairing.ws.send(JSON.stringify({reject:true}))
      cancel()
    } else cancel(true)
    dialog.close()
  }
  dialog.oncancel = () => cancel(true)
  ui('forgetDevice').onclick = () => ui('forgetDialog').showModal()
  ui('keepDevice').onclick = () => ui('forgetDialog').close()
  ui('confirmForget').onclick = async () => {
    try {
      await store('delete')
      channel?.postMessage('changed')
      location.replace('/')
    } catch { ui('forgetWarning').textContent = 'Entkoppeln fehlgeschlagen. Bitte erneut versuchen.' }
  }
  window.addEventListener('pagehide',() => { cancel(true); dialog.close() })
  load()
  return {endpoint,authenticate,checkPeer,ready:() => !!identity}
}
