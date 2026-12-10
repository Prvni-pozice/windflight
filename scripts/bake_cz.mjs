// Zapeče výšky českých předvoleb do public/terrain/cz-<id>.{bin,json}.
// Hra je pak nemusí tahat z AWS (rychlejší start a předvolba se načte,
// i když dlaždicový server zrovna nejede). Letecké snímky se dál berou
// online z ČÚZK — a když nejdou, terén se obarví podle výšky.
//
// Zdroj: Terrarium dlaždice (Mapzen / AWS Open Data), zoom 11 ≈ 49 m/px.
// Stejné převzorkování jako v prohlížeči (src/geo.js) → totožná mřížka.
// Použití: node scripts/bake_cz.mjs            (všechny předvolby)
//          node scripts/bake_cz.mjs rana palava (jen vybrané)
import { writeFileSync, mkdirSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { bboxAround, tileRange, terrariumHeight, resampleHeights, GRID, TERRARIUM_URL } from '../src/geo.js'

// regions.js sahá na nastavení v prohlížeči — tady stačí prázdný stub
globalThis.localStorage = { getItem: () => null, setItem() {} }
const { REGIONS } = await import('../src/regions.js')

const Z = 11

/** Minimální dekodér PNG (8 bitů, RGB/RGBA, bez prokládání) → { w, h, ch, data }. */
function decodePng(buf) {
  let off = 8, w = 0, h = 0, ch = 0
  const idat = []
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('latin1', off + 4, off + 8)
    const body = buf.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      w = body.readUInt32BE(0); h = body.readUInt32BE(4)
      const depth = body[8], color = body[9], interlace = body[12]
      if (depth !== 8 || (color !== 2 && color !== 6) || interlace) throw new Error(`nepodporované PNG (${depth}/${color}/${interlace})`)
      ch = color === 2 ? 3 : 4
    } else if (type === 'IDAT') idat.push(body)
    off += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = w * ch
  const out = new Uint8Array(h * stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1, dst = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[dst + x - ch] : 0
      const b = y ? out[dst + x - stride] : 0
      const c = (x >= ch && y) ? out[dst + x - stride - ch] : 0
      let p = 0
      if (f === 1) p = a
      else if (f === 2) p = b
      else if (f === 3) p = (a + b) >> 1
      else if (f === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c)
        p = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c)
      }
      out[dst + x] = (raw[src + x] + p) & 255
    }
  }
  return { w, h, ch, data: out }
}

async function bake(region) {
  const bbox = bboxAround(region.center.lat, region.center.lon)
  const r = tileRange(bbox, Z)
  const w = (r.x1 - r.x0 + 1) * 256, h = (r.y1 - r.y0 + 1) * 256
  const data = new Float32Array(w * h)
  for (let ty = r.y0; ty <= r.y1; ty++) {
    for (let tx = r.x0; tx <= r.x1; tx++) {
      const res = await fetch(TERRARIUM_URL(Z, tx, ty))
      if (!res.ok) throw new Error(`dlaždice ${Z}/${tx}/${ty}: HTTP ${res.status}`)
      const png = decodePng(Buffer.from(await res.arrayBuffer()))
      for (let y = 0; y < 256; y++) {
        for (let x = 0; x < 256; x++) {
          const i = (y * 256 + x) * png.ch
          data[((ty - r.y0) * 256 + y) * w + (tx - r.x0) * 256 + x] =
            terrariumHeight(png.data[i], png.data[i + 1], png.data[i + 2])
        }
      }
    }
  }
  const { heights, hmin, hmax } = resampleHeights({ x0: r.x0 * 256, y0: r.y0 * 256, w, h, data }, bbox, Z)
  mkdirSync('public/terrain', { recursive: true })
  writeFileSync(`public/terrain/cz-${region.id}.bin`, Buffer.from(heights.buffer))
  writeFileSync(`public/terrain/cz-${region.id}.json`, JSON.stringify({
    name: region.name, ...bbox, gw: GRID.gw, gh: GRID.gh, hmin, hmax,
    source: 'Terrarium (Mapzen / AWS Open Data), zoom 11, řádky od severu',
  }, null, 2))
  console.log(`OK ${region.id}: ${(r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)} dlaždic, výšky ${hmin}–${hmax} m`)
}

const only = process.argv.slice(2)
for (const region of REGIONS) {
  if (region.source !== 'online' || (only.length && !only.includes(region.id))) continue
  await bake(region)
}
