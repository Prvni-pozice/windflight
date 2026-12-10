// detail-tex.js — procedurální detailní textura povrchu.
// Letecký snímek má 12 m na pixel; zblízka je z něj rozmazaná skvrna.
// Simulátory to řeší stejně: přes fotku se násobí jemná struktura podle
// druhu povrchu. Tady jedna dlaždicová textura se třemi vzory v kanálech:
//   R  tráva / pole  (jemné zrno + nepravidelné fleky)
//   G  les           (koruny stromů shora: světlé vršky, tmavé mezery)
//   B  skála / suť   (hřebínky a praskliny)
// Všechny kanály mají střed kolem 0,5 → násobení nemění celkový jas fotky.
import * as THREE from 'three'

const N = 512

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Dlaždicový hodnotový šum: mřížka g×g náhodných čísel, hladká interpolace. */
function tileNoise(g, seed) {
  const r = rng(seed), grid = new Float32Array(g * g)
  for (let i = 0; i < g * g; i++) grid[i] = r()
  return (u, v) => { // u, v v 0..1
    const x = u * g, y = v * g
    const x0 = Math.floor(x), y0 = Math.floor(y)
    let tx = x - x0, ty = y - y0
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty)
    const a = grid[(y0 % g) * g + (x0 % g)], b = grid[(y0 % g) * g + ((x0 + 1) % g)]
    const c = grid[((y0 + 1) % g) * g + (x0 % g)], d = grid[((y0 + 1) % g) * g + ((x0 + 1) % g)]
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
  }
}

export function buildDetailTexture() {
  const data = new Uint8Array(N * N * 4)
  const n8 = tileNoise(8, 11), n32 = tileNoise(32, 12), n128 = tileNoise(128, 13), n256 = tileNoise(256, 14)
  const r32 = tileNoise(32, 21), r96 = tileNoise(96, 22)

  // koruny stromů: buňkový (Worley) vzor — bod v každé buňce mřížky C×C
  const C = 9, pr = rng(31)
  const px = new Float32Array(C * C), py = new Float32Array(C * C), ps = new Float32Array(C * C)
  for (let i = 0; i < C * C; i++) { px[i] = pr(); py[i] = pr(); ps[i] = 0.75 + pr() * 0.5 }

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N
      // R: tráva — fleky + zrno
      const grass = 0.5 + (n8(u, v) - 0.5) * 0.35 + (n32(u, v) - 0.5) * 0.3 +
        (n128(u, v) - 0.5) * 0.3 + (n256(u, v) - 0.5) * 0.35
      // G: les — vzdálenost k nejbližšímu „kmeni“
      const cx = Math.floor(u * C), cy = Math.floor(v * C)
      let best = 9, bs = 1
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const gx = (cx + dx + C) % C, gy = (cy + dy + C) % C, i = gy * C + gx
          const ddx = (cx + dx + px[i]) / C - u, ddy = (cy + dy + py[i]) / C - v
          const d = Math.hypot(ddx, ddy) * C / ps[i]
          if (d < best) { best = d; bs = ps[i] }
        }
      }
      // světlý vršek koruny, strmý pád do stínu mezi stromy
      const crown = Math.max(0, 1 - best * 1.25)
      const forest = 0.22 + Math.pow(crown, 0.7) * 0.62 * bs + (n128(u, v) - 0.5) * 0.18
      // B: skála — hřebínkový šum (ostré hrany) + zrno
      const ridge = 1 - Math.abs(r32(u, v) * 2 - 1)
      const rock = 0.5 + (ridge - 0.62) * 0.7 + (r96(u, v) - 0.5) * 0.35 + (n256(u, v) - 0.5) * 0.2
      const i = (y * N + x) * 4
      data[i] = Math.max(0, Math.min(255, grass * 255))
      data[i + 1] = Math.max(0, Math.min(255, forest * 255))
      data[i + 2] = Math.max(0, Math.min(255, rock * 255))
      data[i + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}
