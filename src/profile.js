// profile.js — postup pilota (vše v localStorage, bez účtu):
//   rekordy a duchové po tratích, odznaky podle skutečných plachtařských
//   výkonů (stříbrné / zlaté C, diamant), odemčené kluzáky, série denních
//   úkolů a body za odvahu z volného letu.
// Čistá logika — testuje se v Node (tests/profile.test.mjs).
import { addDays } from './tasks.js'

const KEY = 'windflight-profile'
const BEST_PREFIX = 'wf-best:'
const LEGACY_BEST = 'windflight-best-ms' // rekord velkého úkolu před zavedením tratí

export const BADGES = [
  { id: 'solo', icon: '🎓', name: 'První sólo', desc: 'Dokonči jakoukoli trať' },
  { id: 'silver_h', icon: '🥈', name: 'Stříbrné C · výška', desc: 'Získej 1 000 m převýšení v jednom letu' },
  { id: 'silver_d', icon: '🥈', name: 'Stříbrné C · přelet', desc: 'Uleť 30 km v jednom letu' },
  { id: 'silver_t', icon: '🥈', name: 'Stříbrné C · vytrvalost', desc: 'Vydrž 15 minut ve vzduchu' },
  { id: 'gold_h', icon: '🥇', name: 'Zlaté C · výška', desc: 'Získej 2 000 m převýšení v jednom letu' },
  { id: 'gold_d', icon: '🥇', name: 'Zlaté C · přelet', desc: 'Uleť 60 km v jednom letu' },
  { id: 'diamond', icon: '💎', name: 'Diamantový cíl', desc: 'Doleť Velký úkol bez pokračování od brány' },
  { id: 'streak3', icon: '🔥', name: 'Série 3 dny', desc: 'Zaleť denní úkol tři dny po sobě' },
  { id: 'streak7', icon: '🔥', name: 'Série 7 dní', desc: 'Zaleť denní úkol sedm dní po sobě' },
  { id: 'home', icon: '🇨🇿', name: 'Nad domovem', desc: 'Dokonči trať nad Českem' },
  { id: 'brave', icon: '🦅', name: 'Odvážlivec', desc: 'Nasbírej 3 000 bodů za odvahu ve volném letu' },
  { id: 'field', icon: '🌾', name: 'Polňák', desc: 'Přistaň bezpečně do pole' },
  { id: 'stamps10', icon: '📒', name: 'Sběratel', desc: 'Nasbírej 10 razítek do Leteckého deníku' },
  { id: 'stamps50', icon: '📚', name: 'Vášnivý sběratel', desc: 'Nasbírej 50 razítek do Leteckého deníku' },
  { id: 'set_koruna', icon: '👑', name: 'Koruna hor Česka', desc: 'Přeleť nejvyšší vrcholy čtrnácti pohoří' },
  { id: 'set_hrady', icon: '🏰', name: 'Hradní pán', desc: 'Přeleť dvanáct slavných hradů' },
  { id: 'set_zamky', icon: '🏛', name: 'Zámecký pán', desc: 'Přeleť osm slavných zámků' },
  { id: 'set_raj', icon: '🪨', name: 'Český ráj', desc: 'Přeleť hrady a vyhlídky Českého ráje' },
]

// který odznak (odznaky) odemyká který kluzák
export const GLIDER_UNLOCK = {
  standard: { need: [], hint: '' },
  blanik: { need: ['solo'], hint: 'odemkne První sólo' },
  orlik: { need: ['stamps10'], hint: 'odemkne 10 razítek v deníku' },
  vso10: { need: ['streak3'], hint: 'odemkne série 3 dny' },
  racer: { need: ['silver_h', 'silver_d', 'silver_t'], hint: 'odemkne kompletní Stříbrné C' },
  // motorová letadla jsou volná hned (planes.js); per = kolikrát rychleji než větroň obletí tutéž trať
  // (průměry na českých tratích: větroň 28 m/s, Edge 100, F-15 247) → tolikátý díl razítka dostanou
  edge: { need: [], hint: '', motor: true, per: 4 },
  f15: { need: [], hint: '', motor: true, per: 9 },
}

const RANKS = [[12, 'Diamantový plachtař'], [8, 'Zlatý plachtař'], [4, 'Stříbrný plachtař'], [1, 'Sólista'], [0, 'Žák']]

let cache = null

export function profile() {
  if (!cache) {
    cache = {
      flights: 0, finishes: 0, badges: {}, streak: { last: '', n: 0, best: 0 }, glider: 'standard', freeBest: 0,
      stamps: {}, // id místa → datum prvního přeletu (Letecký deník)
      parts: {}, // id místa → kolikátý díl razítka je z motorového letadla
    }
    try { Object.assign(cache, JSON.parse(localStorage.getItem(KEY) || '{}')) } catch { /* rozbitý storage */ }
  }
  return cache
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(cache)) } catch { /* private mode */ }
}

export function rankName() {
  const n = Object.keys(profile().badges).length
  return RANKS.find(([min]) => n >= min)[1]
}

export function gliderUnlocked(id) {
  const u = GLIDER_UNLOCK[id]
  return !!u && u.need.every(b => profile().badges[b])
}

export function selectedGlider() {
  const id = profile().glider
  return gliderUnlocked(id) ? id : 'standard'
}

export function selectGlider(id) {
  if (!gliderUnlocked(id)) return false
  profile().glider = id
  save()
  return true
}

/** Platná série k dnešku (0, pokud včera ani dnes nic). */
export function streakNow(today) {
  const s = profile().streak
  return (s.last === today || s.last === addDays(today, -1)) ? s.n : 0
}

export function dailyDoneToday(today) { return profile().streak.last === today }

/**
 * Zapíše dokončený let (i náraz) a vrátí NOVĚ získané odznaky.
 * @param f { type, online, finished, scoring, ms, stats:{gain, distM}, prox, today, motor }
 */
export function recordFlight(f) {
  const p = profile()
  // odznaky jsou za plachtění: s motorem by je člověk měl za pár minut
  if (f.motor) { p.motor = (p.motor || 0) + 1; save(); return [] }
  const had = new Set(Object.keys(p.badges))
  const give = id => { if (!p.badges[id]) p.badges[id] = f.today }
  p.flights++
  const st = f.stats || {}
  if ((st.gain || 0) >= 1000) give('silver_h')
  if ((st.gain || 0) >= 2000) give('gold_h')
  if ((st.distM || 0) >= 30000) give('silver_d')
  if ((st.distM || 0) >= 60000) give('gold_d')
  if ((f.ms || 0) >= 15 * 60000) give('silver_t')
  if (f.landed) give('field')
  if (f.type === 'free') {
    if ((f.prox || 0) > p.freeBest) p.freeBest = Math.round(f.prox)
    if ((f.prox || 0) >= 3000) give('brave')
  }
  if (f.finished) {
    p.finishes++
    give('solo')
    if (f.online) give('home')
    if (f.type === 'race' && f.scoring) give('diamond')
    if (f.type === 'daily' && f.scoring && p.streak.last !== f.today) {
      p.streak.n = p.streak.last === addDays(f.today, -1) ? p.streak.n + 1 : 1
      p.streak.last = f.today
      p.streak.best = Math.max(p.streak.best, p.streak.n)
      if (p.streak.n >= 3) give('streak3')
      if (p.streak.n >= 7) give('streak7')
    }
  }
  save()
  return BADGES.filter(b => p.badges[b.id] && !had.has(b.id))
}

// ── Letecký deník ────────────────────────────────────────────────────
export const hasStamp = id => !!profile().stamps[id]
/** Díl razítka z motorového letadla (4 = čtvrtina), 0 = žádný. */
export const stampPart = id => profile().parts[id] || 0
/** Razítka i s díly z motorových letadel, na desetiny dolů (ať 9,96 nevypadá jako deset). */
export const stampCount = () => {
  const p = profile(), n = Object.values(p.parts).reduce((a, per) => a + 1 / per, Object.keys(p.stamps).length)
  return Math.floor(n * 10 + 1e-6) / 10
}

/**
 * Zapíše razítko za přelet místa. Vrátí NOVĚ získané odznaky (sběratelské
 * a za dokončené sady), nebo null, když už razítko bylo.
 * @param sets { klíč: { ids: [...] } } — sady z places.js
 * @param per kolikátý díl razítka se počítá (motorová letadla); větroň ho pak doplní na celé.
 *            Do sad se počítají jen celá razítka.
 */
export function addStamp(id, today, sets = {}, per = 1) {
  const p = profile()
  if (p.stamps[id] || per >= p.parts[id]) return null
  if (per > 1) p.parts[id] = per
  else { p.stamps[id] = today; delete p.parts[id] }
  const had = new Set(Object.keys(p.badges))
  const give = b => { if (!p.badges[b]) p.badges[b] = today }
  const n = stampCount()
  if (n >= 10) give('stamps10')
  if (n >= 50) give('stamps50')
  for (const [key, s] of Object.entries(sets)) {
    if (s.ids.includes(id) && s.ids.every(i => p.stamps[i])) give('set_' + key)
  }
  save()
  return BADGES.filter(b => p.badges[b.id] && !had.has(b.id))
}

// ── rekordy a duchové po tratích ─────────────────────────────────────
/** Rekord tratě je zvlášť pro větroně (jako dřív) a zvlášť pro každé motorové letadlo. */
export const bestKey = key => (GLIDER_UNLOCK[selectedGlider()].motor ? selectedGlider() + ':' + key : key)

/** @returns { ms, splits:[ms…], ghost: base64|undefined } | null */
export function getBest(key) {
  try {
    const raw = localStorage.getItem(BEST_PREFIX + key)
    if (raw) return JSON.parse(raw)
    if (key === 'chamonix:race') {
      const old = parseInt(localStorage.getItem(LEGACY_BEST), 10)
      if (old > 0) return { ms: old, splits: [] }
    }
  } catch { /* nic */ }
  return null
}

export function setBest(key, best) {
  try {
    localStorage.setItem(BEST_PREFIX + key, JSON.stringify(best))
  } catch {
    // plné úložiště: rekord bez ducha je lepší než žádný
    try { localStorage.setItem(BEST_PREFIX + key, JSON.stringify({ ms: best.ms, splits: best.splits })) } catch { /* nic */ }
  }
}

/** Duchové starých denních úkolů už nejsou k ničemu — uklidit. */
export function pruneDaily(today) {
  try {
    const drop = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(BEST_PREFIX) && k.includes(':daily:') && !k.endsWith(today)) drop.push(k)
    }
    drop.forEach(k => localStorage.removeItem(k))
  } catch { /* nic */ }
}

/** Jen pro testy: zahodit paměť mezi scénáři. */
export function _resetCache() { cache = null }
