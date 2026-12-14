// The microphone may run at 44.1 or 48 kHz. Average each sample interval
// into a 16 kHz mono stream, keeping fractional timing across render blocks.
class WalkieMic extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = new Int16Array(384)
    this.offset = this.phase = this.sum = this.count = 0
    this.active = true
    this.port.onmessage = () => { this.active = false }
  }
  process(inputs) {
    if (!this.active) return false
    const input = inputs[0][0]
    if (!input) return true
    for (const sample of input) {
      this.sum += sample
      this.count++
      this.phase += 16000
      if (this.phase < sampleRate) continue
      this.phase -= sampleRate
      const value = Math.max(-1, Math.min(1, this.sum / this.count))
      this.frame[this.offset++] = Math.round(value * 32767)
      this.sum = this.count = 0
      if (this.offset === this.frame.length) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer])
        this.frame = new Int16Array(384)
        this.offset = 0
      }
    }
    // Output stays silent. The speaker must never monitor the local mic.
    return true
  }
}
registerProcessor('walkie-mic', WalkieMic)
