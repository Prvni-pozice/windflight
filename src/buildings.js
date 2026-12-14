// buildings.js — skutečné domy z OpenStreetMap vytažené do hmoty kolem
// kluzáku. Letecký snímek má domy jen namalované; nízko nad městem je to
// znát. Půdorys a výšku dá mapa (osm-tiles.js), střechu dál kreslí snímek
// (promítnutý shora, jen o patro výš) a zdi dostanou omítku s řadami oken.
//
// Drží se jen dlaždice kolem kluzáku (3×3 nebo 4×4 po ~1,6 km); každá je
// jeden mesh, takže co není ve výhledu, se nekreslí.
import * as THREE from 'three'
import { mercFrame } from './geo.js'
import { osmTile, OSM_Z } from './osm-tiles.js'

// omítky českých měst: smetanová, písková, šedobéžová, okr, lososová, chladná šeď
const PLASTER = [0xe8dcc0, 0xdccfb2, 0xe9e5da, 0xcfc6b8, 0xe2c9a0, 0xdcbba4, 0xc9cfd2, 0xf0ead8]
  .map(h => new THREE.Color(h))
const ROOF_PAINT = new THREE.Color(0x8a5f50) // střecha tam, kde chybí snímek

const tick = () => new Promise(r => setTimeout(r, 0))
const hash = (a, b) => {
  const h = Math.imul((a * 73856093) ^ (b * 19349663), 2654435761)
  return ((h >>> 8) & 4095) / 4095
}

export class Buildings {
  constructor(scene, terrain) {
    this.scene = scene
    this.terrain = terrain
    this.frame = mercFrame(terrain.meta, OSM_Z)
    this.mat = terrain.makeMaterial('WF_BLD', { flatShading: true, side: THREE.DoubleSide })
    this.tiles = new Map() // 'tx/ty' → { tx, ty, mesh, list, dead }
    this.span = 0
    this.minArea = 25
    this._center = null
  }

  /** @param span 0 = vypnuto, 3 = 3×3 dlaždice, 4 = 4×4; minArea v m² (kůlny ven) */
  setLevel(span, minArea = 25) {
    if (span === this.span && minArea === this.minArea) return
    const rebuild = minArea !== this.minArea
    this.span = span
    this.minArea = minArea
    this._center = null
    if (!span || rebuild) this._clear()
  }

  get count() {
    let n = 0
    for (const t of this.tiles.values()) n += t.list ? t.list.length / 5 : 0
    return n
  }

  _clear() {
    for (const t of this.tiles.values()) this._drop(t)
    this.tiles.clear()
  }

  _drop(t) {
    t.dead = true
    if (!t.mesh) return
    this.scene.remove(t.mesh)
    t.mesh.geometry.dispose()
    t.mesh = null
  }

  /** Volat průběžně s polohou kluzáku. */
  update(x, z) {
    if (!this.span) return
    const [px, py] = this.frame.toPx(x, z)
    // lichý počet se středí na dlaždici pod kluzákem, sudý na nejbližší roh
    const odd = this.span % 2 === 1
    const cx = odd ? Math.floor(px / 256) : Math.round(px / 256)
    const cy = odd ? Math.floor(py / 256) : Math.round(py / 256)
    if (this._center && this._center[0] === cx && this._center[1] === cy) return
    this._center = [cx, cy]
    const lo = -Math.floor(this.span / 2), hi = lo + this.span - 1
    const want = new Set()
    for (let j = lo; j <= hi; j++) {
      for (let i = lo; i <= hi; i++) want.add((cx + i) + '/' + (cy + j))
    }
    for (const [key, t] of this.tiles) {
      // o dlaždici dál ještě nechat — na hraně se jinak staví a bourá pořád dokola
      const far = t.tx < cx + lo - 1 || t.tx > cx + hi + 1 || t.ty < cy + lo - 1 || t.ty > cy + hi + 1
      if (far) { this._drop(t); this.tiles.delete(key) }
    }
    for (const key of want) {
      if (this.tiles.has(key)) continue
      const [tx, ty] = key.split('/').map(Number)
      const t = { tx, ty, mesh: null, list: null, dead: false }
      this.tiles.set(key, t)
      osmTile(tx, ty).then(data => (data && !t.dead ? this._build(t, data.buildings) : null))
        .catch(e => console.warn('budovy nenačteny:', e))
    }
  }

  /** Postaví mesh jedné dlaždice; po kouscích, ať let necuká. */
  async _build(t, features) {
    const ter = this.terrain, fr = this.frame
    const pos = [], col = [], wall = [], idx = [], list = []
    const tint = [0, 0, 0], roof = [0, 0, 0]
    const v2 = (x, y) => new THREE.Vector2(x, y)
    let slice = performance.now()
    for (const f of features) {
      const k = 256 / f.extent
      const m2 = (k * fr.mx) * (k * fr.mz) // m² na jednotku² dlaždice
      for (const poly of f.polys) {
        if (poly.area * m2 < this.minArea) continue
        if (performance.now() - slice > 7) { await tick(); if (t.dead) return; slice = performance.now() }
        // obrys do metrů mapy + nejnižší a nejvyšší bod terénu pod domem
        const rings = [poly.outer, ...poly.holes].map(r => {
          const out = new Float32Array(r.length)
          for (let i = 0; i < r.length; i += 2) {
            out[i] = (t.tx * 256 + r[i] * k - fr.px0) * fr.mx
            out[i + 1] = (t.ty * 256 + r[i + 1] * k - fr.py0) * fr.mz
          }
          return out
        })
        const o = rings[0]
        let lo = Infinity, hi = -Infinity, cx = 0, cz = 0
        for (let i = 0; i < o.length; i += 2) {
          const y = ter.surfaceAt(o[i], o[i + 1])
          if (y < lo) lo = y
          if (y > hi) hi = y
          cx += o[i]; cz += o[i + 1]
        }
        cx /= o.length / 2; cz /= o.length / 2
        if (cx < 0 || cz < 0 || cx > ter.sizeX || cz > ter.sizeZ) continue
        const rnd = hash(Math.round(cx), Math.round(cz))
        // výška: mapa ji u většiny vesnic nezná (vrací 5 m) → přízemí až patro
        const h = (f.h > 5.01 ? f.h : 5.5 + rnd * 3) + Math.min(3, hi - lo)
        const yTop = lo + h
        const yBot = f.min > 0 ? lo + f.min : lo - 2.5
        const sh = ter.shadowAt(cx, cz)
        const v0 = pos.length / 3

        // barva: zdi omítka, střecha jas hrubé sítě (barvu dodá snímek v shaderu)
        const p = PLASTER[(rnd * 977 | 0) % PLASTER.length]
        tint[0] = p.r; tint[1] = p.g; tint[2] = p.b
        if (ter.ortho) ter.tintAt(cx, cz, roof)
        else { roof[0] = ROOF_PAINT.r; roof[1] = ROOF_PAINT.g; roof[2] = ROOF_PAINT.b }

        // zdi: pás kolem každého kruhu; délka podél zdi řídí rozteč oken
        for (const r of rings) {
          const n = r.length / 2
          let u = 0
          const base = pos.length / 3
          for (let i = 0; i <= n; i++) {
            const a = (i % n) * 2
            if (i) { const b = (i - 1) * 2; u += Math.hypot(r[a] - r[b], r[a + 1] - r[b + 1]) }
            pos.push(r[a], yBot, r[a + 1], r[a], yTop, r[a + 1])
            wall.push(1, u, yBot - lo, sh, 1, u, yTop - lo, sh)
            col.push(tint[0], tint[1], tint[2], tint[0], tint[1], tint[2])
            if (i) {
              const q = base + i * 2
              idx.push(q - 2, q - 1, q, q, q - 1, q + 1)
            }
          }
        }
        // střecha: plochá deska ve výšce domu, snímek se na ni promítne shora
        const rb = pos.length / 3
        const contour = [], holes = []
        rings.forEach((r, ri) => {
          const arr = ri ? [] : contour
          for (let i = 0; i < r.length; i += 2) {
            arr.push(v2(r[i], r[i + 1]))
            pos.push(r[i], yTop, r[i + 1])
            wall.push(0, 0, h, sh)
            col.push(roof[0], roof[1], roof[2])
          }
          if (ri) holes.push(arr)
        })
        let faces = null
        try { faces = THREE.ShapeUtils.triangulateShape(contour, holes) } catch { /* zvrhlý obrys */ }
        if (faces) for (const fc of faces) idx.push(rb + fc[0], rb + fc[1], rb + fc[2])
        list.push(v0, pos.length / 3 - v0, cx, cz, ter.surfaceAt(cx, cz))
      }
    }
    if (t.dead || !idx.length) return
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3))
    geo.setAttribute('aWall', new THREE.BufferAttribute(new Float32Array(wall), 4))
    // barva v bajtech, poloviční (shader ji násobí dvěma) — jas střech jde přes 1
    const c8 = new Uint8Array(col.length)
    for (let i = 0; i < col.length; i++) c8[i] = Math.max(0, Math.min(255, Math.round(col[i] * 127.5)))
    geo.setAttribute('color', new THREE.BufferAttribute(c8, 3, true))
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1))
    geo.computeBoundingSphere()
    t.mesh = new THREE.Mesh(geo, this.mat)
    t.list = list
    this.scene.add(t.mesh)
  }

  /**
   * Jemný reliéf se pod domy vyměnil → posadit je na nový povrch. Stačí
   * posun celého domu o rozdíl výšky pod jeho středem.
   */
  reseat() {
    const ter = this.terrain
    for (const t of this.tiles.values()) {
      if (!t.mesh) continue
      const p = t.mesh.geometry.attributes.position, L = t.list
      let moved = false
      for (let i = 0; i < L.length; i += 5) {
        const y = ter.surfaceAt(L[i + 2], L[i + 3]), d = y - L[i + 4]
        if (Math.abs(d) < 0.25) continue
        for (let v = L[i], e = L[i] + L[i + 1]; v < e; v++) p.array[v * 3 + 1] += d
        L[i + 4] = y
        moved = true
      }
      if (moved) { p.needsUpdate = true; t.mesh.geometry.computeBoundingSphere() }
    }
  }

  dispose() {
    this._clear()
    this.mat.dispose()
  }
}
