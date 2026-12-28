// vario.js — zvuk variometru (WebAudio): stoupání = pípání (výška i tempo
// rostou se stoupáním), silné klesání = hluboký souvislý tón. Jako v reálu.
export class Vario {
  constructor() {
    this.ctx = null
    this.muted = localStorage.getItem('windflight-muted') === '1'
    this._beepT = 0
  }

  init() {
    if (this.ctx) return
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)()
      this.gain = this.ctx.createGain()
      this.gain.gain.value = 0
      this.osc = this.ctx.createOscillator()
      this.osc.type = 'sine'
      this.osc.frequency.value = 600
      this.osc.connect(this.gain)
      this.gain.connect(this.ctx.destination)
      this.osc.start()

      // šum větru: filtrovaný bílý šum, hlasitost/kmitočet roste s rychlostí
      const len = this.ctx.sampleRate * 2
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
      const data = buf.getChannelData(0)
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
      const src = this.ctx.createBufferSource()
      src.buffer = buf
      src.loop = true
      this.windFilter = this.ctx.createBiquadFilter()
      this.windFilter.type = 'lowpass'
      this.windFilter.frequency.value = 400
      this.windGain = this.ctx.createGain()
      this.windGain.gain.value = 0
      this.air = src
      src.connect(this.windFilter)
      this.windFilter.connect(this.windGain)
      this.windGain.connect(this.ctx.destination)
      // svist kolem kabiny: úzké pásmo, které s rychlostí stoupá — podle něj
      // pilot pozná rychlost i poslepu (hukot výš je jen „kolik“, tohle je „jak rychle“)
      this.whistle = this.ctx.createBiquadFilter()
      this.whistle.type = 'bandpass'
      this.whistle.Q.value = 5
      this.whistle.frequency.value = 900
      this.whistleGain = this.ctx.createGain()
      this.whistleGain.gain.value = 0
      src.connect(this.whistle)
      this.whistle.connect(this.whistleGain)
      this.whistleGain.connect(this.ctx.destination)
      src.start()
    } catch { this.ctx = null }
  }

  toggleMute() {
    this.muted = !this.muted
    localStorage.setItem('windflight-muted', this.muted ? '1' : '0')
    if (this.muted && this.gain) this.gain.gain.value = 0
    return this.muted
  }

  /** Krátký tón — upozornění, průlet bránou, cíl. Jednorázový oscilátor,
   *  ať se nemíchá s pípáním varia. */
  blip({ freq = 660, dur = 0.12, type = 'sine', vol = 0.12, to = null, delay = 0 } = {}) {
    if (!this.ctx || this.muted) return
    const t = this.ctx.currentTime + delay
    const o = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.linearRampToValueAtTime(vol, t + 0.012)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g)
    g.connect(this.ctx.destination)
    o.start(t)
    o.stop(t + dur + 0.03)
  }

  /** Šumový úder — náraz do země, třepetání při přetažení. */
  noise({ dur = 0.4, cutoff = 300, vol = 0.25, to = null } = {}) {
    if (!this.ctx || this.muted) return
    const t = this.ctx.currentTime
    if (!this._noiseBuf) {
      const len = Math.floor(this.ctx.sampleRate * 1.0)
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
      const d = buf.getChannelData(0)
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
      this._noiseBuf = buf
    }
    const src = this.ctx.createBufferSource()
    src.buffer = this._noiseBuf
    const f = this.ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.setValueAtTime(cutoff, t)
    if (to) f.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur)
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(vol, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(f); f.connect(g); g.connect(this.ctx.destination)
    src.start(t)
    src.stop(t + dur + 0.03)
  }

  /** Průlet bránou: dvojité cinknutí; v cíli stoupavá trojka. */
  gateChime(finish = false) {
    if (finish) {
      [660, 880, 1320].forEach((f, i) => this.blip({ freq: f, dur: 0.3, type: 'triangle', vol: 0.13, delay: i * 0.16 }))
    } else {
      this.blip({ freq: 880, dur: 0.09, type: 'triangle', vol: 0.12 })
      this.blip({ freq: 1320, dur: 0.14, type: 'triangle', vol: 0.1, delay: 0.08 })
    }
  }

  /** Náraz do terénu. */
  crashSound() {
    this.noise({ dur: 0.55, cutoff: 900, to: 90, vol: 0.32 })
    this.blip({ freq: 90, dur: 0.5, type: 'sine', vol: 0.2, to: 45 })
  }

  /**
   * Naviják: motor se rozbíhá a lano drnčí. Volat každý snímek s průběhem
   * tahu 0–1; `null` = lano vypnuto (cvaknutí háku a ticho; `quiet` bez cvaknutí).
   */
  winch(k, quiet = false) {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    if (k == null) {
      if (!this._winch) return
      const w = this._winch
      this._winch = null
      w.gain.gain.setTargetAtTime(0, t, 0.05)
      w.oscs.forEach(o => o.stop(t + 0.4))
      if (quiet) return // let skončil jinak než vypnutím (restart, návrat do menu)
      // hák pustil lano: kovové cvaknutí a krátké zadunění trupu
      this.noise({ dur: 0.09, cutoff: 3800, to: 900, vol: 0.2 })
      this.blip({ freq: 150, dur: 0.22, type: 'triangle', vol: 0.14, to: 70 })
      return
    }
    if (!this._winch) {
      const gain = this.ctx.createGain()
      gain.gain.value = 0
      const lp = this.ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 520
      // dva lehce rozladěné tóny = hrubý chod motoru, ne čistý bzukot
      const oscs = [['sawtooth', 1], ['square', 1.51]].map(([type, mul]) => {
        const o = this.ctx.createOscillator()
        o.type = type
        o.frequency.value = 48 * mul
        o.connect(lp)
        o.start()
        return Object.assign(o, { mul })
      })
      lp.connect(gain)
      gain.connect(this.ctx.destination)
      this._winch = { gain, oscs }
    }
    const w = this._winch
    const rev = 48 + 62 * Math.min(1, k * 4) + 10 * k // rychle do otáček, pak drží
    w.oscs.forEach(o => o.frequency.setTargetAtTime(rev * o.mul, t, 0.12))
    w.gain.gain.setTargetAtTime(this.muted ? 0 : 0.055 * Math.min(1, k * 8), t, 0.08)
  }

  /**
   * Motor letadla, volat každý snímek; null = ticho.
   * @param e { jet, rpm 0–1, burner 0–1 forsáž }
   */
  engine(e) {
    if (!this.ctx) return
    const t = this.ctx.currentTime, c = this.ctx
    if (!e) { this._engine?.out.gain.setTargetAtTime(0, t, 0.12); return }
    if (this._engine?.jet !== e.jet) {
      if (this._engine) { this._engine.oscs.forEach(o => o.stop()); this.air.disconnect(this._engine.air); this._engine.out.disconnect() }
      const out = c.createGain(), low = c.createBiquadFilter(), air = c.createBiquadFilter(), airGain = c.createGain(), tone = c.createGain(), roar = c.createBiquadFilter(), roarGain = c.createGain()
      out.gain.value = tone.gain.value = airGain.gain.value = roarGain.gain.value = 0; low.type = air.type = roar.type = 'lowpass'; roar.frequency.value = 170
      // vrtule: tři listy + klikovka o oktávu níž; proud: hukot vzduchu a hvizd lopatek
      const oscs = (e.jet ? [['sine', 1], ['triangle', 1.334]] : [['sawtooth', 1], ['square', 0.5], ['sawtooth', 1.008]]).map(([type, mul]) => { const o = c.createOscillator(); o.type = type; o.connect(low); o.start(); return Object.assign(o, { mul }) })
      low.connect(tone); tone.connect(out); this.air.connect(air); air.connect(airGain); airGain.connect(out); air.connect(roar); roar.connect(roarGain); roarGain.connect(out); out.connect(c.destination)
      this._engine = { jet: e.jet, out, low, air, airGain, tone, roarGain, oscs }
    }
    const n = this._engine, r = e.rpm, set = (p, v, k = 0.08) => p.setTargetAtTime(v, t, k)
    set(n.out.gain, this.muted ? 0 : 1)
    n.oscs.forEach(o => set(o.frequency, (e.jet ? 700 + 1900 * r : 52 + 88 * r) * o.mul))
    set(n.low.frequency, e.jet ? 5000 : 320 + 1300 * r); set(n.tone.gain, e.jet ? 0.006 + 0.008 * r : 0.026 + 0.036 * r)
    set(n.air.frequency, e.jet ? 350 + 1500 * r : 500); set(n.airGain.gain, e.jet ? 0.05 + 0.13 * r : 0.05 * r); set(n.roarGain.gain, e.jet ? 0.9 * e.burner : 0, 0.15)
  }

  /** Rázová vlna: dvojité zadunění (od nosu a od ocasu). */
  boom() {
    this.noise({ dur: 0.9, cutoff: 420, to: 45, vol: 0.5 })
    for (const delay of [0, 0.14]) this.blip({ freq: 72, dur: 0.6, type: 'sine', vol: 0.34, to: 26, delay })
  }

  /** Dosednutí do pole: žuchnutí podvozku a drncání po drnech, než se zastavíš. */
  touchdown() {
    this.blip({ freq: 82, dur: 0.3, type: 'sine', vol: 0.26, to: 38 })
    this.noise({ dur: 0.16, cutoff: 1400, to: 300, vol: 0.2 })
    for (let i = 0; i < 6; i++) {
      this.blip({ freq: 64 - i * 4, dur: 0.11, type: 'triangle', vol: 0.12 - i * 0.015, to: 40, delay: 0.14 + i * (0.12 + i * 0.02) })
    }
  }

  /** Okamžité ticho (pauza, konec letu). */
  silence() {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    if (this.gain) this.gain.gain.setTargetAtTime(0, t, 0.02)
    if (this.windGain) this.windGain.gain.setTargetAtTime(0, t, 0.05)
    if (this.whistleGain) this.whistleGain.gain.setTargetAtTime(0, t, 0.05)
    if (this._winch) this._winch.gain.gain.setTargetAtTime(0, t, 0.05)
    this.engine(null)
  }

  /** Šum větru: v = m/s vzdušné rychlosti, buffet = přetažení. */
  updateWind(v, buffet) {
    if (!this.ctx || this.muted || !this.windGain) return
    const t = this.ctx.currentTime
    const g = Math.min(0.16, Math.max(0, (v - 14) / 46) ** 1.6 * 0.16) + (buffet ? 0.05 * Math.random() : 0)
    this.windGain.gain.setTargetAtTime(g, t, 0.08)
    this.windFilter.frequency.setTargetAtTime(300 + v * 22 + (buffet ? Math.random() * 300 : 0), t, 0.1)
    const k = Math.max(0, (v - 26) / 40)
    this.whistleGain.gain.setTargetAtTime(Math.min(0.1, k * k * 0.16), t, 0.12)
    this.whistle.frequency.setTargetAtTime(700 + v * 34, t, 0.12)
  }

  /** @param vario m/s  @param dt s */
  update(vario, dt) {
    if (!this.ctx || this.muted) {
      if (this.windGain && this.muted) { this.windGain.gain.value = 0; this.whistleGain.gain.value = 0 }
      return
    }
    const g = this.gain.gain, f = this.osc.frequency
    if (vario > 0.25) {
      // pípání: frekvence 550–1200 Hz, tempo 1.6–5 Hz podle síly stoupání
      const rate = 1.6 + Math.min(5, vario) * 0.75
      this._beepT += dt * rate
      const on = (this._beepT % 1) < 0.42
      f.setTargetAtTime(550 + Math.min(6, vario) * 110, this.ctx.currentTime, 0.03)
      g.setTargetAtTime(on ? 0.14 : 0, this.ctx.currentTime, 0.012)
    } else if (vario < -2.2) {
      f.setTargetAtTime(240 - Math.min(4, -vario - 2.2) * 25, this.ctx.currentTime, 0.05)
      g.setTargetAtTime(0.09, this.ctx.currentTime, 0.05)
    } else {
      g.setTargetAtTime(0, this.ctx.currentTime, 0.04)
    }
  }
}
