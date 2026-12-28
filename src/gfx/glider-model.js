// glider-model.js — větroně postavené z profilů (žádné stažené modely): trup,
// křídla se skutečným profilem, prosklená kabina s budíky, pilot. Každý typ
// má vlastní tvar — Blaník dopředu šípové křídlo a dvě sedadla, závodní
// speciál osmnáct metrů a winglety. Nos míří na −z.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { V, css, skin, smoothN, curveAt, arc, foil, canvasTex, openTop, makePanel, workshop } from './model-kit.js'

/** Tvary: rozpětí je v metrech od osy ke konci křídla; sweep = posun konce dozadu. */
const SHAPES = {
  standard: { half: 7.5, root: 0.98, tip: 0.4, sweep: 0.16, dihedral: 0.045, tail: 'T', reg: 'OK-1515', livery: 'nose' },
  blanik: { half: 8.1, root: 1.42, tip: 0.72, sweep: -0.62, dihedral: 0.05, tail: 'low', two: true, reg: 'OK-3890', livery: 'stripe', metal: true },
  orlik: { half: 8.0, root: 1.15, tip: 0.5, sweep: 0.1, dihedral: 0.045, tail: 'low', reg: 'OK-6204', livery: 'arrow' },
  vso10: { half: 7.5, root: 1.02, tip: 0.44, sweep: 0.12, dihedral: 0.04, tail: 'T', reg: 'OK-9010', livery: 'double' },
  racer: { half: 9.0, root: 0.86, tip: 0.27, sweep: 0.34, dihedral: 0.06, tail: 'T', winglet: true, reg: 'OK-1818', livery: 'dark' },
}
const ZC = -0.95 // náběžná hrana křídla u trupu

/** Trup: z, půlšířka, horní a dolní hrana, hranatost. */
const body = two => (two ? [
  [-3.95, 0.05, 0.02, -0.12, 2], [-3.7, 0.2, 0.12, -0.27, 2], [-3.2, 0.31, 0.22, -0.38, 2.1], [-2.4, 0.36, 0.3, -0.45, 2.2], [-1.2, 0.36, 0.36, -0.46, 2.2],
  [-0.2, 0.32, 0.38, -0.42, 2.1], [0.9, 0.23, 0.31, -0.27, 2], [2.2, 0.145, 0.23, -0.12, 2], [3.4, 0.1, 0.19, -0.03, 2], [4.3, 0.05, 0.16, 0.03, 2],
] : [
  [-3.55, 0.04, -0.03, -0.12, 2], [-3.35, 0.15, 0.06, -0.24, 2], [-2.95, 0.245, 0.14, -0.33, 2.05], [-2.3, 0.305, 0.22, -0.4, 2.1], [-1.5, 0.315, 0.31, -0.42, 2.15],
  [-0.7, 0.29, 0.37, -0.38, 2.1], [0.1, 0.22, 0.32, -0.28, 2], [1.0, 0.145, 0.24, -0.14, 2], [2.2, 0.11, 0.19, -0.06, 2], [3.4, 0.08, 0.16, -0.01, 2], [3.85, 0.04, 0.14, 0.02, 2],
])

function wingAt(S, s) { // řez křídla ve vzdálenosti s od osy
  const t = Math.max(0, s - 0.25) / (S.half - 0.25), e = Math.max(0, (t - 0.955) / 0.045), k = Math.sqrt(Math.max(0.0009, 1 - e * e))
  const taper = t < 0.62 ? S.root + (S.root * 0.72 + S.tip * 0.28 - S.root) * (t / 0.62) : (S.root * 0.72 + S.tip * 0.28) + (S.tip - (S.root * 0.72 + S.tip * 0.28)) * ((t - 0.62) / 0.38)
  const c = taper * (0.3 + 0.7 * k)
  return { c, le: ZC + S.sweep * t + taper * 0.3 * (1 - k), y: 0.2 + S.dihedral * s + 0.16 * t * t, th: (0.15 - 0.035 * t) * Math.max(0.25, k) }
}
function wingPart(S, side, s0, s1, a, b, n, hinge) {
  const L = []
  for (let i = 0; i <= n; i++) { const s = s0 + (s1 - s0) * (s1 > S.half - 0.01 ? Math.sin(i / n * Math.PI / 2) : i / n), w = wingAt(S, s); L.push(foil(w.c, w.th, 0.03, a, b, 11).map(([x, y]) => V(side * s, w.y + y, w.le + x))) }
  if (side < 0) L.reverse()
  if (hinge) for (const l of L) for (const p of l) p.sub(hinge)
  return skin(L, { uv: p => { const q = hinge ? p.clone().add(hinge) : p; return [0.5 + q.x / (2 * S.half + 0.2), Math.min(0.99, Math.max(0.01, (q.z + 1.8) / 2.4))] } })
}

function bodyPaint(S, Z0, ZL, base, acc) {
  return canvasTex(2048, 512, g => {
    for (const right of [0, 1]) {
      g.save(); g.translate(0, right * 256)
      const X = z => (z - Z0) / ZL * 2048, Y = y => 256 - (y + 0.5) / 1.0 * 256
      g.beginPath(); g.rect(0, 0, 2048, 256); g.clip()
      g.fillStyle = base; g.fillRect(0, 0, 2048, 256); g.fillStyle = g.strokeStyle = acc
      if (S.livery === 'nose') { g.fillRect(0, 0, X(Z0 + 0.62), 256); g.fillRect(X(Z0 + 0.72), 0, 14, 256) } else if (S.livery === 'stripe') { g.beginPath(); g.moveTo(0, Y(-0.02)); g.lineTo(X(-1), Y(0.04)); g.lineTo(X(4.4), Y(0.13)); g.lineTo(X(4.4), Y(0.06)); g.lineTo(X(-1), Y(-0.1)); g.lineTo(0, Y(-0.2)); g.fill() } else if (S.livery === 'arrow') { g.beginPath(); g.moveTo(0, 0); g.lineTo(X(-2.9), 0); g.lineTo(X(-1.6), Y(-0.02)); g.lineTo(X(4), Y(0.1)); g.lineTo(X(-1.7), Y(-0.14)); g.lineTo(X(-2.8), 256); g.lineTo(0, 256); g.fill() } else if (S.livery === 'double') { for (const [o, w] of [[0, 26], [44, 9]]) { g.lineWidth = w; g.beginPath(); g.moveTo(0, Y(-0.1) + o); g.bezierCurveTo(X(-2), Y(-0.1) + o, X(-0.5), Y(0.02) + o * 0.7, X(4), Y(0.09) + o * 0.3); g.stroke() } } else { g.beginPath(); g.moveTo(0, Y(-0.12)); g.bezierCurveTo(X(-2), Y(-0.14), X(-0.6), Y(-0.12), X(1.2), Y(0.1)); g.lineTo(X(4), Y(0.14)); g.lineTo(X(4), 256); g.lineTo(0, 256); g.fill() }
      if (S.metal) { g.strokeStyle = 'rgba(30,35,45,.28)'; g.lineWidth = 2; for (let z = -3.4; z < 4; z += 0.55) { g.beginPath(); g.moveTo(X(z), 0); g.lineTo(X(z), 256); g.stroke() } g.fillStyle = 'rgba(30,35,45,.2)'; for (let z = -3.6; z < 4.2; z += 0.06) for (const y of [0.16, -0.24]) g.fillRect(X(z), Y(y), 2, 2) }
      g.fillStyle = S.livery === 'dark' ? '#d8dde6' : '#1b2230'; g.font = '700 44px "Arial Narrow",Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
      g.translate(X(1.45), Y(S.livery === 'dark' ? 0.0 : 0.045)); if (right) g.scale(-1, 1); g.scale(1.35, 1); g.fillText(S.reg, 0, 0)
      g.restore()
    }
  })
}
const wingPaint = (S, base, acc) => canvasTex(2048, 256, g => {
  const X = s => 1024 + s / (2 * S.half + 0.2) * 2048
  g.fillStyle = base; g.fillRect(0, 0, 2048, 256); g.fillStyle = acc
  for (const d of [-1, 1]) { const a = X(d * (S.half - 1.5)), b = X(d * (S.half + 0.1)); g.fillRect(Math.min(a, b), 0, Math.abs(b - a), 256); g.fillRect(X(d * (S.half - 1.95)) - 11, 0, 22, 256) }
  if (S.metal) { g.strokeStyle = 'rgba(30,35,45,.22)'; g.lineWidth = 1.6; for (let s = -S.half; s < S.half; s += 0.42) { g.beginPath(); g.moveTo(X(s), 0); g.lineTo(X(s), 256); g.stroke() } }
  g.strokeStyle = 'rgba(40,45,55,.28)'; g.lineWidth = 1.5 // brzdy na horní straně
  for (const d of [-1, 1]) g.strokeRect(X(d * (S.half * 0.42)) - 60, 122, 120, 9)
  g.fillStyle = '#1b2230'; g.font = '700 62px "Arial Narrow",Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
  const w = wingAt(S, S.half * 0.4)
  g.save(); g.translate(X(-S.half * 0.4), (w.le + w.c * 0.46 + 1.8) / 2.4 * 256); g.scale(1.1, 1); g.fillText(S.reg, 0, 0); g.restore()
})

/** @param look { type, body, accent, span, ghost } */
export function buildGliderModel({ type = 'standard', body: bc = 0xf2f4f6, accent = 0xd03a2c, ghost = false } = {}) {
  const S = SHAPES[type] || SHAPES.standard, root = new THREE.Group(), inner = new THREE.Group()
  root.add(inner)
  inner.position.y = -0.52 // kolo na zemi, když je kluzák „na zemi“ (pos.y = terén + 1,2)
  const { mat, paint, flat, solid, add, pivot, finish } = workshop(root, inner, { ghost, tint: bc, metal: S.metal })

  const B = body(S.two), Z0 = B[0][0], Z1 = B.at(-1)[0], ZL = Z1 - Z0
  const skinM = paint(ghost ? { color: bc } : { map: bodyPaint(S, Z0, ZL, css(bc), css(accent)) }), wingM = paint(ghost ? { color: bc } : { map: wingPaint(S, css(bc), css(accent)) })
  const plain = solid(bc), acc = solid(accent), dark = flat(0x1a1c20), grey = flat(0x5c6169), metal = solid(0xaab0b8)
  const cab = S.two ? [-3.3, -0.35] : [-2.95, -1.0] // kabina od–do

  // ── trup po půlkách, s otvorem kabiny ──
  const N = 40, half = N / 2 + 1, zs = Array.from({ length: 65 }, (_, i) => Z0 + ZL * i / 64)
  const loops = zs.map(z => arc(z, curveAt(B, z), N + 1, 0.5, 2.5))
  const uv = right => p => [(p.z - Z0) / ZL, 1 - ((right ? 0 : 0.5) + 0.5 * Math.min(0.996, Math.max(0.004, p.y + 0.5)))]
  const rim = z => { const t = (z - cab[0]) / (cab[1] - cab[0]); return t <= 0 || t >= 1 ? 9 : curveAt(B, z)[2] * 0.55 + 0.02 }
  add(mergeGeometries([loops.map(l => l.slice(0, half)), loops.map(l => l.slice(half - 1))].map((l, i) => smoothN(openTop(skin(l, { closed: false, caps: false, uv: uv(!!i) }), rim)))), skinM)

  // ── kabina ──
  const gl = [], nG = 26
  for (let i = 0; i <= nG; i++) {
    const t = i / nG, z = cab[0] + (cab[1] - cab[0]) * t, k = curveAt(B, z), base = k[2] * 0.55 - 0.02, up = k[2] - base + (S.two ? 0.3 : 0.26) * Math.sin(Math.min(1, t * 1.18) * Math.PI * 0.86) ** 0.75
    gl.push(Array.from({ length: 21 }, (_, q) => { const a = q / 20 * Math.PI, c = Math.cos(a), s = Math.sin(a), wy = (base / (k[2] || 1)), w = k[1] * Math.sqrt(Math.max(0.05, 1 - wy * wy * 0.8)); return V(Math.sign(c) * Math.abs(c) ** 0.8 * w * 1.02, base + s ** 0.85 * Math.max(0.02, up), z) }))
  }
  const glass = mat(THREE.MeshPhysicalMaterial, { color: 0xbcd0de, transparent: true, opacity: 0.24, roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false }, 'glass')
  const canopy = add(smoothN(skin(gl, { closed: false, caps: false })), glass, inner, false)
  const tube = (pts, r = 0.011) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 36, r, 6)
  const every = q => gl.filter((_, i) => i % 3 === 0 || i === nG).map(l => l[q])
  add(mergeGeometries([...(S.two ? [2, 13, nG] : [8, nG]).map(i => tube(gl[i])), tube(every(0), 0.014), tube(every(20), 0.014)]), S.metal ? metal : plain)
  const ext = new THREE.Group(); inner.add(ext) // z kabiny by překáželo
  if (!ghost) {
    const hull = zs.filter(z => z > cab[0] + 0.05 && z < cab[1] + 0.1).map(z => arc(z, curveAt(B, z).map((v, i) => (i && i < 4 ? v * 0.94 : v)), 24, 1, 2)) // vnitřní vana
    add(smoothN(skin(hull, { closed: false, caps: false })), grey, inner, false)
    for (const z of S.two ? [-1.75, -0.62] : [-1.32]) {
      const b = new THREE.BoxGeometry(0.4, 0.62, 0.07); b.rotateX(-0.42); b.translate(0, -0.02, z + 0.12); add(b, dark)
      const suit = z < -1 || !S.two ? 0x39485c : 0x6b3a2e
      const torso = new THREE.CapsuleGeometry(0.15, 0.28, 6, 14); torso.scale(1.1, 1, 0.8); torso.rotateX(-0.4); torso.translate(0, 0.0, z - 0.02); add(torso, flat(suit), ext)
      const legs = new THREE.CapsuleGeometry(0.075, 0.62, 4, 10); legs.rotateX(1.35); for (const s of [-1, 1]) add(legs.clone().translate(s * 0.1, -0.16, z - 0.5), flat(0x2f3a4a), ext)
      const head = new THREE.SphereGeometry(0.105, 20, 16); head.scale(0.92, 1.08, 1); head.translate(0, 0.33, z - 0.02); add(head, flat(0xd9a98a), ext)
      const hat = new THREE.SphereGeometry(0.112, 20, 10, 0, 6.2832, 0, 1.5); hat.translate(0, 0.36, z - 0.02); add(hat, flat(0xf0ece0), ext); const brim = new THREE.CylinderGeometry(0.17, 0.17, 0.012, 24); brim.translate(0, 0.372, z - 0.03); add(brim, flat(0xf0ece0), ext)
    }
    // přístrojová deska a páka
    const pz = S.two ? -2.62 : -2.12, co = [], K = curveAt(B, pz), PW = K[1] * 0.93, PY = K[2] * 0.55, PT = 0.1
    for (let i = 0; i <= 6; i++) { // kryt desky: od boku k boku, dopředu se svažuje pod čelní sklo
      const t = i / 6, z = pz - 0.62 + 0.66 * t, k = curveAt(B, z), w = k[1] * 0.95, y0 = k[2] * 0.55 - 0.03, up = Math.max(0.01, (PT + 0.03) * (0.35 + 0.65 * Math.sin(t * Math.PI / 2)) - y0)
      co.push(Array.from({ length: 21 }, (_, q) => { const a = q / 20 * Math.PI, c = Math.cos(a); return V(Math.sign(c) * Math.abs(c) ** 0.75 * w, y0 + Math.sin(a) ** 0.6 * up, z) }))
    }
    add(smoothN(skin(co, { closed: false, caps: false })), dark)
    { // čelo desky a noha s ovládáním pod ním
      const h = new THREE.Shape(); h.moveTo(-PW, PY - 0.05); h.quadraticCurveTo(-PW * 0.92, PT + 0.02, -PW * 0.55, PT + 0.02); h.lineTo(PW * 0.55, PT + 0.02); h.quadraticCurveTo(PW * 0.92, PT + 0.02, PW, PY - 0.05); h.lineTo(PW * 0.9, -0.09); h.lineTo(0.11, -0.13); h.lineTo(0.09, -0.4); h.lineTo(-0.09, -0.4); h.lineTo(-0.11, -0.13); h.lineTo(-PW * 0.9, -0.09); h.closePath()
      const g = new THREE.ShapeGeometry(h, 10); g.translate(0, 0, pz); add(g, dark, inner, false)
    }
    root.userData.panel = makePanel(inner, pz + 0.006, PW * 1.72)
    const st = root.userData.stick = pivot(0, -0.34, pz + 0.42); { const g = new THREE.CylinderGeometry(0.011, 0.014, 0.26, 8); g.translate(0, 0.13, 0); add(g, flat(0xb8bcc2), st); const k = new THREE.CapsuleGeometry(0.02, 0.06, 4, 10); k.translate(0, 0.28, 0); add(k, dark, st) }
  }

  // ── křídla s křidélky ──
  const parts = [], ail = [], H = 0.78, a0 = S.half * 0.6, a1 = S.half * 0.94
  for (const s of [-1, 1]) {
    parts.push(wingPart(S, s, 0.05, a0, 0, 1, 7), wingPart(S, s, a0, a1, 0, H, 5), wingPart(S, s, a1, S.half, 0, 1, 9))
    const w = wingAt(S, (a0 + a1) / 2), w0 = wingAt(S, a0), w1 = wingAt(S, a1), h = V(s * (a0 + a1) / 2, w.y + 0.01, w.le + w.c * H), p = pivot(h.x, h.y, h.z)
    add(smoothN(wingPart(S, s, a0 + 0.01, a1 - 0.01, H + 0.012, 1, 4, h)), wingM, p)
    ail.push({ p, s, ax: V(s * (a1 - a0), w1.y - w0.y, w1.le + w1.c * H - w0.le - w0.c * H).normalize().multiplyScalar(s) })
    if (S.winglet) {
      const l = [], e = wingAt(S, S.half - 0.12)
      for (let i = 0; i <= 6; i++) { const t = i / 6; l.push(foil(0.25 - 0.13 * t, 0.1, 0, 0, 1, 7).map(([x, q]) => V(s * (S.half - 0.12 + 0.1 * Math.sin(t * 1.5) + q), e.y + t * 0.46, e.le + 0.02 + t * 0.2 + x)).reverse()) }
      if (s < 0) l.forEach(o => o.reverse()); add(smoothN(skin(l)), acc)
    }
  }
  add(smoothN(mergeGeometries(parts)), wingM)

  // ── ocasní plochy ──
  const T = S.tail === 'T', fh = T ? 1.32 : 1.2, fz = Z1 - (S.two ? 1.15 : 0.98), fy = 0.08
  const fin = (a, b, hinge) => { const l = []; for (let i = 0; i <= 8; i++) { const t = i / 8, k = !T && t > 0.8 ? Math.sqrt(1 - ((t - 0.8) / 0.206) ** 2) : 1, c = (1.02 - 0.42 * t) * (0.45 + 0.55 * k); l.push(foil(c, 0.11 * Math.max(0.25, k), 0, a, b, 9).map(([q, x]) => V(x, fy + t * fh, fz + 0.4 * t + (1 - k) * 0.2 + q)).reverse()) } if (hinge) l.forEach(o => o.forEach(p => p.sub(hinge))); return skin(l) }
  const rh = V(0, fy, fz + 0.66), rud = pivot(0, rh.y, rh.z); add(smoothN(fin(0, 0.64)), plain); add(smoothN(fin(0.65, 1, rh)), acc, rud)
  const sy = T ? fy + fh - 0.02 : 0.2, sz = T ? fz + 0.36 : fz + 0.2, sh = S.two ? 1.7 : 1.3
  const stab = (s, a, b, hinge) => { const l = []; for (let i = 0; i <= 7; i++) { const t = i / 7, k = t > 0.86 ? Math.sqrt(1 - ((t - 0.86) / 0.145) ** 2) : 1, c = (0.58 - 0.2 * t) * (0.5 + 0.5 * k); l.push(foil(c, 0.1 * Math.max(0.2, k), 0, a, b, 8).map(([q, y]) => V(s * (0.01 + t * sh), sy + y, sz + 0.12 * t + q))) } if (s < 0) l.reverse(); if (hinge) l.forEach(o => o.forEach(p => p.sub(hinge))); return skin(l) }
  const eh = V(0, sy, sz + 0.4), elev = pivot(0, eh.y, eh.z)
  for (const s of [-1, 1]) { add(smoothN(stab(s, 0, 0.66)), plain); add(smoothN(stab(s, 0.67, 1, eh)), S.livery === 'dark' ? acc : plain, elev) }

  // ── kolo a ostruha ──
  { const w = new THREE.TorusGeometry(0.115, 0.055, 12, 24); w.rotateY(Math.PI / 2); w.translate(0, -0.48, -0.75); add(w, dark); const k = new THREE.TorusGeometry(0.05, 0.03, 8, 16); k.rotateY(Math.PI / 2); k.translate(0, -0.02, Z1 - 0.18); add(k, dark) }

  finish()

  root.userData.tips = [-1, 1].map(s => { const w = wingAt(S, S.half - 0.05); return V(s * S.half, w.y - 0.52 + (S.winglet ? 0.4 : 0), w.le + w.c) })
  root.userData.eye = V(0, 0.36 - 0.52, S.two ? -1.72 : -1.3)
  /** Výchylky kormidel −1…1 a pohled z kabiny (schová pilota). */
  root.userData.move = (roll, pitch, cockpit) => {
    for (const a of ail) a.p.quaternion.setFromAxisAngle(a.ax, a.s * roll * -0.32)
    elev.rotation.x = pitch * 0.3; rud.rotation.y = -roll * 0.22
    root.userData.stick?.rotation.set(-pitch * 0.2, 0, -roll * 0.25)
    ext.visible = !cockpit; canopy.material.opacity = ghost ? 0.3 : cockpit ? 0.05 : 0.24
  }
  return root
}
