// One radio per page. A press owns its own stream, including while the
// browser is asking for permission. An old request can never start a new press.
function createRadio(ctx, send, transmitFrame) {
  const box = document.getElementById('radio')
  const button = document.getElementById('talk')
  const label = document.getElementById('talkLabel')
  const hint = document.getElementById('voiceHint')
  const sources = new Set()
  let connected = false, peerReady = null, press = null, muted = false
  let delivery, speaker, lastReceipt = -Infinity
  let moduleReady, endOfAudio = 0, listenTimer, handshakeTimer, listening = false
  const audible = () => ctx?.state === 'running' && !document.hidden
  const canRecord = Boolean((ctx?.audioWorklet || ctx?.createScriptProcessor) && navigator.mediaDevices?.getUserMedia)

  // A browser permission dialog cancels the long press on many phones.
  // Request access with a separate tap and immediately release the stream.
  const micHelp = document.getElementById('micHelp')
  let needsPermission = false, requesting = false
  const accessHint = /Android/i.test(navigator.userAgent) ?
    'Erlaube das Mikrofon in den Website-Einstellungen und unter Android in den App-Berechtigungen deines Browsers. Prüfe auch den Mikrofonzugriff in den Schnelleinstellungen.' :
    'Erlaube das Mikrofon für Heimweg in den Website-Einstellungen und für deinen Browser am Handy.'
  const inputOptions = {
    audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true},
    video: false
  }
  function micError(error) {
    if (['NotAllowedError','SecurityError'].includes(error.name)) {
      needsPermission = true
      return accessHint
    }
    if (error.name === 'NotReadableError' || error.name === 'AbortError') {
      return 'Mikrofon nicht verfügbar. Beende andere Anrufe oder Aufnahmen und versuche es erneut.'
    }
    if (error.name === 'NotFoundError') return 'Kein Mikrofon gefunden. Prüfe das angeschlossene Headset.'
    return 'Mikrofon konnte nicht starten. Bitte im normalen Handy-Browser öffnen und erneut versuchen.'
  }

  async function checkPermission() {
    if (!canRecord) {
      micHelp.textContent = 'Dieser Browser ermöglicht nur Zuhören. Öffne Heimweg direkt in Chrome oder Safari. In einem anderen Browser musst du das Handy neu koppeln.'
      return
    }
    if (!navigator.permissions?.query) return
    try {
      const permission = await navigator.permissions.query({name:'microphone'})
      const update = () => {
        needsPermission = permission.state !== 'granted'
        micHelp.textContent = permission.state === 'denied' ? accessHint : ''
        paint()
      }
      permission.onchange = update
      update()
    } catch { /* Without Permissions API use the ordinary press gesture. */ }
  }

  async function allowMic() {
    if (requesting || !connected || !peerReady || muted || listening || !canRecord) return
    requesting = true
    paint()
    try {
      const stream = await navigator.mediaDevices.getUserMedia(inputOptions)
      stream.getTracks().forEach(track => track.stop())
      needsPermission = false
      micHelp.textContent = 'Mikrofon erlaubt. Jetzt zum Sprechen die Taste gedrückt halten.'
    } catch (error) {
      micHelp.textContent = micError(error)
    } finally {
      requesting = false
      paint()
    }
  }

  function paint() {
    box.hidden = !connected
    let mode = 'idle', text = 'Zum Sprechen halten'
    if (press) {
      mode = press.started ? 'send' : 'starting'
      text = press.started ? (listening ? 'Ihr sprecht beide …' : 'Du sprichst …') : 'Mikrofon startet …'
    } else if (!ctx) {
      mode = 'off'
      text = 'Ton nicht verfügbar'
    } else if (!audible()) {
      mode = 'resume'
      text = 'Ton aktivieren'
    } else if (listening) {
      mode = 'listen'
      text = speaker + ' spricht …'
    } else if (!canRecord || !peerReady || muted) {
      mode = 'off'
      text = !canRecord ? 'Nur Zuhören möglich' : peerReady === null ?
        'Walkie-Talkie verbinden …' : 'Sprechpause'
    } else if (requesting || needsPermission) {
      mode = 'permit'
      text = requesting ? 'Warte auf Erlaubnis …' : 'Mikrofon freigeben'
    }
    button.dataset.mode = mode
    button.disabled = requesting || ['listen','off'].includes(mode)
    button.setAttribute('aria-pressed', String(mode === 'send'))
    label.textContent = text
  }

  function notify(message = '', kind = 'notice') {
    hint.dataset.kind = kind
    hint.textContent = message
  }

  function cancelReceipt(){
    clearTimeout(delivery?.timer)
    delivery = null
  }

  function confirm(id, name){
    if (!delivery?.frames.has(id)) return
    clearTimeout(delivery.timer)
    delivery.frames.clear()
    delivery.received = true
    notify('Sprachton angekommen · ' + name, 'arrived')
    if (!press) cancelReceipt()
  }

  function release(message = '') {
    const current = press
    if (!current) return
    press = null
    clearTimeout(current.timeout)
    clearTimeout(current.check)
    if (current.node?.port) {
      current.node.port.onmessage = null
      current.node.port.postMessage('stop')
    } else if (current.node) current.node.onaudioprocess = null
    current.node?.disconnect()
    current.source?.disconnect()
    current.stream?.getTracks().forEach(track => track.stop())
    if (message) notify(message)
    else if (!current.started) notify('Zum Sprechen gedrückt halten, bis „Du sprichst“ erscheint.')
    else if (!current.signal) notify('Kein Mikrofonsignal erkannt. Prüfe das Mikrofon oder Headset.')
    else if (delivery === current && !current.received) {
      notify('Warte auf Empfangsbestätigung …')
      current.timer = setTimeout(() => {
        if (delivery === current && !current.received) {
          cancelReceipt()
          notify('Sprachton nicht bestätigt. Bitte erneut sprechen.')
        }
      }, 3500)
    }
    if (current.received || message || !current.signal) cancelReceipt()
    paint()
  }

  // Older browsers and embedded web views sometimes lack AudioWorklet.
  // Produce the same 24 ms encrypted packets using the legacy audio callback.
  function legacyMic(frame) {
    const node = ctx.createScriptProcessor(1024, 1, 1)
    let offset = 0, phase = 0, sum = 0, count = 0, pcm = new Int16Array(384)
    node.onaudioprocess = event => {
      event.outputBuffer.getChannelData(0).fill(0)
      for (const sample of event.inputBuffer.getChannelData(0)) {
        sum += sample
        count++
        phase += 16000
        if (phase < ctx.sampleRate) continue
        phase -= ctx.sampleRate
        pcm[offset++] = Math.round(Math.max(-1, Math.min(1, sum/count)) * 32767)
        sum = count = 0
        if (offset === pcm.length) {
          frame(pcm.buffer)
          pcm = new Int16Array(384)
          offset = 0
        }
      }
    }
    return node
  }

  function prepareMic() {
    if (!canRecord || !ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false
    if (!moduleReady) {
      moduleReady = ctx.audioWorklet.addModule('/mic.js').then(() => true).catch(() => false)
    }
    return moduleReady
  }

  async function begin(id) {
    if (press || requesting || needsPermission || !connected || muted || listening || !peerReady || !canRecord || !audible()) return
    micHelp.textContent = ''
    cancelReceipt()
    const current = press = delivery = {id, frames: new Set()}
    const valid = () => press === current && !document.hidden && connected && !muted
    notify()
    paint()
    current.timeout = setTimeout(() => release('Für weitere 60 Sekunden erneut halten.'), 60000)
    const fail = () => {
      if (press === current) release('Mikrofon unterbrochen. Bitte erneut halten.')
    }
    function frame(data) {
      if (!valid()) return
      if (!current.started) {
        current.started = true
        clearTimeout(current.check)
        paint()
      }
      if (!current.signal && new Int16Array(data).some(x => Math.abs(x) > 32)) current.signal = true
      transmitFrame(data, valid, token => {
        if (delivery === current && !current.received) current.frames.add(token)
      }).catch(fail)
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia(inputOptions)
      if (typeof id === 'number' && press === current && button.hasPointerCapture && !button.hasPointerCapture(id)) release()
      if (!valid()) {
        stream.getTracks().forEach(track => track.stop())
        if (!press && connected && !muted) notify('Mikrofon erlaubt. Zum Sprechen erneut halten.')
        return
      }
      current.stream = stream
      stream.getAudioTracks()[0].onended = fail
      if (ctx.state !== 'running') await ctx.resume()
      const modern = await Promise.race([prepareMic(), new Promise(ok => setTimeout(() => ok(false), 1000))])
      if (!valid()) return
      if (!audible()) return fail()
      current.source = ctx.createMediaStreamSource(stream)
      const useLegacy = () => {
        if (!valid()) return
        if (!ctx.createScriptProcessor) return fail()
        try {
          current.source.disconnect()
          if (current.node) {
            current.node.port.onmessage = null
            current.node.port.postMessage('stop')
            current.node.disconnect()
          }
          current.node = legacyMic(frame)
          current.source.connect(current.node).connect(ctx.destination)
        } catch { fail() }
      }
      if (modern) {
        try {
          current.node = new AudioWorkletNode(ctx, 'walkie-mic', {channelCount: 1, channelCountMode: 'explicit'})
          current.node.onprocessorerror = useLegacy
          current.node.port.onmessage = ({data}) => frame(data)
          current.source.connect(current.node).connect(ctx.destination)
        } catch { useLegacy() }
      } else useLegacy()
      current.check = setTimeout(() => {
        if (!valid() || current.started) return
        if (current.node?.port) {
          useLegacy()
          current.check = setTimeout(() => { if (!current.started) fail() }, 1200)
        } else fail()
      }, 1200)
    } catch (error) {
      if (press && press !== current) return
      moduleReady = null
      if (press === current) release()
      notify()
      micHelp.textContent = micError(error)
      paint()
    }
  }

  // Safari uses a different audio session for Web Audio by default. Select
  // playback only while listening and restore the old session before recording.
  let previousSession
  function listeningMode(on) {
    try {
      if (!navigator.audioSession) return
      if (on && previousSession == null && !press) {
        previousSession = navigator.audioSession.type
        navigator.audioSession.type = 'playback'
      } else if (!on && previousSession != null) {
        navigator.audioSession.type = previousSession
        previousSession = undefined
      }
    } catch { previousSession = undefined }
  }

  function silence() {
    clearTimeout(listenTimer)
    listeningMode(false)
    for (const source of sources) source.stop()
    sources.clear()
    listening = false
    endOfAudio = 0
    paint()
  }

  function play(frame, token, name, receipt) {
    if (!connected || !audible() || muted || frame.byteLength !== 768) return
    // A small playout reserve smooths network jitter. Never queue a long backlog.
    const now = ctx.currentTime
    if (endOfAudio > now + 0.25) return
    const pcm = new Int16Array(frame)
    const buffer = ctx.createBuffer(1, pcm.length, 16000)
    const channel = buffer.getChannelData(0)
    for (let i=0; i<pcm.length; i++) channel[i] = pcm[i] / 32768
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    source.onended = () => sources.delete(source)
    sources.add(source)
    const start = endOfAudio <= now ? now + 0.065 : endOfAudio
    source.start(start)
    // Echo a token from a decoded, non-silent packet. This confirms transport,
    // not the listener's physical volume or attention.
    if ((!listening || speaker !== name || now - lastReceipt > 0.25) && pcm.some(x => Math.abs(x) > 32)) {
      lastReceipt = now
      receipt(token)
    }
    endOfAudio = start + buffer.duration
    if (!listening || speaker !== name) {
      speaker = name
      listening = true
      listeningMode(true)
      hint.textContent = ''
      paint()
    }
    clearTimeout(listenTimer)
    listenTimer = setTimeout(() => {
      listening = false
      listeningMode(false)
      paint()
    }, (endOfAudio - now) * 1000 + 100)
  }

  button.oncontextmenu = event => event.preventDefault()
  button.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || button.dataset.mode !== 'idle' || !audible()) return
    try { button.setPointerCapture(event.pointerId) } catch { return }
    begin(event.pointerId)
  }
  function finish(id) {
    if (press?.id === id) release()
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    button.addEventListener(type, event => finish(event.pointerId))
  }
  button.onkeydown = event => {
    if (!['Space','Enter'].includes(event.code) || button.dataset.mode === 'permit' || !audible()) return
    event.preventDefault()
    if (!event.repeat) begin(event.code)
  }
  button.onkeyup = event => finish(event.code)
  button.onclick = () => {
    if (button.dataset.mode === 'permit') return allowMic()
    if (ctx && !audible()) ctx.resume().catch(() => { hint.textContent = 'Bitte den Medienton prüfen.' })
  }
  button.onblur = () => release()
  window.addEventListener('blur', () => release())
  function interrupt() {
    release()
    silence()
  }
  function recover() {
    if (!document.hidden && ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
      ctx.resume().catch(() => {})
    }
  }
  function availability() {
    // Changing to the mic can briefly interrupt the audio session on phones.
    if (!audible() && (document.hidden || !press || press.started)) interrupt()
    if (connected) send({walkie:audible() && !muted})
    paint()
  }
  window.addEventListener('pagehide', interrupt)
  document.addEventListener('visibilitychange', () => { recover(); availability() })
  window.addEventListener('pageshow', recover)
  window.addEventListener('focus', recover)
  window.addEventListener('pointerup', recover)
  ctx?.addEventListener('statechange', availability)

  checkPermission()
  return {
    play, interrupt, confirm,
    ready: () => audible() && !muted,
    connect() {
      connected = true
      prepareMic()
      hint.textContent = ''
      handshakeTimer = setTimeout(() => {
        if (peerReady === null) hint.textContent = 'Warte auf Audioverbindung …'
      }, 5000)
      availability()
    },
    peer(ready) {
      if (ready === peerReady) return
      peerReady = ready
      clearTimeout(handshakeTimer)
      if (!ready) release()
      hint.textContent = ready ? '' : 'Niemand kann gerade zuhören.'
      paint()
    },
    alarm(active) {
      muted = active
      if (active) interrupt()
      availability()
    },
    disconnect() {
      connected = false
      cancelReceipt()
      peerReady = null
      clearTimeout(handshakeTimer)
      interrupt()
    }
  }
}
