import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

// Sdílená logika s Vercel funkcemi — jeden zdroj pravdy pro token, týdny,
// žebříčky i duchy. Lokálně se liší jen úložiště (soubory místo KV).
import { handleScores, handleGhost, handleShare, handleStat } from './api/_lib.js'

// Lokální podpisový klíč platí v rámci běhu serveru (restart = nová sada
// tokenů; pro testovací VPS dostačuje).
const SIGN_SECRET = crypto.randomBytes(32).toString('hex')

// ── Lokální store (data/, gitignored): jeden soubor na klíč ──────────
const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data')
// klíče jsou jen z písmen, číslic, dvojtečky a pomlčky (viz normTask / id výzvy)
const fileOf = key => path.join(DATA_DIR, (key || 'legacy').replace(/[^a-z0-9_-]/gi, '_') + '.json')

const io = {
  secret: SIGN_SECRET,
  get(key) {
    try { return JSON.parse(fs.readFileSync(fileOf(key), 'utf8')) } catch { return null }
  },
  set(key, obj) { // expirace se lokálně neřeší
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.writeFileSync(fileOf(key), JSON.stringify(obj))
  },
  incr(key, field) {
    const o = this.get(key) || {}
    o[field] = (o[field] || 0) + 1
    this.set(key, o)
  },
  hashes(keys) { return keys.map(k => this.get(k) || {}) },
}

const rateMap = new Map() // ip → [timestamps]
function rateLimited(ip) {
  const now = Date.now()
  const arr = (rateMap.get(ip) || []).filter(t => now - t < 60_000)
  arr.push(now)
  rateMap.set(ip, arr)
  return arr.length > 12
}

function collectBody(req, cb) {
  let body = ''
  req.on('data', c => { body += c; if (body.length > 600_000) req.destroy() }) // duch ~220 kB + karta ~260 kB
  req.on('end', () => {
    try { cb(JSON.parse(body)) } catch { cb(null) }
  })
}

function apiMiddleware(req, res, next) {
  const u = new URL(req.url, 'http://x')
  const query = Object.fromEntries(u.searchParams)
  // /v/<id výzvy> a /o/<id obce> — stránka s náhledem odkazu (na Vercelu přes vercel.json)
  const share = /^\/(v|o)\/([a-z0-9]+)$/i.exec(u.pathname)
  if (share || u.pathname === '/api/share') {
    const q = share ? { ...query, [share[1]]: share[2] } : query
    return handleShare({ query: q }, io, `http://${req.headers.host}`).then(out => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.statusCode = out.status
      res.end(out.html)
    })
  }
  const stat = u.pathname === '/api/stat' || u.pathname === '/statistiky'
  if (u.pathname === '/statistiky') query.html = '1'
  const handle = u.pathname === '/api/scores' ? handleScores
    : u.pathname === '/api/ghost' ? handleGhost : stat ? handleStat : null
  if (!handle) return next()
  const reply = out => {
    res.statusCode = out.status
    if (out.html) { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(out.html) }
    if (out.jpeg) { res.setHeader('Content-Type', 'image/jpeg'); return res.end(out.jpeg) }
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(out.body))
  }
  if (req.method !== 'POST') return handle({ method: req.method, query }, io).then(reply)
  // počítadla chodí po hrstech (návštěva = čtyři události) — limit je pro zápisy výsledků
  if (!stat && rateLimited(req.socket.remoteAddress || '?')) {
    return reply({ status: 429, body: { error: 'Příliš mnoho pokusů, zkus to za chvíli.' } })
  }
  collectBody(req, body => {
    if (!body) return reply({ status: 400, body: { error: 'Neplatný požadavek.' } })
    handle({ method: 'POST', query, body }, io).then(reply)
  })
}

const apiPlugin = {
  name: 'windflight-api-local',
  configureServer(server) { server.middlewares.use(apiMiddleware) },
  configurePreviewServer(server) { server.middlewares.use(apiMiddleware) },
}

export default defineConfig({
  server: { host: true, port: 5189 },
  preview: { host: true, port: 5189 },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
  worker: { format: 'es' },
  plugins: [apiPlugin],
})
