// houses.js — skutečné domy z OpenStreetMap kolem letadla. Geometrii chystá
// worker po dlaždicích (house-build.js), tady se jen kreslí, usazuje na
// zpřesněný terén a hlídá, jestli do některého nevrážíš.
//
// Zeď se skládá z kreseb v poli textur (facades.js): vrchol nese osu a patro,
// typ domu a jeho doplňky, barvu má dům vlastní. Zblízka se přidají komíny
// a vikýře a na střechy se natáhne skutečný výřez z leteckého snímku, po
// čtvercích 200 m (roof-photo.js); tamtéž se zpřesní i barvy zdí.
import * as THREE from 'three'
import { lit } from './shading.js'
import { touched } from './codec.js'
import { mercFrame } from '../geo.js'
import { OSM_Z } from '../osm-tiles.js'
import { STRIDE as K } from './house-build.js'
import { GABLE, ROOF } from './facades.js'

const EDGE = 22 // m, o kolik výřez střech přesahuje čtverec (domy na hraně)
const V = new THREE.Vector3(), f3 = a => `vec3(${a.map(v => v.toFixed(3)).join(', ')})`
// doplňky fasád: hnědá, zelená, antracit, cihlová, modrá, světlé dřevo, oranžová, žlutá, světle zelená, světle modrá, bílá
const ACC = [[0.16, 0.085, 0.045], [0.05, 0.12, 0.075], [0.05, 0.056, 0.064], [0.32, 0.09, 0.055], [0.07, 0.14, 0.24], [0.42, 0.25, 0.13], [0.62, 0.25, 0.08], [0.68, 0.47, 0.13], [0.3, 0.44, 0.2], [0.24, 0.4, 0.55], [0.72, 0.72, 0.7]]

const SKIN = /* glsl */`#include <color_fragment>
  vec3 wfGlow = vec3(0.0); float wfGlass = 0.0, wfD = distance(vWorldP, uCam);
  {
    float layer = floor(vFac.z + 0.5), code = floor(vFac.w + 0.5), n = mod(code, 64.0);
    vec2 q = vFac.xy, gx = dFdx(q), gy = dFdy(q), uv;
    vec3 base = vCol.rgb * vCol.rgb;
    float k = 0.25;
    if (layer < ${GABLE}.0) { // přízemí, dvě střídavá běžná patra, poslední pod římsou
      float f = clamp(floor(q.y), 0.0, n - 1.0), row = f < 0.5 ? 0.0 : f > n - 1.5 ? 3.0 : 1.0 + mod(f - 1.0, 2.0);
      uv = vec2(q.x, row + clamp(q.y - f, 0.004, 0.985)) * k;
    } else if (layer < ${ROOF}.0) { k = 1.0 / 12.8; uv = clamp(q * k + vec2(0.5, 0.0), 0.005, 0.995); }
    else uv = q * k;
    vec4 t = textureGrad(uFac, vec3(uv, layer), gx * k, gy * k);
    float shade = t.r * 1.25;
    if (layer < ${ROOF}.0) {
      float tr = floor(code / 1024.0);
      vec3 trim = tr < 0.5 ? vec3(0.79, 0.78, 0.75) : tr < 1.5 ? vec3(0.72, 0.66, 0.53) : tr < 2.5 ? base * 0.5 : vec3(0.4, 0.4, 0.4);
      vec3 c = mix(mix(base, trim, t.b), ACC[int(mod(floor(code / 64.0), 16.0))], t.a) * shade;
      // každé okno je trochu jiné: odraz oblohy, záclona; zdálky už se jednotlivá neliší
      float r = fract(sin(dot(floor(q), vec2(12.9, 78.2)) + vCol.a * 43.0) * 43758.5), far = smoothstep(500.0, 1500.0, wfD);
      c = mix(c, mix(vec3(0.03, 0.04, 0.055), vec3(0.15, 0.21, 0.29), mix(r * r, 0.33, far)), t.g);
      if (layer < ${GABLE}.0) c *= 0.78 + 0.22 * smoothstep(-0.1, 0.8, q.y); // u země špinavější a ve stínu
      // večer se svítí jen někde: každý dům jinak hodně, okno od okna jinou žárovkou
      float on = 0.07 + 0.2 * fract(vCol.a * 7.3), r2 = fract(r * 57.0);
      wfGlass = t.g; wfGlow = mix(vec3(1.0, 0.5, 0.18), vec3(1.0, 0.76, 0.5), r2 * r2) * (t.g * uDusk * mix(step(1.0 - on, r) * (0.3 + 0.7 * r2), on * 0.6, far));
      diffuseColor.rgb = c;
    } else {
      vec2 ru = (vWorldP.xz - uRoofR.xy) * uRoofR.zw;
      vec4 ph = texture2D(uRoof, ru);
      float on = uRoofOn * step(max(abs(ru.x - 0.5), abs(ru.y - 0.5)), 0.5) * (1.0 - smoothstep(uRoofFar * 0.7, uRoofFar, wfD));
      vec3 c = mix(base, ph.rgb, on);
      float tone = clamp(dot(c, vec3(0.3, 0.6, 0.1)) / max(0.02, dot(base, vec3(0.3, 0.6, 0.1))), 0.5, 1.5);
      c *= mix(1.0, shade, 0.85);
      // sníh: řady tašek a věci na střeše jím prosvítají
      diffuseColor.rgb = mix(c, vec3(0.72, 0.76, 0.82) * (0.8 + 0.12 * shade + 0.08 * tone), snowAt(vWorldP.y + 60.0, 1.0, 0.5) * 0.94);
    }
  }`

export class Houses {
  constructor(scene, land) {
    this.scene = scene; this.land = land; this.radius = 5000; this.tiles = new Map(); this.busy = 0; this.reseat = []
    this.detail = 0; this.roofR = 0; this.roofPx = 0; this.roofs = new Map(); this.roofBusy = 0; this.frame = 0; this.stamp = 0 // stamp: něco se postavilo nebo posunulo
    this.f = mercFrame(land.game.meta, OSM_Z)
    this.uDusk = { value: 0 }; this.uFar = { value: 1 }
    const none = new THREE.DataArrayTexture(new Uint8Array(4 * ROOF * 2).fill(0).map((_, i) => (i % 4 ? 0 : 204)), 1, 1, ROOF * 2); none.needsUpdate = true
    this.uFac = { value: none }; this.facPx = 0
    this.blank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1); this.blank.needsUpdate = true
    this.mat = this._material({ uRoof: { value: this.blank }, uRoofR: { value: new THREE.Vector4(0, 0, 1, 1) }, uRoofOn: { value: 0 } })
    // stíny domy vrhají přes dvojníky se stejnými body: do záběru, do ostré mapy a do mapy čtvrti patří pokaždé jiné čtverce
    this.casters = new THREE.Scene(); this.casters.matrixWorldAutoUpdate = false; this.castMat = new THREE.MeshBasicMaterial({ colorWrite: false })
  }

  _material(roof) {
    return lit(new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.9 }), {
      key: 'house', uniforms: { uDusk: this.uDusk, uFac: this.uFac, uRoofFar: this.uFar, ...roof },
      vertHead: 'attribute vec4 aCol, aFac; varying vec4 vCol, vFac;',
      head: `varying vec4 vCol, vFac; uniform float uDusk, uRoofOn, uRoofFar; uniform mediump sampler2DArray uFac; uniform sampler2D uRoof; uniform vec4 uRoofR;\nconst vec3 ACC[11] = vec3[11](${ACC.map(f3).join(', ')});`,
      land: 'landShade(vWorldP + vec3(uSunDir.x, 0.0, uSunDir.z) * 6.0)',
      patch(sh) {
        sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vCol = aCol; vFac = vec4(aFac.xy / 32.0, aFac.zw);')
        sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', SKIN)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.16, wfGlass * 0.9);')
          // drsná zeď a střecha: odlesk oblohy vyjde stejně jako její rozptyl, zvlášť se čte jen u skla
          .replace('#include <lights_fragment_maps>', 'iblIrradiance += getIBLIrradiance(geometryNormal);\n radiance += wfGlass > 0.02 ? getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) : iblIrradiance * RECIPROCAL_PI;')
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += wfGlow * 0.14;')
      },
    })
  }

  /** @param o { houses: dosah m, sharp: ostřejší snímek na barvy, fac: bodů na kresbu, detail: komíny a vikýře do m, roofs: [dosah skutečných střech, bodů] } */
  setQuality(o) {
    this.radius = o.houses; this.sharp = o.sharp; this.detail = o.detailR; [this.roofR, this.roofPx] = o.roofs
    this.uFar.value = Math.max(1, this.roofR)
    for (const [k, r] of this.roofs) if (r.px !== this.roofPx || !this.roofR) this._dropRoof(k)
    if (this.facPx < o.fac) this._facades(this.facPx = o.fac)
  }

  async _facades(px) {
    try {
      const { data, layers } = await this.land.ask('facades', { px })
      if (px !== this.facPx) return // mezitím se chce ostřejší
      const t = new THREE.DataArrayTexture(data, px, px, layers), old = this.uFac.value
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter
      t.generateMipmaps = true; t.anisotropy = px > 128 ? 4 : 1; t.needsUpdate = true
      t.onUpdate = () => { t.image.data = null; t.onUpdate = null } // kopii v paměti stránky už nic nečte
      this.uFac.value = t; old.dispose()
    } catch (e) { console.warn('fasády:', e.message); this.facPx = 0 }
  }

  /** Volat průběžně. Vrací true, když je v dosahu všechno postavené. @param view záběr (Frustum); bez něj se jen staví */
  update(p, height, dt = 0, view = null) {
    this.frame++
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
      if (d > R + 1.2) { this._drop(t); this.tiles.delete(k); continue }
      if (view) for (const m of t.cells) { m.visible = d < reach + 0.4; if (m.visible) this._pick(m, p, view) }
    }
    if (best && this.busy < 2) this._load(...best)
    this._roofs(p, dt)
    // dosednutí na zpřesněný terén, po jedné čtvrtce za snímek
    const m = this.reseat.pop(); if (m?.parent) this._seat(m)
    return !best && !this.busy
  }

  /**
   * Co se z bloku kreslí: jen čtverce v záběru, zblízka s drobnostmi a skutečnou střechou, zdálky
   * hrubé tvary. Sousední čtverce stejného druhu jdou jedním voláním (i přes ty mimo záběr).
   */
  _pick(m, p, view) {
    const u = m.userData, g = m.geometry.groups; let n = 0, last = null, kind = -1, near = Infinity
    if (view.intersectsSphere(m.geometry.boundingSphere)) for (let i = 0; i < 16; i++) {
      const b = u.boxes[i]; if (!b || !view.intersectsBox(b)) continue
      const d = b.distanceToPoint(p), k = d < this.detail ? 1 : 0, own = d < this.roofR && u.mats[i] !== this.mat
      const from = k ? u.groups[i * 2] : u.at[i], to = k ? from + u.groups[i * 2 + 1] : u.at[i + 1]
      near = Math.min(near, d)
      if (!own && k === kind) { last.count = to - last.start; continue }
      last = u.runs[n]; last.start = from; last.count = to - from; last.materialIndex = own ? i : 16
      g[n++] = last; kind = own ? -1 : k
    }
    g.length = n; m.visible = n > 0; m.renderOrder = 1 + Math.min(40, near / 150 | 0) // od nejbližších: co zakryjí, se už nepočítá
  }

  /** Obálky čtverců 200 m. */
  _boxes(m) {
    const { list: L, boxes } = m.userData; boxes.fill(null)
    for (let k = 0; k < L.length; k += K) {
      const b = boxes[L[k + 9]] ??= new THREE.Box3(), r = L[k + 6] + 2.5
      b.expandByPoint(V.set(L[k + 2] - r, L[k + 4] - 8, L[k + 3] - r)); b.expandByPoint(V.set(L[k + 2] + r, L[k + 4] + L[k + 5] + 4, L[k + 3] + r))
    }
  }

  /** Do ostré mapy stínů jen čtverce, které do ní sahají. @param hit(box) */
  castNear(hit) {
    for (const c of this.casters.children) {
      const { boxes, groups } = c.userData.m.userData; let a = -1, b = -1
      if (hit(c.geometry.boundingBox)) for (let i = 0; i < 16; i++) if (boxes[i] && hit(boxes[i])) { if (a < 0) a = i; b = i }
      c.visible = a >= 0
      if (c.visible) c.geometry.setDrawRange(groups[a * 2], groups[b * 2] + groups[b * 2 + 1] - groups[a * 2])
    }
  }

  /** Do mapy stínů čtvrti celé, stačí hrubé tvary. */
  castAll() { for (const c of this.casters.children) { c.visible = true; c.geometry.setDrawRange(0, c.userData.m.userData.far) } return this.casters }

  async _load(x, y) {
    const t = { x, y, cells: [], dead: false }
    this.tiles.set(x + '/' + y, t); this.busy++
    try {
      const { cells } = await this.land.ask('houses', { tx: x, ty: y, z: this.sharp ? 17 : 16, sharp: this.sharp })
      if (t.dead) return
      for (const c of cells) {
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.BufferAttribute(c.pos, 3)); g.setAttribute('aCol', new THREE.BufferAttribute(c.col, 4, true)); g.setAttribute('aFac', new THREE.BufferAttribute(c.fac, 4))
        g.setIndex(new THREE.BufferAttribute(c.idx, 1)); g.computeBoundingSphere(); g.computeBoundingBox()
        const mats = Array(17).fill(this.mat), m = new THREE.Mesh(g, mats); m.receiveShadow = true; m.matrixAutoUpdate = m.frustumCulled = m.visible = false
        const s = new THREE.Mesh(new THREE.BufferGeometry(), this.castMat); s.castShadow = true; s.matrixAutoUpdate = false; s.userData.m = m
        s.geometry.setAttribute('position', g.attributes.position); s.geometry.setIndex(g.index); s.geometry.boundingSphere = g.boundingSphere; s.geometry.boundingBox = g.boundingBox
        m.userData = {
          list: c.list, foot: c.foot, far: c.far, at: c.at, groups: c.groups, mats, caster: s, boxes: Array(16).fill(null), ox: x * 8 + (c.q & 1) * 4, oy: y * 8 + (c.q >> 1) * 4,
          subs: [...Array(16).keys()].filter(i => c.groups[i * 2 + 1]), runs: Array.from({ length: 16 }, () => ({ start: 0, count: 0, materialIndex: 0 })),
        }
        this._boxes(m); this._seat(m); this.scene.add(m); this.casters.add(s); t.cells.push(m)
      }
    } catch (e) { console.warn('domy nenačteny:', e.message); setTimeout(() => { if (!t.dead) this.tiles.delete(x + '/' + y) }, 45000) } finally { this.busy-- }
  }

  _drop(t) { t.dead = true; for (const m of t.cells) { this.scene.remove(m); m.userData.caster.removeFromParent(); m.userData.caster.geometry.dispose(); m.geometry.dispose(); for (const i of m.userData.subs) this._dropRoof(this._key(m, i)) } t.cells = [] }

  // ── skutečné střechy ze snímku, po čtvercích 200 m ──
  _key(m, i) { return (m.userData.ox + (i & 3)) + '/' + (m.userData.oy + (i >> 2)) }
  _roofs(p, dt) {
    if (!this.roofR) return
    const e = 32 * this.f.mx, h = 32 * this.f.mz; let best = null, bd = this.roofR
    for (const t of this.tiles.values()) for (const m of t.cells) {
      const u = m.userData; if (m.geometry.boundingBox.distanceToPoint(p) > this.roofR * 1.25) continue
      for (const i of u.subs) {
        const k = this._key(m, i), r = this.roofs.get(k), d = u.boxes[i].distanceToPoint(p)
        if (r) { if (d < this.roofR * 1.25) r.seen = this.frame; if (r.u && r.u.uRoofOn.value < 1) r.u.uRoofOn.value = Math.min(1, r.u.uRoofOn.value + (dt || 1) * 1.5); continue }
        if (d < bd) { bd = d; const [x, z] = this.f.toWorld((u.ox + (i & 3)) * 32, (u.oy + (i >> 2)) * 32); best = [k, m, i, { x0: x - EDGE, z0: z - EDGE, sx: e + 2 * EDGE, sz: h + 2 * EDGE }] }
      }
    }
    if (best && this.roofBusy < 2) this._roof(...best)
    if (this.frame % 60 === 0) for (const [k, r] of this.roofs) if (r.seen < this.frame - 200 && r.done) this._dropRoof(k)
  }

  async _roof(key, m, i, rect) {
    const r = { m, i, px: this.roofPx, seen: this.frame, done: false }, { list, foot, mats } = m.userData, pick = []
    this.roofs.set(key, r); this.roofBusy++
    for (let k = 0; k < list.length; k += K) if (list[k + 9] === i) pick.push(k)
    try {
      const { tex, walls } = await this.land.ask('roofs', { rect, n: r.px, z: r.px > 256 ? 18 : 17, list, foot, pick })
      if (!tex || this.roofs.get(key) !== r || !m.parent) return
      const t = r.tex = new THREE.DataTexture(tex, r.px, r.px, THREE.RGBAFormat)
      t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true
      t.onUpdate = () => { t.image.data = null; t.onUpdate = null }
      r.u = { uRoof: { value: t }, uRoofR: { value: new THREE.Vector4(rect.x0, rect.z0, 1 / rect.sx, 1 / rect.sz) }, uRoofOn: { value: 0 } }
      mats[i] = r.mat = this._material(r.u)
      const c = m.geometry.attributes.aCol, a = c.array
      walls.forEach((w, q) => { if (w) for (let v = list[pick[q]], e = v + list[pick[q] + 10]; v < e; v++) for (let k = 0; k < 3; k++) a[v * 4 + k] = Math.sqrt(w[k]) * 255 })
      if (pick.length) { const v = list[pick[0]]; c.addUpdateRange(v * 4, (list[pick.at(-1)] + list[pick.at(-1) + 1] - v) * 4); c.needsUpdate = true }
    } catch (e) { console.warn('střechy:', e.message) } finally { r.done = true; this.roofBusy-- }
  }

  _dropRoof(k) { const r = this.roofs.get(k); if (!r) return; this.roofs.delete(k); r.m.userData.mats[r.i] = this.mat; r.tex?.dispose(); r.mat?.dispose() }

  /** Výška terénu se v obdélníku změnila (null = všude). */
  moved(r, keep) {
    for (const t of this.tiles.values()) for (const m of t.cells) { const s = m.geometry.boundingSphere, c = s.center, R = s.radius; if (touched(r, keep, c.x - R, c.z - R, c.x + R, c.z + R) && !this.reseat.includes(m)) this.reseat.push(m) }
  }

  _seat(m) {
    const { list: L, foot: F } = m.userData, p = m.geometry.attributes.position
    let any = false
    for (let i = 0; i < L.length; i += K) {
      let lo = Infinity
      for (let k = 0, o = L[i + 7]; k < L[i + 8]; k++, o += 2) lo = Math.min(lo, this.land.height(F[o], F[o + 1]))
      const d = lo - L[i + 4]
      if (Math.abs(d) < 0.15) continue
      for (let v = L[i], e = L[i] + L[i + 1]; v < e; v++) p.array[v * 3 + 1] += d
      L[i + 4] = lo; any = true
    }
    this.stamp++
    if (any) { p.needsUpdate = true; m.geometry.computeBoundingSphere(); m.geometry.computeBoundingBox(); this._boxes(m) }
  }

  /** Vršek domu v bodě (m n. m.), nebo -Infinity. */
  topAt(x, z) {
    let top = -Infinity
    for (const t of this.tiles.values()) for (const m of t.cells) {
      const s = m.geometry.boundingSphere
      if (Math.abs(x - s.center.x) > s.radius || Math.abs(z - s.center.z) > s.radius) continue
      const { list: L, foot: F } = m.userData
      for (let i = 0; i < L.length; i += K) {
        if (Math.abs(L[i + 2] - x) > L[i + 6] || Math.abs(L[i + 3] - z) > L[i + 6]) continue
        let c = false
        for (let n = L[i + 8], o = L[i + 7], a = 0, b = n - 1; a < n; b = a++) { const ax = F[o + a * 2], az = F[o + a * 2 + 1], bx = F[o + b * 2], bz = F[o + b * 2 + 1]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c }
        if (c) top = Math.max(top, L[i + 4] + L[i + 5])
      }
    }
    return top
  }

  get count() { let n = 0; for (const t of this.tiles.values()) for (const m of t.cells) n += m.userData.list.length / K; return n }
}
