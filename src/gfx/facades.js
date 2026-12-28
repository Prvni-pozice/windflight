// facades.js — kresby fasád, štítů a střešních krytin. Nestahují se, počítají se
// při startu ve workeru do pole textur (jedna vrstva = jeden typ). Vrstva fasády
// má 4 okenní osy × 4 patra: dole přízemí, dvě běžná patra, nahoře poslední pod
// římsou; dům si z nich složí zeď libovolné délky a výšky (houses.js).
//
// Kanály nejsou barva, ale co na místě je: R světlo a stín (204 = beze změny),
// G sklo, B ozdoba (šambrány, římsy, rámy), A doplněk (dřevo, vrata, markýzy).
// Barvu zdi, ozdob a doplňků má každý dům vlastní → z 24 kreseb jsou tisíce domů.
export const LAYER = {
  hladky: 0, sambrany: 1, brizolit: 2, cihla: 3, moderni: 4, drevo: 5, roubenka: 6, stary: 7,
  klasicky: 8, secese: 9, funkcni: 10, obchod: 11, cinzak: 12, novy: 13,
  panel: 14, lodzie: 15, zatepleny: 16, plech: 17, sendvic: 18, market: 19, sklo: 20, pasy: 21, garaz: 22, kostel: 23,
  stitOkno: 24, stitDrevo: 25, stitDva: 26, // štíty: jeden výřez 12,8 × 12,8 m, střed pod hřebenem
  taska: 27, bobrovka: 28, sablony: 29, falc: 30, trapez: 31, lepenka: 32, // krytiny: 4 × 4 m
}
export const LAYERS = 33, GABLE = 24, ROOF = 27

/** @returns Uint8Array(px · px · 4 · LAYERS); řádek 0 = spodek zdi */
export function paintFacades(px = 256) {
  const out = new Uint8Array(px * px * 4 * LAYERS)
  let seed = 1
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const K = px / 4 // bodů na okenní osu a na patro

  for (let layer = 0; layer < LAYERS; layer++) {
    seed = 7919 * (layer + 3)
    const buf = out.subarray(layer * px * px * 4, (layer + 1) * px * px * 4)
    for (let i = 0; i < buf.length; i += 4) buf[i] = 204
    const clamp = v => (v < 0 ? 0 : v > 255 ? 255 : v)
    /** Bod: co se nezadá, zůstává. k = pokrytí 0–1. */
    const dot = (i, k, m) => {
      if (m.s !== undefined) buf[i] += (clamp(m.s * 204) - buf[i]) * k
      if (m.g !== undefined) buf[i + 1] += (m.g * 255 - buf[i + 1]) * k
      if (m.t !== undefined) buf[i + 2] += (m.t * 255 - buf[i + 2]) * k
      if (m.a !== undefined) buf[i + 3] += (m.a * 255 - buf[i + 3]) * k
    }
    /** Obdélník v osách a patrech (0–4), hrany vyhlazené. */
    const box = (x0, y0, x1, y1, m) => {
      x0 *= K; x1 *= K; y0 *= K; y1 *= K
      for (let y = Math.max(0, Math.floor(y0)); y < Math.min(px, y1); y++) {
        const ky = Math.min(1, y + 1 - y0, y1 - y)
        if (ky > 0) for (let x = Math.floor(x0); x < x1; x++) { const kx = Math.min(1, x + 1 - x0, x1 - x); if (kx > 0) dot((y * px + ((x % px) + px) % px) * 4, kx * ky, m) }
      }
    }
    /** Každý bod zvlášť: fn(x, y) v osách a patrech → vlastnosti nebo nic. */
    const each = fn => { for (let y = 0, i = 0; y < px; y++) for (let x = 0; x < px; x++, i += 4) { const m = fn((x + 0.5) / K, (y + 0.5) / K, i); if (m) dot(i, m.k ?? 1, m) } }
    const grain = v => { for (let i = 0; i < buf.length; i += 4) buf[i] = clamp(buf[i] + (rnd() - 0.5) * v * 204) }
    const PLAIN = { g: 0, t: 0, a: 0 }

    /** Okno: střed osy cx, parapet v y; o = { trim: šířka šambrány, split: křídel, cross: příčka, arch, frame: 't' | 'a' } */
    const win = (cx, y, w, h, o = {}) => {
      const x0 = cx - w / 2, x1 = cx + w / 2, f = o.frame === 'a' ? { a: 1, t: 0, g: 0, s: 1 } : { t: 1, a: 0, g: 0, s: 1.12 }, b = 0.028
      if (o.trim) { box(x0 - o.trim, y - o.trim * 0.8, x1 + o.trim, y + h + o.trim, { t: 1, a: 0, g: 0, s: 1.08 }); box(x0 - o.trim, y - o.trim * 0.8 - 0.03, x1 + o.trim, y - o.trim * 0.8, { s: 0.72 }) }
      box(x0, y, x1, y + h, f)
      const n = o.split ?? 2, cw = (w - b * (n + 1)) / n, cover = rnd() < 0.3 ? 0.35 + rnd() * 0.3 : 0 // záclona nebo žaluzie
      for (let i = 0; i < n; i++) {
        const a = x0 + b + i * (cw + b), top = y + h - b, cut = o.cross ? y + h * 0.7 : 0
        for (const [q, r] of cut ? [[y + b, cut - b / 2], [cut + b / 2, top]] : [[y + b, top]]) {
          box(a, q, a + cw, r, { g: 1 - cover * 0.55, t: cover * 0.5, a: 0, s: 1 })
          box(a, r - 0.045, a + cw, r, { s: 0.7 }) // stín nadpraží
        }
      }
      if (o.sill !== false) { box(x0 - 0.04, y - 0.045, x1 + 0.04, y, { t: 1, a: 0, g: 0, s: 1.14 }); box(x0 - 0.02, y - 0.1, x1 + 0.02, y - 0.045, { s: 0.8 }) }
    }
    const door = (cx, w, h, o = {}) => { box(cx - w / 2 - 0.04, 0, cx + w / 2 + 0.04, h + 0.04, { t: o.trim ?? 1, a: 0, g: 0, s: 1 }); box(cx - w / 2, 0, cx + w / 2, h, { a: 1, t: 0, g: 0, s: 0.9 }); if (o.glass !== 0) box(cx - w * 0.28, h * 0.5, cx + w * 0.28, h * 0.92, { g: 0.9, a: 0 }) }
    const band = (y, h, o = 1.1) => { box(0, y, 4, y + h, { t: 1, a: 0, g: 0, s: o }); box(0, y - 0.05, 4, y, { s: 0.74 }) } // římsa a její stín
    const plinth = (h = 0.16, s = 0.7) => box(0, 0, 4, h, { s, ...PLAIN })
    const eave = () => { box(0, 3.93, 4, 4, { t: 0.7, s: 0.62 }); box(0, 3.82, 4, 3.93, { s: 0.82 }) } // stín pod okapem
    const planks = (y0, y1, n = 6, m = { a: 1, t: 0, g: 0 }) => { for (let i = 0; i < 4 * n; i++) { box(i / n, y0, (i + 1) / n, y1, { ...m, s: 0.86 + rnd() * 0.28 }); box((i + 0.93) / n, y0, (i + 1) / n, y1, { s: 0.55 }) } }
    const bricks = (y0, y1, rows = 14) => { for (let j = Math.floor(y0 * rows); j < y1 * rows; j++) for (let i = 0; i < 40; i++) { const x = (i + (j & 1) * 0.5) / 10; box(x, j / rows, x + 0.088, (j + 0.84) / rows, { s: 0.84 + rnd() * 0.3 }); box(x + 0.088, j / rows, x + 0.1, (j + 1) / rows, { s: 1.16, t: 0.3 }) } }
    const four = fn => { for (let i = 0; i < 4; i++) fn(i, i + 0.5) }

    const D = {
      hladky() {
        plinth()
        win(0.5, 0.36, 0.42, 0.42); door(1.5, 0.34, 0.74); win(2.5, 0.36, 0.66, 0.42, { split: 3 }); win(3.5, 0.4, 0.3, 0.36, { split: 1 })
        for (let f = 1; f < 4; f++) { win(0.5, f + 0.34, 0.42, 0.44); if (f !== 2) win(1.5, f + 0.34, 0.42, 0.44); win(2.5, f + 0.34, f === 1 ? 0.62 : 0.42, 0.44, { split: f === 1 ? 3 : 2 }); if (f !== 3) win(3.5, f + 0.42, 0.26, 0.32, { split: 1 }) }
        eave()
      },
      sambrany() {
        plinth(0.2, 0.62)
        four((i, x) => { if (i === 2) door(x, 0.36, 0.76); else win(x, 0.34, 0.38, 0.46, { trim: 0.075, cross: 1 }); for (let f = 1; f < 4; f++) win(x, f + 0.3, 0.38, 0.48, { trim: 0.075, cross: 1 }) })
        band(0.96, 0.05); band(3.86, 0.08); eave()
      },
      brizolit() { // kostka ze 70. let: široká okna, balkon, sokl
        box(0, 0, 4, 0.55, { s: 0.8 })
        box(0.1, 0, 0.9, 0.72, { a: 1, s: 0.86 }); for (let i = 0; i < 6; i++) box(0.1, 0.1 + i * 0.105, 0.9, 0.115 + i * 0.105, { s: 0.6 }) // garáž
        win(1.5, 0.45, 0.4, 0.3, { split: 2 }); door(2.5, 0.36, 0.76); win(3.5, 0.45, 0.4, 0.3)
        for (let f = 1; f < 4; f++) {
          win(0.5, f + 0.3, 0.78, 0.5, { split: 3 }); win(2.5, f + 0.3, 0.78, 0.5, { split: 3 }); win(3.5, f + 0.42, 0.34, 0.38)
          box(1.18, f + 0.02, 1.82, f + 0.8, { g: 0.85, s: 0.8 }); box(1.46, f + 0.02, 1.5, f + 0.8, { t: 1, g: 0 })
          box(1.02, f + 0.02, 1.98, f + 0.32, { a: 1, g: 0, t: 0, s: 0.98 }); box(1.02, f - 0.05, 1.98, f + 0.02, { s: 0.6, a: 0 })
        }
        eave()
      },
      cihla() {
        bricks(0, 4); plinth(0.12, 0.6)
        four((i, x) => { for (let f = 0; f < 4; f++) { if (!f && i === 1) { door(x, 0.36, 0.74); continue } win(x, f + 0.32, 0.42, 0.44); box(x - 0.27, f + 0.76, x + 0.27, f + 0.84, { t: 0.8, s: 1.05, g: 0 }) } })
        eave()
      },
      moderni() { // novostavba: antracitové rámy, francouzská okna, kus dřevěného obkladu
        planks(0, 1, 7)
        box(0, 0, 1.96, 1, { a: 0, s: 1 }); box(3, 0, 4, 1, { a: 0, s: 1 })
        win(0.98, 0.04, 1.6, 0.76, { split: 3, frame: 'a', sill: false }); door(2.5, 0.38, 0.78, { trim: 0 }); win(3.5, 0.5, 0.66, 0.22, { split: 1, frame: 'a', sill: false })
        for (let f = 1; f < 4; f++) { win(0.5, f + 0.06, 0.6, 0.76, { split: 2, frame: 'a', sill: false }); win(1.6, f + 0.42, 0.7, 0.3, { split: 1, frame: 'a', sill: false }); win(3.4, f + 0.06, 0.42, 0.76, { split: 1, frame: 'a', sill: false }) }
        eave()
      },
      drevo() { // zděné přízemí, patro obité prkny
        plinth(0.24, 0.66); planks(1, 4)
        four((i, x) => { if (i === 1) door(x, 0.36, 0.75); else win(x, 0.34, 0.4, 0.42, { trim: 0.05 }); for (let f = 1; f < 4; f++) if (i !== 3 || f === 1) win(x, f + 0.32, 0.4, 0.42, { trim: 0.05, cross: 1 }) })
        box(0, 0.97, 4, 1.03, { a: 1, s: 0.6 }); eave()
      },
      roubenka() { // trámy a bílé spáry
        for (let j = 0; j < 28; j++) { const y = j / 7; box(0, y, 4, y + 0.105, { a: 1, s: 0.78 + rnd() * 0.3 }); box(0, y + 0.085, 4, y + 0.105, { s: 0.55 }); box(0, y + 0.105, 4, y + 0.143, { t: 0.9, s: 1.1 }) }
        box(0, 0, 4, 0.22, { a: 0, t: 0, s: 0.66 })
        four((i, x) => { if (i === 2) door(x, 0.34, 0.72); else win(x, 0.36, 0.34, 0.36, { trim: 0.05, cross: 1 }); for (let f = 1; f < 4; f++) win(x, f + 0.34, 0.32, 0.34, { trim: 0.05, cross: 1 }) })
        eave()
      },
      stary() { // omlácená omítka, malá okna, někde zazděné
        for (let i = 0; i < 26; i++) { const x = rnd() * 4, y = rnd() * 4, r = 0.08 + rnd() * 0.3, v = 0.78 + rnd() * 0.36; each((a, b) => { const dx = Math.min(Math.abs(a - x), 4 - Math.abs(a - x)), d = Math.hypot(dx, (b - y) * 1.4) / r; return d < 1 ? { k: (1 - d) * 0.7, s: v } : null }) }
        plinth(0.3, 0.66)
        win(0.5, 0.38, 0.3, 0.34, { split: 2 }); box(1.05, 0, 1.95, 0.8, { a: 1, s: 0.72 }); box(1.49, 0, 1.51, 0.8, { s: 0.4 }); win(3.5, 0.4, 0.3, 0.32)
        for (let f = 1; f < 4; f++) { win(0.5, f + 0.36, 0.3, 0.36, { cross: 1 }); if (f !== 2) win(1.5, f + 0.36, 0.3, 0.36, { cross: 1 }); win(2.5, f + 0.4, 0.22, 0.24, { split: 1 }); if (f === 2) win(3.5, f + 0.36, 0.3, 0.36) }
        eave()
      },
      klasicky() { // 19. století: bosáž v přízemí, nadokenní římsy
        for (let j = 0; j < 7; j++) { box(0, j * 0.135, 4, j * 0.135 + 0.018, { s: 0.68 }); for (let i = 0; i < 8; i++) box(i / 2 + (j & 1) * 0.25, j * 0.135, i / 2 + (j & 1) * 0.25 + 0.018, (j + 1) * 0.135, { s: 0.74 }) }
        four((i, x) => {
          if (i === 1) { box(x - 0.3, 0, x + 0.3, 0.84, { a: 1, s: 0.7 }); box(x - 0.01, 0, x + 0.01, 0.84, { s: 0.4 }) } else win(x, 0.28, 0.42, 0.5, { trim: 0.05, cross: 1 })
          for (let f = 1; f < 4; f++) {
            win(x, f + 0.22, 0.38, 0.54, { trim: 0.065, cross: 1 })
            if (f === 1) each((a, b) => { const q = b - 1.86, w = 0.3 * (1 - q / 0.1); return q > 0 && q < 0.1 && Math.abs(a - x) < w ? { t: 1, s: 1.12 } : q > -0.03 && q <= 0 && Math.abs(a - x) < 0.31 ? { t: 1, s: 0.8 } : null })
            else box(x - 0.29, f + 0.84, x + 0.29, f + 0.885, { t: 1, s: 1.14 })
          }
        })
        band(0.945, 0.055); band(2.97, 0.035); band(3.88, 0.12, 1.12); for (let i = 0; i < 32; i++) box(i / 8, 3.83, i / 8 + 0.05, 3.88, { t: 1, s: 1 })
      },
      secese() { // pilastry přes celou výšku, vysoká okna, zdobený pás
        plinth(0.24, 0.6)
        four((i, x) => {
          if (i === 3) door(x, 0.46, 0.84); else win(x, 0.3, 0.56, 0.52, { split: 3, cross: 1 })
          for (let f = 1; f < 4; f++) { win(x, f + 0.2, 0.46, 0.58, { split: 2, cross: 1 }); each((a, b) => { const r = Math.hypot(a - x, (b - f - 0.78) * 1.4); return b > f + 0.78 && r > 0.23 && r < 0.3 ? { t: 1, g: 0, s: 1.1 } : null }) }
          box(i - 0.07, 1, i + 0.07, 3.8, { t: 0.8, s: 1.06 }); box(i + 0.07, 1, i + 0.1, 3.8, { s: 0.78 })
        })
        for (let i = 0; i < 24; i++) box(i / 6 + 0.03, 3.8, i / 6 + 0.13, 3.88, { a: 0.7, s: 1 })
        band(0.94, 0.07); band(3.9, 0.1, 1.12)
      },
      funkcni() { // funkcionalismus: vodorovné pásy oken
        plinth(0.14, 0.7); box(0.06, 0.1, 2.9, 0.78, { g: 0.95 }); for (let i = 0; i < 6; i++) box(0.06 + i * 0.56, 0.1, 0.09 + i * 0.56, 0.78, { t: 1, g: 0 }); door(3.5, 0.4, 0.8)
        for (let f = 1; f < 4; f++) for (const [x, w] of [[1, 1.84], [3, 1.84]]) win(x, f + 0.34, w, 0.44, { split: 5 })
        eave()
      },
      obchod() { // městský dům s výlohami
        plinth(0.1, 0.6)
        four((i, x) => {
          if (i === 2) { door(x, 0.4, 0.8) } else { box(i + 0.08, 0.1, i + 0.92, 0.72, { g: 1, s: 1 }); box(i + 0.49, 0.1, i + 0.51, 0.72, { t: 1, g: 0 }); box(i + 0.04, 0.72, i + 0.96, 0.86, { a: 1, g: 0, s: 1.12 }); box(i + 0.08, 0.64, i + 0.92, 0.72, { s: 0.5 }) }
          for (let f = 1; f < 4; f++) win(x, f + 0.26, 0.42, 0.52, { trim: f === 3 ? 0 : 0.045, cross: 1 })
        })
        band(0.94, 0.06); band(3.88, 0.12)
      },
      cinzak() { // hustá okna, cihlová patra, světlé přízemí
        box(0, 0, 4, 1, { t: 0.55, s: 0.92 }); bricks(1, 3.86, 16); plinth(0.16, 0.55)
        for (let i = 0; i < 8; i++) for (let f = 0; f < 4; f++) { const x = i / 2 + 0.25; if (!f && i === 5) { door(x, 0.32, 0.78); continue } win(x, f + 0.28, 0.25, 0.48, { cross: 1 }); box(x - 0.17, f + 0.77, x + 0.17, f + 0.83, { t: 1, s: 1.08, g: 0 }) }
        band(0.95, 0.06); band(1.96, 0.03); band(2.96, 0.03); band(3.88, 0.12)
      },
      novy() { // nová zástavba: posunutá okna, balkony
        planks(0, 0.96, 9); box(0, 0, 4, 0.96, { a: 0.35 }); box(0.1, 0, 1.4, 0.82, { g: 0.95, a: 0 }); door(2.2, 0.4, 0.82, { trim: 0 }); box(2.8, 0, 3.8, 0.82, { g: 0.95, a: 0 })
        for (let f = 1; f < 4; f++) {
          const o = f & 1 ? 0 : 0.5
          win(0.5 + o * 0.6, f + 0.08, 0.4, 0.74, { split: 1, frame: 'a', sill: false }); win(1.5 + o * 0.5, f + 0.08, 0.6, 0.74, { split: 2, frame: 'a', sill: false })
          const b = f & 1 ? 2.3 : 2.75; box(b, f + 0.02, b + 1.1, f + 0.86, { g: 0.8, s: 0.62 }); box(b + 0.5, f + 0.02, b + 0.54, f + 0.86, { a: 1, g: 0 }); box(b - 0.04, f - 0.04, b + 1.14, f + 0.03, { t: 1, g: 0, s: 1.1 }); box(b, f + 0.03, b + 1.1, f + 0.36, { t: 0.65, g: 0.3, s: 1 })
        }
        eave()
      },
      panel() { // původní panelák: spáry, trojdílná okna
        for (let f = 0; f < 4; f++) for (let i = 0; i < 4; i++) box(i, f, i + 1, f + 1, { s: 0.93 + rnd() * 0.13 })
        for (let i = 0; i < 4; i++) box(i, 0, i + 0.022, 4, { s: 0.6 }); for (let f = 0; f < 4; f++) box(0, f, 4, f + 0.026, { s: 0.6 })
        box(0, 0.03, 4, 0.94, { s: 0.8 }); door(1.5, 0.6, 0.8); for (const i of [0, 2, 3]) win(i + 0.5, 0.5, 0.5, 0.26, { split: 2 })
        for (let f = 1; f < 4; f++) four((i, x) => win(x, f + 0.32, i & 1 ? 0.46 : 0.74, 0.46, { split: i & 1 ? 2 : 3 }))
      },
      lodzie() { // panelák s lodžiemi
        box(0, 0, 4, 1, { s: 0.82 }); door(0.5, 0.6, 0.8); for (const i of [1, 2, 3]) win(i + 0.5, 0.45, 0.5, 0.3)
        for (let f = 1; f < 4; f++) {
          for (const i of [0, 2]) { box(i + 0.06, f + 0.05, i + 0.96, f + 0.93, { g: 0.7, s: 0.5 }); box(i + 0.12, f + 0.1, i + 0.4, f + 0.78, { g: 1, s: 0.8 }); box(i + 0.06, f + 0.05, i + 0.96, f + 0.4, { a: 1, g: 0, s: 1 }); box(i + 0.06, f + 0.4, i + 0.96, f + 0.425, { t: 1, a: 0, g: 0, s: 1.1 }) }
          for (const i of [1, 3]) win(i + 0.5, f + 0.32, 0.72, 0.46, { split: 3 })
          box(0, f, 4, f + 0.025, { s: 0.66 })
        }
      },
      zatepleny() { // zateplený panelák s barevnými poli
        box(0, 0, 4, 1, { a: 0.85, s: 0.86 }); box(1, 1, 2, 4, { a: 0.9 }); box(3, 1, 3.5, 4, { t: 0.8 })
        door(2.5, 0.6, 0.8); for (const i of [0, 1, 3]) win(i + 0.5, 0.45, 0.5, 0.3)
        for (let f = 1; f < 4; f++) { four((i, x) => win(x, f + 0.32, i === 1 ? 0.46 : 0.74, 0.46, { split: i === 1 ? 2 : 3 })) }
      },
      plech() { // hala z vlnitého plechu: pás oken nahoře, vrata
        each(a => ({ s: 0.94 + 0.11 * Math.sin(a * Math.PI * 24) }))
        box(0.12, 0, 0.88, 0.78, { t: 0.9, s: 0.95 }); for (let i = 1; i < 6; i++) box(0.12, i * 0.13, 0.88, i * 0.13 + 0.014, { s: 0.7 }); door(1.5, 0.2, 0.42, { glass: 0 })
        for (let f = 0; f < 4; f++) for (let i = f ? 0 : 2; i < 4; i++) win(i + 0.5, f + 0.62, 0.9, 0.18, { split: 4, sill: false })
        box(0, 0, 4, 0.05, { s: 0.55 }); box(0, 3.88, 4, 4, { a: 1, s: 1 })
      },
      sendvic() { // skladová hala: vodorovné panely, barevný pruh pod střechou
        for (let j = 0; j < 16; j++) { box(0, j / 4, 4, (j + 1) / 4, { s: 0.97 + rnd() * 0.06 }); box(0, j / 4, 4, j / 4 + 0.016, { s: 0.76 }) }
        for (const i of [0, 1]) { box(i + 0.2, 0.08, i + 0.8, 0.72, { t: 1, s: 1 }); box(i + 0.14, 0.02, i + 0.2, 0.78, { s: 0.3 }); box(i + 0.8, 0.02, i + 0.86, 0.78, { s: 0.3 }); box(i + 0.14, 0.72, i + 0.86, 0.8, { s: 0.3 }) }
        door(2.4, 0.18, 0.42, { glass: 0 }); win(3.4, 0.4, 0.8, 0.26, { split: 3, sill: false }); box(0, 3.62, 4, 4, { a: 1, s: 1 }); box(0, 3.6, 4, 3.62, { s: 0.6 })
      },
      market() { // prodejna: prosklený vchod, barevný štít
        box(0, 0.08, 2.4, 0.66, { g: 1 }); for (let i = 0; i < 9; i++) box(i * 0.3, 0.08, i * 0.3 + 0.02, 0.66, { t: 1, g: 0 }); box(0, 0.7, 4, 0.92, { a: 1, s: 1.08 })
        for (let f = 1; f < 4; f++) { box(0, f, 4, f + 0.02, { s: 0.8 }); four((i, x) => { if ((i + f) & 1) win(x, f + 0.5, 0.7, 0.24, { split: 2, sill: false }) }) } box(0, 3.76, 4, 4, { a: 1 })
      },
      sklo() { // prosklená kancelář
        box(0, 0, 4, 4, { g: 0.95, s: 1 })
        for (let f = 0; f < 4; f++) { box(0, f, 4, f + 0.16, { g: 0.55, t: 0.25, s: 0.8 }); box(0, f + 0.16, 4, f + 0.18, { t: 1, g: 0 }); for (let i = 0; i < 12; i++) { if (rnd() < 0.22) box(i / 3, f + 0.45 + rnd() * 0.2, (i + 1) / 3, f + 1, { g: 0.62, t: 0.5 }) } }
        for (let i = 0; i < 12; i++) box(i / 3, 0, i / 3 + 0.022, 4, { t: 0.8, g: 0, s: 0.9 })
      },
      pasy() { // kancelář s vodorovnými pásy
        plinth(0.1, 0.6); box(0, 0.1, 4, 0.8, { g: 1 }); for (let i = 0; i < 8; i++) box(i / 2, 0.1, i / 2 + 0.03, 0.8, { t: 1, g: 0 }); door(2.75, 0.4, 0.78)
        for (let f = 1; f < 4; f++) { box(0, f + 0.36, 4, f + 0.86, { g: 1, s: 0.95 }); box(0, f + 0.82, 4, f + 0.86, { s: 0.5 }); for (let i = 0; i < 12; i++) { box(i / 3, f + 0.36, i / 3 + 0.02, f + 0.86, { a: 1, g: 0 }); if (rnd() < 0.25) box(i / 3 + 0.02, f + 0.55, (i + 1) / 3, f + 0.86, { g: 0.55, t: 0.5 }) } }
        band(3.92, 0.08)
      },
      garaz() { // garáže a kůlny
        for (const i of [0, 2]) { box(i + 0.1, 0, i + 0.9, 0.8, { a: 1, s: 0.95 }); for (let q = 1; q < 6; q++) box(i + 0.1, q * 0.135, i + 0.9, q * 0.135 + 0.016, { s: 0.7 }) }
        win(1.5, 0.45, 0.34, 0.26, { split: 2 }); planks(0.98, 4); box(3, 0, 4, 1, { a: 1, s: 0.8 }); for (let i = 0; i < 8; i++) box(3 + i / 8, 0, 3.015 + i / 8, 1, { s: 0.5 })
        eave()
      },
      kostel() { // vysoká okna s obloukem přes celou výšku zdi, opěráky mezi nimi
        plinth(0.3, 0.7)
        each((a, b) => {
          const x = Math.abs((a % 1) - 0.5), y = b - 1.1, top = 2.75, r = (o, w) => (y < 0 - o ? 9 : y < top - 0.7 ? x - w : Math.hypot(x, (y - top + 0.7) * 0.32) - w), d = r(0, 0.13)
          if (d < 0) return { g: x < 0.012 || (y * 2) % 1 < 0.05 ? 0.2 : 1, s: 0.8, t: 0 }
          return r(0.12, 0.2) < 0 ? { t: 1, s: 1.08 } : null
        })
        for (let i = 0; i < 4; i++) { box(i - 0.07, 0, i + 0.07, 3.5, { s: 1.08 }); box(i + 0.07, 0, i + 0.12, 3.5, { s: 0.74 }) }
        band(3.86, 0.14)
      },
      // ── štíty: osa 3,2 m, střed vrstvy (x = 2) je pod hřebenem ──
      stitOkno() { win(2, 0.22, 0.3, 0.4, { trim: 0.03 }); each((a, b) => (Math.hypot(a - 2, b - 1.02) < 0.06 ? { g: 0.8, s: 0.5 } : null)) },
      stitDrevo() { planks(0, 4, 9); win(2, 0.2, 0.32, 0.38, { trim: 0.045, cross: 1 }) },
      stitDva() { win(1.66, 0.2, 0.27, 0.4, { trim: 0.025 }); win(2.34, 0.2, 0.27, 0.4, { trim: 0.025 }); box(0, 0, 4, 0.03, { t: 0.8, s: 1.1 }) },
      // ── krytiny: 4 × 4 m, y = po spádu ──
      taska() { for (let j = 0; j < 12; j++) for (let i = 0; i < 16; i++) { const s = 0.9 + rnd() * 0.2; box(i / 4, j / 3, (i + 1) / 4, (j + 1) / 3, { s }) } each((a, b) => ({ k: 0.55, s: (0.78 + 0.34 * Math.sin((a * 4 % 1) * Math.PI)) * (0.72 + 0.4 * Math.min(1, (b * 3 % 1) * 4)) })) },
      bobrovka() { each((a, b) => { const j = Math.floor(b * 6), x = ((a * 5.5 + (j & 1) * 0.5) % 1) - 0.5, y = b * 6 - j, h = Math.sin(Math.floor(a * 5.5 + (j & 1) * 0.5) * 12.9 + j * 78.2) * 43758.5; return { s: 0.86 + 0.24 * (h - Math.floor(h)) - (y < 0.12 + x * x * 0.9 ? 0.3 : 0) } }) },
      sablony() { each((a, b) => { const u = (a + b) * 2, v = (a - b + 4) * 2, h = Math.sin(Math.floor(u) * 12.9 + Math.floor(v) * 78.2) * 43758.5; return { s: 0.88 + 0.2 * (h - Math.floor(h)) - (u % 1 < 0.07 || v % 1 < 0.07 ? 0.24 : 0) } }) },
      falc() { each(a => { const x = a * 1.75 % 1; return { s: x < 0.05 ? 1.25 : x < 0.12 ? 0.68 : 0.98 + 0.05 * x } }) },
      trapez() { each(a => ({ s: 0.94 + 0.16 * Math.sin(a * Math.PI * 8) })); for (let j = 0; j < 2; j++) box(0, j * 2, 4, j * 2 + 0.03, { s: 0.7 }) },
      lepenka() { for (let i = 0; i < 30; i++) { const x = rnd() * 4, y = rnd() * 4, w = 0.2 + rnd() * 0.9; box(x, y, x + w, y + 0.2 + rnd() * 0.5, { s: 0.9 + rnd() * 0.2 }) } for (let j = 0; j < 4; j++) box(0, j, 4, j + 0.02, { s: 0.75 }) },
    }
    D[Object.keys(LAYER)[layer]]()
    grain(layer < ROOF ? 0.05 : 0.09)
  }
  return out
}
