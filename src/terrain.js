// terrain.js — terén, jak ho zná hra: výšky, sklony, pokrytí. Kreslí ho
// gfx/ground.js; tady není nic z grafiky, takže stejný kód běží v testech.
// Zapečený Chamonix / Mont Blanc (Copernicus GLO-30 DEM) nebo česká oblast
// složená z online dlaždic (online-terrain.js).
// Souřadnice světa v METRECH: x na východ (0..sizeX), z na jih (0..sizeZ),
// y = nadmořská výška. Řádek 0 dat = severní okraj (z=0).
import * as THREE from 'three'
import { mercFrame, latToPx } from './geo.js'

export class Terrain {
  /** Načte zapečený Chamonix: public/terrain/chamonix.{json,bin} + pokrytí. */
  static async loadBaked() {
    const [meta, buf, cover] = await Promise.all([
      fetch('/terrain/chamonix.json').then(r => r.json()),
      fetch('/terrain/chamonix.bin').then(r => r.arrayBuffer()),
      // pokrytí je nepovinné — bez něj se barví jen podle výšky a sklonu
      fetch('/terrain/chamonix-cover.bin')
        .then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
    ])
    return { meta, heights: new Uint16Array(buf), cover: cover && new Uint8Array(cover) }
  }

  /** @param ortho plátno s leteckým snímkem oblasti (sever nahoře) */
  constructor(meta, heights, cover = null, ortho = null) {
    this.cover = cover
    this.ortho = ortho
    this.land = null // přesné výšky z grafiky (gfx/land.js), viz surfaceAt
    this.meta = meta
    this.gw = meta.gw
    this.gh = meta.gh
    this.sizeX = meta.widthM
    this.sizeZ = meta.heightM
    this.heights = heights
    // Mřížka výšek má řádky po stejných zeměpisných šířkách, svět (snímky, domy,
    // vodstvo) leží v Mercatoru. Rozdíl dělá uprostřed mapy asi 20 m; křivka je
    // skoro přesně parabola, takže stačí jeden koeficient.
    this._merc = mercFrame(meta, 0)
    const mid = latToPx((meta.lat0 + meta.lat1) / 2, 0)
    this._bow = (0.5 - this._merc.toWorld(0, mid)[1] / this.sizeZ) * 4 * (this.gh - 1)
  }

  /** Řádek mřížky výšek (neceločíselný) pro souřadnici světa z. */
  gridZ(z) {
    const t = Math.min(1, Math.max(0, z / this.sizeZ))
    return t * (this.gh - 1) + this._bow * t * (1 - t)
  }

  /** Třída pokrytí v daném místě (10 les, 30 tráva, 60 skála, 70 led, 80 voda…).
   *  Bez načtených dat vrací 0. */
  coverAt(x, z) {
    if (!this.cover) return 0
    const gx = Math.round(Math.min(this.gw - 1, Math.max(0, x / this.sizeX * (this.gw - 1))))
    const gz = Math.round(this.gridZ(z))
    return this.cover[gz * this.gw + gx]
  }

  /** Výška, pod kterou leží daný podíl mapy (0–1) — např. kde je „dno údolí“. */
  heightPercentile(p) {
    const step = 7, s = []
    for (let i = 0; i < this.heights.length; i += step) s.push(this.heights[i])
    s.sort((a, b) => a - b)
    return s[Math.min(s.length - 1, Math.floor(p * s.length))]
  }

  /** Výška terénu v metrech (bilineárně), mimo mapu drží okraj. */
  heightAt(x, z) {
    const fx = Math.min(this.gw - 1.001, Math.max(0, x / this.sizeX * (this.gw - 1)))
    const fz = Math.min(this.gh - 1.001, this.gridZ(z))
    const x0 = Math.floor(fx), z0 = Math.floor(fz)
    const tx = fx - x0, tz = fz - z0
    const h = this.heights
    const i = z0 * this.gw + x0
    return h[i] * (1 - tx) * (1 - tz) + h[i + 1] * tx * (1 - tz) +
      h[i + this.gw] * (1 - tx) * tz + h[i + this.gw + 1] * tx * tz
  }

  /**
   * Výška povrchu, jak ho hráč VIDÍ: přesné výšky, které kreslí grafika (než
   * se načtou a v testech hrubá mřížka). Na tom se přistává, stojí stromy a domy.
   * Termika, svahové proudění a tratě dál počítají s `heightAt` — let má
   * být stejný pro každého bez ohledu na nastavenou kvalitu.
   */
  surfaceAt(x, z) { return this.land ? this.land.height(x, z) : this.heightAt(x, z) }

  /** Normála terénu (pro svahové proudění a barvy). */
  normalAt(x, z, out = new THREE.Vector3()) {
    const d = 60 // metrů
    const hx = this.heightAt(x + d, z) - this.heightAt(x - d, z)
    const hz = this.heightAt(x, z + d) - this.heightAt(x, z - d)
    return out.set(-hx / (2 * d), 1, -hz / (2 * d)).normalize()
  }

  /** Sklon (0 = rovina, 1 = svislá stěna) a orientace svahu (azimut po svahu dolů). */
  slopeAspect(x, z) {
    const n = this.normalAt(x, z, _n)
    const slope = 1 - n.y
    const aspect = Math.atan2(n.x, n.z) // směr, kam svah "kouká" (x=východ, z=jih)
    return { slope, aspect, n }
  }

  /** lat/lon → lokální metry (pro rozmístění bran a startu). */
  fromLatLon(lat, lon) {
    const m = this.meta
    const x = (lon - m.lon0) / (m.lon1 - m.lon0) * this.sizeX
    const z = this._merc.toWorld(0, latToPx(lat, 0))[1]
    return { x, z }
  }
}

const _n = new THREE.Vector3()
