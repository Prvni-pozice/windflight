// osm-tiles.js — vektorové dlaždice OpenStreetMap (OpenFreeMap, bez klíče,
// zoom 14 ≈ 1,6 km): z každé se vytáhnou budovy, kostely, vodní plochy a lesy a zbytek
// se zahodí (dlaždice centra Prahy má 750 kB, budovy z ní jsou zlomek).
// Souřadnice zůstávají v jednotkách dlaždice (0–4096) — do metrů mapy si je
// převádí odběratel (gfx/worker.js).
import Pbf from 'pbf'
import { VectorTile } from '@mapbox/vector-tile'
import { OSM_TILEJSON } from './geo.js'

export const OSM_Z = 14
const CACHE_MAX = 48
const cache = new Map()
let template = null

/** Adresa dlaždic se mění s každým vydáním dat — říká ji TileJSON. */
function tileTemplate() {
  if (!template) {
    template = fetch(OSM_TILEJSON).then(r => r.json()).then(j => j.tiles[0])
      .catch(e => { template = null; throw e })
  }
  return template
}

/** Plocha kruhu se znaménkem (kladná = vnější obrys, záporná = díra). */
function ringArea(r) {
  let a = 0
  for (let i = 0, n = r.length; i < n; i += 2) {
    const j = (i + 2) % n
    a += r[i] * r[j + 1] - r[j] * r[i + 1]
  }
  return a / 2
}

/** Kruh dlaždice → plochá čísla bez zdvojeného koncového bodu. */
function flat(ring) {
  let n = ring.length
  if (n > 1 && ring[0].x === ring[n - 1].x && ring[0].y === ring[n - 1].y) n--
  const out = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) { out[i * 2] = ring[i].x; out[i * 2 + 1] = ring[i].y }
  return out
}

/**
 * Kruhy jednoho prvku → mnohoúhelníky { outer, holes, area }. Budovy stejné
 * výšky chodí slité do jednoho prvku se stovkami kruhů; díra vždy následuje
 * svůj vnější obrys a má opačný smysl oběhu.
 */
export function polygonsOf(rings) {
  const out = []
  let cur = null, sign = 0
  for (const ring of rings) {
    const f = flat(ring)
    if (f.length < 6) continue
    const a = ringArea(f)
    if (!a) continue
    if (!sign) sign = Math.sign(a)
    if (Math.sign(a) === sign) { cur = { outer: f, holes: [], area: Math.abs(a) }; out.push(cur) }
    else if (cur) cur.holes.push(f)
  }
  return out
}

function parse(buf) {
  const t = new VectorTile(new Pbf(buf))
  const buildings = [], water = []
  const b = t.layers.building
  if (b) {
    for (let i = 0; i < b.length; i++) {
      const f = b.feature(i), p = f.properties
      if (f.type !== 3 || p.hide_3d) continue // hide_3d = obrys, který nahrazují části budovy
      const polys = polygonsOf(f.loadGeometry())
      if (polys.length) buildings.push({ h: +p.render_height || 0, min: +p.render_min_height || 0, extent: b.extent, polys })
    }
  }
  const w = t.layers.water
  if (w) {
    for (let i = 0; i < w.length; i++) {
      const f = w.feature(i)
      if (f.type !== 3 || f.properties.class === 'swimming_pool') continue
      const polys = polygonsOf(f.loadGeometry())
      if (polys.length) water.push({ extent: w.extent, polys })
    }
  }
  const wood = [], c = t.layers.landcover
  if (c) {
    for (let i = 0; i < c.length; i++) {
      const f = c.feature(i)
      if (f.type !== 3 || f.properties.class !== 'wood') continue
      const polys = polygonsOf(f.loadGeometry())
      if (polys.length) wood.push({ extent: c.extent, polys })
    }
  }
  const churches = [], q = t.layers.poi // [x, y] v dílech dlaždice 0–1
  if (q) {
    for (let i = 0; i < q.length; i++) {
      const f = q.feature(i)
      if (f.properties.class === 'place_of_worship') { const p = f.loadGeometry()[0][0]; churches.push([p.x / q.extent, p.y / q.extent]) }
    }
  }
  return { buildings, water, wood, churches }
}

/** @returns Promise<{ buildings, water, wood, churches } | null> — null, když dlaždice není */
export function osmTile(x, y) {
  const key = x + '/' + y
  let p = cache.get(key)
  if (!p) {
    p = tileTemplate()
      .then(tpl => fetch(tpl.replace('{z}', OSM_Z).replace('{x}', x).replace('{y}', y)))
      .then(r => (r.ok ? r.arrayBuffer() : null))
      .then(buf => (buf ? parse(new Uint8Array(buf)) : null))
      .catch(() => { cache.delete(key); return null })
    cache.set(key, p)
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value)
  }
  return p
}
