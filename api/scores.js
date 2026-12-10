// Vercel Serverless Function: /api/scores — žebříčky po tratích a tabulka obcí.
// Úložiště: Vercel KV / Upstash Redis REST (env KV_REST_API_URL/TOKEN nebo
// UPSTASH_REDIS_REST_*). Bez nich vrací 501.
// Logika je v _lib.handleScores (stejná běží lokálně ve vite.config.js).

import { kvEnv, kvIo, handleScores, readBody } from './_lib.js'

export default async function handler(req, res) {
  const { url, token } = kvEnv()
  if (!url || !token) {
    res.status(501).json({ error: 'Žebříček není nakonfigurován (chybí Vercel KV / Upstash).' })
    return
  }
  const out = await handleScores({ method: req.method, query: req.query, body: readBody(req) }, kvIo(url, token))
  res.status(out.status).json(out.body)
}
