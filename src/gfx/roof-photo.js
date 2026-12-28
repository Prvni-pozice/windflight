// roof-photo.js — co se dá o domech vyčíst z leteckého snímku: skutečná střecha
// (výřez pro texturu) a barva fasády. Snímek není přesně kolmý, vyšší domy se na
// něm odklánějí od středu záběru: střecha je o kus vedle půdorysu a na opačné
// straně je vidět proužek zdi. Sklon záběru se najde tak, že půdorysy posunuté
// podle výšky domů mají sednout na hrany střech. Běží ve workeru i v Node.
import { lin, inside, roofTone } from './house-build.js'

const LIN = Float32Array.from({ length: 256 }, (_, i) => lin(i / 255))
const srgb = v => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
const OUT = Uint8Array.from({ length: 1025 }, (_, i) => srgb((i / 1024) ** 2))
const med = (a, q = 0.5) => { a.sort((x, y) => x - y); return a[Math.floor((a.length - 1) * q)] }

/**
 * @param px RGBA n×n přes obdélník { x0, z0, sx, sz } (světové metry)
 * @param houses [{ p: [[x, z]…] po směru hodin shora, H výška zdi }]
 * @returns { tex: RGBA n×n (střechy posazené na půdorysy, okolí doplněné), walls: [[r, g, b] lineárně | null], lean: [x, z], seen: kolik zdí se opravdu vidělo }
 */
export function readRoofs(px, n, { x0, z0, sx, sz }, houses) {
  const kx = n / sx, kz = n / sz
  const at = (x, z) => { const i = Math.floor((x - x0) * kx), j = Math.floor((z - z0) * kz); return i < 0 || j < 0 || i >= n || j >= n ? -1 : (j * n + i) * 4 }
  const edges = houses.map(h => h.p.map((a, i) => { const b = h.p[(i + 1) % h.p.length], ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez); return { a, ex, ez, L, nx: ez / L, nz: -ex / L } }).filter(e => e.L > 3))
  const lean = findLean()

  // ── střechy na půdorysy ──
  const own = new Int16Array(n * n).fill(-1), mean = []
  const tex = new Uint8Array(n * n * 4)
  const put = (o, c) => { for (let k = 0; k < 3; k++) tex[o + k] = OUT[Math.round(Math.sqrt(c[k]) * 1024)]; tex[o + 3] = 255 }
  houses.forEach((h, q) => {
    const X = h.p.map(a => a[0]), Z = h.p.map(a => a[1]), dx = lean[0] * h.H, dz = lean[1] * h.H, got = [], ch = [[], [], []]
    const j0 = Math.max(0, Math.floor((Math.min(...Z) - z0) * kz)), j1 = Math.min(n - 1, (Math.max(...Z) - z0) * kz), i0 = Math.max(0, Math.floor((Math.min(...X) - x0) * kx)), i1 = Math.min(n - 1, (Math.max(...X) - x0) * kx)
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + (i + 0.5) / kx, z = z0 + (j + 0.5) / kz
      if (!inside(h.p, x, z)) continue
      const s = at(x + dx, z + dz); if (s < 0) continue
      own[j * n + i] = q; got.push(j * n + i, s); for (let k = 0; k < 3; k++) ch[k].push(px[s + k])
    }
    if (!got.length) { mean.push(null); return }
    const m = mean[q] = ch.map(a => med(a, 0.55)), leafy = m[1] > m[0] * 1.06
    for (let i = 0; i < got.length; i += 2) {
      const t = got[i], s = got[i + 1], x = t % n
      let k = 1 // u kraje by prosákla ulice, zelené přes střechu je koruna stromu → střední barva domu
      if (own[t - 1] !== q || t + 1 >= n * n || own[t - n] !== q || x === n - 1) k = 0.35
      if (!leafy && px[s + 1] > px[s] * 1.05 && px[s + 1] > px[s + 2] * 1.1) k = Math.min(k, 0.15)
      put(t * 4, roofTone([0, 1, 2].map(c => LIN[Math.round(m[c] + (px[s + c] - m[c]) * k)])))
    }
  })
  // okolí domů doplnit barvou nejbližší střechy, ať do kraje a do zmenšenin neprosakuje cizí barva
  const avg = [90, 80, 74]
  for (let pass = 0; pass < 3; pass++) {
    const src = own.slice()
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const t = j * n + i; if (src[t] >= 0) continue
      const q = i && src[t - 1] >= 0 ? src[t - 1] : i < n - 1 && src[t + 1] >= 0 ? src[t + 1] : j && src[t - n] >= 0 ? src[t - n] : j < n - 1 && src[t + n] >= 0 ? src[t + n] : -1
      if (q >= 0 && mean[q]) { own[t] = q; put(t * 4, roofTone(mean[q].map(v => LIN[v]))) }
    }
  }
  const all = mean.filter(Boolean); if (all.length) for (let k = 0; k < 3; k++) avg[k] = Math.round(all.reduce((s, m) => s + m[k], 0) / all.length)
  const rest = roofTone(avg.map(v => LIN[v])); for (let t = 0; t < own.length; t++) if (own[t] < 0) put(t * 4, rest)

  const [walls, seen] = readWalls()
  return { tex, walls, lean, seen }

  /** Sklon záběru: o kolik metrů do strany se posune bod o metr výš. */
  function findLean() {
    const use = houses.map((h, i) => ({ h, e: edges[i] })).filter(o => o.h.H > 5 && o.e.length).sort((a, b) => b.h.H - a.h.H).slice(0, 140)
    if (use.length < 4) return [0, 0]
    const score = (tx, tz) => {
      let s = 0, w = 0
      for (const { h, e } of use) for (const { a, ex, ez, nx, nz } of e) for (const f of [0.2, 0.5, 0.8]) {
        const x = a[0] + ex * f + tx * h.H, z = a[1] + ez * f + tz * h.H, i = at(x - nx * 0.9, z - nz * 0.9), o = at(x + nx * 0.9, z + nz * 0.9)
        if (i < 0 || o < 0) continue
        s += Math.min(90, Math.abs(px[i] - px[o]) + Math.abs(px[i + 1] - px[o + 1]) + Math.abs(px[i + 2] - px[o + 2])); w++
      }
      return w ? s / w : 0
    }
    const zero = score(0, 0); let best = zero, t = [0, 0]
    for (const step of [0.04, 0.013]) {
      const c = t
      for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) { if (step < 0.02 && Math.max(Math.abs(i), Math.abs(j)) > 2) continue; const u = [c[0] + i * step, c[1] + j * step], v = score(...u); if (v > best) { best = v; t = u } }
    }
    return best > zero * 1.05 ? t : [0, 0]
  }

  /** Barva zdi tam, kde je na snímku vidět; ostatní domy si ji půjčí od sousedů v ulici. */
  function readWalls() {
    const T = Math.hypot(...lean), res = houses.map(() => null), found = []
    if (T > 0.03) houses.forEach((h, q) => {
      const s = []
      for (const { a, ex, ez, nx, nz, L } of edges[q]) {
        const w = -(lean[0] * nx + lean[1] * nz) * h.H; if (w < 1.1) continue // proužek užší než bod snímku nic neřekne
        for (let u = 1.2; u < L - 1; u += 1.1) for (const f of [0.35, 0.6]) {
          const i = at(a[0] + ex / L * u - nx * w * f, a[1] + ez / L * u - nz * w * f); if (i < 0) continue
          const r = px[i], g = px[i + 1], b = px[i + 2], l = r * 0.3 + g * 0.6 + b * 0.1
          if (l > 74 && !(g > r * 1.03 && g > b * 1.06)) s.push([l, r, g, b]) // stín, okna a zeleň ne
        }
      }
      if (s.length < 7) return
      s.sort((x, y) => x[0] - y[0])
      const c = [1, 2, 3].map(k => med(s.slice(Math.floor(s.length * 0.35)).map(o => o[k]))), m = mean[q]
      if (m && Math.abs(c[0] - m[0]) + Math.abs(c[1] - m[1]) + Math.abs(c[2] - m[2]) < 34) return // to je spíš ještě střecha
      const L3 = c.map(v => LIN[v])
      if (L3[0] > L3[2] * 2.1) return // tak syté omítky nejsou, je to druhá půlka střechy
      const l = L3[0] * 0.3 + L3[1] * 0.6 + L3[2] * 0.1, to = Math.min(0.64, Math.max(0.3, l * 1.5)), sat = L3[2] > L3[0] ? 0.8 : 2.1 // slunce omítku na snímku vybělí
      const o = res[q] = L3.map(v => Math.min(0.86, Math.max(0.05, to * (1 + (v / l - 1) * sat))))
      if (o[0] >= o[2]) { o[2] = Math.min(o[2], o[1] * 1.02); o[1] = Math.max(o[1], (o[0] + o[2]) / 2) } // stín na snímku táhne omítky do fialova
      found.push(q)
    })
    const mid = houses.map(h => [h.p.reduce((s, a) => s + a[0], 0) / h.p.length, h.p.reduce((s, a) => s + a[1], 0) / h.p.length])
    // půjčovat jen tam, kde je zdí vidět víc; z pár náhodných by byla celá ulice jedné barvy
    if (found.length > 4 && found.length > houses.length * 0.12) houses.forEach((h, q) => {
      if (res[q]) return
      const near = found.map(f => [Math.hypot(mid[f][0] - mid[q][0], mid[f][1] - mid[q][1]), f]).filter(a => a[0] < 130).sort((a, b) => a[0] - b[0]).slice(0, 5)
      if (near.length < 2) return
      const r = Math.abs(Math.sin(mid[q][0] * 12.9 + mid[q][1] * 78.2) * 43758.5) % 1, c = res[near[Math.floor(r * near.length)][1]], k = 0.9 + 0.2 * (r * 7 % 1)
      res[q] = c && Object.assign(c.map(v => Math.min(0.86, v * k)), { lent: true })
    })
    return [res, found.length]
  }
}
