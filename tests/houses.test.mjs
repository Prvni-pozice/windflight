// Domy: geometrie z půdorysů, pole kreseb a čtení střech a zdí ze snímku. Bez prohlížeče.
import assert from 'node:assert/strict'
import { buildHouses, STRIDE as K, inside } from '../src/gfx/house-build.js'
import { paintFacades, LAYERS, LAYER, GABLE, ROOF } from '../src/gfx/facades.js'
import { readRoofs } from '../src/gfx/roof-photo.js'

let n = 0
const test = (name, fn) => { try { fn(); n++ } catch (e) { console.error('CHYBA —', name); throw e } }

// umělé město: 1600 m dlaždice, domy v řadách různých tvarů a výšek; rozměry v jednotkách dlaždice 0–4096
const S = 1600, U = 4096 / S, rect = (x, z, w, d) => Float32Array.from([x, z, x + w, z, x + w, z + d, x, z + d].map(v => v * U))
const town = () => {
  const buildings = []
  for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) {
    const w = [9, 11, 14, 24, 40, 6][(i + j) % 6], d = [8, 10, 12, 18, 45, 6][(i * 5 + j) % 6]
    buildings.push({ h: 5 + (i * 7 + j * 3) % 40, min: 0, extent: 4096, polys: [{ outer: rect(30 + i * 125, 30 + j * 125, w, d), holes: [], area: w * d }] })
  }
  // řadovka: domy stěna na stěnu
  for (let i = 0; i < 5; i++) buildings.push({ h: 8, min: 0, extent: 4096, polys: [{ outer: rect(700 + i * 10, 1560, 10, 11), holes: [], area: 110 }] })
  return { buildings, churches: [] }
}
const build = () => buildHouses(town(), { x0: 0, z0: 0, size: S, sizeZ: S, ground: x => 400 + x * 0.02, dsm: null, n: 0, col: null, pn: 0, meta: { hmin: 380 } })[0].cells

const cells = build(), all = cells.flatMap(c => Array.from({ length: c.list.length / K }, (_, i) => ({ c, r: Array.from(c.list.subarray(i * K, i * K + K)) })))

test('každý dům má zdi, střechu a sedí na zemi', () => {
  assert.equal(all.length, 149)
  for (const { c, r: [v0, cnt, cx, cz, base, top, R, , , sub, wallN] } of all) {
    assert.ok(cnt > 12 && wallN <= cnt && sub >= 0 && sub < 16)
    let lo = 1e9, hi = -1e9
    for (let v = v0; v < v0 + cnt; v++) {
      const [x, y, z] = c.pos.subarray(v * 3, v * 3 + 3)
      assert.ok(Number.isFinite(x + y + z)); assert.ok(Math.hypot(x - cx, z - cz) < R + 2.5, 'vrchol daleko od domu')
      lo = Math.min(lo, y); hi = Math.max(hi, y)
    }
    assert.ok(lo < base && lo > base - 8, 'zeď sahá pod zem'); assert.ok(hi > base + 2 && hi < base + top + 4)
  }
})

test('indexy: hrubá část a čtverce kreslí totéž, čtverce navíc drobnosti', () => {
  for (const c of cells) {
    const key = (a, b) => { const s = new Map(); for (let i = a; i < b; i += 3) { const k = c.idx[i] + ',' + c.idx[i + 1] + ',' + c.idx[i + 2]; s.set(k, (s.get(k) || 0) + 1) } return s }
    let end = c.far, fine = new Map()
    for (let g = 0; g < 16; g++) { const [s, l] = c.groups.subarray(g * 2, g * 2 + 2); if (!l) continue; assert.equal(s, end); end = s + l; assert.equal(l % 3, 0) }
    assert.equal(end, c.idx.length); fine = key(c.far, end)
    for (const [k, v] of key(0, c.far)) assert.equal(fine.get(k), v, 'trojúhelník chybí ve čtvercích')
    for (const i of c.idx) assert.ok(i < c.pos.length / 3)
    assert.ok(end - c.far > c.far, 'žádné drobnosti')
  }
})

test('zdi míří lícem ven a střechy nahoru (kreslí se jen líc)', () => {
  for (const { c, r } of all) {
    const foot = Array.from({ length: r[8] }, (_, i) => [c.foot[r[7] + i * 2], c.foot[r[7] + i * 2 + 1]])
    for (let i = 0; i < c.far; i += 3) {
      const [a, b, d] = [c.idx[i], c.idx[i + 1], c.idx[i + 2]]; if (a < r[0] || a >= r[0] + r[1]) continue
      const P = v => c.pos.subarray(v * 3, v * 3 + 3), A = P(a), B = P(b), D = P(d)
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [D[0] - A[0], D[1] - A[1], D[2] - A[2]], N = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...N)
      if (l < 0.02) continue
      const layer = c.fac[a * 4 + 2]
      if (layer >= ROOF) { if (Math.abs(N[1] / l) > 0.05) assert.ok(N[1] > 0, 'střecha lícem dolů'); continue }
      if (a >= r[0] + (r[10] || r[1])) continue // šachty na střeše
      const m = [(A[0] + B[0] + D[0]) / 3 + N[0] / l * 0.2, (A[2] + B[2] + D[2]) / 3 + N[2] / l * 0.2]
      assert.ok(!inside(foot, ...m), 'zeď lícem dovnitř')
    }
  }
})

test('město není jednolité: hodně kreseb a barev', () => {
  const kinds = new Set(), colors = new Set()
  for (const { c, r: [v0] } of all) { kinds.add(c.fac[v0 * 4 + 2]); colors.add(c.col.subarray(v0 * 4, v0 * 4 + 3).join()) }
  assert.ok(kinds.size >= 10, 'kreseb jen ' + kinds.size); assert.ok(colors.size > 100, 'barev jen ' + colors.size)
  assert.deepEqual(build().map(c => c.col.join()), cells.map(c => c.col.join()), 'stejný dům musí vyjít pokaždé stejně')
})

test('kresby: všechny vrstvy vyplněné, okna jen na zdech', () => {
  const px = 64, d = paintFacades(px), size = px * px * 4
  assert.equal(d.length, size * LAYERS); assert.equal(Object.keys(LAYER).length, LAYERS)
  for (let l = 0; l < LAYERS; l++) {
    let r = 0, g = 0; for (let i = l * size; i < (l + 1) * size; i += 4) { r += d[i]; g += d[i + 1] }
    r /= px * px; g /= px * px
    assert.ok(r > 120 && r < 235, `vrstva ${l}: jas ${r}`)
    if (l < GABLE) assert.ok(g > 0.3, `vrstva ${l} nemá okna`)
    if (l >= ROOF) assert.ok(g < 1, `střecha ${l} má okna`)
  }
})

// umělý letecký snímek: střechy posunuté sklonem záběru, na jedné straně vidět proužek zdi
const N = 512, R = { x0: 0, z0: 0, sx: 240, sz: 240 }, LEAN = [0.1, 0.05]
const wallOf = i => [[214, 190, 140], [150, 178, 205], [205, 205, 200]][i % 3], roofOf = i => [[150, 74, 52], [92, 92, 98]][i % 2]
const list = []; for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) list.push({ H: 15 + (i + j) % 3 * 3, p: [[20 + i * 42, 20 + j * 42], [40 + i * 42, 20 + j * 42], [40 + i * 42, 34 + j * 42], [20 + i * 42, 34 + j * 42]] })
const photo = (lean = LEAN) => {
  const px = new Uint8ClampedArray(N * N * 4)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const X = (x + 0.5) / N * 240, Z = (y + 0.5) / N * 240; let c = [62, 66, 64]
    list.forEach((h, i) => { for (let f = 0; f <= 1; f += 0.1) if (inside(h.p, X - lean[0] * h.H * f, Z - lean[1] * h.H * f)) c = f > 0.95 ? roofOf(i) : wallOf(i) })
    px.set([...c, 255], (y * N + x) * 4)
  }
  return px
}

test('snímek: sklon záběru, střechy na půdorysu a barvy zdí', () => {
  const r = readRoofs(photo(), N, R, list)
  assert.ok(Math.hypot(r.lean[0] - LEAN[0], r.lean[1] - LEAN[1]) < 0.03, 'sklon ' + r.lean)
  assert.ok(r.seen > 15, 'zdí jen ' + r.seen)
  list.forEach((h, i) => {
    const o = (Math.floor((h.p[0][1] + 7) / 240 * N) * N + Math.floor((h.p[0][0] + 10) / 240 * N)) * 4, warm = r.tex[o] > r.tex[o + 2] * 1.2
    assert.equal(warm, i % 2 === 0, 'střecha má barvu ulice nebo souseda')
    const w = r.walls[i]; if (!w || w.lent) return
    if (i % 3 === 0) assert.ok(w[0] > w[2] * 1.2, 'žlutá omítka'); if (i % 3 === 1) assert.ok(w[2] > w[0], 'modrá omítka')
  })
})

test('snímek bez sklonu: zdi se nehádají', () => {
  const r = readRoofs(photo([0, 0]), N, R, list)
  assert.ok(Math.hypot(...r.lean) < 0.03); assert.equal(r.walls.filter(Boolean).length, 0)
})

console.log(`OK — domy (${n} testů)`)
