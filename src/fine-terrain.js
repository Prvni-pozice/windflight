// fine-terrain.js — jemný reliéf, který se drží kolem kluzáku.
// Celá mapa má výšky po 55 m: skály, lomy a hrany údolí jsou z toho oblé.
// Kolem letadla se proto dotahuje výřez s krokem ~8 m a hrubá síť se pod
// ním nekreslí (uFineRect v terénním shaderu). Stejný trik jako u snímků.
//
// Zdroj výšek:
//   dmr5g      Česko — DMR 5G © ČÚZK (lidar, 2 m), jeden výřez = jeden dotaz
//   terrarium  zbytek světa — dlaždice Terrarium v zoomu 13 (~12 m)
// K okraji výřezu se jemné výšky plynule vracejí k hrubým, takže šev není
// vidět. Kde ČÚZK data nemá (za hranicí), zůstává hrubá síť.
import * as THREE from 'three'
import Lerc from 'lerc'
import { mercFrame, terrariumHeight, TERRARIUM_URL, DMR5G_URL } from './geo.js'

const TERR_Z = 13
const tick = () => new Promise(r => setTimeout(r, 0))

export class FineTerrain {
  /** @param source 'dmr5g' | 'terrarium'  @param onSwap volá se po každé výměně výřezu */
  constructor(scene, terrain, { source = 'terrarium', onSwap = () => {} } = {}) {
    this.scene = scene
    this.terrain = terrain
    this.source = source
    this.onSwap = onSwap
    this.frame = mercFrame(terrain.meta, TERR_Z)
    this.enabled = false
    this.ready = false
    this.loading = false
    this.mesh = null
    this._retryAt = 0
    this._tiles = new Map()
    this.mat = terrain.makeMaterial('WF_FINE', {
      // v pásku, kde se výřez překrývá s hrubou sítí, má vyhrát hrubá (jinak by to tam problikávalo)
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2,
    })
  }

  /** @param n vrcholů na stranu (0 = vypnuto), size = strana výřezu v metrech */
  setLevel(n, size = 4096) {
    if (n === this.n && size === this.size) return
    this._dispose()
    this.n = n
    this.size = size
    this.enabled = n > 0
    if (!this.enabled) return
    this.step = size / (n - 1)
    const N = n * n
    this.H = new Float32Array(N)      // výšky právě zobrazeného výřezu (fyzika)
    this._back = { H: new Float32Array(N), pos: new Float32Array(N * 3), nor: new Float32Array(N * 3), col: new Float32Array(N * 3), sh: new Float32Array(N) }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N * 3), 3))
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3))
    geo.setAttribute('aShadow', new THREE.BufferAttribute(new Float32Array(N), 1))
    geo.setAttribute('aWater', new THREE.BufferAttribute(new Float32Array(N), 1))
    const idx = new Uint32Array((n - 1) * (n - 1) * 6)
    let k = 0
    for (let r = 0; r < n - 1; r++) {
      for (let q = 0; q < n - 1; q++) {
        const a = r * n + q
        idx[k++] = a; idx[k++] = a + n; idx[k++] = a + 1
        idx[k++] = a + 1; idx[k++] = a + n; idx[k++] = a + n + 1
      }
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1))
    this.mesh = new THREE.Mesh(geo, this.mat)
    this.mesh.visible = false
    this.scene.add(this.mesh)
    this.terrain.u.uFineInset.value = 75 / size
  }

  _dispose() {
    const was = this.ready
    this.ready = false
    this.center = null
    this._job = (this._job || 0) + 1 // rozdělaný výřez zahodit
    this.terrain.u.uFineOn.value = 0
    if (this.mesh) {
      this.scene.remove(this.mesh)
      this.mesh.geometry.dispose()
      this.mesh = null
    }
    if (was) this.onSwap()
  }

  /** Jemná výška v bodě, nebo null mimo výřez. */
  sample(x, z) {
    if (!this.ready) return null
    const fx = (x - this.x0) / this.step, fz = (z - this.z0) / this.step, n = this.n
    if (fx < 0 || fz < 0 || fx > n - 1 || fz > n - 1) return null
    const i0 = Math.min(n - 2, fx | 0), j0 = Math.min(n - 2, fz | 0)
    const tx = fx - i0, tz = fz - j0, h = this.H, i = j0 * n + i0
    return h[i] * (1 - tx) * (1 - tz) + h[i + 1] * tx * (1 - tz) + h[i + n] * (1 - tx) * tz + h[i + n + 1] * tx * tz
  }

  /** Volat průběžně s polohou kluzáku. */
  update(x, z) {
    if (!this.enabled || this.loading || performance.now() < this._retryAt) return
    const c = this.center
    if (c && Math.abs(x - c.x) < this.size * 0.2 && Math.abs(z - c.z) < this.size * 0.2) return
    this._load(x, z)
  }

  async _load(x, z) {
    this.loading = true
    const job = this._job
    const t = this.terrain, { n, size, step } = this
    // na mřížce kroku, ať vrcholy mezi výřezy neplavou; celý uvnitř mapy
    const snap = v => Math.round(v / step) * step
    const x0 = snap(Math.max(0, Math.min(t.sizeX - size, x - size / 2)))
    const z0 = snap(Math.max(0, Math.min(t.sizeZ - size, z - size / 2)))
    let raw = null
    try {
      raw = this.source === 'dmr5g' ? await this._dmr(x0, z0) : await this._terrarium(x0, z0)
    } catch (e) {
      console.warn('jemný reliéf nenačten:', e)
    }
    if (job !== this._job) { this.loading = false; return }
    if (!raw) {
      // ČÚZK neodpovídá nebo tu data nemá → zkusit světový zdroj; ten když selže, počkat
      if (this.source === 'dmr5g') this.source = 'terrarium'
      else this._retryAt = performance.now() + 30000
      this.loading = false
      return
    }
    await this._buildBack(x0, z0, raw.h, raw.w)
    if (job !== this._job) { this.loading = false; return }

    // výměna naráz: výšky pro fyziku, vrcholy, výřez v shaderu
    const b = this._back, g = this.mesh.geometry.attributes
    this.H.set(b.H)
    g.position.array.set(b.pos); g.normal.array.set(b.nor); g.color.array.set(b.col); g.aShadow.array.set(b.sh)
    g.position.needsUpdate = g.normal.needsUpdate = g.color.needsUpdate = g.aShadow.needsUpdate = true
    this.mesh.geometry.computeBoundingSphere()
    this.x0 = x0; this.z0 = z0
    this.center = { x: x0 + size / 2, z: z0 + size / 2 }
    t.u.uFineRect.value.set(x0, z0, size, size)
    t.u.uFineOn.value = 1
    this.mesh.visible = true
    this.ready = true
    this.loading = false
    this.onSwap()
  }

  /** Výřez DMR 5G: n×n výšek, střed pixelu přesně na vrcholu. */
  async _dmr(x0, z0) {
    const { n, size, step, frame } = this
    const [mx0, myTop] = frame.toMerc(x0 - step / 2, z0 - step / 2)
    const [mx1, myBot] = frame.toMerc(x0 + size + step / 2, z0 + size + step / 2)
    const r = await fetch(DMR5G_URL(mx0, myBot, mx1, myTop, n))
    if (!r.ok) throw new Error(`DMR 5G HTTP ${r.status}`)
    const d = Lerc.decode(await r.arrayBuffer())
    if (d.width !== n || d.height !== n) throw new Error('DMR 5G: nečekaný rozměr')
    const px = d.pixels[0], mask = d.mask || d.maskData
    const h = new Float32Array(n * n), w = new Float32Array(n * n)
    let ok = 0
    for (let i = 0; i < n * n; i++) {
      const v = px[i]
      if ((mask && !mask[i]) || !(v > -200 && v < 9000)) continue
      h[i] = v; w[i] = 1; ok++
    }
    return ok > n * n * 0.03 ? { h, w: ok === n * n ? null : w } : null
  }

  _tile(tx, ty) {
    const key = tx + '/' + ty
    let p = this._tiles.get(key)
    if (!p) {
      p = new Promise((resolve, reject) => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        const to = setTimeout(() => reject(new Error('timeout')), 15000)
        img.onload = () => { clearTimeout(to); resolve(img) }
        img.onerror = () => { clearTimeout(to); reject(new Error('dlaždice výšek')) }
        img.src = TERRARIUM_URL(TERR_Z, tx, ty)
      })
      p.catch(() => this._tiles.delete(key))
      this._tiles.set(key, p)
      if (this._tiles.size > 40) this._tiles.delete(this._tiles.keys().next().value)
    }
    return p
  }

  /** Výřez z dlaždic Terrarium (zoom 13), bilineárně na vrcholy. */
  async _terrarium(x0, z0) {
    const { n, size, step, frame } = this
    const [pxa, pya] = frame.toPx(x0, z0), [pxb, pyb] = frame.toPx(x0 + size, z0 + size)
    const tx0 = Math.floor((pxa - 1) / 256), tx1 = Math.floor((pxb + 1) / 256)
    const ty0 = Math.floor((pya - 1) / 256), ty1 = Math.floor((pyb + 1) / 256)
    const jobs = []
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) jobs.push(this._tile(tx, ty).then(img => ({ img, tx, ty })))
    }
    const tiles = await Promise.all(jobs)
    const W = (tx1 - tx0 + 1) * 256, Hh = (ty1 - ty0 + 1) * 256
    const cv = document.createElement('canvas')
    cv.width = W; cv.height = Hh
    const ctx = cv.getContext('2d', { willReadFrequently: true })
    for (const t of tiles) ctx.drawImage(t.img, (t.tx - tx0) * 256, (t.ty - ty0) * 256)
    const px = ctx.getImageData(0, 0, W, Hh).data
    const at = (ix, iy) => { const i = (iy * W + ix) * 4; return terrariumHeight(px[i], px[i + 1], px[i + 2]) }
    const h = new Float32Array(n * n)
    for (let j = 0; j < n; j++) {
      const fy = Math.max(0, Math.min(Hh - 1.001, pya + j * step / frame.mz - ty0 * 256 - 0.5))
      const y0 = fy | 0, ty = fy - y0
      for (let i = 0; i < n; i++) {
        const fx = Math.max(0, Math.min(W - 1.001, pxa + i * step / frame.mx - tx0 * 256 - 0.5))
        const xx = fx | 0, tx = fx - xx
        h[j * n + i] = at(xx, y0) * (1 - tx) * (1 - ty) + at(xx + 1, y0) * tx * (1 - ty) +
          at(xx, y0 + 1) * (1 - tx) * ty + at(xx + 1, y0 + 1) * tx * ty
      }
    }
    return { h, w: null }
  }

  /**
   * Zadní sada vrcholů: výšky smíchané s hrubou sítí (k okraji a tam, kde
   * jemná data chybí), normály ze spádu, barva a stín převzaté z hrubé sítě.
   * Po řádcích s přestávkami — čtvrt milionu vrcholů naráz by škublo.
   */
  async _buildBack(x0, z0, fine, valid) {
    const t = this.terrain, { n, step } = this, b = this._back
    const job = this._job
    if (valid) blurValid(valid, n)
    const EDGE = 0.1 * (n - 1)
    let slice = performance.now()
    for (let j = 0; j < n; j++) {
      if (performance.now() - slice > 6) { await tick(); if (job !== this._job) return; slice = performance.now() }
      const z = z0 + j * step
      const ej = Math.min(j, n - 1 - j)
      for (let i = 0; i < n; i++) {
        const k = j * n + i, x = x0 + i * step
        const e = Math.min(1, Math.min(ej, Math.min(i, n - 1 - i)) / EDGE)
        let w = e * e * (3 - 2 * e)
        if (valid) w *= valid[k]
        const c = t.heightAt(x, z)
        b.H[k] = c + (fine[k] - c) * w
        b.pos[k * 3] = x; b.pos[k * 3 + 2] = z
        t.tintAt(x, z, b.col, k * 3)
        b.sh[k] = t.shadowAt(x, z)
      }
    }
    await tick()
    if (job !== this._job) return
    const H = b.H, inv2 = 1 / (2 * step)
    for (let j = 0; j < n; j++) {
      const ju = Math.max(0, j - 1) * n, jd = Math.min(n - 1, j + 1) * n
      for (let i = 0; i < n; i++) {
        const k = j * n + i
        const nx = (H[j * n + Math.max(0, i - 1)] - H[j * n + Math.min(n - 1, i + 1)]) * inv2
        const nz = (H[ju + i] - H[jd + i]) * inv2
        const inv = 1 / Math.hypot(nx, 1, nz)
        b.pos[k * 3 + 1] = H[k]
        b.nor[k * 3] = nx * inv; b.nor[k * 3 + 1] = inv; b.nor[k * 3 + 2] = nz * inv
      }
    }
  }

  dispose() {
    this._dispose()
    this.mat.dispose()
  }
}

/**
 * Platnost dat (0/1) → váha: uvnitř platné oblasti 1, k její hranici plynule
 * k nule, mimo ni 0. Dvojí rozmazání okénkem a posun prahu na polovinu.
 */
function blurValid(v, n, R = 12) {
  const src = v.slice(), tmp = new Float32Array(n * n)
  const pass = (a, o, rows) => {
    for (let r = 0; r < n; r++) {
      let sum = 0, cnt = 0
      const at = q => (rows ? r * n + q : q * n + r)
      for (let q = 0; q < Math.min(n, R + 1); q++) { sum += a[at(q)]; cnt++ }
      for (let q = 0; q < n; q++) {
        o[at(q)] = sum / cnt
        const add = q + R + 1, del = q - R
        if (add < n) { sum += a[at(add)]; cnt++ }
        if (del >= 0) { sum -= a[at(del)]; cnt-- }
      }
    }
  }
  pass(v, tmp, true)
  pass(tmp, v, false)
  for (let i = 0; i < n * n; i++) v[i] = src[i] ? Math.max(0, Math.min(1, (v[i] - 0.5) * 2.2)) : 0
}
