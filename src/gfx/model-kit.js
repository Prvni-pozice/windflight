// model-kit.js — z čeho se staví modely letadel (větroně, motorová): plášť přes
// řezy, profil křídla, malované textury, budíky a dílna, která jednobarevné díly
// slije do pár těles. Žádné stažené modely. Nos míří na −z.
import * as THREE from 'three'
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { lit } from './shading.js'

export const V = (x, y, z) => new THREE.Vector3(x, y, z)
export const css = h => '#' + h.toString(16).padStart(6, '0')

/** Plášť přes řadu stejně dlouhých obrysů; volitelně uzavřené konce. */
export function skin(loops, { closed = true, caps = true, uv } = {}) {
  const P = [], T = [], I = [], n = loops[0].length, m = loops.length
  loops.forEach((L, j) => L.forEach((p, i) => { P.push(p.x, p.y, p.z); T.push(...(uv ? uv(p, i, j) : [i / n, j / m])) }))
  for (let j = 0; j < m - 1; j++) for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = j * n + i, b = j * n + (i + 1) % n
    I.push(a, b, a + n, b, b + n, a + n)
  }
  if (caps) for (const [j, flip] of [[0, true], [m - 1, false]]) {
    const L = loops[j], c = L.reduce((s, p) => s.add(p), V(0, 0, 0)).multiplyScalar(1 / n), b = P.length / 3
    P.push(c.x, c.y, c.z); T.push(...(uv ? uv(c, 0, j) : [0.5, 0.5]))
    L.forEach(p => { P.push(p.x, p.y, p.z); T.push(...(uv ? uv(p, 0, j) : [0.5, 0.5])) })
    for (let i = 0; i < n; i++) { const p = b + 1 + i, q = b + 1 + (i + 1) % n; flip ? I.push(b, q, p) : I.push(b, p, q) }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setIndex(I)
  return g
}
export const smoothN = (g, a = 0.7) => toCreasedNormals(g, a)

/** Hodnoty v libovolném místě mezi zadanými řezy (hladká křivka). */
export function curveAt(keys, z) {
  let i = 0; while (i < keys.length - 2 && z > keys[i + 1][0]) i++
  const a = keys[Math.max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[Math.min(keys.length - 1, i + 2)]
  const t = Math.max(0, Math.min(1, (z - b[0]) / (c[0] - b[0])))
  return b.map((_, k) => {
    if (!k) return z
    const m0 = (c[k] - a[k]) / (c[0] - a[0]) * (c[0] - b[0]), m1 = (d[k] - b[k]) / (d[0] - b[0]) * (c[0] - b[0]), t2 = t * t, t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * c[k] + (t3 - t2) * m1
  })
}
export const arc = (z, k, n, from = 0, to = 2) => Array.from({ length: n }, (_, i) => { // od pravého boku přes vršek
  const a = (from + (to - from) * i / (from === 0 && to === 2 ? n : n - 1)) * Math.PI, c = Math.cos(a), s = Math.sin(a), e = 2 / k[4]
  return V(Math.sign(c) * Math.abs(c) ** e * k[1], s >= 0 ? s ** e * k[2] : -(Math.abs(s) ** e) * -k[3], z)
})

/** Vyříznout z pláště vršek nad výškou rim(z) — otvor kabiny. */
export function openTop(g, rim) {
  const i = g.index.array, p = g.attributes.position.array, o = []
  for (let k = 0; k < i.length; k += 3) { let y = 9, z = 0; for (let q = 0; q < 3; q++) { y = Math.min(y, p[i[k + q] * 3 + 1]); z += p[i[k + q] * 3 + 2] / 3 } if (y > rim(z) - 0.03) continue; o.push(i[k], i[k + 1], i[k + 2]) }
  g.setIndex(o); return g
}

/** Obrys profilu křídla mezi podíly hloubky a–b (0 = náběžná hrana). */
export function foil(chord, thick, camber, a = 0, b = 1, n = 15) {
  const yt = x => 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4)
  const yc = x => (x < 0.4 ? camber / 0.16 * (0.8 * x - x * x) : camber / 0.36 * (0.2 + 0.8 * x - x * x)), out = []
  for (let i = 0; i < n; i++) { const t = i / (n - 1), x = a + (b - a) * (a === 0 ? 1 - Math.cos((1 - t) * Math.PI / 2) : 1 - t); out.push([x * chord, (yc(x) + yt(x)) * chord]) }
  for (let i = a === 0 ? 1 : 0; i < n; i++) { const t = i / (n - 1), x = a + (b - a) * (a === 0 ? 1 - Math.cos(t * Math.PI / 2) : t); out.push([x * chord, (yc(x) - yt(x)) * chord]) }
  return out
}
export function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), c)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false
  return t
}

/**
 * Dílna na jedno letadlo: materiály s vlastním sluncem na laku (root.userData.sun)
 * a přidávání dílů do skupiny inner. Nakonec zavolat finish().
 * @param tint barva průsvitného ducha, metal = plechový povrch
 */
export function workshop(root, inner, { ghost = false, tint = 0xffffff, metal = false } = {}) {
  const mat = (M, p, key) => {
    if (ghost) return new THREE.MeshBasicMaterial({ color: p.color ?? tint, transparent: true, opacity: 0.4, depthWrite: false, vertexColors: !!p.vertexColors, side: THREE.DoubleSide, forceSinglePass: true })
    return lit(new M(p), { land: 'uPlaneSun', head: 'uniform float uPlaneSun;', uniforms: { uPlaneSun: root.userData.sun }, key: 'glider' + key })
  }
  root.userData.sun = { value: 1 }
  const paint = p => mat(THREE.MeshPhysicalMaterial, { clearcoat: 1, clearcoatRoughness: 0.06, roughness: metal ? 0.36 : 0.42, metalness: metal ? 0.35 : 0, side: THREE.DoubleSide, ...p }, 'paint')
  // Jednobarevné díly mají barvu ve vrcholech a slijí se do několika těles (viz
  // finish): model je pak 13 volání místo 30, a totéž znovu do mapy stínů.
  const plainM = paint({ color: 0xffffff, vertexColors: true }), flatM = mat(THREE.MeshStandardMaterial, { color: 0xffffff, roughness: 0.85, vertexColors: true, side: THREE.DoubleSide }, 'flat')
  const flat = color => ({ m: flatM, color: new THREE.Color(color) }), solid = color => ({ m: plainM, color: new THREE.Color(color) }), lots = new Map()
  const add = (geo, m, parent = inner, shadow = true) => {
    if (m.isMaterial) { const o = new THREE.Mesh(geo, m); o.castShadow = o.receiveShadow = shadow && !ghost; parent.add(o); return o }
    const key = parent.uuid + m.m.uuid + shadow, g = geo.index ? geo.toNonIndexed() : geo, n = g.attributes.position.count, c = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) m.color.toArray(c, i * 3)
    g.setAttribute('color', new THREE.BufferAttribute(c, 3))
    if (!lots.has(key)) lots.set(key, { m: m.m, parent, shadow, geos: [] })
    lots.get(key).geos.push(g)
  }
  const pivot = (x, y, z, parent = inner) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g }
  /** Slít jednobarevné díly; teprve pak jsou vidět. */
  const finish = () => { for (const { m, parent, shadow, geos } of lots.values()) add(mergeGeometries(geos), m, parent, shadow) }
  return { mat, paint, flat, solid, add, pivot, finish }
}

/** Deska s budíky: rychlost, výška, stoupání, kompas. @param max konec stupnice rychlosti (km/h), vmax stoupání (m/s) */
export function makePanel(parent, z, w, y = 0.105, max = 250, vmax = 5) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 4), lit(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.04, roughness: 0.6 }), { key: 'panel', land: '0.4' }))
  m.position.set(0, y - w / 8, z); parent.add(m)
  const g = c.getContext('2d'), R = 112
  const dial = (x, y, title, a0, a1, n, big, lab, val, unit) => {
    g.save(); g.translate(x, y); g.fillStyle = '#08090a'; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill(); g.lineWidth = 7; g.strokeStyle = '#4b4e52'; g.stroke()
    g.strokeStyle = g.fillStyle = '#eceade'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '600 24px Arial'
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n, B = i % big === 0; g.lineWidth = B ? 5 : 2; g.beginPath(); g.moveTo(Math.sin(a) * R * 0.92, -Math.cos(a) * R * 0.92); g.lineTo(Math.sin(a) * R * (B ? 0.76 : 0.84), -Math.cos(a) * R * (B ? 0.76 : 0.84)); g.stroke(); if (B) g.fillText(lab(i), Math.sin(a) * R * 0.58, -Math.cos(a) * R * 0.58) }
    g.font = '500 17px Arial'; g.fillStyle = '#a8a69a'; g.fillText(title, 0, R * 0.3); if (unit) g.fillText(unit, 0, R * 0.48)
    const a = a0 + (a1 - a0) * Math.max(0, Math.min(1, val)); g.strokeStyle = '#fff'; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(-Math.sin(a) * 18, Math.cos(a) * 18); g.lineTo(Math.sin(a) * R * 0.8, -Math.cos(a) * R * 0.8); g.stroke(); g.fillStyle = '#2a2c30'; g.beginPath(); g.arc(0, 0, 10, 0, 7); g.fill(); g.restore()
  }
  return f => {
    g.fillStyle = '#1d1f22'; g.fillRect(0, 0, 1024, 256)
    dial(128, 128, 'km/h', 0.4, 5.9, 25, 5, i => Math.round(i * max / 25), f.v * 3.6 / max)
    dial(384, 128, 'výška', 0, 6.2832, 10, 1, i => (i < 10 ? i : ''), f.alt / 1000 % 1, Math.floor(f.alt / 1000) + ' km')
    dial(640, 128, 'm/s', -Math.PI * 0.5 - 2.4, -Math.PI * 0.5 + 2.4, 10, 1, i => Math.abs(i - 5) * vmax / 5, (Math.max(-1, Math.min(1, f.vario / vmax)) + 1) / 2, 'stoupání')
    const h = ((f.heading % 6.2832) + 6.2832) % 6.2832; dial(896, 128, 'kurz', 0, 6.2832, 12, 3, i => ['S', 'V', 'J', 'Z', ''][i / 3], h / 6.2832)
    t.needsUpdate = true
  }
}
