// pack_map.mjs — zápis zapečené krajiny do public/terrain (formát viz src/gfx/codec.js).
import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { pack8, pack16 } from '../src/gfx/codec.js'

export const dir = new URL('../public/terrain/', import.meta.url)
export const save = (name, d) => { const z = deflateRawSync(d, { level: 9 }); writeFileSync(new URL(name, dir), z); return z.length }

/** Výšky n×n v krocích po 1/k metru. */
export const saveHeights = (name, a, n, k = 10) => save(name, pack16(Uint16Array.from(a, v => Math.max(0, Math.round(v * k))), n))

/**
 * Lesy a voda po blocích 8×8, hra si bere jen ty kolem letadla. V bloku leží za sebou
 * porost v metrech a voda (512×512), pak druh stromů (256×256, po 32).
 * @param at(vrstva, index) hodnota 0–255: 0 porost (výška × 5), 1 druh, 2 voda; mapa M×M
 * @param blocks čísla bloků, které zapéct
 */
export function saveSurf(file, at, blocks, M = 4096) {
  const n = M / 8, h = n / 2; let size = 0
  mkdirSync(new URL(`${file}-surf/`, dir), { recursive: true })
  for (const b of blocks) {
    const can = new Uint8Array(n * n), water = new Uint8Array(n * n), kind = new Uint8Array(h * h), q = (x, y) => ((b >> 3) * n + y) * M + (b & 7) * n + x
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) { can[i] = Math.round(at(0, q(x, y)) / 5); water[i] = at(2, q(x, y)) }
    for (let y = 0, i = 0, k = 0; y < h; y++) for (let x = 0; x < h; x++, i++) { // druh jen tam, kde něco roste → menší soubor
      let s = 0, c = 0
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (at(0, q(2 * x + u, 2 * y + v))) { s += at(1, q(2 * x + u, 2 * y + v)); c++ }
      if (c) k = Math.min(7, Math.round(s / c / 32))
      kind[i] = k
    }
    size += save(`${file}-surf/${b}.bin`, Buffer.concat([pack8(can, n), pack8(water, n), kind]))
  }
  return size
}
/** Bloky české mapy bez okrajového pruhu: tam se skoro nelétá a dotáhne se živě. */
export const INNER = Array.from({ length: 64 }, (_, i) => i).filter(i => (i & 7) % 7 && (i >> 3) % 7)
