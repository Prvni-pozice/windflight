// houses.js — skutečné domy z OpenStreetMap kolem letadla. Geometrii chystá
// worker po dlaždicích (house-build.js), tady se jen kreslí, usazuje na
// zpřesněný terén a hlídá, jestli do některého nevrážíš.
import * as THREE from 'three'
import { lit } from './shading.js'
import { touched } from './codec.js'
import { mercFrame } from '../geo.js'
import { OSM_Z } from '../osm-tiles.js'

export class Houses {
  constructor(scene, land) {
    this.scene = scene; this.land = land; this.radius = 5000; this.tiles = new Map(); this.busy = 0; this.reseat = []
    this.f = mercFrame(land.game.meta, OSM_Z)
    this.uDusk = { value: 0 }
    this.mat = lit(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, side: THREE.DoubleSide }), {
      key: 'house', uniforms: { uDusk: this.uDusk }, vertHead: 'attribute vec3 aWall; varying vec3 vWall;', head: 'varying vec3 vWall; uniform float uDusk;',
      land: 'landShade(vWorldP + vec3(uSunDir.x, 0.0, uSunDir.z) * 6.0)',
      patch(sh) {
        sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWall = aWall;')
        sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
          float wfGlow = 0.0;
          float wfD = distance(vWorldP, uCam);
          if (vWall.x > 0.5) { // okna po 2,6 m, patra po 2,9 m
            vec2 c = vec2(vWall.y / 2.6, (vWall.z - 0.5) / 2.9), id = floor(c), f = fract(c);
            float aa = clamp(wfD / 900.0, 0.02, 0.4);
            float w = smoothstep(0.27 - aa, 0.27 + aa, f.x) * smoothstep(0.73 + aa, 0.73 - aa, f.x) * smoothstep(0.3 - aa, 0.3 + aa, f.y) * smoothstep(0.78 + aa, 0.78 - aa, f.y);
            w *= step(0.0, c.y) * (1.0 - smoothstep(900.0, 2600.0, wfD));
            float r = fract(sin(dot(id, vec2(12.9, 78.2)) + floor(vWorldP.x / 9.0) * 3.1 + floor(vWorldP.z / 9.0) * 7.7) * 43758.5);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.075), w * 0.9);
            // z dálky okna splynou, ale vesnice svítí dál
            float far = smoothstep(700.0, 2400.0, wfD) * step(0.5, r) * 0.22 * step(0.4, vWall.z);
            wfGlow = max(w * step(0.62, r), far) * uDusk;
            diffuseColor.rgb *= 0.86 + 0.14 * smoothstep(0.0, 0.9, vWall.z);
          } else { // střecha: řady tašek
            float t = 0.5 + 0.5 * sin(vWall.z * 18.0);
            diffuseColor.rgb *= mix(1.0, 0.86 + 0.2 * t, 1.0 - smoothstep(40.0, 260.0, wfD));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.76, 0.82), snowAt(vWorldP.y + 60.0, 1.0, 0.5) * 0.94);
          }`)
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3(1.0, 0.62, 0.26) * wfGlow * 0.14;')
      },
    })
  }

  /** Volat průběžně. Vrací true, když je v dosahu všechno postavené. */
  update(p, height) {
    const [px, py] = this.f.toPx(p.x, p.z), s = 256 * this.f.mx, R = this.radius / s, cx = px / 256, cy = py / 256
    // z velké výšky domy nejsou znát, kruh se zmenší
    const reach = Math.max(0, Math.min(R, Math.sqrt(Math.max(0, R * R - (height / s) ** 2))))
    let best = null, bd = 1e9
    const D = (x, y) => Math.hypot(Math.max(0, x - cx, cx - x - 1), Math.max(0, y - cy, cy - y - 1))
    for (let y = Math.floor(cy - reach); y <= cy + reach; y++) {
      for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
        const d = D(x, y); if (d > reach || this.tiles.has(x + '/' + y)) continue
        if (d < bd) { bd = d; best = [x, y] }
      }
    }
    for (const [k, t] of this.tiles) {
      const d = D(t.x, t.y)
      if (d > R + 1.2) { this._drop(t); this.tiles.delete(k) } else for (const m of t.cells) m.visible = d < reach + 0.4
    }
    if (best && this.busy < 2) this._load(...best)
    // dosednutí na zpřesněný terén, po jedné čtvrtce za snímek
    const m = this.reseat.pop(); if (m?.parent) this._seat(m)
    return !best && !this.busy
  }

  async _load(x, y) {
    const t = { x, y, cells: [], dead: false }
    this.tiles.set(x + '/' + y, t); this.busy++
    try {
      const { cells } = await this.land.ask('houses', { tx: x, ty: y, z: this.sharp ? 17 : 16, sharp: this.sharp })
      if (t.dead) return
      for (const c of cells) {
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.BufferAttribute(c.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(c.col, 3, true)); g.setAttribute('aWall', new THREE.BufferAttribute(c.wall, 3))
        g.setIndex(new THREE.BufferAttribute(c.idx, 1)); g.computeBoundingSphere()
        const m = new THREE.Mesh(g, this.mat); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false
        m.userData = { list: c.list, foot: c.foot }
        this._seat(m); this.scene.add(m); t.cells.push(m)
      }
    } catch (e) { console.warn('domy nenačteny:', e.message); setTimeout(() => { if (!t.dead) this.tiles.delete(x + '/' + y) }, 45000) } finally { this.busy-- }
  }

  _drop(t) { t.dead = true; for (const m of t.cells) { this.scene.remove(m); m.geometry.dispose() } t.cells = [] }

  /** Výška terénu se v obdélníku změnila (null = všude). */
  moved(r, keep) {
    for (const t of this.tiles.values()) for (const m of t.cells) { const s = m.geometry.boundingSphere, c = s.center, R = s.radius; if (touched(r, keep, c.x - R, c.z - R, c.x + R, c.z + R) && !this.reseat.includes(m)) this.reseat.push(m) }
  }

  _seat(m) {
    const { list: L, foot: F } = m.userData, p = m.geometry.attributes.position
    let any = false
    for (let i = 0; i < L.length; i += 9) {
      let lo = Infinity
      for (let k = 0, o = L[i + 7]; k < L[i + 8]; k++, o += 2) lo = Math.min(lo, this.land.height(F[o], F[o + 1]))
      const d = lo - L[i + 4]
      if (Math.abs(d) < 0.15) continue
      for (let v = L[i], e = L[i] + L[i + 1]; v < e; v++) p.array[v * 3 + 1] += d
      L[i + 4] = lo; any = true
    }
    if (any) { p.needsUpdate = true; m.geometry.computeBoundingSphere() }
  }

  /** Vršek domu v bodě (m n. m.), nebo -Infinity. */
  topAt(x, z) {
    let top = -Infinity
    for (const t of this.tiles.values()) for (const m of t.cells) {
      const s = m.geometry.boundingSphere
      if (Math.abs(x - s.center.x) > s.radius || Math.abs(z - s.center.z) > s.radius) continue
      const { list: L, foot: F } = m.userData
      for (let i = 0; i < L.length; i += 9) {
        if (Math.abs(L[i + 2] - x) > L[i + 6] || Math.abs(L[i + 3] - z) > L[i + 6]) continue
        let c = false
        for (let n = L[i + 8], o = L[i + 7], a = 0, b = n - 1; a < n; b = a++) { const ax = F[o + a * 2], az = F[o + a * 2 + 1], bx = F[o + b * 2], bz = F[o + b * 2 + 1]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c }
        if (c) top = Math.max(top, L[i + 4] + L[i + 5])
      }
    }
    return top
  }

  get count() { let n = 0; for (const t of this.tiles.values()) for (const m of t.cells) n += m.userData.list.length / 9; return n }
}
