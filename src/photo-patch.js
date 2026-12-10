// photo-patch.js — ostrý výřez leteckého snímku, který se drží kolem kluzáku.
// Celá mapa má snímek 12 m/px (víc by se nevešlo do paměti telefonu);
// kolem letadla se proto průběžně dotahují jemnější dlaždice do plátna
// 2048×2048 px a terénní shader je míchá přes základ (uPatchA/B).
// Stejný trik jako v leteckých simulátorech: ostré je jen to, co je blízko.
//
// Dlaždice se stahují do ZADNÍHO plátna; teprve když je celé, prohodí se
// s předním (jinak by pod křídlem naskakovaly čtverečky).
import * as THREE from 'three'
import { lonToPx, latToPx } from './geo.js'

const TILES = 8          // 8×8 dlaždic po 256 px
const SIZE = TILES * 256
const CACHE_MAX = 260    // dlaždice v paměti (sousední výřezy se hodně překrývají)

export class PhotoPatch {
  /**
   * @param terrain  kvůli přepočtu světové metry ↔ zeměpisné souřadnice
   * @param urlOf    (z, x, y) → URL dlaždice
   * @param z        zoom dlaždic (15 ≈ 3 m/px, 17 ≈ 0,75 m/px na 50° s. š.)
   * @param uniforms { tex, rect, on } — uniformy terénního shaderu
   */
  constructor(terrain, urlOf, z, uniforms) {
    this.terrain = terrain
    this.urlOf = urlOf
    this.z = z
    this.u = uniforms
    this.cache = new Map()
    this.front = this._makeLayer()
    this.back = this._makeLayer()
    this.loading = false
    this.center = null // dlaždice (tx, ty) ve středu aktuálního výřezu
    this.enabled = true
    const m = terrain.meta
    // světové metry na jeden globální pixel zoomu z (mapa je malá → lineárně)
    this.mPerPxX = terrain.sizeX / (lonToPx(m.lon1, z) - lonToPx(m.lon0, z))
    this.mPerPxZ = terrain.sizeZ / (latToPx(m.lat0, z) - latToPx(m.lat1, z))
    this.px0 = lonToPx(m.lon0, z)
    this.py0 = latToPx(m.lat1, z)
    /** Velikost výřezu v metrech (pro rozhodování, kdy přecentrovat). */
    this.sizeM = SIZE * this.mPerPxX
  }

  _makeLayer() {
    const cv = document.createElement('canvas')
    cv.width = cv.height = SIZE
    const tex = new THREE.CanvasTexture(cv)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    return { cv, ctx: cv.getContext('2d'), tex }
  }

  _tile(tx, ty) {
    const key = tx + '/' + ty
    let p = this.cache.get(key)
    if (!p) {
      p = new Promise(resolve => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        const t = setTimeout(() => resolve(null), 12000)
        img.onload = () => { clearTimeout(t); resolve(img) }
        img.onerror = () => { clearTimeout(t); resolve(null) } // za hranicí snímek není
        img.src = this.urlOf(this.z, tx, ty)
      })
      this.cache.set(key, p)
      if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value)
    }
    return p
  }

  /**
   * Volat průběžně s polohou kluzáku. Když se vzdálí od středu výřezu
   * o víc než čtvrtinu jeho šířky, začne se chystat nový.
   */
  update(x, z) {
    if (!this.enabled || this.loading) return
    const gx = this.px0 + x / this.mPerPxX, gy = this.py0 + z / this.mPerPxZ
    const tx = Math.round(gx / 256), ty = Math.round(gy / 256) // roh dlaždice nejblíž kluzáku
    if (this.center && Math.abs(tx - this.center.tx) < TILES / 4 && Math.abs(ty - this.center.ty) < TILES / 4) return
    this._load(tx, ty)
  }

  async _load(tx, ty) {
    this.loading = true
    const x0 = tx - TILES / 2, y0 = ty - TILES / 2
    const jobs = []
    for (let j = 0; j < TILES; j++) {
      for (let i = 0; i < TILES; i++) jobs.push(this._tile(x0 + i, y0 + j).then(img => ({ img, i, j })))
    }
    const tiles = await Promise.all(jobs)
    const L = this.back
    L.ctx.fillStyle = '#fff' // bílá = bez dat, shader ji pozná a nechá základ
    L.ctx.fillRect(0, 0, SIZE, SIZE)
    let ok = 0
    for (const t of tiles) {
      if (!t.img) continue
      L.ctx.drawImage(t.img, t.i * 256, t.j * 256)
      ok++
    }
    this.back = this.front
    this.front = L
    this.center = { tx, ty }
    L.tex.needsUpdate = true
    this.u.tex.value = L.tex
    this.u.rect.value.set(
      (x0 * 256 - this.px0) * this.mPerPxX, (y0 * 256 - this.py0) * this.mPerPxZ,
      SIZE * this.mPerPxX, SIZE * this.mPerPxZ)
    this.u.on.value = (ok && this.enabled) ? 1 : 0
    this.loading = false
  }

  setEnabled(on) {
    this.enabled = on
    if (!on) this.u.on.value = 0
    else if (this.center) this.u.on.value = 1
  }

  dispose() {
    this.setEnabled(false)
    this.front.tex.dispose()
    this.back.tex.dispose()
    this.cache.clear()
  }
}
