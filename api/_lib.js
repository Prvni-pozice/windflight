// api/_lib.js — sdílená logika Vercel funkcí (soubory s _ nejsou routy).
// Úložiště: JSON hodnoty ve Vercel KV / Upstash Redis REST, každá věc ve
// vlastním klíči (jeden velký klíč by narazil na limit 1 MB na požadavek):
//   board:<trať>   { scores: [{name, ms, date, weekId, ts}] } — žebříček tratě
//   obce           { <id>: { n: jméno, f: letů, k: {name, ms} } } — tabulka obcí
//   ghost:<id>     duch doletěného kola pro výzvu kamarádovi (vyprší)
//   card:<id>      výsledková karta (JPEG) jako náhled odkazu (vyprší)
//   stat:<datum>   anonymní počítadla dne { událost: počet } (hash, vyprší)
// handleScores / handleGhost / handleShare / handleStat jsou jediná logika API
// — volá je Vercel funkce i lokální middleware ve vite.config.js, liší se jen `io`:
//   io = { secret, get(key) → objekt|null, set(key, objekt, vypršíZaSekund?),
//          incr(key, pole), hashes([key…]) → [{pole: počet}] }

import crypto from 'node:crypto'

export const KEY = 'windflight-store' // předpona klíčů; samotný klíč je starý společný žebříček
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

/** Úložiště nad Upstash REST. Klíč '' = starý společný žebříček (jen čtení při převodu). */
export function kvIo(url, token) {
  const auth = { Authorization: `Bearer ${token}` }
  const k = key => encodeURIComponent(key ? `${KEY}:${key}` : KEY)
  return {
    // podpisový klíč: dedikovaný env, jinak KV token (taky server-only)
    secret: process.env.SIGNING_SECRET || token,
    async get(key) {
      const data = await (await fetch(`${url}/get/${k(key)}`, { headers: auth })).json()
      if (!data.result) return null
      try { return JSON.parse(data.result) } catch { return null }
    },
    async set(key, obj, ex) {
      await fetch(`${url}/set/${k(key)}${ex ? `?EX=${ex}` : ''}`, {
        method: 'POST', headers: auth, body: JSON.stringify(obj),
      })
    },
    // počítadla (statistiky): atomické přičtení v hashi, klíč sám vyprší
    async incr(key, field) {
      const name = `${KEY}:${key}`
      await fetch(`${url}/pipeline`, {
        method: 'POST', headers: auth,
        body: JSON.stringify([['HINCRBY', name, field, 1], ['EXPIRE', name, STAT_TTL_S]]),
      })
    },
    async hashes(keys) {
      const res = await (await fetch(`${url}/pipeline`, {
        method: 'POST', headers: auth, body: JSON.stringify(keys.map(key => ['HGETALL', `${KEY}:${key}`])),
      })).json()
      return keys.map((_, i) => {
        const flat = (res[i] && res[i].result) || [], out = {}
        for (let j = 0; j + 1 < flat.length; j += 2) out[flat[j]] = +flat[j + 1] || 0
        return out
      })
    },
  }
}

export const GHOST_TTL_S = 60 * 86400
export const STAT_TTL_S = 400 * 86400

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
export const BOARD_REGIONS = ['chamonix', 'rana', 'snezka', 'lysa', 'praded', 'palava', 'kremesnik',
  'praha', 'brno', 'ostrava', 'plzen']
export const DEFAULT_TASK = 'chamonix:race' // výsledky z doby před zavedením tratí
const BOARD_MAX = 500

/**
 * Vrátí platný klíč tratě, nebo null. Bez zadání = původní velký úkol.
 *   daily                 denní úkol (mapa se střídá po dnech, žebříček je jeden)
 *   <předvolba>:<typ>     sprint / race nad pevnou mapou
 *   o<id obce>:<typ>      sprint / race nad obcí (id z GeoNames)
 */
export function normTask(raw) {
  if (raw == null || raw === '') return DEFAULT_TASK
  if (typeof raw !== 'string') return null
  if (raw === 'daily' || raw === 'chamonix:daily') return 'daily'
  const [region, type, extra] = raw.split(':')
  if (extra !== undefined || (type !== 'race' && type !== 'sprint')) return null
  if (BOARD_REGIONS.includes(region) || /^o\d{1,9}$/.test(region)) return raw
  return null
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

/** Výsledky jedné tratě. Velký úkol nad Mont Blankem převezme starý společný žebříček. */
async function loadBoard(io, task) {
  const b = await io.get(`board:${task}`)
  if (b && Array.isArray(b.scores)) return b.scores
  if (task === DEFAULT_TASK) {
    const old = await io.get('')
    if (old && Array.isArray(old.scores)) return old.scores.filter(s => !s.task || s.task === DEFAULT_TASK)
  }
  return []
}

/**
 * Žebříček jedné tratě. Denní úkol je každý den jiná trať, takže se
 * porovnává jen v rámci dne (dnes / včera); ostatní tratě týden / všech dob.
 * `ath` je u obce její „král“.
 */
export function boardPayload(list, task = DEFAULT_TASK) {
  const today = todayPrague()
  const weekId = isoWeekId(today)
  const daily = task === 'daily'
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
 * /api/scores — GET ?session=1 → token · GET ?task= → žebříček ·
 * GET ?obce=1 → tabulka obcí · POST výsledek.
 * @returns { status, body }
 */
export async function handleScores({ method, query = {}, body }, io) {
  if (method === 'GET') {
    if (query.session) return { status: 200, body: { token: signToken(io.secret) } }
    if (query.obce) {
      const all = Object.entries((await io.get('obce')) || {})
        .map(([id, o]) => ({ id: +id, name: o.n, flights: o.f, king: o.k || null }))
        .sort((a, b) => b.flights - a.flights).slice(0, 30)
      return { status: 200, body: { obce: all } }
    }
    const task = normTask(query.task)
    if (!task) return { status: 400, body: { error: 'Neznámá trať.' } }
    return { status: 200, body: boardPayload(await loadBoard(io, task), task) }
  }
  if (method === 'POST') {
    const { name: rawName, ms, token: runToken, task: rawTask, place } = body || {}
    const name = sanitizeName(rawName)
    const total = Number(ms)
    const task = normTask(rawTask)
    if (!name || !task || !isFinite(total) || total < MIN_TOTAL_MS || total > MAX_TOTAL_MS) {
      return { status: 400, body: { error: 'Neplatné jméno, trať nebo čas.' } }
    }
    const v = verifyToken(io.secret, runToken, total)
    if (v !== 'ok') return { status: 403, body: { error: tokenError(v) } }
    const date = todayPrague()
    let scores = await loadBoard(io, task)
    scores.push({ name, ms: Math.round(total), date, weekId: isoWeekId(date), ts: Date.now() })
    if (scores.length > BOARD_MAX) scores = scores.slice(-BOARD_MAX)
    await io.set(`board:${task}`, { scores })
    // tabulka obcí: kolik se nad kterou nalétalo a kdo je její král (nejlepší sprint)
    const obec = /^o(\d+):/.exec(task)
    if (obec) {
      const all = (await io.get('obce')) || {}
      const o = all[obec[1]] || { n: 'Obec', f: 0 }
      o.f++
      o.n = sanitizeName(String(place || '')) || o.n
      if (task.endsWith(':sprint')) {
        const best = [...scores].sort(byTime)[0]
        o.k = { name: best.name, ms: best.ms }
      }
      all[obec[1]] = o
      await io.set('obce', all)
    }
    return { status: 200, body: { board: boardPayload(scores, task) } }
  }
  return { status: 405, body: { error: 'Method not allowed' } }
}

export const GHOST_MAX_B64 = 220_000 // ≈ 45 minut záznamu
export const CARD_MAX_B64 = 260_000  // karta 1200×630 JPEG

/** Oblast z klienta → jen to, co známe: předvolba, nebo obec s id a polohou. */
function cleanRegion(r) {
  if (!r || typeof r !== 'object') return null
  if (BOARD_REGIONS.includes(r.id)) return { id: r.id }
  const o = Math.round(+r.o), lat = +r.lat, lon = +r.lon
  if (o > 0 && o < 1e9 && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) < 80 && Math.abs(lon) <= 180) {
    return { o, lat: +lat.toFixed(4), lon: +lon.toFixed(4), name: sanitizeName(String(r.name || '')) || 'Obec' }
  }
  return null
}

/**
 * /api/ghost — POST uloží ducha doletěného kola (+ výsledkovou kartu) a
 * vrátí id výzvy, GET ?id= ho vydá, GET ?id=&card=1 vydá kartu (JPEG).
 * Uložit jde jen s platným tokenem kola (stejná brzda jako u žebříčku),
 * takže úložiště nejde zaplavit naprázdno.
 * @returns { status, body } nebo { status, jpeg: Buffer }
 */
export async function handleGhost({ method, query = {}, body }, io) {
  if (method === 'GET') {
    const id = String(query.id || '')
    if (!/^[a-f0-9]{12}$/.test(id)) return { status: 400, body: { error: 'Neplatný odkaz.' } }
    if (query.card) {
      const c = await io.get(`card:${id}`)
      return c && c.jpg ? { status: 200, jpeg: Buffer.from(c.jpg, 'base64') }
        : { status: 404, body: { error: 'Karta už neexistuje.' } }
    }
    const g = await io.get(`ghost:${id}`)
    return g ? { status: 200, body: g } : { status: 404, body: { error: 'Výzva už neexistuje.' } }
  }
  if (method === 'POST') {
    const b = body || {}
    const total = Number(b.ms)
    const name = sanitizeName(b.name) || 'Pilot'
    const type = ['sprint', 'race', 'daily'].includes(b.type) ? b.type : null
    const region = cleanRegion(b.region)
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
    await io.set(`ghost:${id}`, {
      type, region, date: type === 'daily' ? date : null, name, ms: Math.round(total),
      where: sanitizeName(String(b.where || '')) || '', splits, data: b.data, ts: Date.now(),
    }, GHOST_TTL_S)
    // karta je nepovinná — špatná nebo moc velká se prostě neuloží
    const m = typeof b.card === 'string' && /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(b.card)
    if (m && m[1].length <= CARD_MAX_B64) await io.set(`card:${id}`, { jpg: m[1] }, GHOST_TTL_S)
    return { status: 200, body: { id } }
  }
  return { status: 405, body: { error: 'Method not allowed' } }
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const fmtTime = ms => { const s = ms / 1000, m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}` }
const TYPE_LABEL = { sprint: 'Sprint', race: 'Velký úkol', daily: 'Denní úkol' }

/**
 * /api/share — stránka pro náhled odkazu (Facebook, WhatsApp…): nese titulek
 * a obrázek a hned přesměruje do hry. Hra je jedna statická stránka, takže
 * bez tohohle by každý odkaz vypadal stejně.
 *   ?v=<id výzvy>            „Pepa: Sprint nad obcí Telč za 3:12 — dáš to rychleji?“ + karta
 *   ?o=<id obce>&n=<jméno>   „Proleť se nad obcí Telč“
 * @param origin např. https://windflight.vercel.app
 * @returns { status, html }
 */
export async function handleShare({ query = {} }, io, origin) {
  let title = 'Windflight — větroněm nad svou obcí', target = '/', image = `${origin}/og.jpg`
  let desc = 'Plachtění nad skutečnou českou krajinou: letecké snímky, opravdové počasí, žebříček tvé obce.'
  const v = String(query.v || '')
  if (/^[a-f0-9]{12}$/.test(v)) {
    target = `/?vyzva=${v}`
    // úložiště smí chybět nebo selhat — odkaz pak má jen obecný náhled
    const read = async key => { try { return io ? await io.get(key) : null } catch { return null } }
    const g = await read(`ghost:${v}`)
    if (g) {
      title = `${g.name}: ${TYPE_LABEL[g.type] || 'Let'}${g.where ? ' ' + g.where : ''} za ${fmtTime(g.ms)}`
      desc = 'Dáš to rychleji? Otevři odkaz a leť proti jeho duchovi.'
      if (await read(`card:${v}`)) image = `${origin}/api/ghost?id=${v}&card=1`
    }
  } else if (/^\d{1,9}$/.test(String(query.o || ''))) {
    const n = sanitizeName(String(query.n || ''))
    target = `/?obec=${query.o}`
    if (n) title = `Proleť se nad obcí ${n} — Windflight`
  }
  const html = `<!doctype html><html lang="cs"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Windflight">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0; url=${esc(target)}">
</head><body><p><a href="${esc(target)}">Otevřít Windflight</a></p>
<script>location.replace(${JSON.stringify(target)})</script></body></html>`
  return { status: 200, html }
}

/** Načte JSON body (Vercel req.body bývá už objekt, ale pojistíme se). */
// ── statistiky: anonymní počítadla po dnech ───────────────────────
// Jen pevný seznam událostí (nic od hráče se neukládá jako text). Čísla
// říkají, kolik lidí přišlo, vzlétlo, doletělo a sdílelo — a jak hra běží.
export const STAT_EVENTS = [
  'visit', 'new', 'visit_touch', 'visit_desktop', 'map_obec', 'map_cz', 'map_alps',
  'first_start', 'start_sprint', 'start_daily', 'start_race', 'start_free',
  'gate1', 'first_finish', 'finish', 'crash', 'land', 'share', 'invite', 'retry',
  'quality_down', 'fps_lt20', 'fps_20_30', 'fps_30_45', 'fps_45plus',
]
const STAT_COLS = [
  ['visit', 'návštěvy'], ['new', 'noví'], ['visit_touch', 'mobil'], ['map_obec', 'nad obcí'],
  ['first_start', 'první vzlet'], ['starts', 'vzlety'], ['gate1', '1. brána'], ['finish', 'cíl'],
  ['crash', 'náraz'], ['land', 'do pole'], ['share', 'sdílení'], ['invite', 'pozvánky'],
  ['quality_down', 'kvalita ↓'], ['fps_lt20', '<20 fps'], ['fps_20_30', '20–30'], ['fps_30_45', '30–45'], ['fps_45plus', '45+'],
]

export async function handleStat({ method, query = {}, body }, io) {
  if (method === 'POST') {
    const ev = body && typeof body.ev === 'string' ? body.ev : ''
    if (!STAT_EVENTS.includes(ev)) return { status: 400, body: { error: 'Neznámá událost.' } }
    await io.incr(`stat:${todayPrague()}`, ev)
    return { status: 200, body: { ok: true } }
  }
  const n = Math.max(1, Math.min(90, parseInt(query.days, 10) || 14))
  const dates = []
  let d = todayPrague()
  for (let i = 0; i < n; i++) { dates.push(d); d = prevDay(d) }
  const rows = (await io.hashes(dates.map(x => `stat:${x}`))).map((c, i) => {
    const starts = (c.start_sprint || 0) + (c.start_daily || 0) + (c.start_race || 0) + (c.start_free || 0)
    return { date: dates[i], ...c, starts }
  })
  if (!query.html) return { status: 200, body: { days: rows } }
  const cell = v => `<td>${v ? Number(v) : '·'}</td>`
  const html = `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Windflight — statistiky</title>
<style>body{font:14px system-ui,sans-serif;margin:20px;color:#1c2733}table{border-collapse:collapse}
td,th{padding:5px 9px;border-bottom:1px solid #d9e0e6;text-align:right;white-space:nowrap}
th{font-size:12px;color:#5a6875}td:first-child,th:first-child{text-align:left}.w{overflow-x:auto}</style></head><body>
<h1 style="font-size:18px">Windflight — posledních ${n} dní</h1>
<p>Anonymní počítadla událostí (bez cookies a bez údajů o lidech). Dny podle pražského času.</p>
<div class="w"><table><tr><th>den</th>${STAT_COLS.map(c => `<th>${c[1]}</th>`).join('')}</tr>
${rows.map(r => `<tr><td>${esc(r.date)}</td>${STAT_COLS.map(c => cell(r[c[0]])).join('')}</tr>`).join('\n')}
</table></div></body></html>`
  return { status: 200, html }
}

export function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  try { return JSON.parse(req.body || '{}') } catch { return {} }
}
