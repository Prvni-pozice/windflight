// plane-model.js — motorová letadla ze stejné stavebnice jako větroně: závodní
// speciál (Edge 540) a stíhačka F-15. Bez stažených modelů a bez cizích značek.
// Nos míří na −z, počátek je v místě, kterým letadlo létá (pos).
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { V, css, skin, smoothN, curveAt, arc, foil, canvasTex, openTop, makePanel, workshop } from './model-kit.js'
import { flame, vapour, propDisc } from './plane-fx.js'

/**
 * Nosná plocha mezi dvěma řezy { x, y, z = náběžná hrana, c = hloubka, th }; a–b = část
 * hloubky (křidélko), flip = svislá plocha. Vrací plášť s otočným bodem v hinge.
 */
function panel(keys, { a = 0, b = 1, side = 1, hinge, upright, n = 9, uv, cam = 0 } = {}) {
  const L = keys.map(k => foil(k.c, k.th, cam, a, b, n).map(([q, y]) => (upright ? V(side * (k.x + y), k.y, k.z + q) : V(side * k.x, k.y + y, k.z + q))))
  if ((side < 0) !== !!upright) L.reverse()
  if (hinge) for (const l of L) for (const p of l) p.sub(hinge)
  return skin(L, { uv: uv && (p => uv(hinge ? p.clone().add(hinge) : p)) })
}
const mix = (p, q, t) => Object.fromEntries(Object.keys(p).map(k => [k, p[k] + (q[k] - p[k]) * t]))

/** Pilot s přilbou; do kabiny se při pohledu zevnitř nekreslí. */
function crew(add, flat, z, y, k, suit, helmet, visor, into) {
  const at = (g, m) => { g.scale(k, k, k); g.translate(0, y, z); add(g, m, into) }
  const torso = new THREE.CapsuleGeometry(0.16, 0.26, 6, 14); torso.scale(1.15, 1, 0.8); torso.rotateX(-0.25); at(torso, flat(suit))
  for (const s of [-1, 1]) { const arm = new THREE.CapsuleGeometry(0.055, 0.3, 4, 8); arm.rotateX(1.1); arm.translate(s * 0.2, -0.02, -0.16); at(arm, flat(suit)) }
  const head = new THREE.SphereGeometry(0.135, 22, 16); head.scale(0.95, 1.05, 1.08); head.translate(0, 0.38, -0.01); at(head, helmet)
  const vis = new THREE.SphereGeometry(0.139, 18, 10, Math.PI * 0.1, Math.PI * 0.8, 1.1, 0.75); vis.rotateY(Math.PI); vis.translate(0, 0.38, -0.012); at(vis, visor)
}

/** Sklo kabiny: řezy přes otvor cab, base = kde stojí na trupu, bow = výška bubliny. */
function bubble(B, cab, rim, bow, wide = 1.02, n = 28) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, z = cab[0] + (cab[1] - cab[0]) * t, k = curveAt(B, z), base = k[2] * rim - 0.02, wy = base / (k[2] || 1), w = k[1] * Math.sqrt(Math.max(0.05, 1 - wy * wy * 0.8)), up = k[2] - base + bow(t)
    return Array.from({ length: 21 }, (_, q) => { const a = q / 20 * Math.PI, c = Math.cos(a); return V(Math.sign(c) * Math.abs(c) ** 0.8 * w * wide, base + Math.sin(a) ** 0.85 * Math.max(0.02, up), z) })
  })
}
const tube = (pts, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 36, r, 6)

/** Trup po půlkách (každá má svou stranu malby) s otvorem kabiny; ybox = výška, kterou malba pokrývá. */
function hull(B, cab, rim, y0, yh, rows = 72) {
  const Z0 = B[0][0], ZL = B.at(-1)[0] - Z0, N = 44, half = N / 2 + 1
  const loops = Array.from({ length: rows + 1 }, (_, i) => arc(Z0 + ZL * i / rows, curveAt(B, Z0 + ZL * i / rows), N + 1, 0.5, 2.5))
  const uv = r => p => [(p.z - Z0) / ZL, 1 - ((r ? 0 : 0.5) + 0.5 * Math.min(0.996, Math.max(0.004, (p.y - y0) / yh)))]
  const top = z => (z <= cab[0] || z >= cab[1] ? 9 : curveAt(B, z)[2] * rim + 0.02)
  return mergeGeometries([loops.map(l => l.slice(0, half)), loops.map(l => l.slice(half - 1))].map((l, i) => smoothN(openTop(skin(l, { closed: false, caps: false, uv: uv(!!i) }), top))))
}

/** Vnitřek kabiny: vana, kryt desky, budíky, páka. */
function cockpit({ add, flat, pivot }, root, inner, B, cab, rim, pz, top, max, vmax, wide) {
  const K = curveAt(B, pz), w = K[1] * 0.93, dark = flat(0x17191c), grey = flat(0x4d5259)
  const tub = Array.from({ length: 12 }, (_, i) => { const z = cab[0] + 0.05 + (cab[1] - cab[0]) * i / 11; return arc(z, curveAt(B, z).map((v, i) => (i && i < 4 ? v * 0.94 : v)), 24, 1, 2) })
  add(smoothN(skin(tub, { closed: false, caps: false })), grey, inner, false)
  const co = Array.from({ length: 7 }, (_, i) => {
    const t = i / 6, z = cab[0] - 0.06 + (pz + 0.1 - cab[0]) * t, k = curveAt(B, z), y0 = k[2] * rim - 0.03, up = Math.max(0.01, k[2] + (top + 0.03 - k[2]) * t * t * (3 - 2 * t) - y0) // vpředu navazuje na trup
    return Array.from({ length: 21 }, (_, q) => { const a = q / 20 * Math.PI, c = Math.cos(a); return V(Math.sign(c) * Math.abs(c) ** 0.75 * k[1] * 0.95, y0 + Math.sin(a) ** 0.6 * up, z) })
  })
  add(smoothN(skin(co, { closed: false, caps: false })), dark)
  const h = new THREE.Shape(), y0 = K[2] * rim - 0.04; h.moveTo(-w, y0); h.quadraticCurveTo(-w * 0.95, top + 0.02, -w * 0.6, top + 0.02); h.lineTo(w * 0.6, top + 0.02); h.quadraticCurveTo(w * 0.95, top + 0.02, w, y0); h.lineTo(w * 0.85, top - 0.6); h.lineTo(-w * 0.85, top - 0.6); h.closePath()
  const f = new THREE.ShapeGeometry(h, 10); f.translate(0, 0, pz); add(f, dark, inner, false)
  root.userData.panel = makePanel(inner, pz + 0.008, w * wide, top + 0.005, max, vmax)
  const st = root.userData.stick = pivot(0, top - 0.5, pz + 0.44), g = new THREE.CylinderGeometry(0.012, 0.015, 0.3, 8); g.translate(0, 0.15, 0); add(g, flat(0xb8bcc2), st)
  const k = new THREE.CapsuleGeometry(0.022, 0.07, 4, 10); k.translate(0, 0.32, 0); add(k, dark, st)
}

// ── Edge 540 ─────────────────────────────────────────────────────────
const EDGE = [
  [-2.62, 0.3, 0.24, -0.34, 2.2], [-2.45, 0.42, 0.33, -0.46, 2.4], [-1.95, 0.475, 0.4, -0.5, 2.7], [-1.2, 0.465, 0.43, -0.5, 2.6], [-0.4, 0.42, 0.45, -0.49, 2.4],
  [0.5, 0.35, 0.44, -0.43, 2.2], [1.4, 0.245, 0.35, -0.3, 2.1], [2.3, 0.14, 0.24, -0.15, 2], [3.05, 0.05, 0.16, -0.02, 2],
]
function edgePaint(Z0, ZL, body, acc) {
  return canvasTex(2048, 1024, g => {
    for (const right of [0, 1]) {
      g.save(); g.translate(0, right * 512); g.beginPath(); g.rect(0, 0, 2048, 512); g.clip()
      const X = z => (z - Z0) / ZL * 2048, Y = y => 512 - (y + 0.52) * 512
      g.fillStyle = body; g.fillRect(0, 0, 2048, 512)
      // žlutý hřbet a stříbrný klín od motoru k ocasu, mezi nimi tenká červená linka
      g.fillStyle = '#c9ced6'; g.beginPath(); g.moveTo(0, Y(-0.12)); g.bezierCurveTo(X(-1.4), Y(-0.1), X(0), Y(-0.02), X(3.1), Y(0.2)); g.lineTo(X(3.1), Y(0.1)); g.bezierCurveTo(X(0.6), Y(-0.2), X(-1), Y(-0.36), 0, Y(-0.34)); g.fill()
      g.fillStyle = acc; g.beginPath(); g.moveTo(0, 0); g.lineTo(X(-2.05), 0); g.bezierCurveTo(X(-1.9), Y(0.2), X(-1.6), Y(0.06), X(-0.9), Y(0.03)); g.bezierCurveTo(X(-1.8), Y(0), X(-2.2), Y(-0.04), 0, Y(-0.06)); g.fill()
      g.strokeStyle = '#d3222a'; g.lineWidth = 15; g.beginPath(); g.moveTo(0, Y(-0.09)); g.bezierCurveTo(X(-1.4), Y(-0.06), X(0), Y(0.02), X(3.1), Y(0.22)); g.stroke()
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'italic 900 165px "Arial Narrow",Arial,sans-serif'
      g.save(); g.translate(X(0.98), Y(0.1)); if (right) g.scale(-1, 1); g.scale(1.25, 1); g.fillText('26', 0, 0); g.restore()
      g.font = '700 62px "Arial Narrow",Arial,sans-serif'; g.save(); g.translate(X(1.78), Y(0.13)); if (right) g.scale(-1, 1); g.scale(1.3, 1); g.fillText('OK-WFR', 0, 0); g.restore()
      g.restore()
    }
  })
}
const EH = 3.71 // polovina rozpětí
const edgeWing = (body, acc) => canvasTex(2048, 512, g => { // shora: levý konec vlevo, náběžná hrana nahoře
  const X = x => 1024 + x / (2 * EH + 0.1) * 2048
  g.fillStyle = body; g.fillRect(0, 0, 2048, 512)
  for (const s of [-1, 1]) {
    g.fillStyle = acc; g.beginPath(); g.moveTo(X(s * 1.5), 0); g.lineTo(X(s * 2.6), 0); g.lineTo(X(s * 3.5), 512); g.lineTo(X(s * 2.4), 512); g.fill()
    g.fillStyle = '#c9ced6'; g.beginPath(); g.moveTo(X(s * 2.75), 0); g.lineTo(X(s * 4), 0); g.lineTo(X(s * 4), 512); g.lineTo(X(s * 3.65), 512); g.fill()
    g.fillStyle = '#d3222a'; g.beginPath(); g.moveTo(X(s * 2.62), 0); g.lineTo(X(s * 2.73), 0); g.lineTo(X(s * 3.63), 512); g.lineTo(X(s * 3.52), 512); g.fill()
  }
  g.fillStyle = '#fff'; g.font = 'italic 900 300px "Arial Narrow",Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('26', X(-1.35), 230)
})

function edge(root, inner, W, { body, accent, ghost }) {
  const { mat, paint, flat, solid, add, pivot } = W, Z0 = EDGE[0][0], ZL = EDGE.at(-1)[0] - Z0, cab = [-0.72, 1.2], rim = 0.5
  const skinM = paint(ghost ? { color: body } : { map: edgePaint(Z0, ZL, css(body), css(accent)) }), wingM = paint(ghost ? { color: body } : { map: edgeWing(css(body), css(accent)) })
  const navy = solid(body), acc = solid(accent), red = solid(0xd3222a), dark = flat(0x15171a), metal = solid(0xb9bec6)
  add(hull(EDGE, cab, rim, -0.52, 1), skinM)
  { // čelo motoru s otvory chlazení, výfuky
    const f = EDGE[0], ring = arc(f[0], f, 40); add(smoothN(skin([ring, ring.map(p => p.clone().multiplyScalar(0.55).setZ(f[0] - 0.05))], { caps: false })), acc)
    for (const s of [-1, 1]) { const o = new THREE.SphereGeometry(0.1, 16, 10); o.scale(0.95, 1.15, 0.35); o.translate(s * 0.215, -0.03, f[0] - 0.015); add(o, dark) }
    for (const s of [-1, 1]) { const e = new THREE.CylinderGeometry(0.035, 0.035, 0.3, 10); e.rotateX(1.05); e.translate(s * 0.17, -0.53, -1.55); add(e, metal) }
  }
  // sklo a rám
  const gl = bubble(EDGE, cab, rim, t => 0.34 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.82) ** 0.8)
  const glass = mat(THREE.MeshPhysicalMaterial, { color: 0xbcd0de, transparent: true, opacity: 0.24, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false }, 'glass')
  const canopy = add(smoothN(skin(gl, { closed: false, caps: false })), glass, inner, false)
  add(mergeGeometries([tube(gl[9], 0.013), ...[0, 20].map(q => tube(gl.filter((_, i) => i % 3 === 0 || i === gl.length - 1).map(l => l[q]), 0.015))]), navy)
  const ext = new THREE.Group(); inner.add(ext)
  if (!ghost) {
    crew(add, flat, 0.42, 0.08, 1, 0x1d2a44, solid(0xf4f5f7), solid(0x1a1c20), ext)
    const b = new THREE.BoxGeometry(0.42, 0.55, 0.07); b.rotateX(-0.3); b.translate(0, 0.02, 0.62); add(b, dark)
    cockpit(W, root, inner, EDGE, cab, rim, -0.3, 0.32, 500, 40, 1.55)
  }

  // ── křídlo: skoro přes celé rozpětí křidélka ──
  const root0 = { x: 0.1, y: -0.2, z: -1.02, c: 1.62, th: 0.155 }, tip0 = { x: EH - 0.06, y: -0.2, z: -0.72, c: 0.86, th: 0.13 }, at = x => mix(root0, tip0, (x - 0.1) / (EH - 0.16))
  const uv = p => [0.5 + p.x / (2 * EH + 0.1), Math.min(0.99, Math.max(0.01, (p.z + 1.05) / 1.75))], H = 0.73, a0 = 0.62, a1 = EH - 0.12, parts = [], ail = []
  for (const s of [-1, 1]) {
    const rnd = [0.55, 0.85, 1].map(t => { const k = at(EH - 0.06), q = Math.sqrt(1 - (t * 0.94) ** 2); return { ...k, x: EH - 0.06 + t * 0.06, z: k.z + k.c * (1 - q) * 0.12, c: k.c * (1 - (1 - q) * 0.2), th: k.th * q } })
    parts.push(panel([at(0.1), at(a0)], { side: s, uv }), panel([at(a0), at(2.2), at(a1)], { b: H, side: s, uv }), panel([at(a1), at(EH - 0.06), ...rnd], { side: s, uv }))
    const p0 = at(a0 + 0.012), p1 = at(a1 - 0.012), h = V(s * (p0.x + p1.x) / 2, -0.2, (p0.z + p0.c * H + p1.z + p1.c * H) / 2), p = pivot(h.x, h.y, h.z)
    add(smoothN(panel([p0, p1], { a: H + 0.012, side: s, hinge: h, uv, n: 5 })), wingM, p)
    ail.push({ p, s, ax: V(s * (p1.x - p0.x), 0, p1.z + p1.c * H - p0.z - p0.c * H).normalize().multiplyScalar(s) })
    const sp = new THREE.BoxGeometry(0.02, 0.12, 0.16); sp.translate(s * 2.3, -0.36, 0.28); add(sp, acc) // vyvážení křidélek
  }
  add(smoothN(mergeGeometries(parts)), wingM)

  // ── ocas ──
  const f0 = { x: 0, y: 0.12, z: 2.02, c: 1.2, th: 0.09 }, f1 = { x: 0, y: 1.3, z: 2.55, c: 0.72, th: 0.08 }, rh = V(0, 0, 2.72), rud = pivot(0, 0, rh.z)
  add(smoothN(panel([f0, f1], { b: 0.56, upright: true })), navy)
  add(smoothN(panel([{ ...f0, y: -0.06 }, f0, f1], { a: 0.57, upright: true, hinge: rh, n: 5 })), acc, rud)
  const eh = V(0, 0.12, 2.68), elev = pivot(0, eh.y, eh.z)
  for (const s of [-1, 1]) {
    const e0 = { x: 0.05, y: 0.12, z: 2.12, c: 0.98, th: 0.09 }, e1 = { x: 1.22, y: 0.12, z: 2.34, c: 0.62, th: 0.08 }
    add(smoothN(panel([e0, e1], { b: 0.55, side: s })), navy); add(smoothN(panel([e0, e1], { a: 0.56, side: s, hinge: eh, n: 5 })), acc, elev)
  }

  // ── podvozek: pružné nohy a kapkové kryty kol ──
  for (const s of [-1, 1]) {
    const leg = Array.from({ length: 7 }, (_, i) => { const t = i / 6, x = 0.24 + 0.64 * t, y = -0.44 - 0.53 * t ** 1.25; return foil(0.2 - 0.06 * t, 0.16, 0, 0, 1, 6).map(([q, d]) => V(s * x, y + d, -1.28 + q)) }); if (s < 0) leg.reverse(); add(smoothN(skin(leg)), acc)
    const sp = arc(0, [0, 1, 1, -1, 2], 20), pant = Array.from({ length: 13 }, (_, i) => { const t = i / 12, r = 1.42 * Math.sqrt(t + 0.0015) * (1.02 - t) ** 0.8; return sp.map(p => V(s * 0.9 + p.x * 0.125 * r, -0.985 + p.y * 0.18 * r, -1.58 + t * 1.0)) }); add(smoothN(skin(pant)), red)
    const w = new THREE.CylinderGeometry(0.155, 0.155, 0.09, 20); w.rotateZ(Math.PI / 2); w.translate(s * 0.9, -1.045, -1.24); add(w, dark)
  }
  { const k = new THREE.CylinderGeometry(0.06, 0.06, 0.05, 14); k.rotateZ(Math.PI / 2); k.translate(0, -0.24, 2.92); add(k, dark); const t = new THREE.CylinderGeometry(0.014, 0.02, 0.26, 6); t.rotateX(0.7); t.translate(0, -0.12, 2.82); add(t, metal) }

  // ── vrtule ──
  const prop = pivot(0, -0.04, -2.76), sp = Array.from({ length: 10 }, (_, i) => { const t = i / 9; return arc(-0.36 * (1 - t) + 0.12, [0, Math.max(0.004, 0.19 * Math.sqrt(1 - (1 - t) ** 2.2)), Math.max(0.004, 0.19 * Math.sqrt(1 - (1 - t) ** 2.2)), -Math.max(0.004, 0.19 * Math.sqrt(1 - (1 - t) ** 2.2)), 2], 24) })
  add(smoothN(skin(sp)), red, prop)
  const blades = new THREE.Group(); prop.add(blades)
  for (let b = 0; b < 3; b++) {
    const l = Array.from({ length: 9 }, (_, i) => { const t = i / 8, r = 0.12 + 0.88 * t, c = (0.1 + 0.11 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.8)) * (t > 0.9 ? 0.75 : 1), tw = 1.05 - 0.75 * t; return foil(c, 0.13 - 0.06 * t, 0.02, 0, 1, 6).map(([q, d]) => V((q - c / 2) * Math.cos(tw) - d * Math.sin(tw), r, (q - c / 2) * Math.sin(tw) + d * Math.cos(tw))) })
    const g = smoothN(skin(l)); g.rotateZ(b * Math.PI * 2 / 3); add(g, dark, blades)
  }

  const disc = propDisc(1.0); disc.position.set(0, -0.04, -2.78)
  root.userData.fx = new THREE.Group().add(disc)
  root.userData.tips = [-1, 1].map(s => V(s * EH, -0.2, 0.1))
  root.userData.smoke = [V(0, -0.55, -1.3)]
  root.userData.eye = V(0, 0.56, 0.36)
  let spin = 0
  root.userData.move = (roll, pitch, inside) => {
    for (const a of ail) a.p.quaternion.setFromAxisAngle(a.ax, a.s * roll * -0.4)
    elev.rotation.x = pitch * 0.4; rud.rotation.y = -roll * 0.15; root.userData.stick?.rotation.set(-pitch * 0.25, 0, -roll * 0.3)
    ext.visible = !inside; canopy.material.opacity = ghost ? 0.3 : inside ? 0.04 : 0.24
  }
  /** Co se hýbe s motorem: vrtule se od jistých otáček slije v kotouč. */
  root.userData.run = (g, dt) => {
    const rev = 0.25 + 0.75 * g.rpm; spin += rev * 46 * dt; prop.rotation.z = -spin
    blades.visible = rev < 0.4; disc.material.uniforms.uK.value = rev; disc.material.uniforms.uA.value = spin
  }
}

// ── F-15 ─────────────────────────────────────────────────────────────
const EAGLE = [
  [-9.62, 0.03, -0.1, -0.16, 2], [-9.1, 0.19, 0.06, -0.31, 2], [-8.2, 0.42, 0.26, -0.52, 2], [-7.2, 0.6, 0.44, -0.67, 2.1], [-6.2, 0.7, 0.6, -0.75, 2.2], [-5.2, 0.76, 0.72, -0.79, 2.4],
  [-4.2, 0.84, 0.83, -0.81, 2.6], [-3, 1.02, 0.86, -0.84, 3], [-1.6, 1.42, 0.82, -0.88, 3.8], [0.4, 1.72, 0.76, -0.9, 4.6], [3.2, 1.74, 0.68, -0.9, 4.6], [5.8, 1.62, 0.56, -0.84, 4], [7.7, 1.4, 0.42, -0.7, 3.4],
]
const ZF = 9.75, XF = 6.6 // rozsah malby shora
const eaglePaint = (a, b) => canvasTex(1024, 1536, g => { // pohled shora: nos nahoře
  const X = x => 512 + x / XF * 506, Z = z => (z + ZF) / (2 * ZF) * 1536
  g.fillStyle = a; g.fillRect(0, 0, 1024, 1536)
  // dva odstíny šedé ve velkých měkkých skvrnách
  g.fillStyle = b; g.filter = 'blur(9px)'
  for (const [x, z, w, h, r] of [[0.2, -6.4, 1.1, 2.1, 0.2], [-1.4, -1.6, 1.9, 1.5, -0.5], [1.7, 1.6, 2, 1.7, 0.6], [-4.3, 2.9, 1.7, 1.2, 0.5], [4.7, 3.6, 1.6, 1.3, -0.4], [-1.2, 5.1, 1.5, 1.5, 0.3], [2.6, 7.6, 1.5, 1.3, 0.2], [-3.4, 8.2, 1.4, 1, -0.3]]) {
    g.beginPath(); for (let i = 0; i <= 40; i++) { const a = i / 40 * Math.PI * 2, k = 1 + 0.24 * Math.sin(a * 3 + x * 5) + 0.13 * Math.sin(a * 5 + z * 3), c = Math.cos(a) * w * k, d = Math.sin(a) * h * k; g.lineTo(X(x + c * Math.cos(r) - d * Math.sin(r)), Z(z + c * Math.sin(r) + d * Math.cos(r))) } g.fill()
  }
  g.filter = 'none'
  g.strokeStyle = 'rgba(28,34,42,.3)'; g.lineWidth = 1.4 // spáry plechů
  for (const z of [-8.3, -7.35, -4, -3.1, -1.9, -0.6, 0.9, 2.3, 3.8, 5.2, 6.4, 7.3]) { g.beginPath(); g.moveTo(X(-1.95), Z(z)); g.lineTo(X(1.95), Z(z)); g.stroke() }
  for (const x of [-1.95, -0.85, 0.85, 1.95]) { g.beginPath(); g.moveTo(X(x), Z(-3)); g.lineTo(X(x), Z(8.6)); g.stroke() }
  for (const s of [-1, 1]) for (const x of [2.9, 4.1, 5.3]) { g.beginPath(); g.moveTo(X(s * x), Z(x - 2.6)); g.lineTo(X(s * x), Z(5.4)); g.stroke() }
  g.fillStyle = 'rgba(26,30,36,.55)'; for (const s of [-1, 1]) g.fillRect(X(s * 0.78) - 30, Z(6.5), 60, 70) // ohořelý plech nad motory
  g.fillStyle = 'rgba(38,46,56,.85)'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 54px "Arial Narrow",Arial,sans-serif'; g.fillText('WF 015', X(-4), Z(3.6))
})

function eagle(root, inner, W, { body, accent, ghost }) {
  const { mat, paint, flat, solid, add, pivot } = W, cab = [-6.95, -3.85], rim = 0.6
  const uv = p => [0.5 + p.x / XF * 0.494, Math.min(0.995, Math.max(0.005, (p.z + ZF) / (2 * ZF)))]
  const M = paint(ghost ? { color: body } : { map: eaglePaint(css(body), css(accent)), roughness: 0.55, metalness: 0.15, clearcoat: 0.25, clearcoatRoughness: 0.5 })
  const grey = solid(body), dark = flat(0x14161a), steel = solid(0x5b5f66), burnt = solid(0x3b3a3c), white = solid(0xe9ebee), all = []
  const top = g => { // malba se promítá shora na všechno
    const p = g.attributes.position, t = g.attributes.uv; for (let i = 0; i < p.count; i++) t.setXY(i, ...uv(V(p.getX(i), 0, p.getZ(i)))); return g
  }
  all.push(top(hull(EAGLE, cab, rim, -1, 2, 84)))

  for (const s of [-1, 1]) {
    // vstup vzduchu: hranatý tubus se zkoseným čelem, uvnitř tma; dozadu přechází v bok trupu a nosník ocasu
    const duct = [[-4.25, 0.5, 0.72, -0.88, 7], [-3, 0.52, 0.76, -0.95, 7], [-1, 0.52, 0.76, -0.98, 6], [2, 0.5, 0.66, -0.94, 5], [5, 0.42, 0.5, -0.72, 4], [7.2, 0.27, 0.34, -0.34, 3], [9.1, 0.13, 0.2, -0.1, 2.4]]
    const box = Array.from({ length: 30 }, (_, i) => { const z = -4.25 + 13.35 * i / 29, k = curveAt(duct, z), cx = 1.44 + 0.36 * Math.max(0, Math.min(1, (z - 1) / 6)), rake = Math.max(0, 1 - i / 7); return arc(z, k, 28).map(p => V(s * (p.x + cx), p.y, p.z + rake * (0.72 - p.y) * 0.62)) })
    if (s < 0) box.forEach(l => l.reverse())
    all.push(top(smoothN(skin(box, { caps: false }))))
    { const l = box[0], c = V(s * 1.44, -0.08, 0), into = l.map(p => p.clone().sub(c).multiplyScalar(0.93).add(c)), deep = into.map(p => V(p.x, p.y, p.z + 1.5)); add(smoothN(skin([l, into, deep], { caps: false })), grey, inner, false); add(smoothN(skin([deep, deep.map(p => V(c.x, c.y, p.z))], { caps: false })), dark, inner, false) }

    // křídlo: 45° šíp, uťatý konec; klapka u trupu a křidélko
    const w0 = { x: 1.5, y: 0.52, z: -1.15, c: 6.75, th: 0.05 }, w1 = { x: 6.15, y: 0.4, z: 3.35, c: 2.15, th: 0.032 }, w2 = { x: 6.52, y: 0.39, z: 4.2, c: 1.15, th: 0.02 }, w = x => mix(w0, w1, (x - 1.5) / 4.65), H = 0.8
    all.push(panel([w(1.5), w(3.9)], { side: s, uv }), panel([w(3.9), w(5.7)], { b: H, side: s, uv }), panel([w(5.7), w1, w2], { side: s, uv }))
    const p0 = w(3.92), p1 = w(5.68), h = V(s * 4.8, (p0.y + p1.y) / 2, (p0.z + p0.c * H + p1.z + p1.c * H) / 2), p = pivot(h.x, h.y, h.z)
    add(smoothN(panel([p0, p1], { a: H + 0.01, side: s, hinge: h, uv, n: 5 })), M, p); (root.userData.ail ??= []).push({ p, s })

    // svislá ocasní plocha s kormidlem a váleček na špičce
    const f0 = { x: 1.98, y: 0.28, z: 4.7, c: 3.3, th: 0.05 }, f1 = { x: 2.02, y: 3.3, z: 7.35, c: 1.15, th: 0.04 }, f = y => mix(f0, f1, (y - 0.28) / 3.02)
    all.push(panel([f0, f(0.7)], { side: s, upright: true, uv }), panel([f(0.7), f(2.3)], { b: 0.72, side: s, upright: true, uv }), panel([f(2.3), f1], { side: s, upright: true, uv }))
    const r0 = f(0.72), r1 = f(2.28), rh = V(s * 2, 0, r0.z + r0.c * 0.73), rp = pivot(rh.x, 0, rh.z); add(smoothN(panel([r0, r1], { a: 0.73, side: s, upright: true, hinge: rh, uv, n: 5 })), M, rp); (root.userData.rud ??= []).push({ p: rp, ax: V(0, 1.58, r1.z + r1.c * 0.73 - rh.z).normalize() })
    const pod = new THREE.CapsuleGeometry(s < 0 ? 0.085 : 0.05, 0.75, 6, 12); pod.rotateX(Math.PI / 2); pod.translate(s * 2.02, 3.34, 7.95); add(pod, grey)

    // plovoucí vodorovná ocasní plocha se zubem na náběžné hraně
    const sh = V(s * 2.0, 0.02, 8.1), sp = pivot(sh.x, sh.y, sh.z), t0 = { x: 2.0, y: 0.02, z: 6.45, c: 3.1, th: 0.045 }, t1 = { x: 2.95, y: 0.02, z: 7.45, c: 2.3, th: 0.045 }, t2 = { x: 2.98, y: 0.02, z: 7.12, c: 2.62, th: 0.04 }, t3 = { x: 4.28, y: 0.02, z: 8.55, c: 1.2, th: 0.035 }
    add(smoothN(panel([t0, t1, t2, t3], { side: s, hinge: sh, uv })), M, sp); (root.userData.stab ??= []).push(sp)

    // motor: trubka, lamely trysky a rozpálený vnitřek
    const N = [[6.6, 0.6], [7.7, 0.6], [8.3, 0.56], [8.95, 0.44]], ring = (z, r) => arc(z, [0, r, r, -r, 2], 30).map(p => p.add(V(s * 0.78, -0.13, 0)))
    add(smoothN(skin(N.slice(0, 2).map(([z, r]) => ring(z, r)), { caps: false })), steel); add(smoothN(skin(N.slice(1).map(([z, r]) => ring(z, r).map((p, i) => (i % 2 ? p : p.clone().lerp(V(s * 0.78, -0.13, p.z), 0.05)))), { caps: false })), burnt)
    add(smoothN(skin([ring(8.95, 0.44), ring(8.4, 0.4), ring(7.6, 0.46)], { caps: false })), dark, inner, false)
  }
  add(mergeGeometries(all.map(g => (g.index ? smoothN(g) : g))), M)
  { const t = new THREE.ConeGeometry(0.018, 0.7, 6); t.rotateX(-Math.PI / 2); t.translate(0, -0.13, -9.9); add(t, steel) }

  add(smoothN(skin([-8.3, -8, -7.6, -7.2, -6.93].map((z, i) => arc(z, curveAt(EAGLE, z).map((v, q) => (q && q < 4 ? v * 1.006 : v)), 13, 0.5 - 0.08 - i * 0.035, 0.5 + 0.08 + i * 0.035)), { closed: false, caps: false })), flat(0x2b323b)) // matný pruh před sklem

  // ── kabina ──
  const gl = bubble(EAGLE, cab, rim, t => 0.62 * Math.sin(Math.min(1, t * 1.3) * Math.PI * 0.86) ** 0.8, 0.98, 32)
  const glass = mat(THREE.MeshPhysicalMaterial, { color: 0xa9b9bf, transparent: true, opacity: 0.28, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false }, 'glass')
  const canopy = add(smoothN(skin(gl, { closed: false, caps: false })), glass, inner, false)
  add(mergeGeometries([tube(gl[8], 0.032), tube(gl[27], 0.03), ...[0, 20].map(q => tube(gl.filter((_, i) => i % 4 === 0).map(l => l[q]), 0.03))]), grey)
  const ext = new THREE.Group(); inner.add(ext)
  if (!ghost) {
    crew(add, flat, -5.42, 0.62, 1.12, 0x3c4433, white, dark, ext)
    const b = new THREE.BoxGeometry(0.55, 1.15, 0.16); b.rotateX(-0.25); b.translate(0, 0.62, -5.12); add(b, dark)
    cockpit(W, root, inner, EAGLE, cab, rim, -6.2, 0.74, 2500, 200, 1.4)
  }

  // ── podvozek (jen při pomalém letu nízko) ──
  const gear = pivot(0, 0, 0); gear.visible = false // vysune ho až run(); duch letí se zataženým
  for (const [x, z, r, y] of [[0, -4.9, 0.28, -0.75], [-1.45, 1.7, 0.42, -0.85], [1.45, 1.7, 0.42, -0.85]]) {
    const w = new THREE.CylinderGeometry(r, r, x ? 0.26 : 0.18, 22); w.rotateZ(Math.PI / 2); w.translate(x, -2.3 + r, z); add(w, dark, gear)
    const h = new THREE.CylinderGeometry(r * 0.5, r * 0.5, x ? 0.28 : 0.2, 14); h.rotateZ(Math.PI / 2); h.translate(x, -2.3 + r, z); add(h, white, gear)
    const l = 2.3 - r + y, g = new THREE.CylinderGeometry(0.06, 0.07, l, 10); g.translate(x * 0.94, y - l / 2, z); add(g, white, gear)
    const d = new THREE.BoxGeometry(0.03, 0.6, 0.9); d.translate(x + (x ? Math.sign(x) * 0.34 : 0.26), y - 0.35, z - 0.2); add(d, grey, gear)
  }

  const U = [-1, 1].map(s => { const f = flame(); f.position.set(s * 0.78, -0.13, 8.75); return f }), cone = vapour(); cone.position.set(0, 0, 1.2)
  let seen = 0 // první snímky se efekty kreslí s nulovou silou, ať se jejich shadery nepřekládají až u zvukové bariéry
  for (const o of [...U, cone]) o.frustumCulled = false
  root.userData.fx = new THREE.Group().add(...U, cone)
  root.userData.tips = [-1, 1].map(s => V(s * 6.5, 0.4, 5.2))
  root.userData.smoke = [-1, 1].map(s => V(s * 0.78, -0.13, 11))
  root.userData.eye = V(0, 1.1, -5.3)
  const { ail, rud, stab } = root.userData
  root.userData.move = (roll, pitch, inside) => {
    for (const a of ail) a.p.rotation.x = a.s * roll * 0.3
    stab.forEach((p, i) => { p.rotation.x = -pitch * 0.22 + (i ? 1 : -1) * roll * 0.12 })
    for (const r of rud) r.p.quaternion.setFromAxisAngle(r.ax, -roll * 0.18)
    root.userData.stick?.rotation.set(-pitch * 0.2, 0, -roll * 0.25)
    ext.visible = !inside; canopy.material.opacity = ghost ? 0.3 : inside ? 0.05 : 0.28
  }
  let down = 0
  root.userData.run = (g, dt, low) => {
    down += Math.max(-dt * 0.6, Math.min(dt * 0.6, (low ? 1 : 0) - down)); gear.visible = down > 0.02; gear.scale.y = Math.max(0.02, down); gear.position.y = -0.85 * (1 - gear.scale.y)
    for (const f of U) { f.visible = g.burner > 0.01 || seen < 4; f.material.uniforms.uK.value = g.burner; f.material.uniforms.uT.value += dt; f.scale.z = 0.55 + 0.45 * g.burner }
    // hrdlo vlhkého vzduchu kolem letadla těsně kolem rychlosti zvuku
    const k = Math.max(0, 1 - Math.abs(g.mach - 0.99) / 0.05) * Math.max(0, Math.min(1, (5500 - g.pos.y) / 1500)); cone.visible = k > 0.01 || seen < 4; seen++; cone.material.uniforms.uK.value = k; cone.material.uniforms.uT.value += dt
  }
}

/** @param look { type: 'edge' | 'f15', body, accent, ghost } */
export function buildPlaneModel({ type = 'edge', body, accent, ghost = false } = {}) {
  const root = new THREE.Group(), inner = new THREE.Group(); root.add(inner)
  const W = workshop(root, inner, { ghost, tint: body, metal: false })
  ;(type === 'f15' ? eagle : edge)(root, inner, W, { body, accent, ghost })
  W.finish()
  return root
}
