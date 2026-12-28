// sunmask.js — stíny krajiny: kopce a kraje lesů vrhají za nízkého slunce
// dlouhé stíny. Pro celou mapu se spočítají na grafice (paprsek ke slunci nad
// povrchem) a pak se jen čtou z textury. Přepočítává se po kouscích, když se
// slunce pohne nebo když dorazí přesnější data krajiny — pak jen čtverce, kam
// z toho místa stín dosáhne. Přesný výpočet výšky stojí deset čtení, proto
// platí jen poblíž; dál paprsek čte předkreslenou mapu vršků (_top).
import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { U, GLSL_HEIGHT } from './shading.js'

const NT = 2048, NEAR = 130 // bodů mapy vršků na stranu; do jaké dálky (m) počítat přesně

export class SunMask {
  constructor(renderer, land, size = 2048) {
    this.r = renderer; this.size = size; this.land = land
    const rt = (n, type) => new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, format: THREE.RedFormat, type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    this.a = rt(size, THREE.UnsignedByteType); this.b = rt(size, THREE.UnsignedByteType) // hotová mapa a rozpracovaná
    this.top = rt(NT, THREE.HalfFloatType) // terén i s lesem, od střední výšky (poloviční přesnost je u nuly nejjemnější)
    this.dir = new THREE.Vector3(0, -2, 0); this.n = Math.max(8, size / 256) // čtverec za snímek stojí všude stejně
    this.list = []; this.full = true; this.stale = false; this.dirty = [] // čtverce k přepočtení; změněné obdélníky
    const { hmin, hmax } = land.game.meta, alps = hmax - hmin > 1500 // v horách dohlédne stín z hřebene i 20 km daleko
    this.reach = alps ? 24700 : 4500; this.rise = hmax + 60 - hmin
    const head = /* glsl */`varying vec2 vUv; uniform vec3 uL; uniform vec4 uMap; uniform float uTop, uMid; uniform sampler2D uTops; ${GLSL_HEIGHT}
      float top(vec2 p) { return landH(p) + (inMap(p) ? textureLod(uSurf, (p - uMap.xy) * uMap.zw + 0.5, 0.0).r * 51.0 : 0.0); }`
    const mat = main => new THREE.ShaderMaterial({
      uniforms: { ...land.U, uMap: U.uMap, uL: { value: new THREE.Vector3() }, uTop: { value: hmax + 60 }, uMid: { value: (hmin + hmax) / 2 }, uTops: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: head + main, depthTest: false, depthWrite: false,
    })
    this.topMat = mat('void main() { gl_FragColor = vec4(top((vUv - 0.5) / uMap.zw + uMap.xy) - uMid); }')
    this.mat = mat(/* glsl */`
        void main() {
          vec2 p = (vUv - 0.5) / uMap.zw + uMap.xy;
          if (uL.y < -0.01) { gl_FragColor = vec4(0.0); return; }
          vec2 d = normalize(uL.xz); float s = max(uL.y, 0.004) / max(1e-3, length(uL.xz));
          float y = top(p) + 0.6, t = 7.0, open = 1.0;
          for (int i = 0; i < 72; i++) {
            float r = y + t * s; vec2 w = p + d * t;
            if (r > uTop) break;
            float h = t > ${size > 1024 ? NEAR : 30}.0 && inMap(w) ? textureLod(uTops, (w - uMap.xy) * uMap.zw + 0.5, 0.0).r + uMid : top(w);
            open = min(open, 0.5 + (r - h) / (0.6 + t * 0.012)); // polostín: slunce má 0,5°
            if (open <= 0.0) break;
            t += 7.0 + t * ${alps ? '0.082' : '0.05'};
          }
          gl_FragColor = vec4(smoothstep(0.0, 1.0, open));
        }`)
    this.mat.uniforms.uTops.value = this.top.texture
    this.quad = new FullScreenQuad(this.mat)
    U.uSunMask.value = this.a.texture
  }

  dispose() { for (const o of [this.a, this.b, this.top, this.mat, this.topMat, this.quad]) o.dispose() }

  /** Data krajiny se změnila (v obdélníku x0, z0, x1, z1, jinak všude) → spočítat znovu, až doběhne rozdělaná mapa. */
  refresh(rect) { if (rect) this.dirty.push(rect); else this.stale = true }

  /** Může na čtverec i dopadnout jiný stín, když se změnilo r? (= protne ho posunutý ke slunci) */
  _hit(i, r) {
    const { sx, sz } = this.land, w = sx / this.n, h = sz / this.n, x = i % this.n * w, z = Math.floor(i / this.n) * h
    const k = Math.max(1e-3, Math.hypot(this.dir.x, this.dir.z)), dx = this.dir.x / k || 1e-9, dz = this.dir.z / k || 1e-9
    const X = [(r[0] - x - w) / dx, (r[2] - x) / dx].sort((a, b) => a - b), Z = [(r[1] - z - h) / dz, (r[3] - z) / dz].sort((a, b) => a - b)
    return Math.max(0, X[0], Z[0]) <= Math.min(this.reach, this.rise / Math.max(this.dir.y / k, 0.004), X[1], Z[1])
  }

  /** Jeden výřez (v bodech) do cíle rt. */
  _draw(rt, mat, x, y, w, h) {
    rt.scissorTest = true; rt.scissor.set(x, y, w, h)
    this.r.setRenderTarget(rt); this.quad.material = mat; this.quad.render(this.r)
  }

  /** @param all spočítat hned celé (start hry), jinak jeden čtverec za snímek */
  update(dir, all = false) {
    if (this.list.length && !all) return this._step()
    this.full = all || this.stale || dir.distanceTo(this.dir) >= 0.004
    if (!this.full && !this.dirty.length) return
    this.dir.copy(dir); this.mat.uniforms.uL.value.copy(dir)
    this.list = Array.from({ length: this.n * this.n }, (_, i) => this.n * this.n - 1 - i)
    if (!this.full) this.list = this.list.filter(i => this.dirty.some(r => this._hit(i, r)))
    this._step(all, this.full ? [[0, 0, this.land.sx, this.land.sz]] : this.dirty)
    this.stale = false; this.dirty = []
  }

  _step(all, tops = []) {
    const { r, n } = this, k = this.size / n, old = r.getRenderTarget(), ac = r.autoClear
    r.autoClear = false
    for (const [x0, z0, x1, z1] of tops) {
      const [a, b, c, d] = [x0 / this.land.sx, z0 / this.land.sz, x1 / this.land.sx, z1 / this.land.sz].map(v => Math.max(0, Math.min(1, v)) * NT)
      this._draw(this.top, this.topMat, Math.floor(a), Math.floor(b), Math.ceil(c) - Math.floor(a), Math.ceil(d) - Math.floor(b))
    }
    do {
      const i = this.list.pop()
      if (i === undefined) break
      // drobná změna krajiny se píše rovnou do hotové mapy, jen nové slunce potřebuje výměnu celé
      this._draw(this.full ? this.b : this.a, this.mat, i % n * k, Math.floor(i / n) * k, k, k)
      if (this.full && !this.list.length) { [this.a, this.b] = [this.b, this.a]; U.uSunMask.value = this.a.texture; U.uSunMaskOn.value = 1 }
    } while (all)
    r.setRenderTarget(old); r.autoClear = ac
  }
}
