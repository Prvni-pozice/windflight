// api/_lib.js — sdílená logika Vercel funkcí (soubory s _ nejsou routy).
// Úložiště: jeden JSON klíč ve Vercel KV / Upstash Redis REST.
// Store: { scores: [{name, ms, task, date, weekId, ts}] } — žebříček jen na
// jméno, zvlášť pro každou trať (task = „oblast:typ“). Duchové pro výzvy
// kamarádům leží ve vlastních klíčích s expirací.
// handleScores / handleGhost jsou jediná logika API — volá je Vercel funkce
// i lokální middleware ve vite.config.js, liší se jen úložištěm.

import crypto from 'node:crypto'

export const KEY = 'windflight-store'
export const TOKEN_MAX_AGE_MS = 2 * 3600 * 1000 // token platí 2 h
export const TIME_TOLERANCE_MS = 2500           // sklouz hodin / latence
export const MIN_TOTAL_MS = 30_000              // rychleji než 30 s celé kolo nedáš
export const MAX_TOTAL_MS = 7_200_000 // i pohodový let se počítá

// ── KV ────────────────────────────────────────────────────────────
export function kvEnv() {
  const e = process.env
  let url = e.KV_REST_API_URL || e.UPSTASH_REDIS_REST_URL
  let token = e.KV_REST_API_TOKEN || e.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) {
    // Vercel/Upstash integrace může názvy prefixovat (např. STORAGE_KV_REST_API_URL)
    for (const k of Object.keys(e)) {
      if (!url && (k.endsWith('KV_REST_API_URL') || k.endsWith('UPSTASH_REDIS_REST_URL'))) url = e[k]
      if (!token && (k.endsWith('KV_REST_API_TOKEN') || k.endsWith('UPSTASH_REDIS_REST_TOKEN'))) token = e[k]
    }
  }
  return { url, token }
}

export async function kvGet(url, token) {
  const r = await fetch(`${url}/get/${KEY}`, { headers: { Authorization: `Bearer ${token}` } })
  const data = await r.json()
  const empty = { scores: [] }
  if (!data.result) return empty
  try { return { ...empty, ...JSON.parse(data.result) } } catch { return empty }
}

export async function kvSet(url, token, store) {
  await fetch(`${url}/set/${KEY}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(store),
  })
}

// ── duchové (jeden klíč na výzvu, sám vyprší) ─────────────────────
export const GHOST_TTL_S = 60 * 86400

export async function kvGetGhost(url, token, id) {
  const r = await fetch(`${url}/get/${KEY}-ghost:${id}`, { headers: { Authorization: `Bearer ${token}` } })
  const data = await r.json()
  if (!data.result) return null
  try { return JSON.parse(data.result) } catch { return null }
}

export async function kvPutGhost(url, token, id, obj) {
  await fetch(`${url}/set/${KEY}-ghost:${id}?EX=${GHOST_TTL_S}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(obj),
  })
}

// ── podepsaný session token (anti-cheat) ──────────────────────────
// Klíč je server-only env. Token nese čas vydání; při ukládání ověříme,
// že od vydání uplynul aspoň naměřený čas → nelze poslat falešný
// „instantní" rekord přes curl.
export function signToken(secret) {
  const issued = Date.now()
  const nonce = crypto.randomBytes(8).toString('hex')
  const sig = crypto.createHmac('sha256', secret).update(`${issued}.${nonce}`).digest('hex')
  return `${issued}.${nonce}.${sig}`
}

export function verifyToken(secret, token, ms) {
  if (typeof token !== 'string') return 'missing'
  const parts = token.split('.')
  if (parts.length !== 3) return 'bad'
  const [issuedStr, nonce, sig] = parts
  const issued = parseInt(issuedStr, 10)
  if (!isFinite(issued)) return 'bad'
  const expected = crypto.createHmac('sha256', secret).update(`${issued}.${nonce}`).digest('hex')
  const a = Buffer.from(sig), b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return 'bad'
  const age = Date.now() - issued
  if (age < 0 || age > TOKEN_MAX_AGE_MS) return 'expired'
  if (age < ms - TIME_TOLERANCE_MS) return 'tooFast' // doběhl rychleji než token žije
  return 'ok'
}

// ── čas / týden (Europe/Prague, ISO týden Po–Ne) ──────────────────
export function todayPrague() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(new Date())
}

export function isoWeekId(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  const dayNum = (date.getUTCDay() + 6) % 7          // Po=0
  date.setUTCDate(date.getUTCDate() - dayNum + 3)    // čtvrtek tohoto týdne
  const jan4 = new Date(Date.UTC(date.getUTCFullYear(), 0, 4))
  const jan4Day = (jan4.getUTCDay() + 6) % 7
  jan4.setUTCDate(jan4.getUTCDate() - jan4Day + 3)   // první čtvrtek roku
  const week = 1 + Math.round((date - jan4) / (7 * 86400000))
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

export function prevWeekId(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  date.setUTCDate(date.getUTCDate() - 7)
  return isoWeekId(date.toISOString().slice(0, 10))
}

// ── validace vstupů ────────────────────────────────────────────────
export function sanitizeName(raw) {
  if (typeof raw !== 'string') return null
  const name = raw.replace(/[<>&"']/g, '').trim().slice(0, 24)
  return name.length >= 1 ? name : null
}

// ── tratě ─────────────────────────────────────────────────────────
// Žebříček mají jen pevné tratě předvoleb. Vlastní místa („nad mou obcí“)
// ho nemají — klíčů by bylo neomezeně a vytlačily by skutečné výsledky.
export const BOARD_REGIONS = ['chamonix', 'rana', 'snezka', 'lysa', 'praded', 'palava', 'kremesnik']
export const DEFAULT_TASK = 'chamonix:race' // výsledky z doby před zavedením tratí

/** Vrátí platný klíč tratě, nebo null. Bez zadání = původní velký úkol. */
export function normTask(raw) {
  if (raw == null || raw === '') return DEFAULT_TASK
  if (typeof raw !== 'string') return null
  const [region, type, extra] = raw.split(':')
  if (extra !== undefined || !BOARD_REGIONS.includes(region)) return null
  if (type !== 'race' && type !== 'sprint' && type !== 'daily') return null
  if (type === 'daily' && region !== 'chamonix') return null
  return raw
}

export function prevDay(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
}

// ── žebříčky ──────────────────────────────────────────────────────
// Řazení: čas vzestupně; při shodě je výš STARŠÍ výsledek (menší ts).
export const byTime = (a, b) => (a.ms - b.ms) || (a.ts - b.ts)

// Nejlepší výsledek na hráče (klíč: jméno), seřazeno.
export function bestPerPlayer(list, limit = 10) {
  const m = new Map()
  for (const s of list) {
    const key = `name:${s.name}`
    const b = m.get(key)
    if (!b || byTime(s, b) < 0) m.set(key, s)
  }
  return [...m.values()].sort(byTime).slice(0, limit)
    .map(({ name, ms, date }) => ({ name, ms, date }))
}

/**
 * Žebříček jedné tratě. Denní úkol je každý den jiná trať, takže se
 * porovnává jen v rámci dne (dnes / včera); ostatní tratě týden / všech dob.
 */
export function boardPayload(store, task = DEFAULT_TASK) {
  const today = todayPrague()
  const weekId = isoWeekId(today)
  const list = store.scores.filter(s => (s.task || DEFAULT_TASK) === task)
  const daily = task.endsWith(':daily')
  const cols = daily
    ? [
        { title: 'Dnes', list: bestPerPlayer(list.filter(s => s.date === today)) },
        { title: 'Včera', list: bestPerPlayer(list.filter(s => s.date === prevDay(today))) },
      ]
    : [
        { title: 'Tento týden', list: bestPerPlayer(list.filter(s => s.weekId === weekId)) },
        { title: 'Všech dob', list: bestPerPlayer(list) },
      ]
  const athRec = !daily && list.length ? [...list].sort(byTime)[0] : null
  return {
    task, date: today, weekId, cols,
    ath: athRec ? { name: athRec.name, ms: athRec.ms, date: athRec.date } : null,
  }
}

const tokenError = v => (v === 'tooFast' ? 'Čas neodpovídá délce hry.'
  : v === 'expired' ? 'Platnost kola vypršela, zahraj znovu.'
  : 'Kolo nelze ověřit, zahraj znovu.')

/**
 * /api/scores — GET ?session=1 → token · GET ?task= → žebříček · POST výsledek.
 * @param io { secret, load(): store, save(store) } — úložiště dodá volající
 * @returns { status, body }
 */
export async function handleScores({ method, query = {}, body }, io) {
  if (method === 'GET') {
    if (query.session) return { status: 200, body: { token: signToken(io.secret) } }
    const task = normTask(query.task)
    if (!task) return { status: 400, body: { error: 'Neznámá trať.' } }
    return { status: 200, body: boardPayload(await io.load(), task) }
  }
  if (method === 'POST') {
    const { name: rawName, ms, token: runToken, task: rawTask } = body || {}
    const name = sanitizeName(rawName)
    const total = Number(ms)
    const task = normTask(rawTask)
    if (!name || !task || !isFinite(total) || total < MIN_TOTAL_MS || total > MAX_TOTAL_MS) {
      return { status: 400, body: { error: 'Neplatné jméno, trať nebo čas.' } }
    }
    const v = verifyToken(io.secret, runToken, total)
    if (v !== 'ok') return { status: 403, body: { error: tokenError(v) } }
    const store = await io.load()
    const date = todayPrague()
    store.scores.push({ name, ms: Math.round(total), task, date, weekId: isoWeekId(date), ts: Date.now() })
    if (store.scores.length > 5000) store.scores = store.scores.slice(-5000)
    await io.save(store)
    return { status: 200, body: { board: boardPayload(store, task) } }
  }
  return { status: 405, body: { error: 'Method not allowed' } }
}

export const GHOST_MAX_B64 = 220_000 // ≈ 45 minut záznamu

/**
 * /api/ghost — POST uloží ducha doletěného kola a vrátí id výzvy,
 * GET ?id= ho vydá. Uložit jde jen s platným tokenem kola (stejná brzda
 * jako u žebříčku), takže úložiště nejde zaplavit naprázdno.
 * @param io { secret, getGhost(id), putGhost(id, obj) }
 */
export async function handleGhost({ method, query = {}, body }, io) {
  if (method === 'GET') {
    const id = String(query.id || '')
    if (!/^[a-f0-9]{12}$/.test(id)) return { status: 400, body: { error: 'Neplatný odkaz.' } }
    const g = await io.getGhost(id)
    return g ? { status: 200, body: g } : { status: 404, body: { error: 'Výzva už neexistuje.' } }
  }
  if (method === 'POST') {
    const b = body || {}
    const total = Number(b.ms)
    const name = sanitizeName(b.name) || 'Pilot'
    const type = ['sprint', 'race', 'daily'].includes(b.type) ? b.type : null
    const r = b.region || {}
    const region = BOARD_REGIONS.includes(r.id) ? { id: r.id }
      : (Number.isFinite(+r.lat) && Number.isFinite(+r.lon) && Math.abs(+r.lat) < 80 && Math.abs(+r.lon) <= 180
        ? { lat: +(+r.lat).toFixed(3), lon: +(+r.lon).toFixed(3), name: sanitizeName(String(r.name || '')) || 'Vlastní místo' }
        : null)
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : null
    const splits = Array.isArray(b.splits) ? b.splits.slice(0, 12).map(Number).filter(n => n > 0 && n < MAX_TOTAL_MS) : []
    const okData = typeof b.data === 'string' && b.data.length >= 16 && b.data.length <= GHOST_MAX_B64 &&
      /^[A-Za-z0-9+/=]+$/.test(b.data)
    if (!type || !region || !okData || !isFinite(total) || total < MIN_TOTAL_MS || total > MAX_TOTAL_MS ||
        (type === 'daily' && !date)) {
      return { status: 400, body: { error: 'Neplatná výzva.' } }
    }
    const v = verifyToken(io.secret, b.token, total)
    if (v !== 'ok') return { status: 403, body: { error: tokenError(v) } }
    const id = crypto.randomBytes(6).toString('hex')
    await io.putGhost(id, {
      type, region, date: type === 'daily' ? date : null, name, ms: Math.round(total),
      splits, data: b.data, ts: Date.now(),
    })
    return { status: 200, body: { id } }
  }
  return { status: 405, body: { error: 'Method not allowed' } }
}

/** Načte JSON body (Vercel req.body bývá už objekt, ale pojistíme se). */
export function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  try { return JSON.parse(req.body || '{}') } catch { return {} }
}
