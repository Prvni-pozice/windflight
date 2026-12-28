// pace.js — hlídá plynulost a podle ní přidává a ubírá obraz: nejdřív ostrost
// (měřítko hustoty bodů), pak celý stupeň kvality. U každého kroku si ověří, jestli
// pomohl: telefon v úsporném režimu jede nejvýš 30 snímků/s a rozmazáním se
// nezrychlí, tak ať je aspoň hezký. Čistá logika bez three.js — testuje se v Node
// (tests/pace.test.mjs).
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/**
 * Výchozí stupeň podle krátké zkoušky grafiky (probe.js).
 * @param speed miliardy kroků zkoušky za vteřinu, points kolik milionů bodů se kreslí na jednotlivých stupních
 * @returns pořadí stupně; radši nižší, nahoru se to v menu doladí samo
 */
export function startAt(speed, points, cost) {
  let best = 0
  cost.forEach(([fixed, perPoint], i) => { if ((fixed + perPoint * points[i]) / speed < 12) best = i })
  return best
}

export class Pace {
  constructor() { this.fps = 60; this.loads = []; this.reset() }

  /** Hráč nebo hra změnili stupeň: co se naměřilo a naučilo, už neplatí. */
  reset() { this.hold = 0; this._learn(null) }

  _learn(last) { this.cap = Infinity; this.stuck = false; this._settle(last, 5) }

  /** Přestavba obrazu sama cukne → první chvíli nepočítat. @param last co se právě zkouší */
  _settle(last = null, wait = 2.5) { this.last = last; this.wait = wait; this.ema = 0; this.slow = this.fast = 0; this.loads.length = 0 }

  /** Jak dlouho doopravdy trval jeden snímek i s grafikou (ms), viz World.render. */
  load(ms) { this.loads.push(ms); if (this.loads.length > 5) this.loads.shift() }

  /** Střední čas snímku, 0 = neví se. */
  get work() { return this.loads.length < 3 ? 0 : [...this.loads].sort((a, b) => a - b)[this.loads.length >> 1] }

  /**
   * Jednou za snímek.
   * @param o { d: hustota bodů stupně při měřítku 1, sharp: nejvyšší hustota, která má smysl,
   *            min: nejmenší měřítko, lower, upper: hustota sousedního stupně, 0 = tam se nesmí }
   * @returns null | { level: −1 | 0 | 1, scale }
   */
  step(dt, scale, { d, sharp, min, lower, upper }) {
    this.wait -= dt
    if (this.wait > 1.5) return null
    this.ema = this.ema ? this.ema + (dt - this.ema) * 0.03 : dt
    const f = this.fps = 1 / this.ema, { last, work } = this
    if (this.wait > 0) return null
    if (f > 57) this.hold = 0
    const bad = f < (last?.up ? 50 : 45) && !(this.hold && f > this.hold * 0.93)
    if (bad) { this.slow += dt; this.fast = 0 } else { this.slow = 0; this.fast = f > 57 ? this.fast + dt : 0 }

    if (this.slow > (f < 25 ? 1.2 : 2.5)) {
      this.slow = 0
      if (last?.up) { // přidáno moc → zpátky a dál už nezkoušet
        if (last.level) { this._learn(null); return { level: -1, scale: last.from } }
        this.cap = last.from; this._settle(); return { level: 0, scale: last.from }
      }
      // půlku snímku se jen čeká → nebrzdí grafika, ale displej nebo úsporný režim
      if (work && work < 500 / f) { this.hold = f; return null }
      if (last && f < last.fps * 1.06) { // ubrání nepomohlo → vrátit
        if (last.level || !lower) { this.hold = f; const { from, level } = last; level ? this._learn(null) : this._settle(); return { level: level ? 1 : 0, scale: from } }
        this.stuck = true; scale = last.from
      }
      const enough = !lower || f / 58 > (min / scale) ** 2 // jinak by nestačila ani nejmenší ostrost → rovnou stupeň
      if (!this.stuck && enough && scale > min + 0.01) { this._settle({ from: scale, fps: f }); return { level: 0, scale: Math.max(min, scale * clamp(Math.sqrt(f / 58), 0.7, 0.92)) } }
      if (!lower) return null
      this._learn({ from: scale, fps: f, level: true })
      return { level: -1, scale: clamp(scale * d / lower, min, 1) } // hustota bodů zůstane, ubere se jen výprava
    }
    const quick = work && work < 8.5 // zbývá aspoň půlka času → není na co čekat
    if (this.fast > (quick ? 1.5 : 8)) {
      const top = Math.min(this.cap, Math.max(1, (upper || sharp) / d))
      if (scale < top - 0.01) { this._settle({ from: scale, up: true }); return { level: 0, scale: Math.min(top, scale * (quick ? clamp(Math.sqrt(12 / work), 1.1, 1.4) : 1.15)) } }
      if (upper && this.cap === Infinity) { this._learn({ from: scale, up: true, level: true }); return { level: 1, scale: clamp(scale * d / upper, 0.75, 1) } }
      this.last = null // poslední krok se osvědčil
    }
    return null
  }
}
