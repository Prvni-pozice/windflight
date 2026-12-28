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

const float = (a, w, h = w) => {
  const t = new THREE.DataTexture(a, w, h, THREE.RedFormat, THREE.FloatType)
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true
  return t
}

export class Land {
  /** @param o { crew: viz crew.js, surf: 4096 | 2048, core: přesné výšky, když už jsou | null } */
  constructor(terrain, renderer, o) {
    this.game = terrain; this.r = renderer; this.frame = new Frame(terrain.meta)
    this.crew = o.crew; this.src = o.crew.src; this.exact = !!o.core; this.core = o.core || coarse(terrain); this.NS = o.surf; this.NB = this.NS / GRID
    this.sx = this.frame.sx; this.sz = this.frame.sz
    // (co, obdélník, nezměněný vnitřek) → stromy a domy se posadí znovu, stíny přepočítají
    this.onChange = () => {}
    this.blocks = new Map(); this.busy = 0
    this.woods = [] // porost po blocích, jak ho čte procesor (worker.js packSurf); chybějící odhadne _guess
    this.fine = null; this.fineN = 0; this.fineBusy = false; this.fineWait = 0
    this.feeds = [] // výšky, které se po částech nahrávají do grafiky
    this._textures()
  }

  ask(...a) { return this.crew.ask(...a) }

  /**
   * Hrubý začátek mapy porostu: les podle barvy snímku v herní mřížce. Kreslí ho
   * grafika — na procesoru to u 4096² bylo přes půl vteřiny stání a 67 MB paměti.
   */
  _woods() {
    const t = this.game, n = this.NS, c = t.cover
    const rt = new THREE.WebGLRenderTarget(n, n, { format: THREE.RGFormat, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 }) // výška porostu, voda
    const src = new THREE.DataTexture(c || new Uint8Array(1), c ? t.gw : 1, c ? t.gh : 1, THREE.RedFormat); src.needsUpdate = true
    const q = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { t: { value: src }, g: { value: new THREE.Vector3(t.gw, t.gh, t._bow) }, on: { value: c ? 1 : 0 } }, depthTest: false, depthWrite: false,
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`uniform sampler2D t; uniform highp vec3 g; uniform float on;
        float W(ivec2 p) { return abs(texelFetch(t, p, 0).r * 255.0 - 10.0) < 0.5 ? 1.0 : 0.0; }
        void main() {
          highp vec2 k = gl_FragCoord.xy / ${n.toFixed(1)}, u = min(g.xy - 1.001, vec2(k.x * (g.x - 1.0), k.y * (g.y - 1.0) + g.z * k.y * (1.0 - k.y))), f = fract(u);
          ivec2 i = ivec2(u);
          float w = on > 0.5 ? mix(mix(W(i), W(i + ivec2(1, 0)), f.x), mix(W(i + ivec2(0, 1)), W(i + ivec2(1, 1)), f.x), f.y) : 0.0;
          gl_FragColor = vec4(w > 0.5 ? 95.0 / 255.0 : 0.0, 0.0, 0.0, 1.0);
        }`,
    }))
    const old = this.r.getRenderTarget()
    this.r.setRenderTarget(rt); q.render(this.r); this.r.setRenderTarget(old)
    q.material.dispose(); q.dispose(); src.dispose()
    rt.texture.generateMipmaps = false // bloky si zmenšeniny nosí s sebou
    this.surfTex = rt.texture
  }

  /** Totéž pro procesor: buňka (i, j) bloku, který ještě nedorazil. */
  _guess(i, j) {
    const t = this.game, c = t.cover, n = this.NS
    if (!c) return 0
    const u = Math.min(t.gw - 1.001, (i + 0.5) / n * (t.gw - 1)), v = Math.min(t.gh - 1.001, t.gridZ((j + 0.5) / n * this.sz)), x = u | 0, y = v | 0, a = u - x, b = v - y, q = y * t.gw + x
    const w = ((c[q] === 10) * (1 - a) + (c[q + 1] === 10) * a) * (1 - b) + ((c[q + t.gw] === 10) * (1 - a) + (c[q + t.gw + 1] === 10) * a) * b
    return (w > 0.5 ? 95 : 0) | 75 << 8
  }

  _textures() {
    this.coreTex = float(this.core, N)
    this.far = new Float32Array(NF * NF).fill(this.game.meta.hmin); this.farTex = float(this.far, NF)
    this._woods()
    // základní snímek celé mapy (plátno z online-terrain.js) a snímek obzoru
    // po nahrání do grafiky se obrázek uvolní, v paměti stránky měl 17–29 MB
    const photo = this._photo = im => {
      const p = new THREE.Texture(im); p.colorSpace = THREE.SRGBColorSpace; p.flipY = false; p.anisotropy = 8; p.needsUpdate = true
      p.onUpdate = () => { p.onUpdate = null; if (im.close) im.close(); else if (im !== gray) im.width = im.height = 0 }
      return p
    }
    const gray = document.createElement('canvas'); gray.width = gray.height = 4
    const g = gray.getContext('2d'); g.fillStyle = '#4a5a3c'; g.fillRect(0, 0, 4, 4)
    this.basePhoto = photo(this.game.ortho || gray); this.farPhoto = photo(gray)
    const P = this.P = this.NS / 2, cv = document.createElement('canvas'); cv.width = cv.height = P
    const q = cv.getContext('2d', { willReadFrequently: true })
    q.drawImage(this.game.ortho || gray, 0, 0, P, P)
    this.photo = q.getImageData(0, 0, P, P).data // barvy pro stromy (16 m na bod, na nízké 32 m)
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
    const tex = await this._feed(heights, N)
    this.core = heights; this.coreTex.dispose(); this.coreTex = this.U.uCoreH.value = tex
    this._slope('uCoreG', tex, N, this.sx / N, this.sz / N)
    this.fineWait = 0
    this.onChange('height', null)
  }

  /** @param far slib z askFar() */
  async loadFar(far) {
    const { heights, photo } = await far
    await this._feed(heights, NF, this.farTex); this.far = this.farTex.image.data = heights
    this._slope('uFarG', this.farTex, NF, FAR / NF, FAR / NF)
    this.farPhoto = this.U.uFarPhoto.value = this._photo(photo)
    this.onChange('far', null)
  }

  /**
   * Výšky do grafiky po částech, nejvýš 1 MB za snímek: 4–16 MB naráz bylo vidět
   * jako zadrhnutí. @returns slib textury, až je v ní všechno
   */
  _feed(data, n, tex) {
    if (!tex) { tex = float(null, n); tex.source.dataReady = false; this.r.initTexture(tex) } // zatím jen místo v paměti
    return new Promise(ok => this.feeds.push({ data, n, tex, row: 0, ok }))
  }

  _pour() {
    const f = this.feeds[0]; if (!f) return
    const k = Math.min(f.n - f.row, 262144 / f.n | 0)
    this.r.copyTextureToTexture(float(f.data.subarray(f.row * f.n, (f.row + k) * f.n), f.n, k), f.tex, null, new THREE.Vector2(0, f.row))
    if ((f.row += k) === f.n) { this.feeds.shift(); f.ok(f.tex) }
  }

  /** Průběžně: porost po blocích kolem letadla a jemné výšky pod ním (ne v rychlosti, kdy by se hned zahodily). */
  update(x, z, reach, fast = false) {
    this._pour()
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
    if (this.fineN && !fast && !this.fineBusy && performance.now() > this.fineWait) {
      let f = this.fine; if (f && (f.n !== this.fineN || f.step !== this.fineStep)) f = null // jiný stupeň kvality
      const size = this.fineN * this.fineStep, lim = size * 0.18
      const cx = Math.max(size / 2, Math.min(this.sx - size / 2, x)), cz = Math.max(size / 2, Math.min(this.sz - size / 2, z))
      if (!f || Math.abs(cx - f.x0 - size / 2) > lim || Math.abs(cz - f.z0 - size / 2) > lim) this._fine(cx - size / 2, cz - size / 2)
    }
  }

  async _block(i) {
    const n = this.NB, bx = i % GRID, by = i / GRID | 0
    this.blocks.set(i, 1); this.busy++
    try {
      const { mips, cells } = await this.ask('surf', { bx, by, n })
      this.woods[i] = cells; this.blocks.set(i, 2)
      // i se zmenšeninami: přepočítat je v celé textuře po každém bloku byl největší zásek za letu
      mips.forEach((a, k) => this.r.copyTextureToTexture(new THREE.DataTexture(a, n >> k, n >> k, THREE.RGFormat), this.surfTex, null, new THREE.Vector2(bx * n >> k, by * n >> k), 0, k))
      const w = this.sx / GRID, h = this.sz / GRID
      this.onChange('surf', [bx * w, by * h, (bx + 1) * w, (by + 1) * h])
    } catch (e) {
      console.warn('porost nenačten:', e.message)
      this.blocks.set(i, 3); setTimeout(() => this.blocks.delete(i), 60000)
    } finally { this.busy-- }
  }

  /** Dosavadní výřez platí, než dorazí nový: při změně kvality krajina neposkočí. @param n bodů na stranu, step = krok v metrech */
  setFine(n, step) { this.fineN = n; this.fineStep = step }

  async _fine(x0, z0) {
    const n = this.fineN, step = this.fineStep, snap = v => Math.round(v / step) * step
    this.fineBusy = true; x0 = snap(x0); z0 = snap(z0)
    try {
      const { heights } = await this.ask('fine', { x0, z0, step, n })
      if (n !== this.fineN || step !== this.fineStep) return
      const old = this.fine, tex = await this._feed(heights, n)
      this.fine = { x0, z0, n, step, h: heights, tex }; this.U.uFineH.value = tex; old?.tex.dispose()
      this._slope('uFineG', tex, n, step, step)
      this.U.uFineR.value.set(x0, z0, 1 / step, n)
      const S = n * step, a = old || this.fine, A = a.n * a.step, e = S * 0.085 // u kraje výřezu se jemné výšky prolínají s hrubými
      this.onChange('height', [Math.min(x0, a.x0), Math.min(z0, a.z0), Math.max(x0 + S, a.x0 + A), Math.max(z0 + S, a.z0 + A)],
        A === S && old && [Math.max(x0, a.x0) + e, Math.max(z0, a.z0) + e, Math.min(x0, a.x0) + S - e, Math.min(z0, a.z0) + S - e])
    } catch (e) { console.warn('jemný reliéf nenačten:', e.message); this.fineWait = performance.now() + 30000 } finally { this.fineBusy = false }
  }

  /** Nadmořská výška holého terénu — stejný výpočet jako GLSL_HEIGHT v shading.js. */
  height(x, z) {
    const f = this.fine
    let w = 0, a = 0
    if (f) {
      const n = f.n, u = (x - f.x0) / f.step, v = (z - f.z0) / f.step, e = Math.min(u, v, n - 1 - u, n - 1 - v) / n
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

  /** Porost v bodě jedním číslem: výška × 5, druh << 8 (0–127), voda << 15. */
  _cell(x, z) {
    const n = this.NS, B = this.NB, i = Math.floor(x / this.sx * n), j = Math.floor(z / this.sz * n)
    if (i < 0 || j < 0 || i >= n || j >= n) return 0
    const b = this.woods[(j / B | 0) * GRID + (i / B | 0)]
    return b ? b[j % B * B + i % B] : this._guess(i, j)
  }
  /** Výška porostu v metrech, podíl jehličnanů 0–1, voda ano/ne. */
  trees(x, z) { return (this._cell(x, z) & 255) / 5 }
  conifer(x, z) { return (this._cell(x, z) >> 8 & 127) / 127 }
  isWater(x, z) { return this._cell(x, z) > 32767 }
  /** Barva snímku (sRGB 0–255). */
  tint(x, z, out) {
    const P = this.P, i = Math.max(0, Math.min(P - 1, Math.floor(x / this.sx * P))), j = Math.max(0, Math.min(P - 1, Math.floor(z / this.sz * P))), q = (j * P + i) * 4
    out[0] = this.photo[q]; out[1] = this.photo[q + 1]; out[2] = this.photo[q + 2]
    return out
  }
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
