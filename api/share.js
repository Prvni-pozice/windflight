// Vercel Serverless Function: /api/share — stránka s náhledem odkazu.
// Adresy /v/<id výzvy> a /o/<id obce> sem přepisuje vercel.json; stránka nese
// titulek a obrázek pro Facebook / WhatsApp a hned přesměruje do hry.
// Funguje i bez úložiště (pak má odkaz jen obecný náhled).

import { kvEnv, kvIo, handleShare } from './_lib.js'

export default async function handler(req, res) {
  const { url, token } = kvEnv()
  const host = req.headers['x-forwarded-host'] || req.headers.host
  const out = await handleShare({ query: req.query }, url && token ? kvIo(url, token) : null, `https://${host}`)
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=300')
  res.status(out.status).send(out.html)
}
