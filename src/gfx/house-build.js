// house-build.js — z půdorysů OpenStreetMap postaví domy: zdi s okny, sedlové
// střechy s hřebenem po delší ose, kostely s věží. Výška je z modelu povrchu,
// barva střechy z leteckého snímku. Běží ve workeru, bez three.js scény.
import { Earcut } from 'three/src/extras/Earcut.js'

const PLASTER = [0xf2ead8, 0xe9dcc0, 0xe6d2a8, 0xf4f0e6, 0xdcd3c4, 0xe8c9a4, 0xd9dde0, 0xefe0b8, 0xdfb99a]
const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const PL = PLASTER.map(h => [lin((h >> 16) / 255), lin((h >> 8 & 255) / 255), lin((h & 255) / 255)])
const hash = (a, b) => { const h = Math.imul((Math.round(a * 7) * 73856093) ^ (Math.round(b * 7) * 19349663), 2654435761); return ((h >>> 7) & 65535) / 65535 }
const inside = (p, x, z) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c }
const clean = r => r.filter((q, i) => { // vypustit body na rovné hraně
  const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length]
  return Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) > 0.25 * Math.hypot(b[0] - a[0], b[1] - a[1])
})

/**
 * @param d dlaždice OSM { buildings, churches }
 * @param o { x0, z0, size, sizeZ, ground(x,z), dsm n×n | null, col pn×pn RGBA | null, meta }
 * @returns [{ cells: [{ pos, col, wall, idx, list, foot }] }, transfer]
 *   list po 9 číslech: první vrchol, počet, střed x z, výška země, vršek, poloměr, začátek a délka obrysu ve foot
 */
export function buildHouses(d, o) {
  const cells = Array.from({ length: 4 }, () => ({ p: [], c: [], w: [], i: [], list: [], foot: [] }))
  const churches = d.churches.map(([x, y]) => ({ x: o.x0 + x * o.size, z: o.z0 + y * o.sizeZ, used: false }))
  for (const f of d.buildings) {
    if (f.min > 3) continue // vysuté části (můstky, převisy)
    for (const poly of f.polys) {
      const ring = r => { const a = []; for (let i = 0; i < r.length; i += 2) a.push([o.x0 + r[i] / f.extent * o.size, o.z0 + r[i + 1] / f.extent * o.sizeZ]); return clean(a) }
      const p = ring(poly.outer)
      if (p.length < 3 || p.length > 400) continue
      let A = 0, cx = 0, cz = 0
      for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; A += a[0] * b[1] - b[0] * a[1]; cx += a[0]; cz += a[1] }
      A /= 2; cx /= p.length; cz /= p.length
      if (Math.abs(A) < 22) continue
      // dům patří dlaždici, ve které má střed (na hraně je v obou)
      if (cx < o.x0 || cz < o.z0 || cx >= o.x0 + o.size || cz >= o.z0 + o.sizeZ) continue
      if (cx < 30 || cz < 30 || cx > o.meta.widthM - 30 || cz > o.meta.heightM - 30) continue
      if (A < 0) p.reverse()
      const holes = poly.holes.map(ring).filter(r => r.length > 2)
      let ch = 0
      for (const c of churches) if (!c.used && (Math.hypot(c.x - cx, c.z - cz) < 14 || inside(p, c.x, c.z))) { c.used = true; ch = 1; break }
      const cell = cells[(cx > o.x0 + o.size / 2 ? 1 : 0) + (cz > o.z0 + o.sizeZ / 2 ? 2 : 0)]
      house(cell, o, p, holes, Math.abs(A), cx, cz, f.h, ch)
    }
  }
  const res = [], transfer = []
  for (const c of cells) {
    if (!c.i.length) continue
    const r = { pos: new Float32Array(c.p), col: new Uint8Array(c.c), wall: new Float32Array(c.w), idx: new Uint32Array(c.i), list: new Float32Array(c.list), foot: new Float32Array(c.foot) }
    res.push(r); for (const k in r) transfer.push(r[k].buffer)
  }
  return [{ cells: res }, transfer]
}

/** Výška a barva střechy ze dvou snímků shora. */
function measure(o, p, cx, cz) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9
  for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z) }
  const sample = (n, fn) => {
    const kx = n / o.size, kz = n / o.sizeZ; let c = 0
    const at = (i, j) => { if (i >= 0 && j >= 0 && i < n && j < n) { fn(j * n + i); c++ } }
    for (let j = Math.ceil((z0 - o.z0) * kz - 0.5); j <= (z1 - o.z0) * kz - 0.5; j++) for (let i = Math.ceil((x0 - o.x0) * kx - 0.5); i <= (x1 - o.x0) * kx - 0.5; i++) if (inside(p, o.x0 + (i + 0.5) / kx, o.z0 + (j + 0.5) / kz)) at(i, j)
    if (!c) at(Math.floor((cx - o.x0) * kx), Math.floor((cz - o.z0) * kz))
  }
  let h = 0, low = 0, rgb = null
  if (o.dsm) {
    const s = [], g = o.ground(cx, cz)
    sample(o.n, i => { if (o.dsm[i] === o.dsm[i]) s.push(o.dsm[i] - g) })
    if (s.length) { s.sort((a, b) => a - b); h = s[Math.floor(s.length * 0.85)]; low = s[Math.floor(s.length * 0.3)] }
  }
  if (o.col) {
    const c = [[], [], []]
    sample(o.pn, i => { for (let k = 0; k < 3; k++) c[k].push(o.col[i * 4 + k]) })
    if (c[0].length) rgb = c.map(a => { a.sort((x, y) => x - y); return a[Math.floor(a.length * 0.6)] })
  }
  return { h, low, rgb }
}

function house(out, o, p, holes, area, cx, cz, osmH, church) {
  const rnd = hash(cx, cz), m = p.length, x0 = p[0][0], z0 = p[0][1]
  let base = Infinity, top = -Infinity, R = 0
  for (const [x, z] of p) { const g = o.ground(x, z); base = Math.min(base, g); top = Math.max(top, g); R = Math.max(R, Math.hypot(x - cx, z - cz)) }
  const s = measure(o, p, cx, cz)
  let H = s.h > 2.2 && s.h < 95 ? s.h : osmH > 5.01 ? osmH : 5.5 + rnd * 2.5
  // chata pod stromy: model povrchu měří koruny (nad 32 m už to jsou skutečné věže)
  if (!church && osmH < 12 && H > 11 && H < 32 && (area < 160 || s.low < H * 0.55)) H = area >= 160 && s.low > 2.2 ? s.low : 5.5 + rnd * 2.5
  if (osmH > 12 && H < osmH * 0.6) H = osmH // vysoký dům, který model povrchu ještě nezná
  H = Math.max(2.6, H)
  const wc = PL[Math.floor(rnd * 997) % PL.length], wk = 0.72 + 0.2 * hash(cz, cx), wallC = wc.map(v => v * wk)
  // snímek je tmavý; stejné zesvětlení jako terén
  let roof = s.rgb ? s.rgb.map(v => lin(v / 255)) : rnd < 0.55 ? [0.16, 0.065, 0.045] : [0.09, 0.09, 0.1]
  const l = roof[0] * 0.3 + roof[1] * 0.6 + roof[2] * 0.1
  roof = [l + (roof[0] - l) * 1.5, l + (roof[1] - l) * 1.35, l + (roof[2] - l) * 1.3].map(v => Math.min(0.72, Math.max(0.02, v * 1.45)))
  // směr delší osy: nejmenší opsaný obdélník podle hran
  let best = null
  for (let i = 0; i < m; i++) {
    const a = p[i], b = p[(i + 1) % m], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1) continue
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L
    let s0 = 1e9, s1 = -1e9, t0 = 1e9, t1 = -1e9
    for (const [x, z] of p) { const q = (x - x0) * ux + (z - z0) * uz, t = -(x - x0) * uz + (z - z0) * ux; s0 = Math.min(s0, q); s1 = Math.max(s1, q); t0 = Math.min(t0, t); t1 = Math.max(t1, t) }
    const A = (s1 - s0) * (t1 - t0)
    if (!best || A < best.A) best = s1 - s0 >= t1 - t0 ? { A, ux, uz, mid: (t0 + t1) / 2, w: t1 - t0, s0, s1 } : { A, ux: -uz, uz: ux, mid: -(s0 + s1) / 2, w: s1 - s0, s0: t0, s1: t1 }
  }
  if (!best) return
  const flat = holes.length > 0 || (!church && (best.w > 17 || area > 900 || H > 24)), kind = church ? 2 : 0
  const rise = flat ? 0 : Math.min(best.w * (kind === 2 ? 0.75 : 0.42), H * 0.62)
  const yTop = base + Math.max(flat ? 2.6 : rise + 2.2, H + (flat ? 0 : rise * 0.18)), slope = flat ? 0 : rise / (best.w / 2)
  const dist = q => -(q[0] - x0) * best.uz + (q[1] - z0) * best.ux - best.mid
  const ring = [] // body navíc tam, kde hřeben protíná obvod
  for (let i = 0; i < m; i++) {
    const a = p[i], b = p[(i + 1) % m], da = dist(a), db = dist(b)
    ring.push([a[0], a[1], da])
    if (!flat && da * db < -1e-6) { const t = da / (da - db); ring.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0]) }
  }
  const v0 = out.p.length / 3, y = q => yTop - Math.abs(q[2]) * slope, bot = base - 1.5 - Math.min(4, top - base)
  const V = (x, yy, z, c, w, u, v) => { out.p.push(x, yy, z); out.c.push(c[0] * 255, c[1] * 255, c[2] * 255); out.w.push(w, u, v); return out.p.length / 3 - 1 }
  for (const r of [ring, ...holes.map(h => h.map(q => [q[0], q[1], 0]))]) {
    let u = 0
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1])
      const A = V(a[0], bot, a[1], wallC, 1, u, bot - base), B = V(b[0], bot, b[1], wallC, 1, u + L, bot - base), C = V(b[0], y(b), b[1], wallC, 1, u + L, y(b) - base), D = V(a[0], y(a), a[1], wallC, 1, u, y(a) - base)
      out.i.push(A, B, C, A, C, D); u += L
    }
  }
  const over = flat ? 0 : 0.5 // přesah střechy
  for (const side of flat ? [0] : [1, -1]) {
    const half = side ? ring.filter(q => q[2] * side >= -1e-6) : ring
    if (half.length < 3) continue
    const all = side ? half : [...half, ...holes.flatMap(h => h.map(q => [q[0], q[1], 0]))]
    const starts = []; if (!side) { let q = half.length; for (const h of holes) { starts.push(q); q += h.length } }
    const tri = Earcut.triangulate(all.flatMap(q => [q[0] - cx, q[1] - cz]), starts)
    const ids = all.map(q => {
      const e = Math.abs(q[2]) > best.w * 0.42 ? over : 0, nx = -best.uz * Math.sign(q[2]) * e, nz = best.ux * Math.sign(q[2]) * e
      const t = (q[0] - x0) * best.ux + (q[1] - z0) * best.uz, ends = flat ? 0 : t < best.s0 + 0.6 ? -over : t > best.s1 - 0.6 ? over : 0
      return V(q[0] + nx + best.ux * ends, y(q) - e * slope + 0.04, q[1] + nz + best.uz * ends, roof, 0, t, q[2])
    })
    for (const t of tri) out.i.push(ids[t])
  }
  let peak = yTop
  if (kind === 2) peak = tower(out, V, best, x0, z0, base, H, wallC, roof)
  out.list.push(v0, out.p.length / 3 - v0, cx, cz, base, Math.max(yTop, kind === 2 ? yTop : peak) - base, R, out.foot.length, m)
  for (const q of p) out.foot.push(q[0], q[1])
}

/** Kostel: věž s jehlancem na západním konci lodi, u kaple jen věžička. */
function tower(out, V, b, x0, z0, base, H, wall, roof) {
  const big = b.A > 170, w = big ? Math.min(3.4, b.w * 0.24) : Math.min(1.1, b.w * 0.16)
  const west = b.ux > 0 ? b.s0 : b.s1, s = west + Math.sign(b.s0 + b.s1 - 2 * west) * (w + 0.4)
  const cx = x0 + b.ux * s - b.uz * b.mid, cz = z0 + b.uz * s + b.ux * b.mid
  const h = big ? Math.max(17, Math.min(34, H * 1.35)) : H + 2.2, y0 = base - 1, y1 = base + h, y2 = y1 + w * (big ? 3.4 : 3)
  const q = [[-w, -w], [w, -w], [w, w], [-w, w]].map(([a, c]) => [cx + b.ux * a - b.uz * c, cz + b.uz * a + b.ux * c])
  const cap = [0.16, 0.24, 0.2].map((v, i) => v + (roof[i] - v) * 0.35)
  for (let i = 0; i < 4; i++) {
    const a = q[i], c = q[(i + 1) % 4], e = 1.12
    out.i.push(V(a[0], y0, a[1], wall, 1, 0.65, -1), V(c[0], y0, c[1], wall, 1, 1.95, -1), V(c[0], y1, c[1], wall, 1, 1.95, h))
    out.i.push(V(a[0], y0, a[1], wall, 1, 0.65, -1), V(c[0], y1, c[1], wall, 1, 1.95, h), V(a[0], y1, a[1], wall, 1, 0.65, h))
    out.i.push(V(cx + (a[0] - cx) * e, y1, cz + (a[1] - cz) * e, cap, 0, 0, 0), V(cx + (c[0] - cx) * e, y1, cz + (c[1] - cz) * e, cap, 0, 0, 0), V(cx, y2, cz, cap, 0, 0, 0))
  }
  return y2
}
