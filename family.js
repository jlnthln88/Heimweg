// Device identities are non-exportable signing keys scoped to this browser.
// The founder signs a device certificate only after comparing both displays.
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
    ui('familySetup').hidden = !!identity
    ui('familyReady').hidden = !identity
    ui('familyStatus').textContent = ''
    if (!identity) return
    ui('familyId').textContent = 'Familie · ' + identity.root.slice(-8).toUpperCase()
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

  function cancel() {
    const job = pairing
    pairing = null
    if (job) {
      clearTimeout(job.timer)
      job.ws?.close()
    }
  }
  function view(title,hint,options={}) {
    ui('pairTitle').textContent = title
    ui('pairHint').textContent = hint
    ui('pairForm').hidden = !options.input
    ui('pairNumber').hidden = !options.number
    ui('pairNumber').textContent = options.number || ''
    ui('pairApprove').hidden = !options.approve
    ui('pairCancel').textContent = options.done ? 'Fertig' : options.approve ? 'Ablehnen' : 'Abbrechen'
    if (!dialog.open) dialog.showModal()
  }
  function failed(reason) {
    cancel()
    const messages = {
      invalid:'Dieser Code ist ungültig oder schon verbraucht. Fordert einen neuen Code an.',
      limit:'Zu viele Anfragen. Bitte in einer Minute erneut versuchen.',
      expired:'Der Code ist abgelaufen. Zeigt auf dem ersten Handy einen neuen Code an.',
      denied:'Das neue Handy wurde abgelehnt.',
      cancelled:'Das andere Handy hat die Kopplung beendet.',
      storage:'Das Handy konnte die Kopplung nicht speichern. Erlaube Website-Daten im Browser.'
    }
    view('Nicht gekoppelt',messages[reason] || 'Verbindung unterbrochen. Versucht es bitte mit einem neuen Code.',{done:true})
  }
  function startPairing(role,code) {
    cancel()
    view('Handys koppeln','Verbindung wird aufgebaut …')
    const job = pairing = {role,code}
    job.timer = setTimeout(() => { if (pairing === job) failed('expired') },310000)
    connectPair(job).catch(() => { if (pairing === job) failed('storage') })
  }
  async function connectPair(job) {
    const owner = job.role === 'host'
    const local = owner ? identity : await newIdentity()
    if (pairing !== job) return
    const ws = job.ws = new WebSocket(endpoint)
    ws.onclose = () => { if (pairing === job && !job.saving) failed('cancelled') }
    ws.onmessage = async ({data}) => {
      if (pairing !== job) return
      try {
        const msg = JSON.parse(data)
        if (msg.error) return failed(msg.error)
        if (msg.challenge) {
          const signature = await sign(local.privateKey,proofText(job.role,msg.challenge,local.device,job.code || ''))
          if (pairing !== job) return
          ws.send(JSON.stringify({role:job.role,device:local.device,code:job.code,signature}))
        } else if (owner && msg.code) {
          view('Handy hinzufügen','Wählt auf dem zweiten Handy „Mit Code beitreten“ und gebt diesen Code ein. Er gilt einmal für fünf Minuten. Lasst beide Seiten geöffnet.',
            {number:msg.code.slice(0,4)+' '+msg.code.slice(4)})
        } else if (msg.match) {
          const {root,device,nonce} = msg.match
          if ((owner ? root : device) !== local.device || job.match) return failed('invalid')
          job.match = msg.match
          const digest = await crypto.subtle.digest('SHA-256',encoder.encode('heimweg:compare:'+root+device+nonce))
          if (pairing !== job) return
          const number = String(new DataView(digest).getUint32(0)%1000000).padStart(6,'0')
          view('Prüfnummer vergleichen',owner ?
            'Nur freigeben, wenn auf dem anderen Handy dieselbe Prüfnummer steht und du der Person vertraust.' :
            'Vergleicht diese Nummer auf beiden Handys. Bei Übereinstimmung auf dem ersten Handy „Handy freigeben“ antippen.',
            {number:number.slice(0,3)+' '+number.slice(3),approve:owner})
        } else if (msg.approved && job.match) {
          job.saving = true
          const {root,device} = job.match
          if (!await verify(root,permission(root,device),msg.approved)) return failed('invalid')
          if (pairing !== job) return
          if (!owner) await save({...local,root,grant:msg.approved})
          if (pairing !== job) return
          cancel()
          view(owner ? 'Handy freigegeben' : 'Handy gekoppelt',
            'Künftig reicht auf jedem Handy „Standort teilen & starten“. Nutzt dafür immer diesen Browser.',{done:true})
        }
      } catch {
        if (pairing === job) failed(job.saving ? 'storage' : 'invalid')
      }
    }
  }

  ui('createFamily').onclick = async () => {
    if (identity) return
    ui('createFamily').disabled = ui('joinFamily').disabled = true
    try {
      const device = await newIdentity()
      await save({...device,root:device.device,grant:''})
      startPairing('host')
    } catch {
      ui('familyStatus').textContent = 'Bitte öffne Heimweg in einem normalen Browser mit erlaubten Website-Daten.'
    } finally { ui('createFamily').disabled = ui('joinFamily').disabled = false }
  }
  ui('addDevice').onclick = () => {
    if (identity?.device && identity.device === identity.root) startPairing('host')
  }
  ui('joinFamily').onclick = () => {
    ui('pairCode').value = ''
    view('Mit Code beitreten','Gib den achtstelligen Code vom ersten Handy ein. Dort findest du ihn unter „Handy hinzufügen“.',{input:true})
    ui('pairCode').focus()
  }
  ui('pairForm').onsubmit = event => {
    event.preventDefault()
    const code = ui('pairCode').value.replace(/\s/g,'')
    if (!identity && /^[0-9]{8}$/.test(code)) startPairing('request',code)
    else ui('pairHint').textContent = 'Bitte alle acht Ziffern eingeben.'
  }
  ui('pairApprove').onclick = async () => {
    const job = pairing
    if (job?.role !== 'host' || !job.match || job.approving) return
    job.approving = true
    try {
      const grant = await sign(identity.privateKey,permission(identity.root,job.match.device))
      if (job === pairing) job.ws.send(JSON.stringify({grant}))
    } catch { if (job === pairing) failed('invalid') }
  }
  ui('pairCancel').onclick = () => {
    if (pairing?.role === 'host' && pairing.match && pairing.ws.readyState === 1) {
      pairing.ws.send(JSON.stringify({reject:true}))
    }
    cancel()
    dialog.close()
  }
  dialog.addEventListener('close',cancel)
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
  load()
  return {endpoint,authenticate,checkPeer,ready:() => !!identity}
}
