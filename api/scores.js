// Vercel Serverless Function: /api/scores — žebříček po tratích.
// Úložiště: Vercel KV / Upstash Redis REST (env KV_REST_API_URL/TOKEN nebo
// UPSTASH_REDIS_REST_*). Bez nich vrací 501.
// Logika je v _lib.handleScores (stejná běží lokálně ve vite.config.js).

import { kvEnv, kvGet, kvSet, handleScores, readBody } from './_lib.js'

export default async function handler(req, res) {
  const { url, token } = kvEnv()
  if (!url || !token) {
    res.status(501).json({ error: 'Žebříček není nakonfigurován (chybí Vercel KV / Upstash).' })
    return
  }
  const out = await handleScores({ method: req.method, query: req.query, body: readBody(req) }, {
    // podpisový klíč: dedikovaný env, jinak KV token (taky server-only)
    secret: process.env.SIGNING_SECRET || token,
    load: () => kvGet(url, token),
    save: store => kvSet(url, token, store),
  })
  res.status(out.status).json(out.body)
}
