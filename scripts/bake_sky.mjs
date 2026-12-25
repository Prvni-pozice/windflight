// bake_sky.mjs — tabulky rozptylu světla a tvar mraků z balíčků Takram (MIT)
// do public/lib/*.bin: bezeztrátově, ale na 60 % původní velikosti.
// Spuštění: node scripts/bake_sky.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { HalfFloatType } from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { pack8, pack16 } from '../src/gfx/codec.js'

const pkg = f => readFileSync(new URL('../node_modules/@takram/' + f, import.meta.url))
const save = (name, d) => { const z = deflateRawSync(d, { level: 9 }); writeFileSync(new URL('../public/lib/' + name, import.meta.url), z); console.log(name, (z.length / 1e6).toFixed(2) + ' MB') }

// čtyři kanály v poloviční přesnosti, každý kanál zvlášť pod sebou
for (const [from, to, w, h] of [['transmittance', 'transmittance', 256, 64], ['irradiance', 'irradiance', 64, 16], ['scattering', 'scattering', 256, 4096], ['single_mie_scattering', 'mie', 256, 4096], ['higher_order_scattering', 'higher', 256, 4096]]) {
  const b = pkg(`three-atmosphere/assets/${from}.exr`), exr = new EXRLoader(); exr.setDataType(HalfFloatType)
  const { data } = exr.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), n = w * h, q = new Uint16Array(n * 4)
  for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) q[c * n + i] = data[i * 4 + c]
  save(to + '.bin', pack16(q, w, h * 4))
}
save('shape.bin', pack8(pkg('three-clouds/assets/shape.bin'), 128, 128 * 128))
