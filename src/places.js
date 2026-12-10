// places.js — české obce a zajímavá místa (public/data/cz.json, zapečeno
// skriptem scripts/bake_places.py z GeoNames a OpenStreetMap).
//   obce   → hledání domova, „Letíš nad: Louny“, žebříčky obcí
//   místa  → popisky v krajině a razítka do Leteckého deníku
// Soubor má ~840 kB (310 kB po kompresi) — načítá se až na požádání.

let data = null, loading = null

export const MARK_ICON = { H: '🏰', Z: '🏛', R: '🗼', V: '⛰', L: '🛩' }
export const MARK_KIND = { H: 'Hrady', Z: 'Zámky', R: 'Rozhledny', V: 'Vrcholy', L: 'Letiště' }

/** @returns { places:[{id,name,lat,lon,pop}], marks:[{id,type,name,lat,lon,ele}], sets, byId } */
export function loadPlaces() {
  if (data) return Promise.resolve(data)
  if (!loading) {
    loading = fetch('/data/cz.json').then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return r.json()
    }).then(raw => {
      data = {
        places: raw.places.map(([id, name, lat, lon, pop]) => ({ id, name, lat, lon, pop })),
        marks: raw.marks.map(([id, type, name, lat, lon, ele]) => ({ id, type, name, lat, lon, ele })),
        sets: raw.sets, source: raw.source,
      }
      data.byId = new Map(data.marks.map(m => [m.id, m]))
      return data
    }).catch(e => { loading = null; throw e })
  }
  return loading
}

export const placesLoaded = () => data

/** Vzdálenost v km (na území Česka stačí rovinný odhad). */
export function distKm(aLat, aLon, bLat, bLon) {
  const dx = (aLon - bLon) * 111.32 * Math.cos(aLat * Math.PI / 180)
  return Math.hypot(dx, (aLat - bLat) * 110.57)
}

/** Bez háčků a čárek, malými — „telc“ najde Telč. */
export const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Hledání obce podle začátku jména (pak i uvnitř jména); větší obce dřív.
 * Stejnojmenné vsi rozliší `near` — nejbližší větší město.
 */
export function searchPlaces(d, query, limit = 7) {
  const q = fold(query.trim())
  if (q.length < 2) return []
  const starts = [], inside = []
  for (const p of d.places) { // seřazené podle počtu obyvatel
    const f = p._f || (p._f = fold(p.name))
    if (f.startsWith(q)) starts.push(p)
    else if (starts.length < limit && f.includes(q)) inside.push(p)
    if (starts.length >= limit) break
  }
  return starts.concat(inside).slice(0, limit).map(p => ({ ...p, near: nearTown(d, p) }))
}

/** Nejbližší město nad 5 000 obyvatel (do 40 km) — „Nová Ves u Kolína“. */
function nearTown(d, p) {
  if (p.pop >= 5000) return ''
  let best = null, bd = 40
  for (const t of d.places) {
    if (t.pop < 5000) break
    const k = distKm(p.lat, p.lon, t.lat, t.lon)
    if (k < bd) { bd = k; best = t }
  }
  return best ? best.name : ''
}

/** Nejbližší obec k bodu (pro „moje poloha“ a staré odkazy se souřadnicemi). */
export function nearestPlace(d, lat, lon) {
  let best = null, bd = Infinity
  for (const p of d.places) {
    const k = distKm(lat, lon, p.lat, p.lon)
    if (k < bd) { bd = k; best = p }
  }
  return best
}

export const placeById = (d, id) => d.places.find(p => p.id === id) || null

/**
 * Obce a místa uvnitř mapy, přepočtené do světových metrů terénu.
 * @returns { towns:[{name,x,z,pop}], marks:[{id,type,name,x,z,ele}] }
 */
export function localPlaces(d, terrain) {
  const m = terrain.meta
  const inside = o => o.lat > m.lat0 && o.lat < m.lat1 && o.lon > m.lon0 && o.lon < m.lon1
  const towns = d.places.filter(inside).map(p => ({ ...terrain.fromLatLon(p.lat, p.lon), name: p.name, pop: p.pop }))
  const marks = d.marks.filter(inside).map(k => ({ ...k, ...terrain.fromLatLon(k.lat, k.lon) }))
  return { towns, marks }
}

/** Jméno obce, nad kterou právě jsem (nejbližší do 2,2 km; větší má přednost). */
export function townUnder(towns, x, z) {
  let best = null, bs = Infinity
  for (const t of towns) {
    const d = Math.hypot(t.x - x, t.z - z)
    if (d > 2200) continue
    // velké město „dosáhne“ dál než vesnice (Praha není bod)
    const s = d - Math.min(1500, Math.sqrt(t.pop) * 6)
    if (s < bs) { bs = s; best = t }
  }
  return best
}
