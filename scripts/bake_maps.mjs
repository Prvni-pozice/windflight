// bake_maps.mjs — zapeče krajinu předvoleb do public/terrain: přesné výšky, obzor, lesy a vodu.
// Hra ji pak nestahuje z ČÚZK, AWS a EOX a nepočítá na telefonu. Počítá ji tentýž
// kód jako živě (src/gfx/worker.js) v prohlížeči bez okna, takže výsledek je stejný.
//   1. musí běžet `npm run dev`   2. PLAYWRIGHT_FROM=<složka s playwright-core>/x.js node scripts/bake_maps.mjs [mapa …]
// Zdroje: DMR 5G, DMP a ortofoto © ČÚZK, OpenStreetMap, Terrarium (AWS), Sentinel-2 cloudless © EOX.
// Výšky a lesy Mont Blancu peče bake_alps.mjs, tady dostane jen obzor.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { FAR_STEP } from '../src/gfx/codec.js'
import { dir, saveHeights, saveSurf, INNER } from './pack_map.mjs'

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright-core')
const browser = await chromium.launch({ args: ['--no-sandbox'] })
const HOME = process.env.HOME_URL || 'http://127.0.0.1:5189'

async function bake(id, page) {
  const file = id === 'chamonix' ? id : 'cz-' + id
  const { bad } = await page.evaluate(async ({ id, file, blocks }) => {
    const [{ Crew }, { Terrain }, L] = await Promise.all(['/src/gfx/crew.js', '/src/terrain.js', '/src/gfx/land.js'].map(f => import(f)))
    const meta = await (await fetch(`/terrain/${file}.json`)).json(), alps = id === 'chamonix'
    const crew = new Crew({ meta, src: alps ? 'alps' : 'dmr5g', NS: 4096, file: null }), out = window.out = {}, bad = []
    const far = L.askFar(crew, meta, 10)
    if (!alps) {
      const base = L.coarse(new Terrain(meta, new Uint16Array(await (await fetch(`/terrain/${file}.bin`)).arrayBuffer())))
      out.core = (await crew.ask('core', { base, n: 2048 })).heights
      const surf = out.surf = new Uint8Array(4096 * 4096 * 4), todo = blocks
      await Promise.all([0, 1, 2].map(async () => {
        while (todo.length) {
          const i = todo.shift(), bx = i & 7, by = i >> 3
          let r = null
          for (let k = 0; k < 3 && !r; k++) r = await crew.ask('surf', { bx, by, n: 512, strict: true, raw: true }).catch(e => { bad.push(`blok ${i}: ${e.message}`); return null })
          r ||= await crew.ask('surf', { bx, by, n: 512, raw: true })
          for (let y = 0; y < 512; y++) surf.set(r.data.subarray(y * 2048, y * 2048 + 2048), ((by * 512 + y) * 4096 + bx * 512) * 4)
        }
      }))
    }
    const f = await far, c = new OffscreenCanvas(2048, 2048); c.getContext('2d').drawImage(f.photo, 0, 0)
    out.far = f.heights; out.photo = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer())
    window.part = (name, from, len) => { const a = out[name], b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength).subarray(from, from + len); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return s }
    return { bad }
  }, { id, file, blocks: INNER })
  const take = async name => { // po kusech, celé pole by se do jedné zprávy nevešlo
    const parts = [], n = await page.evaluate(k => out[k].byteLength, name), T = 1 << 24
    for (let i = 0; i < n; i += T) parts.push(Buffer.from(await page.evaluate(([k, i, T]) => part(k, i, T), [name, i, T]), 'latin1'))
    const b = Buffer.concat(parts); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length)
  }
  const size = {}
  if (id !== 'chamonix') {
    size.výšky = saveHeights(`${file}-height.bin`, new Float32Array(await take('core')), 2048)
    const s = new Uint8Array(await take('surf')); size.lesy = saveSurf(file, (c, q) => s[q * 4 + c], INNER)
  }
  size.obzor = saveHeights(`${file}-far.bin`, new Float32Array(await take('far')), 1024, FAR_STEP)
  const photo = Buffer.from(await take('photo')); writeFileSync(new URL(`${file}-far.jpg`, dir), photo); size.snímek = photo.length
  console.log(file, Object.entries(size).map(([k, v]) => `${k} ${(v / 1e6).toFixed(2)} MB`).join(', '), bad.length ? '\n  ' + bad.join('\n  ') : '')
}

globalThis.localStorage = { getItem: () => null, setItem() {} }
const { REGIONS } = await import('../src/regions.js'), only = process.argv.slice(2)
for (const r of REGIONS) {
  if (only.length && !only.includes(r.id)) continue
  const page = await browser.newPage(); await page.goto(HOME + '/manifest.webmanifest')
  await bake(r.id, page); await page.close()
}
await browser.close()
