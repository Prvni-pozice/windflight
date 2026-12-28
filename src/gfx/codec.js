// codec.js — zapečené rastry: rozdílové kódování + deflate (scripts/bake_*.mjs).
// Čistá matematika, běží na stránce, ve workeru i v Node.
export const FAR = 204800 // strana čtverce s obzorem (m), střed = střed mapy

export async function inflate(url) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
}

export function un8(d, w, h = w) {
  const a = new Uint8Array(w * h)
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const p = (x ? a[i - 1] : 0) + (y ? a[i - w] : 0) - (x && y ? a[i - w - 1] : 0)
      a[i] = d[i] + (p < 0 ? 0 : p > 255 ? 255 : p)
    }
  }
  return a
}

export function un16(d, w, h = w) {
  const q = new Uint16Array(w * h), m = w * h
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const z = d[i] | d[m + i] << 8, v = (z >>> 1) ^ -(z & 1)
      q[i] = v + (x ? q[i - 1] : 0) + (y ? q[i - w] : 0) - (x && y ? q[i - w - 1] : 0)
    }
  }
  return q
}
/** Výšky v krocích po 1/k m: mapa 1/10 m, obzor stačí po půl metru. */
export function unHeights(d, n, k = 10) {
  const q = un16(d, n), a = new Float32Array(q.length)
  for (let i = 0; i < a.length; i++) a[i] = q[i] / k // Float32Array.from s funkcí je desetkrát pomalejší
  return a
}
export const FAR_STEP = 2

export function pack8(a, w, h = w) {
  const d = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, l = x ? a[i - 1] : 0, u = y ? a[i - w] : 0, c = x && y ? a[i - w - 1] : 0
      d[i] = (a[i] - Math.max(0, Math.min(255, l + u - c))) & 255
    }
  }
  return d
}

export function pack16(a, w, h = w) {
  const d = new Uint8Array(w * h * 2)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, l = x ? a[i - 1] : 0, u = y ? a[i - w] : 0, c = x && y ? a[i - w - 1] : 0
      let v = (a[i] - (l + u - c)) << 16 >> 16
      v = ((v << 1) ^ (v >> 15)) & 65535 // záporné rozdíly na malá čísla
      d[i] = v & 255; d[w * h + i] = v >> 8
    }
  }
  return d
}

/** Hladké vzorkování (kvadratický B-spline) — totéž dělá shader terénu. */
export function spline(a, n, u, v) {
  u = Math.max(1, Math.min(n - 2.001, u)); v = Math.max(1, Math.min(n - 2.001, v))
  const x = Math.round(u), y = Math.round(v), fx = u - x, fy = v - y
  const x0 = 0.5 * (0.5 - fx) ** 2, x1 = 0.75 - fx * fx, x2 = 0.5 * (0.5 + fx) ** 2
  const y0 = 0.5 * (0.5 - fy) ** 2, y1 = 0.75 - fy * fy, y2 = 0.5 * (0.5 + fy) ** 2
  const i = y * n + x
  return y0 * (x0 * a[i - n - 1] + x1 * a[i - n] + x2 * a[i - n + 1]) +
    y1 * (x0 * a[i - 1] + x1 * a[i] + x2 * a[i + 1]) +
    y2 * (x0 * a[i + n - 1] + x1 * a[i + n] + x2 * a[i + n + 1])
}
export const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/** Týká se změna v obdélníku r (null = všude) mimo nezměněný vnitřek keep oblasti x0…z1? */
export function touched(r, keep, x0, z0, x1, z1) {
  if (!r) return true
  if (x1 < r[0] || x0 > r[2] || z1 < r[1] || z0 > r[3]) return false
  return !(keep && x0 > keep[0] && z0 > keep[1] && x1 < keep[2] && z1 < keep[3])
}

/**
 * Výšky z IGN: služba je zmenšuje bez vyhlazení a každý čtvrtý řádek posune
 * → medián tří řádků pod sebou, potom `soft`× vyhlazení 3×3.
 */
export function calm(a, n, soft = 1) {
  const m = new Float32Array(a.length)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, p = a[y ? i - n : i], q = a[i], r = a[y < n - 1 ? i + n : i]
    m[i] = p === p && r === r ? Math.max(Math.min(p, q), Math.min(Math.max(p, q), r)) : q
  }
  for (let k = 0; k < soft * 2; k++) { // střídavě ve směru x a z
    const d = k & 1 ? n : 1, src = m.slice()
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const c = k & 1 ? y : x; if (!c || c === n - 1) continue
      const i = y * n + x, v = (src[i - d] + 2 * src[i] + src[i + d]) / 4
      if (v === v) m[i] = v
    }
  }
  return m
}
