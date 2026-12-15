// Local simulation only: no call signalling, microphone or contacts.
function createSimulatedCall({wavUrl, enableAudio, pauseRadio, stopTest}) {
  const get = id => document.getElementById(id)
  const button = get('simulate')
  const label = get('simulateLabel')
  const screen = get('callScreen')
  const player = get('ringSound')
  const delay = 7000
  const ringFor = 30000
  let job = null, sound

  function ringtone() {
    const rate = 12000
    const samples = new Int16Array(rate * (delay + ringFor) / 1000)
    // The silent lead-in lets playback start directly on the user's tap.
    // The ringtone and the SOS tone have independent players and timing.
    for (let i = rate * delay / 1000; i < samples.length; i++) {
      const t = (i / rate - delay / 1000) % 3
      const u = t < 0.6 ? t : t - 0.65
      if (u < 0 || u >= 0.46) continue
      const phase = 2 * Math.PI * u
      const envelope = Math.min(1, u / 0.02, (0.46 - u) / 0.04)
      samples[i] = Math.round(envelope * (10000*Math.sin(440*phase)
        + 9500*Math.sin(480*phase) + 5800*Math.sin(880*phase)))
    }
    return {samples, rate, url:wavUrl(samples,rate)}
  }

  function vibrate(pattern) {
    try { navigator.vibrate?.(pattern) } catch {}
  }

  function stopRinging(current) {
    clearInterval(current.buzz)
    clearTimeout(current.expire)
    clearTimeout(current.watch)
    if (current.vibrating) vibrate(0)
    player.onerror = null
    player.pause()
    current.source?.stop()
    if (current.previous) {
      try { navigator.audioSession.type = current.previous } catch {}
    }
  }

  function finish() {
    const current = job
    if (!current) return
    job = null
    clearTimeout(current.launch)
    clearInterval(current.clock)
    if (!current.answered) stopRinging(current)
    if (screen.open) screen.close()
    if (current.ringing) pauseRadio(false)
    button.setAttribute('aria-pressed','false')
    label.textContent = 'Anruf simulieren'
  }

  async function fallback(current) {
    if (job !== current || !current.ringing || current.answered || current.backup) return
    current.backup = true
    player.pause()
    try {
      const ctx = await current.audio
      if (!ctx || job !== current || current.answered) return
      const offset = sound.rate * delay / 1000
      const buf = ctx.createBuffer(1,sound.samples.length - offset,sound.rate)
      const channel = buf.getChannelData(0)
      for (let i=0; i<channel.length; i++) channel[i] = sound.samples[i+offset] / 32768
      const source = current.source = ctx.createBufferSource()
      source.buffer = buf
      source.connect(ctx.destination)
      source.start()
    } catch { /* The incoming call screen still works without audio. */ }
  }

  function ring(current) {
    if (job !== current) return
    if (get('alertBox').open || document.hidden) return finish()
    clearInterval(current.clock)
    current.ringing = true
    pauseRadio(true)
    get('batteryDialog').close()
    get('outputDialog').close()
    get('inviteDialog').close()
    get('callStatus').textContent = 'Eingehender Anruf'
    get('callSOS').hidden = get('live').hidden
    get('acceptCall').hidden = false
    get('endLabel').textContent = 'Ablehnen'
    screen.showModal()
    current.expire = setTimeout(finish,ringFor)
    current.vibrating = true
    const buzz = () => vibrate([400,180,400])
    buzz()
    current.buzz = setInterval(buzz,3000)
    if (player.paused || current.failed || player.currentTime < 6.5) fallback(current)
    else {
      const position = player.currentTime
      current.watch = setTimeout(() => {
        if (player.currentTime < position+0.05) fallback(current)
      }, 500)
    }
  }

  function start() {
    if (job) return finish()
    if (get('alertBox').open) return
    stopTest()
    const current = job = {}
    if (!sound) {
      sound = ringtone()
      player.src = sound.url
    }
    current.audio = enableAudio().catch(() => null)
    try {
      if (navigator.audioSession) {
        current.previous = navigator.audioSession.type
        navigator.audioSession.type = 'playback'
      }
    } catch {}
    const failed = () => {
      current.failed = true
      if (current.ringing) fallback(current)
    }
    player.onerror = failed
    try {
      player.currentTime = 0
      player.play().catch(failed)
    } catch { failed() }
    const due = performance.now() + delay
    const countdown = () => {
      const left = Math.max(1,Math.ceil((due - performance.now())/1000))
      label.textContent = 'Abbrechen · ' + left + ' s'
    }
    button.setAttribute('aria-pressed','true')
    countdown()
    current.clock = setInterval(countdown,200)
    current.launch = setTimeout(() => ring(current),delay)
  }

  get('acceptCall').onclick = () => {
    if (!job?.ringing || job.answered) return
    job.answered = true
    stopRinging(job)
    get('acceptCall').hidden = true
    get('endLabel').textContent = 'Auflegen'
    const since = performance.now()
    const tick = () => {
      const seconds = Math.floor((performance.now() - since)/1000)
      get('callStatus').textContent = [Math.floor(seconds/60),seconds%60]
        .map(n => String(n).padStart(2,'0')).join(':')
    }
    tick()
    job.clock = setInterval(tick,500)
    get('endCall').focus()
  }
  get('endCall').onclick = finish
  screen.oncancel = event => { event.preventDefault(); finish() }
  get('callSOS').onclick = () => { finish(); get('sos').click() }
  window.addEventListener('pagehide',finish)
  document.addEventListener('visibilitychange', () => { if (document.hidden) finish() })
  button.onclick = start
  button.hidden = false
  return {finish}
}
