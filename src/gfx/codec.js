// codec.js — zapečené rastry: rozdílové kódování + deflate (viz scripts/bake_alps.mjs).
// Čistá matematika, běží na stránce, ve workeru i v Node.
export const FAR = 204800 // strana čtverce s obzorem (m), střed = střed mapy

export async function inflate(url) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
}

export function un8(d, n) {
  const a = new Uint8Array(n * n)
  for (let y = 0, i = 0; y < n; y++) {
    for (let x = 0; x < n; x++, i++) {
      const p = (x ? a[i - 1] : 0) + (y ? a[i - n] : 0) - (x && y ? a[i - n - 1] : 0)
      a[i] = d[i] + (p < 0 ? 0 : p > 255 ? 255 : p)
    }
  }
  return a
}

/** 16 bitů, krok 1/10 m (Alpy mají přes 4 km). */
export function un16(d, n, step = 10) {
  const a = new Float32Array(n * n), q = new Uint16Array(n * n), m = n * n
  for (let y = 0, i = 0; y < n; y++) {
    for (let x = 0; x < n; x++, i++) {
      const z = d[i] | d[m + i] << 8, v = (z >>> 1) ^ -(z & 1)
      q[i] = v + (x ? q[i - 1] : 0) + (y ? q[i - n] : 0) - (x && y ? q[i - n - 1] : 0)
      a[i] = q[i] / step
    }
  }
  return a
}

export function pack8(a, n) {
  const d = new Uint8Array(n * n)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x, l = x ? a[i - 1] : 0, u = y ? a[i - n] : 0, c = x && y ? a[i - n - 1] : 0
      d[i] = (a[i] - Math.max(0, Math.min(255, l + u - c))) & 255
    }
  }
  return d
}

export function pack16(a, n) {
  const d = new Uint8Array(n * n * 2)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x, l = x ? a[i - 1] : 0, u = y ? a[i - n] : 0, c = x && y ? a[i - n - 1] : 0
      let v = (a[i] - (l + u - c)) << 16 >> 16
      v = ((v << 1) ^ (v >> 15)) & 65535 // záporné rozdíly na malá čísla
      d[i] = v & 255; d[n * n + i] = v >> 8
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
