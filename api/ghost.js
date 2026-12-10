// Vercel Serverless Function: /api/ghost — duchové pro výzvy kamarádům.
// POST uloží záznam doletěného kola (jen s platným tokenem kola), GET ?id=
// ho vydá. Klíče v KV samy vyprší (_lib.GHOST_TTL_S).

import { kvEnv, kvGetGhost, kvPutGhost, handleGhost, readBody } from './_lib.js'

export default async function handler(req, res) {
  const { url, token } = kvEnv()
  if (!url || !token) {
    res.status(501).json({ error: 'Výzvy nejsou nakonfigurovány (chybí Vercel KV / Upstash).' })
    return
  }
  const out = await handleGhost({ method: req.method, query: req.query, body: readBody(req) }, {
    secret: process.env.SIGNING_SECRET || token,
    getGhost: id => kvGetGhost(url, token, id),
    putGhost: (id, obj) => kvPutGhost(url, token, id, obj),
  })
  res.status(out.status).json(out.body)
}
