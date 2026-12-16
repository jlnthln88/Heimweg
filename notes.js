// Short, tap-to-record messages. MediaRecorder uses the phone's native codec.
// Decode locally so that the receiving phone never needs to support that codec.
// Only the sender's explicit "Senden" releases any speech to the encrypted group.
function createVoiceNotes({group, wavUrl, labelFor, getMic, micReady, micError, onBusyChange}) {
  const ui = id => document.getElementById(id)
  const button = ui('recordNote')
  const discard = ui('discardNote')
  const listen = ui('listenNote')
  const player = ui('notePlayer')
  const status = ui('noteStatus')
  const state = ui('recordState')
  const rate = 16000, seconds = 30, maximum = seconds * rate * 2
  // A 16-byte header, 960 bytes of PCM and the authenticated transport
  // envelope fit in the relay's existing 1024-byte limit.
  const partSize = 960
  const partial = new Map()
  const hex = data => Array.from(data,n => n.toString(16).padStart(2,'0')).join('')
  let job, message, playing = false, enabled = false

  const busy = () => !!job || playing
  function report(text, success=false) {
    if (job) {
      status.textContent = ''
      state.textContent = text
      return
    }
    status.textContent = text
    status.classList.toggle('received',success)
  }
  function update(available) {
    enabled = available
    const stage = job?.stage || 'idle'
    state.hidden = !job
    button.dataset.stage = stage
    button.disabled = !available || playing || ['asking','sending'].includes(stage)
    button.textContent = {
      idle:'Sprachnachricht aufnehmen', asking:'Mikrofon startet …',
      recording:'Senden', ready:'Senden', sending:'Wird gesendet …'
    }[stage]
    discard.hidden = !job || stage === 'sending'
    listen.hidden = !message || !!job
    listen.disabled = !available && !playing
    if (message) listen.textContent = playing ? 'Wiedergabe stoppen' :
      'Anhören · ' + message.name + ' · ' + message.duration + ' Sek.'
  }

  function release(current) {
    clearInterval(current.clock)
    clearTimeout(current.limit)
    clearTimeout(current.deliveryTimer)
    if (current.recorder?.state === 'recording') current.recorder.stop()
    current.stream?.getTracks().forEach(track => track.stop())
  }
  function finish(current, text, success=false) {
    if (job !== current) return
    job = null
    release(current)
    report(text,success)
    onBusyChange()
  }

  async function record() {
    const peers = group.active()
    if (!peers.length) return report('Niemand verbunden.')
    if (peers.some(peer => !peer.notes)) return report('Bitte Heimweg auf dem anderen Handy neu laden.')
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext) {
      return report('Für Sprachnachrichten Heimweg in Chrome oder Safari öffnen.')
    }
    const current = job = {stage:'asking', peers, receipts:new Set()}
    report('Mikrofon wird angefragt …')
    onBusyChange()
    try {
      const stream = await getMic()
      if (job !== current || document.hidden) {
        stream.getTracks().forEach(track => track.stop())
        return finish(current,'Aufnahme abgebrochen.')
      }
      current.stream = stream
      micReady()
      const recorder = current.recorder = new MediaRecorder(stream)
      const parts = []
      const fail = () => finish(current,'Aufnahme unterbrochen. Versuche es erneut.')
      stream.getAudioTracks()[0].onended = fail
      recorder.onerror = fail
      recorder.ondataavailable = event => {
        if (job === current && event.data.size) parts.push(event.data)
      }
      recorder.onstop = () => {
        if (job !== current) return
        if (!['ready','sending'].includes(current.stage)) return fail()
        current.blob = new Blob(parts,{type:recorder.mimeType})
        if (current.stage === 'sending') deliver(current)
      }
      recorder.start()
      current.stage = 'recording'
      const start = Date.now()
      const tick = () => {
        const elapsed = Math.min(seconds,Math.floor((Date.now()-start)/1000))
        report('Aufnahme läuft · ' + elapsed + ' / ' + seconds + ' Sek.')
      }
      tick()
      current.clock = setInterval(tick,500)
      current.limit = setTimeout(() => {
        if (job !== current) return
        current.stage = 'ready'
        release(current)
        report('Aufnahme beendet. Jetzt senden oder verwerfen.')
        update(enabled)
      },seconds*1000)
      update(enabled)
    } catch (error) { finish(current,micError(error)) }
  }

  async function samples(blob) {
    const decoder = new OfflineAudioContext(1,1,rate)
    const audio = await decoder.decodeAudioData(await blob.arrayBuffer())
    const pcm = new Int16Array(Math.min(audio.length,maximum/2))
    const input = audio.getChannelData(0)
    let peak = 0
    for (let i=0; i<pcm.length; i++) peak = Math.max(peak,Math.abs(input[i]))
    if (peak < 0.001) return null
    const gain = Math.min(6,0.95/peak)
    for (let i=0; i<pcm.length; i++) pcm[i] = Math.round(input[i]*gain*32767)
    return new Uint8Array(pcm.buffer)
  }

  async function deliver(current) {
    try {
      const bytes = await samples(current.blob)
      if (job !== current) return
      if (!bytes) return finish(current,'Kein Mikrofonsignal. Prüfe den Mikrofonzugriff und dein Headset.')
      const key = crypto.getRandomValues(new Uint8Array(8))
      current.id = hex(key)
      const valid = () => job === current && !document.hidden
      for (let offset=0; offset<bytes.length; offset+=partSize) {
        if (!valid()) return
        const part = bytes.subarray(offset,offset+partSize)
        const chunk = new Uint8Array(16 + part.length)
        chunk.set(key)
        const view = new DataView(chunk.buffer)
        view.setUint32(8,bytes.length)
        view.setUint32(12,offset)
        chunk.set(part,16)
        const sent = await Promise.all(current.peers.map(peer => group.sendNote(peer,chunk,valid)))
        if (!sent.some(Boolean)) return finish(current,'Nicht gesendet. Verbindung unterbrochen.')
      }
      if (valid()) report('Warte auf Empfangsbestätigung …')
    } catch {
      finish(current,'Sprachnachricht nicht gesendet. Bitte noch einmal aufnehmen.')
    }
  }

  function confirm(peer,id) {
    if (!job?.id || job.id !== id || !job.peers.includes(peer)) return
    job.receipts.add(peer)
    if (job.receipts.size === job.peers.length) {
      finish(job,'Sprachnachricht angekommen · ' + job.peers.map(labelFor).join(', '),true)
    }
  }
  button.onclick = () => {
    if (!enabled || playing) return
    if (!job) return record()
    if (!['recording','ready'].includes(job.stage)) return
    const current = job
    current.stage = 'sending'
    release(current)
    report('Sprachnachricht wird gesendet …')
    update(enabled)
    current.deliveryTimer = setTimeout(() => {
      const count = current.receipts.size
      finish(current,count ? 'Empfang bestätigt · ' + count + '/' + current.peers.length :
        'Empfang nicht bestätigt. Bitte erneut aufnehmen.')
    },20000)
    if (current.blob) deliver(current)
  }
  discard.onclick = () => { if (job) finish(job,'Aufnahme verworfen.') }

  function forget(peer) {
    clearTimeout(partial.get(peer)?.timer)
    partial.delete(peer)
  }
  function stopPlayback() {
    if (!playing) return
    playing = false
    player.pause()
    onBusyChange()
  }
  function removeMessage() {
    stopPlayback()
    clearTimeout(message?.expiry)
    message = null
    player.removeAttribute('src')
    player.load()
    update(enabled)
  }
  function receive(peer,buffer) {
    if (buffer.byteLength < 18 || buffer.byteLength > 16+partSize) return
    const id = hex(new Uint8Array(buffer,0,8))
    const view = new DataView(buffer)
    const length = view.getUint32(8), offset = view.getUint32(12)
    if (!length || length%2 || length > maximum || offset%partSize || offset >= length ||
        buffer.byteLength-16 !== Math.min(partSize,length-offset)) return
    // Decryption can finish out of order. Never acknowledge a partial clip.
    let item = partial.get(peer)
    if (item?.id !== id) {
      forget(peer)
      item = {id,bytes:new Uint8Array(length),offsets:new Set(),timer:setTimeout(() => forget(peer),25000)}
      partial.set(peer,item)
    }
    if (item.bytes.length !== length || item.offsets.has(offset)) return
    item.bytes.set(new Uint8Array(buffer,16),offset)
    item.offsets.add(offset)
    if (item.offsets.size !== Math.ceil(length/partSize)) return
    forget(peer)
    removeMessage()
    message = {name:labelFor(peer),duration:Math.ceil(length/(2*rate)),expiry:setTimeout(removeMessage,120000)}
    player.src = wavUrl(new Int16Array(item.bytes.buffer),rate)
    update(enabled)
    group.sendTo(peer,{noteReceipt:id})
  }
  listen.onclick = async () => {
    if (playing) return stopPlayback()
    if (!message || !enabled || job) return
    playing = true
    onBusyChange()
    try {
      player.currentTime = 0
      await player.play()
    } catch {
      if (!playing) return
      stopPlayback()
      report('Wiedergabe blockiert. Bitte erneut auf „Anhören“ tippen.')
    }
  }
  player.onended = player.onpause = stopPlayback
  function interrupt() {
    stopPlayback()
    if (job) finish(job,job.stage === 'sending' ? 'Versand unterbrochen.' : 'Aufnahme abgebrochen.')
  }
  function clear() {
    interrupt()
    for (const peer of partial.keys()) forget(peer)
    removeMessage()
    report('')
  }
  return {receive,confirm,forget,update,busy,recording:() => !!job,interrupt,clear}
}
