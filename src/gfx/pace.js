// pace.js — hlídá plynulost a podle ní mění ostrost obrazu (měřítko hustoty
// bodů). U každého kroku si ověří, jestli pomohl: telefon v úsporném režimu
// jede nejvýš 30 snímků/s a rozmazáním se nezrychlí, tak ať je aspoň ostrý.
// Čistá logika bez three.js — testuje se v Node (tests/pace.test.mjs).
const LESS = 0.14, MORE = 0.2

export class Pace {
  constructor() { this.fps = 60; this.reset() }

  /** Po změně stupně kvality: co se naměřilo a naučilo, už neplatí. */
  reset() { this.cap = Infinity; this.stuck = false; this._settle() }

  _settle(last = null) { this.last = last; this.wait = 4; this.ema = 0; this.slow = this.fast = 0 }

  /**
   * Jednou za snímek.
   * @param o { min, max: meze měřítka, lower: smí se ubrat celý stupeň }
   * @returns null | nové měřítko | 'down' = měřítko nestačí, ubrat celý stupeň
   */
  step(dt, scale, { min, max, lower }) {
    this.wait -= dt
    if (this.wait > 2) return null // přestavba obrazu sama cukne, nepočítat
    this.ema = this.ema ? this.ema + (dt - this.ema) * 0.03 : dt
    const f = this.fps = 1 / this.ema, last = this.last
    if (this.wait > 0) return null
    if (f < (last?.up ? 50 : 40)) { this.slow += dt; this.fast = 0 } else { this.slow = 0; this.fast = f > 57 ? this.fast + dt : 0 }

    if (this.slow > 3) {
      this.slow = 0
      if (last?.up) { this.cap = last.from; this._settle(); return last.from } // přidáno moc
      if (last && !this.stuck && f < last.fps * 1.06) { // ubrání nepomohlo → vrátit
        this.stuck = true
        if (!lower) { this._settle(); return last.from }
      }
      if (!this.stuck && scale > min) { this._settle({ from: scale, fps: f }); return Math.max(min, scale - LESS) }
      return lower ? 'down' : null
    }
    if (this.fast > 8) {
      const top = Math.min(max, this.cap)
      if (scale < top) { this._settle({ from: scale, up: true }); return Math.min(top, scale + MORE) }
      if (last) this.last = null // poslední krok se osvědčil
    }
    return null
  }
}
