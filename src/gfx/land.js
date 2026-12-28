// land.js — data krajiny: výšky, porost, voda, obzor. Stejná čísla čte
// procesor (let, stromy) i grafika (textury), takže co je vidět, to platí.
// Začíná hrubými výškami hry a za chodu se zpřesňuje z workeru (worker.js):
// nejdřív výšky celé mapy, pak lesy po blocích od letadla ven.
import * as THREE from 'three'
import { FAR, Frame } from './frame.js'
import { spline, smooth } from './codec.js'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

const N = 2048, NF = 1024 // výšky mapy ~16 m, obzor 200 m
const GRID = 8 // bloků porostu na stranu

export class Land {
  /** @param o { crew: viz crew.js, surf: 4096 | 2048, core: přesné výšky, když už jsou | null } */
  constructor(terrain, renderer, o) {
    this.game = terrain; this.r = renderer; this.frame = new Frame(terrain.meta)
    this.crew = o.crew; this.src = o.crew.src; this.exact = !!o.core; this.core = o.core || coarse(terrain); this.NS = o.surf; this.NB = this.NS / GRID
    this.sx = this.frame.sx; this.sz = this.frame.sz
    // (co, obdélník, nezměněný vnitřek) → stromy a domy se posadí znovu, stíny přepočítají
    this.onChange = () => {}
    this.blocks = new Map(); this.busy = 0
    this.fine = null; this.fineN = 0; this.fineBusy = false; this.fineWait = 0
    this._woods(); this._textures()
  }

  ask(...a) { return this.crew.ask(...a) }

  /** Hrubý začátek: les podle barvy snímku v herní mřížce. */
  _woods() {
    const t = this.game, n = this.NS, s = this.surf = new Uint8Array(n * n * 4), c = t.cover
    if (!c) return
    for (let j = 0; j < n; j++) {
      const fv = Math.min(t.gh - 1.001, t.gridZ((j + 0.5) / n * this.sz)), y = fv | 0, b = fv - y
      for (let i = 0; i < n; i++) {
        const fu = Math.min(t.gw - 1.001, (i + 0.5) / n * (t.gw - 1)), x = fu | 0, a = fu - x, q = y * t.gw + x, o = (j * n + i) * 4
        const w = ((c[q] === 10) * (1 - a) + (c[q + 1] === 10) * a) * (1 - b) + ((c[q + t.gw] === 10) * (1 - a) + (c[q + t.gw + 1] === 10) * a) * b
        s[o] = w > 0.5 ? 95 : 0; s[o + 1] = 150; s[o + 3] = 255
      }
    }
  }

  _textures() {
    const float = (a, n) => {
      const t = new THREE.DataTexture(a, n, n, THREE.RedFormat, THREE.FloatType)
      t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true
      return t
    }
    this.coreTex = float(this.core, N)
    this.far = new Float32Array(NF * NF).fill(this.game.meta.hmin); this.farTex = float(this.far, NF)
    // do grafiky jen výška porostu a voda (druh stromů potřebuje jen procesor) → poloviční paměť i přenosy
    const t = this.surfTex = new THREE.DataTexture(two(this.surf), this.NS, this.NS, THREE.RGFormat)
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter
    t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true
    this.r.initTexture(t); t.generateMipmaps = false; t.image.data = null // dál se mění už jen po blocích
    // základní snímek celé mapy (plátno z online-terrain.js) a snímek obzoru
    const photo = im => { const p = new THREE.Texture(im); p.colorSpace = THREE.SRGBColorSpace; p.flipY = false; p.anisotropy = 8; p.needsUpdate = true; return p }
    this._photo = photo
    const gray = document.createElement('canvas'); gray.width = gray.height = 4
    const g = gray.getContext('2d'); g.fillStyle = '#4a5a3c'; g.fillRect(0, 0, 4, 4)
    this.basePhoto = photo(this.game.ortho || gray); this.farPhoto = photo(gray)
    const cv = document.createElement('canvas'); cv.width = cv.height = 2048
    const q = cv.getContext('2d', { willReadFrequently: true })
    q.drawImage(this.game.ortho || gray, 0, 0, 2048, 2048)
    this.photo = q.getImageData(0, 0, 2048, 2048).data // barvy pro stromy (16 m na bod stačí)
    const m = this.frame
    // sdílí je terén, stíny krajiny i další materiály
    this.U = {
      uMap: { value: new THREE.Vector4(m.cx, m.cz, 1 / m.sx, 1 / m.sz) },
      uCoreH: { value: this.coreTex }, uFarH: { value: this.farTex }, uSurf: { value: this.surfTex },
      uFineH: { value: this.farTex }, uFineR: { value: new THREE.Vector4(0, 0, 1, 0) }, // roh, 1/krok, počet bodů (0 = vypnuto)
      uBase: { value: this.basePhoto }, uFarPhoto: { value: this.farPhoto },
      uCoreG: { value: null }, uFarG: { value: null }, uFineG: { value: null },
    }
    this.slopes = {}
    this._slope('uCoreG', this.coreTex, N, m.sx / N, m.sz / N); this._slope('uFarG', this.farTex, NF, FAR / NF, FAR / NF)
    this.U.uFineG.value = this.U.uCoreG.value
  }

  /** Sklon terénu do textury s mipmapami: světlo na povrchu pak stojí jedno čtení. */
  _slope(name, tex, n, dx, dz) {
    this.slopeQuad ||= new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { t: { value: null }, k: { value: new THREE.Vector2() }, n: { value: 0 } }, depthTest: false, depthWrite: false,
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`uniform highp sampler2D t; uniform highp vec2 k; uniform int n;
        float H(int x, int y) { return texelFetch(t, clamp(ivec2(gl_FragCoord.xy) + ivec2(x, y), ivec2(0), ivec2(n - 1)), 0).r; }
        void main() {
          float a = H(-1, -1), b = H(1, -1), c = H(-1, 1), d = H(1, 1);
          gl_FragColor = vec4((b + d - a - c + 6.0 * (H(1, 0) - H(-1, 0))) / 16.0 * k.x, (c + d - a - b + 6.0 * (H(0, 1) - H(0, -1))) / 16.0 * k.y, 0.0, 1.0);
        }`,
    }))
    let rt = this.slopes[name]
    if (rt?.width !== n) {
      rt?.dispose()
      rt = this.slopes[name] = new THREE.WebGLRenderTarget(n, n, { format: THREE.RGFormat, type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 })
    }
    const u = this.slopeQuad.material.uniforms, old = this.r.getRenderTarget()
    u.t.value = tex; u.k.value.set(1 / dx, 1 / dz); u.n.value = n
    this.r.setRenderTarget(rt); this.slopeQuad.render(this.r); this.r.setRenderTarget(old)
    this.U[name].value = rt.texture
  }

  /** Přesné výšky celé mapy, když ještě nejsou; hotovo, i když služba neodpoví (zůstanou hrubé). */
  async loadCore() {
    if (this.exact) return
    const copy = this.core.slice()
    const { heights } = await this.ask('core', { base: copy, n: N }, [copy.buffer])
    this.core.set(heights); this.coreTex.needsUpdate = true
    this._slope('uCoreG', this.coreTex, N, this.sx / N, this.sz / N)
    this.fineWait = 0
    this.onChange('height', null)
  }

  /** @param far slib z askFar() */
  async loadFar(far) {
    const { heights, photo } = await far
    this.far.set(heights); this.farTex.needsUpdate = true
    this._slope('uFarG', this.farTex, NF, FAR / NF, FAR / NF)
    this.farPhoto = this.U.uFarPhoto.value = this._photo(photo)
    this.onChange('far', null)
  }

  /** Průběžně: porost po blocích kolem letadla a jemné výšky pod ním. */
  update(x, z, reach) {
    if (this.busy < (this.crew.file ? 6 : 2)) { // zapečený blok je jen malý soubor
      let best = -1, bd = reach
      for (let i = 0; i < GRID * GRID; i++) {
        if (this.blocks.has(i)) continue
        const bx = i % GRID, by = i / GRID | 0, w = this.sx / GRID, h = this.sz / GRID
        const d = Math.hypot(Math.max(0, bx * w - x, x - (bx + 1) * w), Math.max(0, by * h - z, z - (by + 1) * h)) + 0.02 * Math.hypot((bx + 0.5) * w - x, (by + 0.5) * h - z)
        if (d < bd) { bd = d; best = i }
      }
      if (best >= 0) this._block(best)
    }
    if (this.fineN && !this.fineBusy && performance.now() > this.fineWait) {
      const f = this.fine, size = this.fineN * this.fineStep, lim = size * 0.18
      const cx = Math.max(size / 2, Math.min(this.sx - size / 2, x)), cz = Math.max(size / 2, Math.min(this.sz - size / 2, z))
      if (!f || Math.abs(cx - f.x0 - size / 2) > lim || Math.abs(cz - f.z0 - size / 2) > lim) this._fine(cx - size / 2, cz - size / 2)
    }
  }

  async _block(i) {
    const n = this.NB, bx = i % GRID, by = i / GRID | 0
    this.blocks.set(i, 1); this.busy++
    try {
      const { data } = await this.ask('surf', { bx, by, n })
      for (let y = 0; y < n; y++) this.surf.set(data.subarray(y * n * 4, y * n * 4 + n * 4), ((by * n + y) * this.NS + bx * n) * 4)
      this.blocks.set(i, 2)
      // zmenšené stupně jen pro tenhle blok; přepočítat je v grafice pro celou mapu by při každém bloku cuklo
      for (let a = two(data), k = n, l = 0; k; a = half(a, k), k >>= 1, l++) this.r.copyTextureToTexture(new THREE.DataTexture(a, k, k, THREE.RGFormat), this.surfTex, null, new THREE.Vector2(bx * k, by * k), 0, l)
      const w = this.sx / GRID, h = this.sz / GRID
      this.onChange('surf', [bx * w, by * h, (bx + 1) * w, (by + 1) * h])
    } catch (e) {
      console.warn('porost nenačten:', e.message)
      this.blocks.set(i, 3); setTimeout(() => this.blocks.delete(i), 60000)
    } finally { this.busy-- }
  }

  /** @param n bodů na stranu (0 = vypnuto), step = krok v metrech */
  setFine(n, step) {
    if (n === this.fineN && step === this.fineStep) return
    this.fineN = n; this.fineStep = step; this.fine = null; this.U.uFineR.value.w = 0; this.fineTex?.dispose(); this.fineTex = null
    if (!n) this.onChange('height', null)
  }

  async _fine(x0, z0) {
    const n = this.fineN, step = this.fineStep, snap = v => Math.round(v / step) * step
    this.fineBusy = true; x0 = snap(x0); z0 = snap(z0)
    try {
      const { heights } = await this.ask('fine', { x0, z0, step, n })
      if (n !== this.fineN || step !== this.fineStep) return
      const old = this.fine
      this.fine = { x0, z0, h: heights }
      if (!this.fineTex) {
        this.fineTex = new THREE.DataTexture(heights, n, n, THREE.RedFormat, THREE.FloatType)
        this.fineTex.minFilter = this.fineTex.magFilter = THREE.NearestFilter; this.U.uFineH.value = this.fineTex
      } else this.fineTex.image.data = heights
      this.fineTex.needsUpdate = true
      this._slope('uFineG', this.fineTex, n, step, step)
      this.U.uFineR.value.set(x0, z0, 1 / step, n)
      const S = n * step, a = old || this.fine, e = S * 0.085 // u kraje výřezu se jemné výšky prolínají s hrubými
      this.onChange('height', [Math.min(x0, a.x0), Math.min(z0, a.z0), Math.max(x0, a.x0) + S, Math.max(z0, a.z0) + S],
        old && [Math.max(x0, a.x0) + e, Math.max(z0, a.z0) + e, Math.min(x0, a.x0) + S - e, Math.min(z0, a.z0) + S - e])
    } catch (e) { console.warn('jemný reliéf nenačten:', e.message); this.fineWait = performance.now() + 30000 } finally { this.fineBusy = false }
  }

  /** Nadmořská výška holého terénu — stejný výpočet jako GLSL_HEIGHT v shading.js. */
  height(x, z) {
    const f = this.fine
    let w = 0, a = 0
    if (f) {
      const n = this.fineN, u = (x - f.x0) / this.fineStep, v = (z - f.z0) / this.fineStep, e = Math.min(u, v, n - 1 - u, n - 1 - v) / n
      w = smooth(0.01, 0.08, e)
      if (w > 0) { a = spline(f.h, n, u, v); if (w >= 1) return a }
    }
    const m = this.frame, e = Math.max(Math.abs(x - m.cx) / m.cx, Math.abs(z - m.cz) / m.cz), c = 1 - smooth(0.96, 0.998, e)
    let h = 0
    if (c > 0) h += c * spline(this.core, N, x / m.sx * N - 0.5, z / m.sz * N - 0.5)
    if (c < 1) h += (1 - c) * spline(this.far, NF, ((x - m.cx) / FAR + 0.5) * NF - 0.5, ((z - m.cz) / FAR + 0.5) * NF - 0.5)
    return w > 0 ? h + (a - h) * w : h
  }

  /** Souřadnice y povrchu ve světě (za okrajem mapy klesá se zakřivením Země). */
  ground(x, z) { return this.height(x, z) - this.frame.curve(x, z) }

  _cell(x, z) {
    const n = this.NS, i = Math.floor(x / this.sx * n), j = Math.floor(z / this.sz * n)
    return i < 0 || j < 0 || i >= n || j >= n ? -1 : (j * n + i) * 4
  }
  /** Výška porostu v metrech, podíl jehličnanů 0–1, voda ano/ne. */
  trees(x, z) { const c = this._cell(x, z); return c < 0 ? 0 : this.surf[c] / 5 }
  conifer(x, z) { const c = this._cell(x, z); return c < 0 ? 0 : this.surf[c + 1] / 255 }
  isWater(x, z) { const c = this._cell(x, z); return c >= 0 && this.surf[c + 2] > 127 }
  /** Barva snímku (sRGB 0–255). */
  tint(x, z, out) {
    const i = Math.max(0, Math.min(2047, Math.floor(x / this.sx * 2048))), j = Math.max(0, Math.min(2047, Math.floor(z / this.sz * 2048))), q = (j * 2048 + i) * 4
    out[0] = this.photo[q]; out[1] = this.photo[q + 1]; out[2] = this.photo[q + 2]
    return out
  }
}

/** Z bloku lesů a vody jen první a třetí kanál. */
function two(d) {
  const a = new Uint8Array(d.length / 2)
  for (let i = 0, o = 0; i < d.length; i += 4) { a[o++] = d[i]; a[o++] = d[i + 2] }
  return a
}
/** Dvoukanálový čtverec k×k na polovinu. */
function half(d, k) {
  const h = k >> 1, a = new Uint8Array(h * h * 2), w = k * 2
  for (let y = 0, o = 0; y < h; y++) for (let x = 0, i = y * 2 * w; x < h; x++, i += 4) for (let c = 0; c < 2; c++) a[o++] = (d[i + c] + d[i + c + 2] + d[i + c + w] + d[i + c + w + 2] + 2) >> 2
  return a
}

/** Hrubé výšky celé mapy z herní mřížky, než dorazí přesné. */
export function coarse(t) {
  const h = new Float32Array(N * N)
  for (let j = 0, i = 0; j < N; j++) {
    const v = t.gridZ((j + 0.5) / N * t.sizeZ)
    for (let k = 0; k < N; k++, i++) h[i] = splineRect(t.heights, t.gw, t.gh, (k + 0.5) / N * (t.gw - 1), v)
  }
  return h
}
/** Zapečené přesné výšky předvolby; mapa bez nich slib odmítne. */
export const askCore = crew => crew.ask('core', { n: N }).then(r => r.heights)
/** Výšky a snímek obzoru. @param z zoom, když se skládají z dlaždic */
export const askFar = (crew, meta, z) => crew.ask('far', { cx: meta.widthM / 2, cz: meta.heightM / 2, size: FAR, n: NF, photo: 2048, z })

/** Spline nad nečtvercovou herní mřížkou (vrcholy na krajích). */
function splineRect(a, w, h, u, v) {
  u = Math.max(1, Math.min(w - 2.001, u)); v = Math.max(1, Math.min(h - 2.001, v))
  const x = Math.round(u), y = Math.round(v), fx = u - x, fy = v - y, i = y * w + x
  const x0 = 0.5 * (0.5 - fx) ** 2, x1 = 0.75 - fx * fx, x2 = 0.5 * (0.5 + fx) ** 2
  return 0.5 * (0.5 - fy) ** 2 * (x0 * a[i - w - 1] + x1 * a[i - w] + x2 * a[i - w + 1]) +
    (0.75 - fy * fy) * (x0 * a[i - 1] + x1 * a[i] + x2 * a[i + 1]) +
    0.5 * (0.5 + fy) ** 2 * (x0 * a[i + w - 1] + x1 * a[i + w] + x2 * a[i + w + 1])
}
