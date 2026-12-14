// Vercel Serverless Function: /api/stat — anonymní počítadla návštěv a letů.
// POST { ev } přičte jedničku k dnešnímu dni, GET vrátí posledních N dní
// (JSON, s ?html=1 tabulka; na ni míří adresa /statistiky přes vercel.json).
// Bez úložiště vrací 501 — hra na odpověď nečeká.

import { kvEnv, kvIo, handleStat, readBody } from './_lib.js'

export default async function handler(req, res) {
  const { url, token } = kvEnv()
  if (!url || !token) {
    res.status(501).json({ error: 'Statistiky nejsou nakonfigurovány (chybí Vercel KV / Upstash).' })
    return
  }
  const out = await handleStat({ method: req.method, query: req.query, body: readBody(req) }, kvIo(url, token))
  if (out.html) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.status(out.status).send(out.html)
    return
  }
  res.status(out.status).json(out.body)
}
