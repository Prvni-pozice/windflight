// worker.js — příprava krajiny mimo hlavní vlákno, ať let necuká.
//   core    výšky celé mapy po ~16 m        surf    les, voda, druh porostu (blok 512 px)
//   fine    jemné výšky kolem letadla        houses  domy jedné dlaždice OSM → hotová geometrie
//   far     výšky a snímek obzoru            facades kresby fasád a krytin
//   roofs   střechy a barvy zdí ze snímku pro čtverec 200 m
// Zdroje: DMR 5G, DMP a ortofoto © ČÚZK, výšky IGN, OpenStreetMap, Terrarium, Sentinel-2.
import Lerc from 'lerc'
import { mercFrame, terrariumHeight, TERRARIUM_URL, IMAGERY, elevationUrl, IGN_DTM_URL } from '../geo.js'
import { osmTile, OSM_Z } from '../osm-tiles.js'
import { spline, inflate, un8, un16, unHeights, calm, FAR_STEP } from './codec.js'
import { buildHouses } from './house-build.js'
import { readRoofs } from './roof-photo.js'
import { paintFacades, LAYERS } from './facades.js'

let S = null // nastavení mapy: { meta, src, NS, file }
let core = null, CN = 0 // výšky celé mapy v decimetrech (pro počítání porostu a domů; polovina paměti proti metrům)

// ── stahování: nejvýš pár souběžných dotazů ──────────────────────────
let running = 0
const waiting = []
async function slot(fn) {
  if (running >= 10) await new Promise(r => waiting.push(r))
  running++
  try { return await fn() } finally { running--; waiting.shift()?.() }
}
const get = (url, ms = 20000) => slot(async () => {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) })
  if (!r.ok) throw new Error('HTTP ' + r.status)
  return r
})
const retry = async (fn, n = 2) => { for (let i = 0; ; i++) { try { return await fn() } catch (e) { if (i >= n) throw e; await new Promise(r => setTimeout(r, 600 * (i + 1))) } } }
const image = url => retry(async () => createImageBitmap(await (await get(url)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), 1)

/** Předvolby mají krajinu zapečenou (scripts/bake_maps.mjs). Když soubor chybí, vrátí null a počítá se živě. */
const baked = async fn => { try { return S.file ? await fn('/terrain/' + S.file) : null } catch (e) { console.warn('zapečená data:', e.message); return null } }

const canvas = (w, h) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
const frame = z => mercFrame(S.meta, z)

// ── výšky ────────────────────────────────────────────────────────────
/** Rastr n×n od ČÚZK nebo IGN; středy pixelů leží na x0 + i·step. Bez dat NaN. */
async function raster(kind, x0, z0, stepX, stepZ, n, tol) {
  const f = frame(0)
  const [ax, ay] = f.toMerc(x0 - stepX / 2, z0 - stepZ / 2), [bx, by] = f.toMerc(x0 + (n - 0.5) * stepX, z0 + (n - 0.5) * stepZ)
  if (kind === 'ign') {
    const a = new Float32Array(await (await retry(() => get(IGN_DTM_URL(ax, by, bx, ay, n)))).arrayBuffer())
    for (let i = 0; i < a.length; i++) if (!(a[i] > -200 && a[i] < 9000)) a[i] = NaN
    return a
  }
  const d = Lerc.decode(await (await retry(() => get(elevationUrl(kind, ax, by, bx, ay, n, tol)))).arrayBuffer())
  if (d.width !== n || d.height !== n) throw new Error('nečekaný rozměr výšek')
  const px = d.pixels[0], mask = d.mask || d.maskData, out = new Float32Array(n * n)
  for (let i = 0; i < out.length; i++) out[i] = (mask && !mask[i]) || !(px[i] > -200 && px[i] < 9000) ? NaN : px[i]
  return out
}

/** Kde data chybí (za hranicí), přejít plynule na záložní výšky. */
function blend(a, base, n) {
  let bad = 0
  for (let i = 0; i < a.length; i++) if (a[i] !== a[i]) bad++
  if (!bad) return a
  if (bad > a.length * 0.98) return base
  const w = new Float32Array(n * n), t = new Float32Array(n * n), R = Math.round(n / 64)
  for (let i = 0; i < w.length; i++) w[i] = a[i] === a[i] ? 1 : 0
  for (const rows of [true, false]) {
    const src = rows ? w : t, dst = rows ? t : w, at = rows ? (r, q) => r * n + q : (r, q) => q * n + r
    for (let r = 0; r < n; r++) {
      let s = 0, c = 0
      for (let q = 0; q <= R; q++) { s += src[at(r, q)]; c++ }
      for (let q = 0; q < n; q++) {
        dst[at(r, q)] = s / c
        if (q + R + 1 < n) { s += src[at(r, q + R + 1)]; c++ }
        if (q - R >= 0) { s -= src[at(r, q - R)]; c-- }
      }
    }
  }
  for (let i = 0; i < a.length; i++) {
    const k = a[i] === a[i] ? Math.max(0, Math.min(1, (w[i] - 0.5) * 2.2)) : 0
    a[i] = k ? base[i] + (a[i] - base[i]) * k : base[i]
  }
  return a
}

const coreAt = (x, z) => spline(core, CN, x / S.meta.widthM * CN - 0.5, z / S.meta.heightM * CN - 0.5) / 10

/** Bez `base` (hrubých výšek) jen zapečené, jinak chyba. */
async function jobCore({ base, n }) {
  CN = n
  const z = base ? null : await baked(async f => un16(await inflate(f + '-height.bin'), n))
  if (!z && !base) throw new Error('výšky nejsou zapečené')
  if (z) {
    const out = new Float32Array(n * n); for (let i = 0; i < out.length; i++) out[i] = z[i] / 10
    core = z; return [{ heights: out }, [out.buffer]]
  }
  let out = base
  if (S.src === 'dmr5g') {
    const T = 1024, k = n / T, sx = S.meta.widthM / n, sz = S.meta.heightM / n, all = new Float32Array(n * n).fill(NaN), jobs = []
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) jobs.push(raster('dmr5g', (i * T + 0.5) * sx, (j * T + 0.5) * sz, sx, sz, T, 0.3).then(a => { for (let y = 0; y < T; y++) all.set(a.subarray(y * T, y * T + T), (j * T + y) * n + i * T) }))
    const done = await Promise.allSettled(jobs)
    if (done.every(d => d.status === 'rejected')) { keep(base); throw done[0].reason }
    out = blend(all, base, n)
  }
  keep(out)
  return [{ heights: out }, [out.buffer]]
}
const keep = a => { core = new Uint16Array(a.length); for (let i = 0; i < a.length; i++) core[i] = Math.max(0, a[i] * 10 + 0.5) }

/** Jemný výřez kolem letadla: n×n bodů po `step` metrech od (x0, z0). */
async function jobFine({ x0, z0, step, n }) {
  const base = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) base[j * n + i] = coreAt(x0 + i * step, z0 + j * step)
  let a = await raster(S.src === 'alps' ? 'ign' : 'dmr5g', x0, z0, step, step, n, 0.1)
  if (S.src === 'alps') {
    a = calm(a, n, step < 3 ? 3 : step < 5 ? 2 : 1)
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - base[i]) > 120) a[i] = NaN // ojedinělé kazy
  }
  a = blend(a, base, n)
  return [{ heights: a }, [a.buffer]]
}

// ── les a voda ───────────────────────────────────────────────────────
/** Dlaždice OSM jednotlivé vrstvy do plátna: cesta mnohoúhelníku v pixelech bloku. */
function path(g, polys, extent, ox, oz, sx, sz) {
  g.beginPath()
  for (const p of polys) {
    for (const r of [p.outer, ...p.holes]) {
      g.moveTo(ox + r[0] / extent * sx, oz + r[1] / extent * sz)
      for (let q = 2; q < r.length; q += 2) g.lineTo(ox + r[q] / extent * sx, oz + r[q + 1] / extent * sz)
      g.closePath()
    }
  }
}

const vn = (x, y) => { // hladký šum 0–1
  const h = (a, b) => { let v = Math.imul(a, 374761393) ^ Math.imul(b, 668265263); v = Math.imul(v ^ (v >>> 13), 1274126177); return ((v ^ (v >>> 16)) >>> 0) / 4294967296 }
  const i = Math.floor(x), j = Math.floor(y); let a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b)
  return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b
}

/** Zapečený blok (formát viz scripts/pack_map.mjs), pro hrubší mapu zprůměrovaný. */
async function bakedSurf(url, n) {
  const M = 512, f = M / n, d = await inflate(url), out = new Uint8Array(n * n * 4)
  if (d.length !== 2.25 * M * M) throw new Error('blok lesa má jinou velikost')
  const can = un8(d, M), water = un8(d.subarray(M * M), M), kind = d.subarray(2 * M * M)
  for (let j = 0, o = 0; j < n; j++) for (let i = 0; i < n; i++, o += 4) {
    let c = 0, w = 0
    for (let y = 0; y < f; y++) for (let x = 0; x < f; x++) { const q = (j * f + y) * M + i * f + x; c += can[q]; w += water[q] }
    out[o] = c * 5 / (f * f); out[o + 1] = Math.min(255, kind[(j * f >> 1) * M / 2 + (i * f >> 1)] * 32); out[o + 2] = w / (f * f); out[o + 3] = 255
  }
  return out
}

async function jobSurf({ bx, by, n, strict, raw }) { // blok n×n z mřížky NS×NS; strict = výpadek služby je chyba, raw = i neupravená data (pečení map)
  // české mapy nemají zapečený okrajový pruh
  const z = S.src === 'alps' || (bx % 7 && by % 7) ? await baked(f => bakedSurf(`${f}-surf/${by * 8 + bx}.bin`, n)) : null
  if (z) return packSurf(z, n, raw)
  const W = S.meta.widthM / S.NS, H = S.meta.heightM / S.NS, x0 = bx * n * W, z0 = by * n * H
  const f = frame(OSM_Z), [pa, qa] = f.toPx(x0, z0), [pb, qb] = f.toPx(x0 + n * W, z0 + n * H)
  const tx0 = Math.floor(pa / 256), tx1 = Math.floor((pb - 1e-6) / 256), ty0 = Math.floor(qa / 256), ty1 = Math.floor((qb - 1e-6) / 256)
  const sx = n / (pb - pa) * 256, sz = n / (qb - qa) * 256
  const tiles = [], jobs = []
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push(slot(() => osmTile(tx, ty)).then(d => { if (d) tiles.push([d, (tx * 256 - pa) / 256 * sx, (ty * 256 - qa) / 256 * sz]) }))
  const dsmP = S.src === 'dmr5g' ? raster('dmp', x0 + W / 2, z0 + H / 2, W, H, n, 0.5).catch(e => { if (strict) throw e; return null }) : null
  const photoP = photoBlock(x0, z0, n, W, H)
  await Promise.all(jobs)
  // červená = les, zelená = domy (s okrajem), modrá = voda
  const g = canvas(n, n)
  g.fillStyle = '#000'; g.fillRect(0, 0, n, n); g.globalCompositeOperation = 'lighter'
  for (const [d, ox, oz] of tiles) {
    g.save(); g.beginPath(); g.rect(ox, oz, sx, sz); g.clip() // dlaždice se o kousek překrývají
    g.fillStyle = '#f00'; for (const w of d.wood) { path(g, w.polys, w.extent, ox, oz, sx, sz); g.fill('evenodd') }
    g.fillStyle = '#00f'; for (const w of d.water) { path(g, w.polys, w.extent, ox, oz, sx, sz); g.fill('evenodd') }
    g.fillStyle = g.strokeStyle = '#0f0'; g.lineWidth = 6 / W
    for (const b of d.buildings) { path(g, b.polys, b.extent, ox, oz, sx, sz); g.fill('evenodd'); g.stroke() }
    g.restore()
  }
  const m = g.getImageData(0, 0, n, n).data, dsm = await dsmP, ph = await photoP
  const out = new Uint8Array(n * n * 4), can = new Float32Array(n * n)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i, x = x0 + (i + 0.5) * W, z = z0 + (j + 0.5) * H
      let c = 0
      if (dsm && dsm[k] === dsm[k]) { c = dsm[k] - coreAt(x, z); if (c < 2) c = 0 } else if (m[k * 4] > 100) c = 15 + 11 * vn(x / 210, z / 210) + 4 * vn(x / 37, z / 37)
      if (m[k * 4 + 1] > 60 || m[k * 4 + 2] > 60) c = 0
      can[k] = Math.min(45, c)
    }
  }
  if (ph && dsm) { // model povrchu je starší než snímek: kde je na něm holá paseka, les už nestojí
    const bare = new Float32Array(n * n)
    for (let k = 0; k < bare.length; k++) { const R = ph[k * 4], G = ph[k * 4 + 1], B = ph[k * 4 + 2]; bare[k] = Math.max(0, Math.min(1, (R * 0.3 + G * 0.6 + B * 0.1 - 92 + (R - G) * 1.6) / 14)) }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i
        if (!can[k]) continue
        let s = 0, c = 0
        for (let y = Math.max(0, j - 1); y <= Math.min(n - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(n - 1, i + 1); x++) { s += bare[y * n + x]; c++ }
        if (s / c > 0.5) can[k] = 0
      }
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i, a = can[k]
      // lehké vyhlazení: model povrchu má po 8 m vzorek na jednotlivých korunách
      const u = can[Math.max(0, j - 1) * n + i], d = can[Math.min(n - 1, j + 1) * n + i], l = can[j * n + Math.max(0, i - 1)], r = can[j * n + Math.min(n - 1, i + 1)]
      const c = a * 0.52 + (u + d + l + r) * 0.12
      let con = 0.6
      if (ph) {
        const R = ph[k * 4], G = ph[k * 4 + 1], B = ph[k * 4 + 2], lum = R * 0.3 + G * 0.6 + B * 0.1
        const dark = Math.max(0, Math.min(1, (88 - lum) / 34)), warm = Math.max(0, Math.min(1, (R - B * 0.9 - 6) / 30))
        con = dark * (1 - 0.7 * warm)
      }
      con = m[k * 4] > 60 ? con * 0.75 + 0.22 : con * 0.35 // mimo les (aleje, zahrady) hlavně listnáče
      out[k * 4] = Math.min(255, Math.round(c * 5)); out[k * 4 + 1] = Math.round(Math.min(1, con) * 255); out[k * 4 + 2] = m[k * 4 + 2]; out[k * 4 + 3] = 255
    }
  }
  return packSurf(out, n, raw)
}

/**
 * Blok porostu, jak ho chce grafika (výška a voda, i se zmenšeninami; druh stromů nečte)
 * i procesor (výška, druh << 8, voda << 15).
 */
function packSurf(data, n, raw) {
  const cells = new Uint16Array(n * n), top = new Uint8Array(n * n * 2), mips = [top]
  for (let i = 0, q = 0; q < data.length; i++, q += 4) { cells[i] = data[q] | data[q + 1] >> 1 << 8 | data[q + 2] >> 7 << 15; top[i * 2] = data[q]; top[i * 2 + 1] = data[q + 2] }
  for (let a = top, w = n, m = n >> 1; m; w = m, m >>= 1) {
    const d = new Uint8Array(m * m * 2)
    for (let y = 0, o = 0; y < m; y++) for (let x = 0; x < m; x++) for (let c = 0, q = (y * 2 * w + x * 2) * 2; c < 2; c++, q++, o++) d[o] = (a[q] + a[q + 2] + a[q + w * 2] + a[q + w * 2 + 2] + 2) >> 2
    mips.push(d); a = d
  }
  return [{ mips, cells, data: raw && data }, [cells, ...mips].map(a => a.buffer)]
}

/** Ortofoto přes blok n×n (kvůli druhu stromů); když není, null. */
async function photoBlock(x0, z0, n, W, H) {
  const src = S.src === 'dmr5g' ? IMAGERY.cuzk : null
  if (!src) return null
  const Z = 13, f = frame(Z), [pa, qa] = f.toPx(x0, z0), [pb, qb] = f.toPx(x0 + n * W, z0 + n * H), g = canvas(n, n), kx = n / (pb - pa), kz = n / (qb - qa), jobs = []
  let ok = 0
  for (let ty = Math.floor(qa / 256); ty * 256 < qb; ty++) {
    for (let tx = Math.floor(pa / 256); tx * 256 < pb; tx++) jobs.push(image(src.url(Z, tx, ty)).then(im => { g.drawImage(im, (tx * 256 - pa) * kx, (ty * 256 - qa) * kz, 256 * kx, 256 * kz); im.close(); ok++ }, () => {}))
  }
  await Promise.all(jobs)
  return ok ? g.getImageData(0, 0, n, n).data : null
}

// ── domy ─────────────────────────────────────────────────────────────
async function jobHouses({ tx, ty, z, sharp }) {
  const d = await slot(() => osmTile(tx, ty))
  if (!d || !d.buildings.length) return [{ cells: [] }, []]
  const f = frame(OSM_Z), [x0, z0] = f.toWorld(tx * 256, ty * 256), size = 256 * f.mx, sizeZ = 256 * f.mz
  // výšky domů z modelu povrchu, barvy střech z ortofota
  const n = sharp ? 512 : 320, st = size / n, stz = sizeZ / n
  const dsmP = S.src === 'dmr5g' ? raster('dmp', x0 + st / 2, z0 + stz / 2, st, stz, n, 0.5).catch(() => null) : null
  const src = S.src === 'dmr5g' ? IMAGERY.cuzk : S.src === 'alps' ? IMAGERY.ign : null
  let col = null
  const Z = z, k = 2 ** (Z - OSM_Z), pn = 256 * k
  if (src) {
    const g = canvas(pn, pn), jobs = []
    let ok = 0
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) jobs.push(image(src.url(Z, tx * k + i, ty * k + j)).then(im => { g.drawImage(im, i * 256, j * 256); im.close(); ok++ }, () => {}))
    await Promise.all(jobs)
    if (ok) col = g.getImageData(0, 0, pn, pn).data
  }
  const dsm = await dsmP
  return buildHouses(d, { x0, z0, size, sizeZ, ground: coreAt, dsm, n, col, pn, meta: S.meta })
}

/** Snímek obdélníku { x0, z0, sx, sz } do čtverce n×n, nebo null. Dekódované dlaždice se chvíli drží, sousední čtverce je sdílejí. */
const shots = new Map()
async function photoRect(src, Z, { x0, z0, sx, sz }, n) {
  const f = frame(Z), [pa, qa] = f.toPx(x0, z0), [pb, qb] = f.toPx(x0 + sx, z0 + sz), kx = n / (pb - pa), kz = n / (qb - qa), g = canvas(n, n), jobs = []
  let ok = 0
  for (let ty = Math.floor(qa / 256); ty * 256 < qb; ty++) for (let tx = Math.floor(pa / 256); tx * 256 < pb; tx++) {
    const url = src.url(Z, tx, ty); let p = shots.get(url)
    if (p) shots.delete(url); else p = image(url).catch(() => null)
    shots.set(url, p) // naposledy použité na konec
    jobs.push(p.then(im => { if (im) { g.drawImage(im, (tx * 256 - pa) * kx, (ty * 256 - qa) * kz, 256 * kx, 256 * kz); ok++ } }))
  }
  await Promise.all(jobs)
  while (shots.size > 40) { const [k, p] = shots.entries().next().value; shots.delete(k); p.then(im => im?.close()) }
  return ok ? g.getImageData(0, 0, n, n).data : null
}

/** @param o { rect, n, z zoom snímku, list, foot (viz house-build.js), pick: které domy z list } */
async function jobRoofs({ rect, n, z, list, foot, pick }) {
  const src = S.src === 'dmr5g' ? IMAGERY.cuzk : S.src === 'alps' ? IMAGERY.ign : null, px = src && await photoRect(src, z, rect, n)
  if (!px) return [{ tex: null }, []]
  const houses = Array.from(pick, i => ({ H: list[i + 11], p: Array.from({ length: list[i + 8] }, (_, k) => [foot[list[i + 7] + k * 2], foot[list[i + 7] + k * 2 + 1]]) }))
  const r = readRoofs(px, n, rect, houses)
  return [r, [r.tex.buffer]]
}

async function jobFacades({ px }) { const data = paintFacades(px); return [{ data, layers: LAYERS }, [data.buffer]] }

/**
 * Kde se dá vzlétnout navijákem: nejbližší rovný pruh bez domů, stromů a vody.
 * @returns {{x, z, heading}|null} začátek pruhu a směr, přednostně proti větru
 */
async function jobField({ x, z, wind, len = 620, reach = 2600 }) {
  const n = 512, W = 2 * (reach + len) / n, x0 = x - n * W / 2, z0 = z - n * W / 2, f = frame(OSM_Z)
  const [pa, qa] = f.toPx(x0, z0), [pb, qb] = f.toPx(x0 + n * W, z0 + n * W), k = 256 * f.mx / W, kz = 256 * f.mz / W, g = canvas(n, n), jobs = []
  g.fillStyle = '#000'; g.fillRect(0, 0, n, n); g.fillStyle = g.strokeStyle = '#fff'
  for (let ty = Math.floor(qa / 256); ty * 256 < qb; ty++) {
    for (let tx = Math.floor(pa / 256); tx * 256 < pb; tx++) jobs.push(slot(() => osmTile(tx, ty)).then(d => {
      if (!d) return
      const ox = (tx * 256 - pa) * f.mx / W, oz = (ty * 256 - qa) * f.mz / W
      for (const [list, w] of [[d.buildings, 60], [d.wood, 50], [d.water, 30]]) { g.lineWidth = w / W; for (const b of list) { path(g, b.polys, b.extent, ox, oz, k, kz); g.fill('evenodd'); g.stroke() } }
    }))
  }
  await Promise.all(jobs)
  const dsm = S.src === 'dmr5g' ? await raster('dmp', x0 + W / 2, z0 + W / 2, W, W, n, 0.5).catch(() => null) : null
  const m = g.getImageData(0, 0, n, n).data, bad = new Uint8Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = j * n + i; bad[q] = m[q * 4] > 40 || (dsm && dsm[q] - coreAt(x0 + (i + 0.5) * W, z0 + (j + 0.5) * W) > 2.5) ? 1 : 0 }
  let best = null, bs = Infinity
  for (let dz = -reach; dz <= reach; dz += 120) {
    for (let dx = -reach; dx <= reach; dx += 120) {
      const far = Math.hypot(dx, dz); if (far > reach || far > bs) continue
      const sx = x + dx, sz = z + dz
      if (sx < 1500 || sz < 1500 || sx > S.meta.widthM - 1500 || sz > S.meta.heightM - 1500) continue
      const h0 = coreAt(sx, sz)
      for (let a = 0; a < 16; a++) {
        const hd = a * Math.PI / 8, ux = Math.sin(hd), uz = -Math.cos(hd), score = far + (1 + ux * wind[0] + uz * wind[1]) * 350
        if (score >= bs) continue
        let ok = true, rough = 0
        for (let t = -30; t <= len && ok; t += 15) {
          for (const o of [-22, -8, 8, 22]) { const i = Math.floor((sx + ux * t - uz * o - x0) / W), j = Math.floor((sz + uz * t + ux * o - z0) / W); if (i < 0 || j < 0 || i >= n || j >= n || bad[j * n + i]) { ok = false; break } }
          if (ok && t < 200) { rough = Math.max(rough, Math.abs(coreAt(sx + ux * t, sz + uz * t) - h0) / (Math.abs(t) + 60)); if (rough > 0.05) ok = false }
        }
        if (ok) { bs = score; best = { x: sx, z: sz, heading: hd } }
      }
    }
  }
  return [best, []]
}

// ── obzor ────────────────────────────────────────────────────────────
async function jobFar({ cx, cz, size, n, photo, z }) {
  const b = await baked(async f => {
    const [h, im] = await Promise.all([inflate(f + '-far.bin'), image(f + '-far.jpg')])
    return { heights: unHeights(h, n, FAR_STEP), photo: im }
  })
  if (b) return [b, [b.heights.buffer, b.photo]]
  const f = frame(z), x0 = cx - size / 2, z0 = cz - size / 2
  const [pa, qa] = f.toPx(x0, z0), [pb, qb] = f.toPx(x0 + size, z0 + size)
  const tx0 = Math.floor(pa / 256), ty0 = Math.floor(qa / 256), tx1 = Math.floor(pb / 256), ty1 = Math.floor(qb / 256)
  const w = (tx1 - tx0 + 1) * 256, h = (ty1 - ty0 + 1) * 256, g = canvas(w, h), s = canvas(photo, photo), k = photo / (pb - pa), kz = photo / (qb - qa), jobs = []
  s.fillStyle = '#3c4a34'; s.fillRect(0, 0, photo, photo)
  let bad = 0
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      jobs.push(image(TERRARIUM_URL(z, tx, ty)).then(im => { g.drawImage(im, (tx - tx0) * 256, (ty - ty0) * 256); im.close() }, () => { bad++ }))
      jobs.push(image(IMAGERY.s2.url(z, tx, ty)).then(im => { s.drawImage(im, (tx * 256 - pa) * k, (ty * 256 - qa) * kz, 256 * k + 0.6, 256 * kz + 0.6); im.close() }, () => {}))
    }
  }
  await Promise.all(jobs)
  if (bad > 3) throw new Error('výšky obzoru se nenačetly')
  const px = g.getImageData(0, 0, w, h).data, hm = new Float32Array(w * h), out = new Float32Array(n * n)
  for (let i = 0; i < hm.length; i++) hm[i] = px[i * 4 + 3] ? Math.max(0, terrariumHeight(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])) : 300
  for (let j = 0; j < n; j++) {
    const v = Math.max(0, Math.min(h - 1.001, qa + (j + 0.5) / n * (qb - qa) - ty0 * 256 - 0.5)), y = v | 0, b = v - y
    for (let i = 0; i < n; i++) {
      const u = Math.max(0, Math.min(w - 1.001, pa + (i + 0.5) / n * (pb - pa) - tx0 * 256 - 0.5)), x = u | 0, a = u - x, q = y * w + x
      out[j * n + i] = (hm[q] * (1 - a) + hm[q + 1] * a) * (1 - b) + (hm[q + w] * (1 - a) + hm[q + w + 1] * a) * b
    }
  }
  const im = s.canvas.transferToImageBitmap()
  return [{ heights: out, photo: im }, [out.buffer, im]]
}

const JOBS = { core: jobCore, fine: jobFine, surf: jobSurf, houses: jobHouses, field: jobField, far: jobFar, roofs: jobRoofs, facades: jobFacades }
let coreDone = null
onmessage = async ({ data }) => {
  if (data.type === 'init') { S = data; return }
  try {
    // z výšek mapy se počítá výška lesa i domů → nejdřív ty (když selžou, počítá se z hrubých)
    if (data.type !== 'core' && data.type !== 'far' && data.type !== 'facades') await coreDone
    const job = JOBS[data.type](data)
    if (data.type === 'core') coreDone = job.catch(() => {})
    const [res, transfer] = await job
    postMessage({ id: data.id, res }, transfer)
  } catch (e) { postMessage({ id: data.id, error: String(e && e.message || e) }) }
}
