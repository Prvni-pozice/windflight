// house-build.js — z půdorysů OpenStreetMap postaví domy: zdi s celými okny,
// štíty, střechy (sedlové, valbové, polovalbové, ploché s atikou), vikýře,
// komíny a kostely s věží. Výška je z modelu povrchu, barva střechy z leteckého
// snímku, kresba fasády podle toho, co je to za dům (facades.js).
// Běží ve workeru, bez three.js scény.
import { Earcut } from 'three/src/extras/Earcut.js'
import { LAYER as T } from './facades.js'

export const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const rgb = h => [lin((h >> 16) / 255), lin((h >> 8 & 255) / 255), lin((h & 255) / 255)]
const hash = (a, b) => { const h = Math.imul((Math.round(a * 7) * 73856093) ^ (Math.round(b * 7) * 19349663), 2654435761); return ((h >>> 7) & 65535) / 65535 }
export const inside = (p, x, z) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c }
const clean = r => r.filter((q, i) => { // vypustit body na rovné hraně
  const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length]
  return Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) > 0.25 * Math.hypot(b[0] - a[0], b[1] - a[1])
})

export const STRIDE = 12 // čísel na dům v `list`: první vrchol, počet, střed x z, výška země, vršek nad zemí, poloměr, začátek a délka obrysu ve foot, čtverec 200 m, počet vrcholů s barvou zdi, výška

// ── co je to za dům ──────────────────────────────────────────────────
const PLASTER = [0xf2ead8, 0xf4f0e6, 0xe9dcc0, 0xe6d2a8, 0xe3c88f, 0xdcd3c4, 0xe8c9a4, 0xd9dde0, 0xefe0b8, 0xdfb99a, 0xcfd8c0, 0xc6d3da, 0xe2b9a6, 0xf6f4ee, 0xd8c7a0, 0xc9a877].map(rgb)
const BRICK = [0x9c5a42, 0xa8694c, 0x8a4c3a, 0xb07a58].map(rgb), WOOD = [0x8a6a4c, 0x6e5038, 0xa88a68].map(rgb)
const TIN = [0xc4c8ca, 0x8fa0ad, 0xb9bdb0, 0xd8d8d4, 0x7d8b86].map(rgb), GREY = [0xc9c4ba, 0xb8b4ac, 0xd6cfc0, 0xc4bca8].map(rgb)
// typ: [šířka osy, výška patra, barvy, z čeho smí být doplněk (viz ACC v houses.js), smí se přebarvit podle snímku]
const KIND = {
  [T.hladky]: [2.9, 2.9, PLASTER, [0, 1, 2, 0], 1], [T.sambrany]: [2.7, 3, PLASTER, [0, 1, 0, 3], 1], [T.brizolit]: [3.3, 2.8, GREY.concat(PLASTER.slice(0, 5)), [0, 2, 3, 8, 6], 1],
  [T.cihla]: [2.8, 2.9, BRICK, [0, 1, 10], 0], [T.moderni]: [3.4, 2.9, [PLASTER[1], PLASTER[13], GREY[2]], [2, 5, 2], 1], [T.drevo]: [2.8, 2.8, PLASTER, [0, 5, 0], 1],
  [T.roubenka]: [2.6, 2.7, WOOD, [0], 0], [T.stary]: [3, 2.9, GREY.concat(PLASTER.slice(2, 7)), [0, 1, 0], 1],
  [T.klasicky]: [2.5, 3.6, PLASTER, [0, 1, 2], 1], [T.secese]: [2.7, 3.6, PLASTER, [0, 1, 4], 1], [T.funkcni]: [3, 3.3, PLASTER.slice(0, 4).concat(GREY), [0, 2], 1],
  [T.obchod]: [2.6, 3.4, PLASTER, [1, 3, 4, 2, 0], 1], [T.cinzak]: [3, 3.4, BRICK.concat(PLASTER.slice(3, 7)), [0, 1], 0], [T.novy]: [3.2, 3, PLASTER.slice(0, 3).concat(GREY), [2, 5, 3], 1],
  [T.panel]: [3.2, 2.8, GREY, [0, 4, 2], 1], [T.lodzie]: [3.2, 2.8, GREY.concat(PLASTER.slice(0, 3)), [6, 7, 9, 8, 2], 1], [T.zatepleny]: [3.2, 2.8, PLASTER.slice(0, 5), [6, 7, 8, 9], 1],
  [T.plech]: [5, 4.4, TIN, [4, 3, 2, 8], 0], [T.sendvic]: [5, 4.4, TIN.concat(GREY), [4, 3, 6, 1], 0], [T.market]: [4.5, 4.6, PLASTER.slice(0, 2).concat(GREY), [3, 6, 7, 1, 4], 1],
  [T.sklo]: [3.2, 3.5, TIN, [2], 0], [T.pasy]: [3.2, 3.5, PLASTER.slice(0, 2).concat(GREY), [2, 2, 4], 1], [T.garaz]: [2.8, 2.7, GREY.concat(PLASTER.slice(1, 4)), [0, 2, 1, 10], 1],
  [T.kostel]: [4.6, 0, [PLASTER[1], PLASTER[2], PLASTER[13], GREY[0]], [0], 1],
}
const mix = o => { const a = []; for (const [k, n] of o) for (let i = 0; i < n; i++) a.push(k); return a }
const HOUSE = mix([[T.hladky, 5], [T.sambrany, 4], [T.brizolit, 5], [T.cihla, 2], [T.moderni, 4], [T.drevo, 3], [T.roubenka, 1], [T.stary, 4]])
const TOWN = mix([[T.klasicky, 5], [T.secese, 4], [T.obchod, 5], [T.cinzak, 3], [T.funkcni, 2], [T.sambrany, 3], [T.hladky, 2], [T.novy, 2]])
const CITY = mix([[T.klasicky, 5], [T.secese, 5], [T.funkcni, 3], [T.obchod, 3], [T.sambrany, 2], [T.sklo, 1]])
const OLD = mix([[T.klasicky, 5], [T.secese, 2], [T.sambrany, 2], [T.obchod, 1]])
const BLOCK = mix([[T.panel, 3], [T.lodzie, 4], [T.zatepleny, 4], [T.novy, 1]]), OFFICE = mix([[T.sklo, 3], [T.pasy, 4], [T.funkcni, 2]])
const HALL = mix([[T.plech, 3], [T.sendvic, 4], [T.market, 2], [T.cihla, 1], [T.pasy, 1]])

function kindOf({ church, area, H, flat, long, red, city }, r) {
  const L = church ? [T.kostel]
    : area < 48 && H < 5 ? [T.garaz, T.garaz, T.drevo, T.stary]
      : city && H > 7 ? CITY : flat && !red ? (area > 700 && H < 14 ? HALL : H >= 13 ? (long || area < 520 ? BLOCK : OFFICE) : area > 260 ? OFFICE : HOUSE)
        : flat ? OLD : H > 8.6 && area > 130 ? TOWN : HOUSE
  return L[Math.floor(r * L.length) % L.length]
}

/** Snímek je tmavý a zašedlý; stejné zesvětlení, jako má terén. */
export const roofTone = c => { const l = c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1, s = c[2] > c[0] ? 0.9 : 1.35; return [l + (c[0] - l) * s, l + (c[1] - l) * s, l + (c[2] - l) * s].map(v => Math.min(0.62, Math.max(0.02, v * 1.18))) }

/**
 * @param d dlaždice OSM { buildings, churches }
 * @param o { x0, z0, size, sizeZ, ground(x,z), dsm n×n | null, col pn×pn RGBA | null, meta }
 * @returns [{ cells: [{ pos, col, fac, idx, far, at, groups, list, foot }] }, transfer]
 *   idx = nejdřív všechno hrubé (far indexů, kreslí se zdálky; čtverec i od at[i] do at[i + 1]), pak totéž po čtvercích 200 m i s komíny a vikýři (groups)
 */
export function buildHouses(d, o) {
  const cells = Array.from({ length: 4 }, () => ({ p: [], c: [], f: [], main: Array.from({ length: 16 }, () => []), fine: Array.from({ length: 16 }, () => []), list: [], foot: [] }))
  const churches = d.churches.map(([x, y]) => ({ x: o.x0 + x * o.size, z: o.z0 + y * o.sizeZ, used: false }))
  const all = [], grid = new Map(), G = 40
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
      if (A < 0) p.reverse() // uvnitř domu je vždy po pravé ruce
      const h = { p, cx, cz, area: Math.abs(A), holes: poly.holes.map(ring).filter(r => r.length > 2), osm: f.h }
      all.push(h)
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9
      for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z) }
      for (let j = Math.floor(z0 / G); j <= z1 / G; j++) for (let i = Math.floor(x0 / G); i <= x1 / G; i++) { const k = i + ',' + j; grid.has(k) ? grid.get(k).push(h) : grid.set(k, [h]) }
    }
  }
  /** Stojí na místě jiný dům? (mezi domy v řadě je slepá zeď) */
  const taken = (x, z, me) => (grid.get(Math.floor(x / G) + ',' + Math.floor(z / G)) || []).some(h => h !== me && inside(h.p, x, z))
  for (const h of all) {
    const { p, cx, cz } = h
    // dům patří dlaždici, ve které má střed (na hraně je v obou)
    if (cx < o.x0 || cz < o.z0 || cx >= o.x0 + o.size || cz >= o.z0 + o.sizeZ) continue
    if (cx < 30 || cz < 30 || cx > o.meta.widthM - 30 || cz > o.meta.heightM - 30) continue
    h.church = false
    for (const c of churches) if (!c.used && (Math.hypot(c.x - cx, c.z - cz) < 14 || inside(p, c.x, c.z))) { c.used = h.church = true; break }
    const sx = Math.min(7, Math.floor((cx - o.x0) / o.size * 8)), sz = Math.min(7, Math.floor((cz - o.z0) / o.sizeZ * 8))
    house(cells[(sx >> 2) + (sz >> 2) * 2], o, h, (sx & 3) + (sz & 3) * 4, taken)
  }
  const res = [], transfer = []
  cells.forEach((c, q) => {
    if (!c.list.length) return
    const n = c.p.length / 3, A = n < 65536 ? Uint16Array : Uint32Array, far = c.main.reduce((s, a) => s + a.length, 0)
    const idx = new A(far * 2 + c.fine.reduce((s, a) => s + a.length, 0)), groups = new Uint32Array(32), at = new Uint32Array(17)
    let k = 0
    c.main.forEach((a, i) => { idx.set(a, k); at[i + 1] = k += a.length })
    for (let i = 0; i < 16; i++) { groups[i * 2] = k; idx.set(c.main[i], k); k += c.main[i].length; idx.set(c.fine[i], k); k += c.fine[i].length; groups[i * 2 + 1] = k - groups[i * 2] }
    const r = { pos: new Float32Array(c.p), col: new Uint8Array(c.c), fac: new Int16Array(c.f), idx, at, groups, list: new Float32Array(c.list), foot: new Float32Array(c.foot) }
    for (const i in r) transfer.push(r[i].buffer)
    res.push({ ...r, far, q })
  })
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

/**
 * Vnitřní obrys šikmé střechy pro libovolný půdorys: každá strana se posune dovnitř o d,
 * společné zdi se sousedem zůstanou. @returns { d, rings: [{ q, to, party }] } | null, když se nevejde
 */
function slopes(rings, neighbour) {
  const E = rings.map(q => q.map((a, i) => { const b = q[(i + 1) % q.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / L, nz = (a[0] - b[0]) / L; return { a, L, nx, nz, party: neighbour(a, b) } }))
  const total = E.flat().reduce((s, e) => s + e.L, 0)
  if (E.flat().every(e => e.party)) return null
  for (const d of [5, 3.6, 2.4]) {
    let bad = 0
    const out = rings.map((q, k) => {
      const to = q.map((v, i) => {
        const e = E[k][i], f = E[k][(i + q.length - 1) % q.length], de = e.party ? 0 : d, df = f.party ? 0 : d, det = f.nx * e.nz - f.nz * e.nx
        if (Math.abs(det) < 0.12) { const m = Math.max(de, df); return [v[0] - e.nx * m, v[1] - e.nz * m] }
        const x = (de * f.nz - df * e.nz) / det, z = (df * e.nx - de * f.nx) / det, l = Math.hypot(x, z), c = Math.min(1, 2.2 * d / (l || 1))
        return [v[0] + x * c, v[1] + z * c]
      })
      q.forEach((v, i) => { const j = (i + 1) % q.length, e = E[k][i]; if ((to[j][0] - to[i][0]) * -e.nz + (to[j][1] - to[i][1]) * e.nx < 0) bad += e.L })
      return { q, to, party: E[k].map(e => e.party) }
    })
    // každý posunutý bod musí být dost daleko od všech stran, jinak se protilehlé sklony potkaly
    for (const { to } of out) for (const v of to) {
      let near = 0
      if (!inside(rings[0], v[0], v[1])) near = out[0].party.some(Boolean) ? 0 : 1
      E.forEach(es => es.forEach(e => { const x = v[0] - e.a[0], z = v[1] - e.a[1], t = -x * e.nz + z * e.nx, h = -(x * e.nx + z * e.nz); if (!e.party && e.L > 2 && t > 0 && t < e.L && h > -0.5 && h < d * 0.7) near = 1 }))
      bad += near * total * 0.05
    }
    if (bad < total * 0.12) return { d, rings: out }
  }
  return null
}

function house(out, o, me, sub, taken) {
  const { p, holes, area, cx, cz, osm: osmH, church } = me
  const rnd = hash(cx, cz), r2 = hash(cz + 3, cx), r3 = hash(cx + 11, cz - 5), m = p.length, x0 = p[0][0], z0 = p[0][1], main = out.main[sub], fine = out.fine[sub]
  let base = Infinity, top = -Infinity, R = 0
  for (const [x, z] of p) { const g = o.ground(x, z); base = Math.min(base, g); top = Math.max(top, g); R = Math.max(R, Math.hypot(x - cx, z - cz)) }
  const s = measure(o, p, cx, cz)
  let H = s.h > 2.2 && s.h < 95 ? s.h : osmH > 5.01 ? osmH : 5.5 + rnd * 2.5
  // chata pod stromy: model povrchu měří koruny (nad 32 m už to jsou skutečné věže)
  if (!church && osmH < 12 && H > 11 && H < 32 && (area < 160 || s.low < H * 0.55)) H = area >= 160 && s.low > 2.2 ? s.low : 5.5 + rnd * 2.5
  if (osmH > 12 && H < osmH * 0.6) H = osmH // vysoký dům, který model povrchu ještě nezná
  H = Math.max(2.6, H)
  const roof = s.rgb ? roofTone(s.rgb.map(v => lin(v / 255))) : rnd < 0.55 ? [0.3, 0.12, 0.08] : [0.14, 0.14, 0.155]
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
  const { ux, uz, w } = best, len = best.s1 - best.s0, tiled = roof[0] > roof[2] * 1.55
  const flat = holes.length > 0 || (!church && (w > 17 || area > 900 || H > 24 || (area < 48 && r2 < 0.5)))
  // starý činžák: střecha se sklonem do ulice i do dvora, u souseda bez sklonu, takže řada navazuje
  const court = holes.map(h => { let A = 0; for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; A += a[0] * b[1] - b[0] * a[1] } return A > 0 ? [...h].reverse() : h })
  // v bloku domů: přisazený k sousedovi a na sekci paneláku moc hluboký nebo členitý
  const next = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); return L > 2.4 && taken((a[0] + b[0]) / 2 + (b[1] - a[1]) / L * 0.7, (a[1] + b[1]) / 2 + (a[0] - b[0]) / L * 0.7, me) }
  const city = !church && H < 40 && area < 3500 && (holes.length > 0 || w > 15.5 || m > 8) && p.some((a, i) => next(a, p[(i + 1) % m]))
  const mans = flat && !church && area > 90 && H > 6.5 && H < 27 && (tiled || (city && r3 < 0.75)) ? slopes([p, ...court], next) : null, red = tiled || !!mans
  const kind = kindOf({ church, area, H, flat, long: len > w * 1.9, red, city }, rnd * 7.31 % 1), [bay, storey, colors, accents, tinted] = KIND[kind]
  const wallC = colors[Math.floor(rnd * 997) % colors.length].map(v => v * (0.74 + 0.22 * r2))
  const rise = mans ? mans.d * 0.72 : flat ? 0 : Math.min(w * (church ? 0.75 : 0.36 + 0.1 * r3), H * 0.62)
  const yTop = base + Math.max(flat ? 2.6 : rise + 2.2, H + (flat ? 0 : rise * 0.18)), slope = mans ? 0.72 : flat ? 0 : rise / (w / 2), yE = yTop - rise
  const floors = church ? 4 : Math.max(1, Math.min(60, Math.round((yE - base) / storey))), fh = (yE - base) / floors
  // ozdoby: bílé, krémové, tmavší než zeď, šedé; doplněk podle typu domu
  const code = floors + 64 * accents[Math.floor(r2 * 31) % accents.length] + 1024 * (kind === T.roubenka ? 0 : [0, 0, 1, 1, 2, 3][Math.floor(r3 * 6) % 6])
  const g2 = v => Math.min(255, Math.round(Math.sqrt(v) * 255)), seed = Math.floor(rnd * 255)
  const W = wallC.map(g2), RF = roof.map(g2), v0 = out.p.length / 3, bot = base - 1.5 - Math.min(4, top - base)
  const V = (x, y, z, c, u, v, layer) => { out.p.push(x, y, z); out.c.push(c[0], c[1], c[2], seed); out.f.push(Math.round(u * 32), Math.round(v * 32), layer, code); return out.p.length / 3 - 1 }
  const P = out.p
  /** Trojúhelníky otočené lícem k (hx, hy, hz). */
  const face = (to, hx, hy, hz, ...ids) => {
    for (let i = 2; i < ids.length; i++) {
      const a = ids[0] * 3, b = ids[i - 1] * 3, c = ids[i] * 3, bx = P[b] - P[a], by = P[b + 1] - P[a + 1], bz = P[b + 2] - P[a + 2], qx = P[c] - P[a], qy = P[c + 1] - P[a + 1], qz = P[c + 2] - P[a + 2]
      const k = (by * qz - bz * qy) * hx + (bz * qx - bx * qz) * hy + (bx * qy - by * qx) * hz
      k >= 0 ? to.push(ids[0], ids[i - 1], ids[i]) : to.push(ids[0], ids[i], ids[i - 1])
    }
  }
  const at = (t, d) => [x0 + ux * t - uz * (d + best.mid), z0 + uz * t + ux * (d + best.mid)] // osa hřebene, vzdálenost od ní
  const dist = q => -(q[0] - x0) * uz + (q[1] - z0) * ux - best.mid

  // ── zdi: celý počet os na každou, sousední sdílejí vrcholy v rohu ──
  const lid = yE + (mans ? 0.05 : flat ? (area > 60 ? 0.35 + 0.5 * r3 : 0.12) : 0), PLAIN = 6
  let blank = 0
  const walls = q => {
    let u = Math.floor(rnd * 4), last = null
    for (let i = 0; i < q.length; i++) {
      const a = q[i], b = q[(i + 1) % q.length], ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez); if (L < 0.05) continue
      const wall = next(a, b)
      if (wall) blank++
      let A, D, B, C
      if (wall || L < bay * 0.62) { // slepá: kus holé omítky ze štítové vrstvy
        const e = (y, z) => V(...y, z)
        A = e([a[0], bot, a[1], W, PLAIN, 8], T.stitOkno); D = e([a[0], lid, a[1], W, PLAIN, 8], T.stitOkno); B = e([b[0], bot, b[1], W, PLAIN, 8], T.stitOkno); C = e([b[0], lid, b[1], W, PLAIN, 8], T.stitOkno); last = null
      } else {
        [A, D] = last || [V(a[0], bot, a[1], W, u, (bot - base) / fh, kind), V(a[0], lid, a[1], W, u, (lid - base) / fh, kind)]
        u += Math.max(1, Math.round(L / bay))
        B = V(b[0], bot, b[1], W, u, (bot - base) / fh, kind); C = V(b[0], lid, b[1], W, u, (lid - base) / fh, kind); last = [B, C]
      }
      main.push(A, C, B, A, D, C)
    }
  }
  walls(p)
  court.forEach(walls)

  const y = d => yTop - Math.abs(d) * slope
  const free = !flat && !church && !blank && m === 4 && area > best.A * 0.93
  const shape = !free ? 0 : r3 < (len < w * 1.3 ? 0.45 : 0.18) ? 2 : r3 > 0.82 ? 1 : 0 // 0 sedlová, 1 polovalba, 2 valba
  const over = flat ? 0 : 0.5, run = Math.hypot(1, slope) // přesah střechy; metrů po spádu na metr do strany
  const tile = church ? T.bobrovka : flat && !mans ? T.lepenka : tiled ? (rnd < 0.7 ? T.taska : T.bobrovka) : [T.sablony, T.falc, T.taska, T.trapez][Math.floor(r2 * 97) % 4]
  const gable = kind === T.drevo || kind === T.roubenka || (H < 8 && r2 < 0.16) ? T.stitDrevo : w > 9 && r2 < 0.6 ? T.stitDva : T.stitOkno
  let roofs = null // co se staví až po zdech, ať mají zdi vrcholy pohromadě
  if (mans) {
    const ups = [] // u souseda štítová zeď až nahoru
    mans.rings.forEach(({ q, to, party }) => q.forEach((a, i) => { const j = (i + 1) % q.length; if (party[i]) ups.push([a, q[j], to[j], to[i]]) }))
    for (const [a, b, c, d] of ups) face(main, b[1] - a[1], 0, a[0] - b[0], ...[[a, yE], [b, yE], [c, yTop], [d, yTop]].map(([k, yy]) => V(k[0], yy, k[1], W, PLAIN, 8, T.stitOkno)))
    roofs = () => {
      const run = Math.hypot(mans.d, rise), top = mans.rings.flatMap(o => o.to), starts = []
      for (const { q, to, party } of mans.rings) for (let i = 0; i < q.length; i++) {
        if (party[i]) continue
        const j = (i + 1) % q.length, a = q[i], b = q[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L, u = k => (k[0] - a[0]) * ex + (k[1] - a[1]) * ez
        face(main, 0, 1, 0, V(a[0], yE + 0.04, a[1], RF, 0, run, tile), V(b[0], yE + 0.04, b[1], RF, L, run, tile), V(to[j][0], yTop, to[j][1], RF, u(to[j]), 0, tile), V(to[i][0], yTop, to[i][1], RF, u(to[i]), 0, tile))
        if (r3 > 0.35) for (let k = 0, n = Math.floor((L - 3) / 4.4); k < n; k++) { const t = L * (k + 0.5) / n; dormer((dt, d) => [a[0] + ex * (t + dt) + ez * (d - mans.d), a[1] + ez * (t + dt) - ex * (d - mans.d)], mans.d, ez, -ex) }
      }
      let k = 0; mans.rings.forEach((o, i) => { if (i) starts.push(k); k += o.to.length })
      const tri = Earcut.triangulate(top.flatMap(q => [q[0] - cx, q[1] - cz]), starts), ids = top.map(q => V(q[0], yTop, q[1], RF, q[0], q[1], T.falc))
      for (let i = 0; i < tri.length; i += 3) face(main, 0, 1, 0, ids[tri[i]], ids[tri[i + 1]], ids[tri[i + 2]])
    }
  } else if (shape) {
    const cut = shape === 2 ? 0 : 0.55, hd = w / 2 * (1 - cut), yc = yE + rise * cut, back = Math.min(len / 2 - 0.05, hd * 1.05) // valba začíná v části `cut` výšky štítu
    const e = w / 2 + over, ye = yE - over * slope, S = [best.s0, best.s1]
    if (cut) S.forEach((t, i) => { const dir = i ? 1 : -1, q = [-w / 2, w / 2].map(d => V(at(t, d)[0], yE, at(t, d)[1], W, d, 0, gable)), k = [hd, -hd].map(d => V(at(t, d)[0], yc, at(t, d)[1], W, d, yc - yE, gable)); face(main, ux * dir, 0, uz * dir, ...q, ...k) })
    roofs = () => {
      const pt = (t, d, yy) => V(at(t, d)[0], yy + 0.04, at(t, d)[1], RF, t, Math.abs(d) * run, tile), end = [best.s0 - over, best.s1 + over]
      for (const sd of [1, -1]) face(main, 0, 1, 0, pt(end[0], sd * e, ye), pt(end[1], sd * e, ye), ...(cut ? [pt(end[1], sd * hd, yc)] : []), pt(best.s1 - back, 0, yTop), pt(best.s0 + back, 0, yTop), ...(cut ? [pt(end[0], sd * hd, yc)] : []))
      end.forEach((t, i) => { const h = cut ? hd : e, yy = cut ? yc : ye, tip = i ? best.s1 - back : best.s0 + back, q = (d, tt, yq) => V(at(tt, d)[0], yq + 0.04, at(tt, d)[1], RF, d, Math.abs(tt - t) * run, tile); face(main, 0, 1, 0, q(-h, t, yy), q(h, t, yy), q(0, tip, yTop)) })
    }
  } else {
    const ring = [] // body navíc tam, kde hřeben protíná obvod
    for (let i = 0; i < m; i++) {
      const a = p[i], b = p[(i + 1) % m], da = dist(a), db = dist(b)
      ring.push([a[0], a[1], da])
      if (!flat && da * db < -1e-6) { const t = da / (da - db); ring.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0]) }
    }
    if (!flat) for (let i = 0; i < ring.length; i++) { // štít nad okapem
      const a = ring[i], b = ring[(i + 1) % ring.length], ya = y(a[2]), yb = y(b[2])
      if (Math.max(ya, yb) < yE + 0.25) continue
      const along = Math.abs(a[2] - b[2]) < 0.8, g = along ? T.stitOkno : gable, ua = along ? PLAIN : a[2], ub = along ? PLAIN : b[2], vv = along ? 8 : 0
      const ids = [V(a[0], yE, a[1], W, ua, vv, g), V(b[0], yE, b[1], W, ub, vv, g)]
      if (yb > yE + 0.05) ids.push(V(b[0], yb, b[1], W, ub, vv || yb - yE, g))
      if (ya > yE + 0.05) ids.push(V(a[0], ya, a[1], W, ua, vv || ya - yE, g))
      face(main, b[1] - a[1], 0, a[0] - b[0], ...ids)
    }
    roofs = () => {
      for (const side of flat ? [0] : [1, -1]) {
        const half = side ? ring.filter(q => q[2] * side >= -1e-6) : ring
        if (half.length < 3) continue
        const more = side ? half : [...half, ...holes.flatMap(h => h.map(q => [q[0], q[1], 0]))]
        const starts = []; if (!side) { let q = half.length; for (const h of holes) { starts.push(q); q += h.length } }
        const tri = Earcut.triangulate(more.flatMap(q => [q[0] - cx, q[1] - cz]), starts)
        const ids = more.map(q => {
          const e = Math.abs(q[2]) > w * 0.42 ? over : 0, sg = Math.sign(q[2])
          const t = (q[0] - x0) * ux + (q[1] - z0) * uz, ends = flat ? 0 : t < best.s0 + 0.6 ? -over : t > best.s1 - 0.6 ? over : 0
          return V(q[0] - uz * sg * e + ux * ends, y(q[2]) - e * slope + 0.04, q[1] + ux * sg * e + uz * ends, RF, t, flat ? q[2] : Math.abs(q[2]) * run, tile)
        })
        for (let i = 0; i < tri.length; i += 3) face(main, 0, 1, 0, ids[tri[i]], ids[tri[i + 1]], ids[tri[i + 2]])
      }
      if (flat && lid > yE + 0.2) for (const q of [p, ...holes]) for (let i = 0; i < q.length; i++) { // vnitřní strana atiky
        const a = q[i], b = q[(i + 1) % q.length], g = [[a, yE], [b, yE], [b, lid], [a, lid]].map(([c, yy]) => V(c[0], yy, c[1], W, PLAIN, 8, T.stitOkno))
        fine.push(g[0], g[1], g[2], g[0], g[2], g[3])
      }
    }
  }
  /** Vikýř: pt(podél, od hřebene ven) → místo, half = od hřebene k okapu, (nx, nz) kam kouká. */
  function dormer(pt, half, nx, nz) {
    const df = half * 0.74, yf = y(df), hh = Math.min(1.35, rise * 0.45), db = Math.max(0.2, df - hh / slope * 0.96), q = (dt, d, yy, c, u, v, l) => { const [x, z] = pt(dt, d); return V(x, yy, z, c, u, v, l) }
    if (!inside(p, ...pt(0, df + 0.6))) return
    face(fine, nx, 0, nz, q(-0.75, df, yf, W, 0, 1.12, T.hladky), q(0.75, df, yf, W, 1, 1.12, T.hladky), q(0.75, df, yf + hh, W, 1, 1.94, T.hladky), q(-0.75, df, yf + hh, W, 0, 1.94, T.hladky))
    const a = q(-0.95, df + 0.25, yf + hh, RF, 0, 0, tile), b = q(0.95, df + 0.25, yf + hh, RF, 2, 0, tile), c = q(0.95, db, yf + hh + 0.1, RF, 2, 2, tile), e = q(-0.95, db, yf + hh + 0.1, RF, 0, 2, tile), l = q(-0.75, df, yf, RF, 0, 0, tile), r = q(0.75, df, yf, RF, 0, 0, tile), [ox, oz] = pt(0, df), [sx, sz] = pt(1, df)
    face(fine, 0, 1, 0, a, b, c, e); face(fine, ox - sx, 0, oz - sz, l, a, e); face(fine, sx - ox, 0, sz - oz, r, b, c)
  }
  const wallVerts = tinted ? out.p.length / 3 - v0 : 0
  roofs()

  // ── drobnosti, které se kreslí jen zblízka ──
  /** Kvádr na střeše: střed, půlky stran, od y do y. */
  const block = (to, x, z, a, b, ya, yb, c, layer, u = PLAIN, v = 8) => {
    const q = [[-a, -b], [a, -b], [a, b], [-a, b]].map(([i, j]) => [x + ux * i - uz * j, z + uz * i + ux * j]), lo = q.map(k => V(k[0], ya, k[1], c, u, v, layer)), hi = q.map(k => V(k[0], yb, k[1], c, u, v, layer))
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; to.push(lo[i], hi[j], lo[j], lo[i], hi[i], hi[j]) }
    to.push(hi[0], hi[2], hi[1], hi[0], hi[3], hi[2])
  }
  let peak = yTop
  if (church) peak = tower()
  else if (mans) for (let i = 0, n = Math.min(6, 1 + Math.floor(area / 110)); i < n; i++) { // komíny
    const [x, z] = at(best.s0 + len * (i + 0.3 + 0.4 * hash(cx + i, cz)) / n, (hash(cz, cx + i) - 0.5) * w * 0.5)
    if (inside(p, x, z) && !court.some(h => inside(h, x, z))) block(fine, x, z, 0.3, 0.45 + 0.5 * hash(cx - i, cz), yE, yTop + 1.1, (r3 < 0.6 ? BRICK[1] : PLASTER[5]).map(g2), T.stitOkno)
  } else if (!flat && area > 45) {
    for (let i = 0, n = area > 260 ? 3 : r2 < 0.3 ? 2 : 1; i < n; i++) { // komíny u hřebene
      const t = best.s0 + len * ((i + 0.3 + 0.4 * hash(cx + i, cz)) / n), d = (hash(cz, cx + i) - 0.5) * w * 0.3
      if (shape && (t < best.s0 + w / 2 || t > best.s1 - w / 2)) continue
      const [x, z] = at(t, d); if (inside(p, x, z)) block(fine, x, z, 0.32, 0.26, y(d) - 0.5, yTop + 0.75 + 0.4 * r3, (r3 < 0.55 ? BRICK[0] : r3 < 0.8 ? PLASTER[1] : [0.05, 0.05, 0.055]).map(g2), T.stitOkno)
    }
    const gap = kind >= T.klasicky ? 4.2 : 3.4
    if (w > 7 && rise > 2.4 && len > gap * 1.6 && shape < 2 && (kind >= T.klasicky ? r3 < 0.5 : r3 < 0.2)) { // vikýře
      const n = Math.floor(len / gap)
      for (const sd of [1, -1]) for (let i = 0; i < n; i++) { const t = best.s0 + len * (i + 0.5) / n; dormer((dt, d) => at(t + dt, sd * d), w / 2, -uz * sd, ux * sd) }
    }
  } else if (flat && area > 150 && H > 5) { // výtahové šachty, vzduchotechnika, světlíky
    const hall = kind === T.plech || kind === T.sendvic || kind === T.market, n = Math.min(hall ? 8 : 5, 1 + Math.floor(area / (hall ? 420 : 260)))
    for (let i = 0; i < n; i++) {
      const [x, z] = at(best.s0 + len * (i + 0.5) / n, hall ? 0 : (hash(cx + i * 3, cz) - 0.5) * w * 0.3), tall = H > 14 && !i, a = hall ? Math.min(6, len / n * 0.3) : tall ? 1.8 : 0.5 + 0.8 * hash(cz, cx + i), b = hall ? 1.1 : tall ? 1.6 : 0.5 + 0.5 * hash(cx, cz + i)
      if (inside(p, x, z) && !holes.some(h => inside(h, x, z))) block(tall ? main : fine, x, z, a, Math.min(b, w * 0.3), yE - 0.2, yE + (hall ? 0.75 : tall ? 2.6 : 0.7 + 0.7 * hash(cx - i, cz)), hall ? [205, 212, 214] : tall ? W : [150, 152, 154], hall || !tall ? T.trapez : T.stitOkno)
    }
  }
  out.list.push(v0, out.p.length / 3 - v0, cx, cz, base, (church ? yTop : Math.max(yTop, peak)) - base, R, out.foot.length, m, sub, wallVerts, yE - base)
  for (const q of p) out.foot.push(q[0], q[1])

  /** Kostel: věž s jehlancem na západním konci lodi, u kaple jen věžička. */
  function tower() {
    const big = best.A > 170, hw = big ? Math.min(3.4, w * 0.24) : Math.min(1.1, w * 0.16)
    const west = ux > 0 ? best.s0 : best.s1, t = west + Math.sign(best.s0 + best.s1 - 2 * west) * (hw + 0.4), [tx, tz] = at(t, 0)
    const h = big ? Math.max(17, Math.min(34, H * 1.35)) : H + 2.2, y1 = base + h, y2 = y1 + hw * (big ? 3.4 : 3)
    const cap = [0.16, 0.24, 0.2].map((v, i) => g2(v + (roof[i] - v) * 0.35)), corner = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    const q = (k, e) => { const [i, j] = corner[k % 4]; return [tx + (ux * i - uz * j) * hw * e, tz + (uz * i + ux * j) * hw * e] }
    for (let i = 0; i < 4; i++) { // jedno okno na stranu nahoře, dole holá zeď
      const a = q(i, 1), b = q(i + 1, 1), y3 = y1 - Math.min(h * 0.5, hw * 4.2)
      const lo = [V(a[0], base - 1, a[1], W, PLAIN, 8, T.stitOkno), V(b[0], base - 1, b[1], W, PLAIN, 8, T.stitOkno), V(b[0], y3, b[1], W, PLAIN, 8, T.stitOkno), V(a[0], y3, a[1], W, PLAIN, 8, T.stitOkno)]
      const hi = [V(a[0], y3, a[1], W, i, 1, T.kostel), V(b[0], y3, b[1], W, i + 1, 1, T.kostel), V(b[0], y1, b[1], W, i + 1, 4, T.kostel), V(a[0], y1, a[1], W, i, 4, T.kostel)]
      for (const g of [lo, hi]) main.push(g[0], g[2], g[1], g[0], g[3], g[2])
    }
    const tip = V(tx, y2, tz, cap, 0, 0, T.falc), eave = [0, 1, 2, 3].map(i => V(q(i, 1.14)[0], y1, q(i, 1.14)[1], cap, i * 1.7, 4, T.falc))
    for (let i = 0; i < 4; i++) main.push(eave[i], tip, eave[(i + 1) % 4])
    return y2
  }
}
