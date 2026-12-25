// tasks.js — tratě (úkoly) pro danou oblast:
//   sprint  3 brány, pár minut — „ještě jednou“
//   race    velký úkol, 5 bran
//   daily   denní úkol: každý den jiná trať, stejná pro všechny (jen Mont Blanc)
// Ruční tratě se berou z regions.js; kde nejsou, skládá je generátor z
// pojmenovaných bodů oblasti, případně z vrchů nalezených v terénu.
// Čistá logika bez three.js — testuje se v Node (tests/tasks.test.mjs).

export function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashStr(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Dnešní datum v Praze (YYYY-MM-DD) — den denního úkolu se láme o půlnoci u nás. */
export function todayPrague(d = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(d)
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return dt.toISOString().slice(0, 10)
}

export const TASK_LABEL = { sprint: 'Sprint', race: 'Velký úkol', daily: 'Denní úkol', free: 'Volný let' }

// Denní úkol se každý den stěhuje na jinou mapu (stejnou pro všechny).
const DAILY_REGIONS = ['chamonix', 'rana', 'snezka', 'praha', 'kremesnik', 'lysa', 'brno', 'praded', 'palava', 'plzen', 'ostrava']

/** Nad kterou mapou se dnes letí denní úkol. */
export function dailyRegionId(date = todayPrague()) {
  const [y, m, d] = date.split('-').map(Number)
  const day = Math.round(Date.UTC(y, m - 1, d) / 86400000)
  return DAILY_REGIONS[((day % DAILY_REGIONS.length) + DAILY_REGIONS.length) % DAILY_REGIONS.length]
}

/** Klíč tratě pro rekordy, duchy a žebříček: „oblast:typ“. */
export const taskKey = (region, type) => `${region.id}:${type}`

/**
 * Výrazné vrchy v terénu (pro místa bez pojmenovaných bodů): lokální maxima
 * na hrubé mřížce, seřazená podle převýšení nad okolím, s rozestupem.
 */
export function findPeaks(terrain, cx, cz, { maxR = 11000 } = {}) {
  const step = 450, cand = []
  for (let z = 3000; z < terrain.sizeZ - 3000; z += step) {
    for (let x = 3000; x < terrain.sizeX - 3000; x += step) {
      const d = Math.hypot(x - cx, z - cz)
      if (d > maxR || d < 1500) continue // ne hned nad startem
      const h = terrain.heightAt(x, z)
      let isMax = true, ring = 0
      for (let k = 0; k < 8 && isMax; k++) {
        const a = k / 8 * Math.PI * 2
        if (terrain.heightAt(x + Math.cos(a) * step, z + Math.sin(a) * step) > h) isMax = false
        ring += terrain.heightAt(x + Math.cos(a) * 1500, z + Math.sin(a) * 1500)
      }
      if (isMax) cand.push({ x, z, h, d, prom: h - ring / 8 })
    }
  }
  cand.sort((a, b) => b.prom - a.prom)
  const out = []
  const pick = (list, count, minSep, minProm) => {
    let n = 0
    for (const c of list) {
      if (n >= count || c.prom < minProm) break
      if (out.some(o => Math.hypot(o.x - c.x, o.z - c.z) < minSep)) continue
      out.push({ x: c.x, z: c.z, name: `Vrch ${Math.round(c.h)} m` })
      n++
    }
  }
  // Nejdřív pár kopců hned v okolí (jinak by sprint neměl z čeho složit
  // krátký okruh — nejvýraznější vrchy bývají daleko), pak výrazné vzdálenější.
  pick(cand.filter(c => c.d < 4500), 6, 1200, 4)
  pick(cand, 12, 1700, 12)
  // rovina bez vrchů: doplnit body po světových stranách, ať je co obletět
  const DIRS = [['sever', 0, -1], ['východ', 1, 0], ['jih', 0, 1], ['západ', -1, 0],
    ['severovýchod', 0.7, -0.7], ['jihozápad', -0.7, 0.7], ['jihovýchod', 0.7, 0.7], ['severozápad', -0.7, -0.7]]
  for (let i = 0; out.length < 6 && i < DIRS.length; i++) {
    const [nm, dx, dz] = DIRS[i]
    const r = 3200 + (i % 3) * 1400
    out.push({ x: cx + dx * r, z: cz + dz * r, name: `Bod ${nm}` })
  }
  return out
}

/**
 * Vybere z bodů trať o `n` branách (poslední je cíl), jejíž délka je co
 * nejblíž cílové a žádný úsek není kratší než `minLeg`. Stejné semínko =
 * stejná trať (denní úkol musí vyjít všem hráčům stejně).
 */
export function pickRoute(points, start, finish, n, targetLen, rng, minLeg = 1400, variety = false) {
  const mid = n - 1
  let best = null, bestCost = Infinity
  const good = new Map() // všechny slušné tratě (pro denní úkol: vybírá se z nich, ne jen ta nejlepší)
  const idx = points.map((_, i) => i)
  for (let t = 0; t < 500; t++) {
    // Fisher–Yates jen na prvních `mid` pozicích
    for (let i = 0; i < mid; i++) {
      const j = i + Math.floor(rng() * (idx.length - i))
      const tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp
    }
    const seq = idx.slice(0, mid).map(i => points[i])
    const chain = [start, ...seq, finish]
    let len = 0, cost = 0
    for (const p of seq) cost -= p.bonus || 0 // pojmenovaná místa mají přednost před kótami
    for (let i = 1; i < chain.length; i++) {
      const leg = Math.hypot(chain[i].x - chain[i - 1].x, chain[i].z - chain[i - 1].z)
      len += leg
      if (leg < minLeg) cost += 2 + (minLeg - leg) / minLeg
      // otočka skoro o 180° = nuda (letíš tam a zase zpátky stejnou cestou);
      // ostrý úhel sám nevadí — krátký okruh se zpátky domů jinak stočit nedá
      if (i >= 2) {
        const ax = chain[i - 1].x - chain[i - 2].x, az = chain[i - 1].z - chain[i - 2].z
        const bx = chain[i].x - chain[i - 1].x, bz = chain[i].z - chain[i - 1].z
        const cos = (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1)
        if (cos < -0.95) cost += 0.3
      }
    }
    cost += Math.abs(len - targetLen) / targetLen
    if (cost < bestCost) { bestCost = cost; best = seq }
    if (cost < 0.4) good.set(seq.map(p => p.name).join('>'), seq)
  }
  // Denní úkol: optimum by vycházelo pořád stejné — losuje se mezi všemi
  // tratěmi rozumné délky, takže je každý den opravdu jiná.
  if (variety && good.size > 1) best = [...good.values()][Math.floor(rng() * good.size)]
  return best ? [...best, finish] : [finish]
}

const START_BACK = 1500

/** Pole termik oblasti: tratě k ukotvení stoupáků, uvítací stoupák 750 m
 *  před každým startem a cíle, kterým se termika vyhne. Sdílí hra i testy. */
export function liftSetup(tasks) {
  const routes = [], forced = [], avoid = []
  for (const t of Object.values(tasks)) {
    if (!t) continue
    routes.push([t.start, ...t.gates])
    avoid.push(t.gates[t.gates.length - 1])
    const f = { x: t.start.x + Math.sin(t.start.heading) * 750, z: t.start.z - Math.cos(t.start.heading) * 750 }
    if (!forced.some(q => Math.hypot(q.x - f.x, q.z - f.z) < 600) &&
        !avoid.some(a => Math.hypot(a.x - f.x, a.z - f.z) < 700)) forced.push(f)
  }
  return { routes, forced, avoid }
}

const routeLen = (start, gates) => {
  let len = 0, p = start
  for (const g of gates) { len += Math.hypot(g.x - p.x, g.z - p.z); p = g }
  return len
}

/**
 * Sestaví tratě oblasti nad načteným terénem.
 * @returns { sprint, race, daily|null } — každá { type, key, label, start:{x,z,alt,heading}, gates:[{x,z,alt,name}], lengthM }
 */
export function buildTasks(region, terrain, date = todayPrague(), { forceDaily = false } = {}) {
  // denní úkol jen na mapě, která je dnes na řadě (nebo když ho chce výzva)
  const daily = forceDaily || dailyRegionId(date) === region.id
  const P = ([lat, lon, alt, name]) => ({ ...terrain.fromLatLon(lat, lon), alt, name })
  const out = {}

  if (region.source === 'baked') {
    const s = region.start
    const start = { ...terrain.fromLatLon(s.lat, s.lon), alt: s.alt }
    const from = gates => ({ ...start, heading: headingTo(start, gates[0]) }) // čelem k první bráně
    for (const type of ['race', 'sprint']) { const gates = region[type].map(P); out[type] = { type, start: from(gates), gates } }
    out.daily = null
    if (daily) {
      const rng = mulberry32(hashStr(`${region.id}:${date}`))
      const gates = pickRoute(region.pool.map(P), start, P(region.finish), 4, 11000, rng, 1800, true)
      out.daily = { type: 'daily', start: from(gates), gates, date }
    }
  } else {
    // domov = první pojmenovaný bod; start nad ním, cíl zase tam
    const [hLat, hLon, hName] = region.pois[0]
    const home = terrain.fromLatLon(hLat, hLon)
    const ground = x => terrain.heightAt(x.x, x.z)
    const named = region.pois.slice(1).map(([lat, lon, name]) => ({ ...terrain.fromLatLon(lat, lon), name, bonus: 0.08 }))
      .filter(p => p.x > 1500 && p.z > 1500 && p.x < terrain.sizeX - 1500 && p.z < terrain.sizeZ - 1500)
    // Pojmenovaná místa bývají daleko od sebe (sprint by vyšel na čtvrt
    // hodiny), proto se k nim přidají výrazné vrchy z okolí domova.
    const pts = named.concat(findPeaks(terrain, home.x, home.z)
      .filter(pk => !named.some(n => Math.hypot(n.x - pk.x, n.z - pk.z) < 1200)))
    for (const p of pts) p.alt = ground(p) + 380
    const finish = { x: home.x, z: home.z, alt: ground(home) + 220, name: `cíl — ${hName}` }
    const startAlt = ground(home) + 950
    const kinds = [['sprint', 3, 6500, 1000], ['race', 5, 18000, 1400]]
    if (daily) kinds.push(['daily', 4, 10500, 1400])
    for (const [type, n, len, minLeg] of kinds) {
      const isDaily = type === 'daily'
      const rng = mulberry32(hashStr(`${region.id}:${isDaily ? date : type}`))
      const gates = pickRoute(pts, home, finish, n, len, rng, minLeg, isDaily)
      // start kus PŘED domovem proti směru první brány, ať je čas se srovnat
      // (a uvítací stoupák 750 m před nosem neležel přesně nad cílem)
      const hd = headingTo(home, gates[0])
      // Sprint se má dát proletět hlavně na rychlost: startuje se nad nejvyšší
      // bránou (v horách je domov v údolí a brány na hřebenech). Velký úkol
      // začíná níž — tam se výška musí vytočit.
      // U delších tratí musí jít doklouzat aspoň na PRVNÍ bránu (v horách
      // bývá výš než start nad údolím); dál už se výška točí v termice.
      const firstLeg = Math.hypot(gates[0].x - home.x, gates[0].z - home.z) + START_BACK
      const alt = type === 'sprint'
        ? Math.max(startAlt, Math.max(...gates.map(g => g.alt)) + 250)
        : Math.max(startAlt, gates[0].alt + 120 + firstLeg / 28)
      const start = { x: home.x - Math.sin(hd) * START_BACK, z: home.z + Math.cos(hd) * START_BACK, alt, heading: hd }
      out[type] = { type, start, gates }
      if (isDaily) out[type].date = date
    }
    if (!daily) out.daily = null
  }
  for (const t of Object.values(out)) {
    if (!t) continue
    t.key = t.type === 'daily' ? `daily:${t.date}` : taskKey(region, t.type)
    // denní úkol má jeden žebříček přes všechny mapy (mapa se střídá po dnech)
    t.boardKey = t.type === 'daily' ? 'daily' : taskKey(region, t.type)
    t.label = TASK_LABEL[t.type]
    t.lengthM = routeLen(t.start, t.gates)
  }
  return out
}

/** Kurz (0 = sever, po směru hodin) z bodu a do bodu b ve světových osách. */
export function headingTo(a, b) {
  return Math.atan2(b.x - a.x, -(b.z - a.z))
}
