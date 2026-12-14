// One radio per page. A press owns its own stream, including while the
// browser is asking for permission. An old request can never start a new press.
function createRadio(ctx, announce, transmitFrame) {
  const box = document.getElementById('radio')
  const button = document.getElementById('talk')
  const label = document.getElementById('talkLabel')
  const hint = document.getElementById('voiceHint')
  const sources = new Set()
  let connected = false, peerReady = null, press = null, muted = false
  let moduleReady, endOfAudio = 0, listenTimer, handshakeTimer, listening = false
  const audible = () => ctx?.state === 'running' && !document.hidden
  const canRecord = Boolean(ctx?.audioWorklet && navigator.mediaDevices?.getUserMedia)

  function paint() {
    box.hidden = !connected
    let mode = 'idle', text = 'Zum Sprechen halten'
    if (press) {
      mode = press.node ? 'send' : 'starting'
      text = press.node ? (listening ? 'Ihr sprecht beide …' : 'Du sprichst …') : 'Mikrofon startet …'
    } else if (!ctx) {
      mode = 'off'
      text = 'Ton nicht verfügbar'
    } else if (!audible()) {
      mode = 'resume'
      text = 'Ton aktivieren'
    } else if (listening) {
      mode = 'listen'
      text = 'Gegenüber spricht …'
    } else if (!canRecord || !peerReady || muted) {
      mode = 'off'
      text = !canRecord ? 'Nur Zuhören möglich' : peerReady === null ?
        'Walkie-Talkie verbinden …' : 'Sprechpause'
    }
    button.dataset.mode = mode
    button.disabled = ['listen','off'].includes(mode)
    button.setAttribute('aria-pressed', String(mode === 'send'))
    label.textContent = text
  }

  function release(message = '') {
    const current = press
    if (!current) return
    press = null
    clearTimeout(current.timeout)
    if (current.node) {
      current.node.port.onmessage = null
      current.node.port.postMessage('stop')
      current.node.disconnect()
    }
    current.source?.disconnect()
    current.stream?.getTracks().forEach(track => track.stop())
    hint.textContent = message
    paint()
  }

  async function begin(id) {
    if (press || !connected || muted || listening || !peerReady || !canRecord || !audible()) return
    const current = press = {id}
    const valid = () => press === current && !document.hidden && connected && !muted
    hint.textContent = ''
    paint()
    // Backstop for an interruption that swallows the release event.
    current.timeout = setTimeout(() => release('Für weitere 60 Sekunden erneut halten.'), 60000)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true},
        video: false
      })
      if (typeof id === 'number' && press === current && !button.hasPointerCapture(id)) release()
      if (!valid()) {
        stream.getTracks().forEach(track => track.stop())
        if (!press && connected && !muted) hint.textContent = 'Mikrofon erlaubt. Zum Sprechen erneut halten.'
        return
      }
      current.stream = stream
      const fail = () => {
        if (press === current) release('Mikrofon unterbrochen. Bitte erneut halten.')
      }
      stream.getAudioTracks()[0].onended = fail
      moduleReady ??= ctx.audioWorklet.addModule('/mic.js')
      await moduleReady
      if (!valid()) return
      if (!audible()) return fail()
      current.source = ctx.createMediaStreamSource(stream)
      current.node = new AudioWorkletNode(ctx, 'walkie-mic', {channelCount: 1, channelCountMode: 'explicit'})
      current.node.onprocessorerror = fail
      current.node.port.onmessage = ({data}) => {
        if (valid()) transmitFrame(data, valid).catch(fail)
      }
      current.source.connect(current.node).connect(ctx.destination)
      paint()
    } catch (error) {
      if (press && press !== current) return
      moduleReady = null
      const reason = error.name === 'NotAllowedError' ?
        'Bitte den Mikrofonzugriff in den Website-Einstellungen erlauben.' :
        'Mikrofon nicht verfügbar. Bitte erneut versuchen.'
      if (press === current) release(reason)
      else if (connected) hint.textContent = reason
    }
  }

  function silence() {
    clearTimeout(listenTimer)
    for (const source of sources) source.stop()
    sources.clear()
    listening = false
    endOfAudio = 0
    paint()
  }

  function play(frame) {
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
    endOfAudio = start + buffer.duration
    if (!listening) {
      listening = true
      hint.textContent = ''
      paint()
    }
    clearTimeout(listenTimer)
    listenTimer = setTimeout(() => {
      listening = false
      paint()
    }, (endOfAudio - now) * 1000 + 100)
  }

  button.oncontextmenu = event => event.preventDefault()
  button.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || button.disabled || !audible()) return
    button.setPointerCapture(event.pointerId)
    begin(event.pointerId)
  }
  function finish(id) {
    if (press?.id === id) release()
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    button.addEventListener(type, event => finish(event.pointerId))
  }
  button.onkeydown = event => {
    if (!['Space','Enter'].includes(event.code) || !audible()) return
    event.preventDefault()
    if (!event.repeat) begin(event.code)
  }
  button.onkeyup = event => finish(event.code)
  button.onclick = () => {
    if (ctx && !audible()) ctx.resume().catch(() => { hint.textContent = 'Bitte den Medienton prüfen.' })
  }
  button.onblur = () => release()
  window.addEventListener('blur', () => release())
  function interrupt() {
    release()
    silence()
  }
  function availability() {
    if (!audible()) interrupt()
    if (connected) announce(audible() && !muted)
    paint()
  }
  window.addEventListener('pagehide', interrupt)
  document.addEventListener('visibilitychange', availability)
  ctx?.addEventListener('statechange', availability)

  return {
    play, interrupt,
    connect() {
      connected = true
      hint.textContent = ''
      handshakeTimer = setTimeout(() => {
        if (peerReady === null) hint.textContent = 'Bitte auf beiden Handys die aktuelle App öffnen.'
      }, 5000)
      availability()
    },
    peer(ready) {
      peerReady = ready
      clearTimeout(handshakeTimer)
      if (!ready) release()
      hint.textContent = ready ? '' : 'Ton beim Gegenüber pausiert.'
      paint()
    },
    alarm(active) {
      muted = active
      if (active) interrupt()
      availability()
    },
    disconnect() {
      connected = false
      peerReady = null
      clearTimeout(handshakeTimer)
      interrupt()
    }
  }
}
