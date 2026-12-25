// bake_alps.mjs — výšky, lesy a voda kolem Mont Blancu do public/terrain/alps-*.bin.
// Francouzské služby posílají holá čísla bez komprese (desítky MB), proto se
// mapa zapeče předem. Spuštění: node scripts/bake_alps.mjs   (asi minuta)
//   výšky  IGN RGE ALTI, mimo Francii Terrarium (AWS)    porost  IGN LiDAR HD (výška korun),
//   voda   OpenStreetMap (OpenFreeMap)                    mimo Francii ESA WorldCover
import { readFileSync, writeFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { mercFrame, latToPx, TERRARIUM_URL, terrariumHeight, IGN_DTM_URL } from '../src/geo.js'
import { osmTile, OSM_Z } from '../src/osm-tiles.js'
import { pack8, pack16, calm } from '../src/gfx/codec.js'

const sharp = createRequire(process.env.SHARP_FROM || import.meta.url)('sharp') // jen na přečtení PNG
const dir = new URL('../public/terrain/', import.meta.url)
const meta = JSON.parse(readFileSync(new URL('chamonix.json', dir))), cover = readFileSync(new URL('chamonix-cover.bin', dir))
const W = meta.widthM, H = meta.heightM, f0 = mercFrame(meta, 0)
const MNH = (...a) => IGN_DTM_URL(...a).replace('ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', 'IGNF_LIDAR-HD_MNH_ELEVATION.ELEVATIONGRIDCOVERAGE.WGS84G')

async function pool(jobs, n) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) await jobs[i++]() })) }
const get = async url => { for (let k = 0; ; k++) { try { const r = await fetch(url, { signal: AbortSignal.timeout(40000) }); if (!r.ok) throw new Error(r.status); return Buffer.from(await r.arrayBuffer()) } catch (e) { if (k > 3) throw e; await new Promise(r => setTimeout(r, 800 * (k + 1))) } } }

async function ign(url, n, ok) { // mřížka n×n přes celou mapu, po čtvercích 512
  const out = new Float32Array(n * n).fill(NaN), T = 512, jobs = []
  for (let j = 0; j < n; j += T) for (let i = 0; i < n; i += T) {
    jobs.push(async () => {
      const [ax, ay] = f0.toMerc(i / n * W, j / n * H), [bx, by] = f0.toMerc((i + T) / n * W, (j + T) / n * H)
      const b = await get(url(ax, by, bx, ay, T)); if (b.length !== T * T * 4) return
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const v = b.readFloatLE((y * T + x) * 4); if (ok(v)) out[(j + y) * n + i + x] = v }
    })
  }
  await pool(jobs, 6)
  return out
}

async function terrarium(n) {
  const Z = 13, f = mercFrame(meta, Z), [pa, qa] = f.toPx(0, 0), [pb, qb] = f.toPx(W, H), x0 = Math.floor(pa / 256), y0 = Math.floor(qa / 256), x1 = Math.floor(pb / 256), y1 = Math.floor(qb / 256)
  const w = (x1 - x0 + 1) * 256, h = (y1 - y0 + 1) * 256, a = new Float32Array(w * h), jobs = []
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push(async () => {
    const { data, info } = await sharp(await get(TERRARIUM_URL(Z, tx, ty))).raw().toBuffer({ resolveWithObject: true })
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const q = (y * 256 + x) * info.channels; a[((ty - y0) * 256 + y) * w + (tx - x0) * 256 + x] = terrariumHeight(data[q], data[q + 1], data[q + 2]) }
  })
  await pool(jobs, 10)
  const out = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = Math.max(0, pa + (i + 0.5) / n * (pb - pa) - x0 * 256 - 0.5), v = Math.max(0, qa + (j + 0.5) / n * (qb - qa) - y0 * 256 - 0.5), x = Math.min(w - 2, u | 0), y = Math.min(h - 2, v | 0), s = u - x, t = v - y, q = y * w + x
    out[j * n + i] = (a[q] * (1 - s) + a[q + 1] * s) * (1 - t) + (a[q + w] * (1 - s) + a[q + w + 1] * s) * t
  }
  return out
}

/** Přejít z přesných dat na záložní plynule (šířka přechodu v bodech). */
function blend(a, b, n, r) {
  const box = src => { const t = new Float32Array(n * n), o = new Float32Array(n * n)
    for (const [s, d, st, ln] of [[src, t, 1, n], [t, o, n, 1]]) for (let q = 0; q < n; q++) { let sum = 0, c = 0; const at = k => q * ln + k * st
      for (let k = 0; k <= r; k++) { sum += s[at(k)]; c++ }
      for (let k = 0; k < n; k++) { d[at(k)] = sum / c; if (k + r + 1 < n) { sum += s[at(k + r + 1)]; c++ } if (k - r >= 0) { sum -= s[at(k - r)]; c-- } } }
    return o }
  const w = box(Float32Array.from(a, v => (v === v ? 1 : 0)))
  return a.map((v, i) => { const k = v === v ? Math.max(0, Math.min(1, (w[i] - 0.5) * 2.05)) : 0; return k ? b[i] + (v - b[i]) * k : b[i] })
}

/** Vyplnit mnohoúhelník (sudá–lichá) do masky n×n; body v pixelech. */
function fill(m, n, rings) {
  let lo = Infinity, hi = -Infinity
  for (const r of rings) for (let i = 1; i < r.length; i += 2) { lo = Math.min(lo, r[i]); hi = Math.max(hi, r[i]) }
  for (let y = Math.max(0, Math.ceil(lo - 0.5)); y <= Math.min(n - 1, Math.floor(hi - 0.5)); y++) {
    const X = [], v = y + 0.5
    for (const r of rings) for (let i = 0, k = r.length - 2; i < r.length; k = i, i += 2) if ((r[i + 1] > v) !== (r[k + 1] > v)) X.push(r[i] + (v - r[i + 1]) / (r[k + 1] - r[i + 1]) * (r[k] - r[i]))
    X.sort((a, b) => a - b)
    for (let i = 0; i + 1 < X.length; i += 2) for (let x = Math.max(0, Math.ceil(X[i] - 0.5)); x <= Math.min(n - 1, Math.floor(X[i + 1] - 0.5)); x++) m[y * n + x] = 255
  }
}

async function osm(n) {
  const f = mercFrame(meta, OSM_Z), k = 256 * f.mx / W * n, kz = 256 * f.mz / H * n, [pa, qa] = f.toPx(0, 0), [pb, qb] = f.toPx(W, H), water = new Uint8Array(n * n), wood = new Uint8Array(n * n), house = new Uint8Array(n * n), jobs = []
  for (let ty = Math.floor(qa / 256); ty * 256 < qb; ty++) for (let tx = Math.floor(pa / 256); tx * 256 < pb; tx++) jobs.push(async () => {
    const d = await osmTile(tx, ty).catch(() => null); if (!d) return
    const ox = (tx * 256 - pa) * f.mx / W * n, oz = (ty * 256 - qa) * f.mz / H * n
    for (const [list, m] of [[d.water, water], [d.wood, wood], [d.buildings, house]]) for (const w of list) for (const p of w.polys) fill(m, n, [p.outer, ...p.holes].map(r => r.map((v, i) => (i & 1 ? oz + v / w.extent * kz : ox + v / w.extent * k))))
  })
  await pool(jobs, 8)
  return { water, wood, house }
}

const save = (name, d) => { const z = deflateRawSync(d, { level: 9 }); writeFileSync(new URL(name, dir), z); console.log(name, (z.length / 1e6).toFixed(2) + ' MB') }

const N = 2048, M = 4096
const [rawDtm, back, mnh, o] = await Promise.all([ign(IGN_DTM_URL, N * 3, v => v > 200 && v < 4900), terrarium(N), ign(MNH, M, v => v > -5 && v < 120), osm(M)])
// Služba vrací nejbližší bod bez vyhlazení a v Itálii má zdroj krok jen 25 m → schody.
// Proto trojnásobná hustota, srovnat řádky (calm) a průměr plochy; bez ojedinělých bodů, které jsou
// jižně od Mont Blancu až o 1,7 km jinde než jejich okolí.
const fineDtm = calm(rawDtm, N * 3, 0), dtm = new Float32Array(N * N), nine = new Float32Array(9)
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) nine[j * 3 + i] = fineDtm[(y * 3 + j) * N * 3 + x * 3 + i]
  nine.sort()
  let sum = 0, c = 0
  for (const v of nine) if (Math.abs(v - nine[4]) < 150) { sum += v; c++ }
  dtm[y * N + x] = c ? sum / c : NaN
}
const h = blend(dtm, back, N, 24)
let top = 0; for (const v of h) top = Math.max(top, v)
console.log('nejvyšší bod', top.toFixed(1))
save('alps-height.bin', pack16(Uint16Array.from(h, v => Math.round(v * 10)), N))

const can = new Uint8Array(M * M), kind = new Uint8Array(M * M), hash = (x, y) => { let v = Math.imul(x, 374761393) ^ Math.imul(y, 668265263); v = Math.imul(v ^ (v >>> 13), 1274126177); return ((v ^ (v >>> 16)) >>> 0) / 4294967296 }
const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); return (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) + (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b }
const lat = z => meta.lat1 - (() => { let a = 0, b = 1; for (let k = 0; k < 24; k++) { const m = (a + b) / 2; f0.toWorld(0, latToPx(meta.lat1 - m * (meta.lat1 - meta.lat0), 0))[1] < z ? a = m : b = m } return a })() * (meta.lat1 - meta.lat0)
for (let j = 0; j < M; j++) {
  const gz = Math.round((meta.lat1 - lat((j + 0.5) / M * H)) / (meta.lat1 - meta.lat0) * (meta.gh - 1))
  for (let i = 0; i < M; i++) {
    const q = j * M + i, alt = h[(j >> 1) * N + (i >> 1)], x = (i + 0.5) / M * W, z = (j + 0.5) / M * H
    let c = mnh[q]
    if (c !== c) c = o.wood[q] || cover[gz * meta.gw + Math.round((i + 0.5) / M * (meta.gw - 1))] === 10 ? 14 + 10 * vn(x / 190, z / 190) + 5 * vn(x / 35, z / 35) : 0
    if (c < 2.2 || o.water[q] || o.house[q] || alt > 2350) c = 0
    can[q] = Math.min(255, Math.round(Math.min(45, c) * 5))
    kind[q] = Math.round(255 * Math.max(0.12, Math.min(0.97, 0.42 + (alt - 900) / 900 + 0.5 * (vn(x / 320, z / 320) - 0.5))))
  }
}
for (let q = 0; q < kind.length; q++) kind[q] = kind[q] & 0xf0 // druh stačí nahrubo, líp se balí
save('alps-canopy.bin', pack8(can, M)); save('alps-kind.bin', pack8(kind, M)); save('alps-water.bin', pack8(o.water, M))
