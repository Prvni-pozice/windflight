// Vercel Serverless Function: /api/ghost — duchové pro výzvy kamarádům.
// POST uloží záznam doletěného kola (jen s platným tokenem kola) a jeho
// výsledkovou kartu, GET ?id= vydá ducha, GET ?id=&card=1 kartu (JPEG).
// Klíče v KV samy vyprší (_lib.GHOST_TTL_S).

import { kvEnv, kvIo, handleGhost, readBody } from './_lib.js'

export default async function handler(req, res) {
  const { url, token } = kvEnv()
  if (!url || !token) {
    res.status(501).json({ error: 'Výzvy nejsou nakonfigurovány (chybí Vercel KV / Upstash).' })
    return
  }
  const out = await handleGhost({ method: req.method, query: req.query, body: readBody(req) }, kvIo(url, token))
  if (out.jpeg) {
    res.setHeader('Content-Type', 'image/jpeg')
    res.setHeader('Cache-Control', 'public, max-age=86400')
    res.status(200).send(out.jpeg)
    return
  }
  res.status(out.status).json(out.body)
}
