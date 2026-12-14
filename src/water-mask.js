// water-mask.js — vodní plochy z OpenStreetMap jako maska kolem kluzáku.
// Letecký snímek má vodu tmavou a mrtvou; terénní shader podle masky hladinu
// srovná do roviny, přimíchá odraz oblohy a nechá na ní třpytit slunce
// (rybníky, přehrady, Vltava). Stejné dlaždice jako budovy (osm-tiles.js).
import * as THREE from 'three'
import { mercFrame } from './geo.js'
import { osmTile, OSM_Z } from './osm-tiles.js'

const SIZE = 1024

export class WaterMask {
  /** @param uniforms { tex, rect, on } — uniformy terénního shaderu */
  constructor(terrain, uniforms) {
    this.frame = mercFrame(terrain.meta, OSM_Z)
    this.u = uniforms
    this.span = 0
    this._center = null
    this._job = 0
    this.cv = document.createElement('canvas')
    this.cv.width = this.cv.height = SIZE
    this.ctx = this.cv.getContext('2d')
    this.tex = new THREE.CanvasTexture(this.cv)
    this.tex.generateMipmaps = false
    this.tex.minFilter = THREE.LinearFilter
  }

  setLevel(span) {
    if (span === this.span) return
    this.span = span
    this._center = null
    if (!span) this.u.on.value = 0
  }

  update(x, z) {
    if (!this.span) return
    const [px, py] = this.frame.toPx(x, z)
    const odd = this.span % 2 === 1
    const cx = odd ? Math.floor(px / 256) : Math.round(px / 256)
    const cy = odd ? Math.floor(py / 256) : Math.round(py / 256)
    if (this._center && this._center[0] === cx && this._center[1] === cy) return
    this._center = [cx, cy]
    this._draw(cx - Math.floor(this.span / 2), cy - Math.floor(this.span / 2), this.span)
  }

  async _draw(x0, y0, n) {
    const job = ++this._job
    const jobs = []
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) jobs.push(osmTile(x0 + i, y0 + j).then(d => ({ d, i, j })))
    }
    const tiles = await Promise.all(jobs)
    if (job !== this._job) return // mezitím přišel novější výřez
    const ctx = this.ctx, s = SIZE / n
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, SIZE, SIZE)
    ctx.fillStyle = '#fff'
    let any = false
    for (const { d, i, j } of tiles) {
      if (!d) continue
      for (const f of d.water) {
        const k = s / f.extent
        ctx.beginPath()
        for (const poly of f.polys) {
          for (const r of [poly.outer, ...poly.holes]) {
            ctx.moveTo(i * s + r[0] * k, j * s + r[1] * k)
            for (let q = 2; q < r.length; q += 2) ctx.lineTo(i * s + r[q] * k, j * s + r[q + 1] * k)
            ctx.closePath()
          }
        }
        ctx.fill('evenodd')
        any = true
      }
    }
    const fr = this.frame
    this.tex.needsUpdate = true
    this.u.tex.value = this.tex
    this.u.rect.value.set((x0 * 256 - fr.px0) * fr.mx, (y0 * 256 - fr.py0) * fr.mz, n * 256 * fr.mx, n * 256 * fr.mz)
    this.u.on.value = any && this.span ? 1 : 0
  }
}
