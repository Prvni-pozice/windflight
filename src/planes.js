// planes.js — motorová letadla: akrobatický speciál ze závodů mezi pylony
// a nadzvuková stíhačka F-15. Větroň (glider.js) si vystačí s polárou a sklonem,
// tady se dělají přemety a výkruty → poloha je kvaternion a rychlost vektor:
//  - tah motoru táhne po nose, odpor brzdí po dráze, tíha dolů
//  - vztlak stáčí dráhu za nosem; víc než kolik unese křídlo (rychlost², hustota) nedá
//  - knipl řídí úhlovou rychlost, omezenou přetížením, které draku nevadí
//  - v náklonu se letadlo samo koordinuje do zatáčky, ať se dá letět i jedním prstem
import * as THREE from 'three'

const G = 9.81, clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/**
 *   vStall/vMax   m/s (vMax jen pro přístroje, drží ji odpor), vCruise = s čím se začíná
 *   thrust        nejvyšší zrychlení od motoru m/s²; power = u vrtule W/kg (s rychlostí tah klesá)
 *   dry, ab       tah proudového motoru bez forsáže a s ní m/s²
 *   cd, ci        odpor: cd·v² + ci·n²/v² (n = přetížení)
 *   a1g           úhel náběhu v rad při 1 g a cestovní rychlosti
 *   side          jak moc nese trup z boku (let na noži); foot = kola pod počátkem modelu (m)
 */
export const PLANES = {
  edge: {
    id: 'edge', name: 'Edge 540', note: 'závodní speciál: 400 km/h, přemety, výkruty', engine: 'prop',
    vStall: 27, vMax: 118, vCruise: 78, spool: 1.4, thrust: 11.5, power: 290, cd: 1.75e-4, ci: 1100, a1g: 0.024,
    foot: 1.2, nMax: 11, nMin: -9, pitchRate: 2.3, rollRate: 6.6, lagPitch: 9, lagRoll: 11, side: 0.5, yaw: 2.2, lift: 0.8,
    look: { type: 'edge', body: 0x12244d, accent: 0xf2b705 },
  },
  f15: {
    id: 'f15', name: 'F-15 Eagle', note: 'stíhačka s forsáží: letí i přes 2 000 km/h', engine: 'jet',
    vStall: 64, vMax: 720, vCruise: 230, spool: 0.7, dry: 5.6, ab: 11.6, cd: 5.3e-5, ci: 6200, a1g: 0.036,
    foot: 2.3, nMax: 9, nMin: -3, pitchRate: 0.9, rollRate: 3.6, lagPitch: 5, lagRoll: 6, side: 0.3, yaw: 3, lift: 0.15,
    look: { type: 'f15', body: 0x8d99a6, accent: 0x5f6b78 },
  },
}
export const AB_FROM = 0.86 // odkud nahoru je na páce forsáž

/** Rychlost zvuku ve výšce h (teplota klesá do 11 km). */
export const soundSpeed = h => 20.05 * Math.sqrt(288.15 - 0.0065 * clamp(h, 0, 11000))
/** Hustota vzduchu proti hladině moře. */
export const density = h => Math.exp(-Math.max(0, h) / 9300)
/** Kolikrát větší odpor má stíhačka kolem rychlosti zvuku: hrb u M 1,05, pak zase klesá. */
export const waveDrag = m => 1 + 0.55 * Math.exp(-(((m - 1.06) / (m < 1.06 ? 0.075 : 0.32)) ** 2)) + 0.08 * clamp(m - 1, 0, 1)

const F = new THREE.Vector3(), U = new THREE.Vector3(), R = new THREE.Vector3(), D = new THREE.Vector3(), E = new THREE.Vector3(), A = new THREE.Vector3()
const Q = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1)

/** Připravit stav motorového letadla (volá Glider.reset). */
export function ready(g) {
  g.q.setFromAxisAngle(Y, -g.heading); g.v = g.spec.vCruise
  axes(g); g.vel.copy(F).multiplyScalar(g.v)
  g.q.multiply(Q.setFromAxisAngle(X, g.spec.a1g / density(g.pos.y))) // s nosem tak, aby křídlo hned neslo
  g.thr = g.rpm = g.spec.engine === 'jet' ? 0.7 : 0.75
  g.wx = g.wz = 0; g.path = 0; g.back = g.slow = false; g.load = 1; g.mach = g.v / soundSpeed(g.pos.y); g.burner = 0
}

/**
 * Krajina nekončí hranicí mapy, ale ani nesahá donekonečna: 30 km za ní se letadlo samo
 * otočí zpátky. Řízení vrátí, až míří domů a má srovnaná křídla — jinak by v náklonu
 * kroužilo na místě.
 * @returns řízení autopilota, nebo null = letí hráč (g.back říká, jestli se právě vrací)
 */
export function turnBack(g, sizeX, sizeZ) {
  const cx = sizeX / 2, cz = sizeZ / 2, out = Math.max(Math.abs(g.pos.x - cx) - cx, Math.abs(g.pos.z - cz) - cz)
  if (out > 30000) g.back = true
  if (!g.back) return null
  let off = Math.atan2(cx - g.pos.x, g.pos.z - cz) - g.heading; off = Math.atan2(Math.sin(off), Math.cos(off))
  if (out < 29000 && Math.abs(off) < 0.3 && Math.abs(g.bank) < 0.3) { g.back = false; return null }
  const climb = g.vel.y / g.v
  return { hold: false, roll: clamp((clamp(off * 2, -1.25, 1.25) - g.bank) * 0.8, -1, 1), pitch: Math.abs(climb) > 0.12 ? clamp(climb * 1.5, -0.6, 0.6) * Math.sign(Math.cos(g.bank)) : 0 }
}

function axes(g) { F.set(0, 0, -1).applyQuaternion(g.q); U.set(0, 1, 0).applyQuaternion(g.q); R.set(1, 0, 0).applyQuaternion(g.q) }

/**
 * Jeden krok. @param input {pitch, roll} −1…1 (pitch + = nos dolů, jako u větroně),
 * input.hold = telefon (náklon, prst): výchylka znamená náklon, ne otáčení
 */
export function fly(g, dt, input, lift, wind) {
  const s = g.spec, vel = g.vel, q = g.q, h = g.pos.y, rho = density(h)
  axes(g)
  const V = Math.max(1, vel.length()); D.copy(vel).divideScalar(V)
  const mach = g.mach = V / soundSpeed(h), jet = s.engine === 'jet'
  const nAvail = rho * (V / s.vStall) ** 2 // kolik g křídlo unese, než se odtrhne proudění
  g.rpm += clamp(g.thr - g.rpm, -s.spool * dt, s.spool * dt)

  // ── kormidla ──
  // vrtule fouká na ocas i ve visu; ve svíčce poslouchá víc, jinak letadlo bez rychlosti působí zaseknutě
  const bank = Math.atan2(-R.y, U.y), steep = F.y * F.y, wash = jet ? 0.12 + 0.28 * steep : 0.45 * g.rpm + 0.75 * steep * Math.max(g.rpm, 0.4)
  const up = -input.pitch, nLim = up >= 0 ? s.nMax : -s.nMin // víc přetížení drak nesnese, ani když vrtule fouká
  const rate = Math.min(s.pitchRate, nLim * G / V, Math.max(wash, Math.min(nLim, nAvail) * G / V))
  let roll = input.roll * s.rollRate * Math.min(1, Math.max(jet ? 0.15 : 0.4 * g.rpm, V / (s.vStall * 1.8)))
  if (input.hold && Math.abs(bank) < 2) { const k = clamp((Math.abs(input.roll) - 0.8) * 5, 0, 1); roll = roll * k + clamp((input.roll * 1.6 - bank) * 3, -s.rollRate * 0.5, s.rollRate * 0.5) * (1 - k) } // nadoraz = výkrut
  else if (Math.abs(input.roll) < 0.02 && Math.abs(bank) < 0.35 && Math.abs(F.y) < 0.7) roll = -bank * 1.2 // skoro rovně → srovnat křídla
  g.wx += (up * rate - g.wx) * Math.min(1, dt * s.lagPitch)
  g.wz += (roll - g.wz) * Math.min(1, dt * s.lagRoll)
  q.multiply(Q.setFromAxisAngle(X, g.wx * dt)).multiply(Q.setFromAxisAngle(Z, -g.wz * dt))
  // koordinovaná zatáčka: v náklonu se nos stáčí po obzoru sám, na noži a na zádech už ne
  const flat = clamp((Math.cos(bank) - 0.05) * 6, 0, 1) * clamp((0.92 - Math.abs(F.y)) * 5, 0, 1)
  const turn = flat * Math.min(Math.tan(clamp(Math.abs(bank), 0, 1.38)), Math.sqrt(Math.max(0, Math.min(nAvail, s.nMax) ** 2 - 1))) * Math.sign(bank) * G / V
  q.premultiply(Q.setFromAxisAngle(Y, -turn * dt))
  // knipl v klidu = letadlo drží sklon dráhy, ve kterém ho pilot nechal (i v zatáčce)
  if (Math.abs(input.pitch) > 0.03 || !flat || V < s.vStall * 1.15) g.path = null
  else {
    g.path ??= Math.abs(D.y) < 0.05 ? 0 : Math.asin(D.y)
    const need = Math.min(0.3, s.a1g * (s.vCruise / V) ** 2 / rho), miss = g.path + need - Math.asin(clamp(F.y, -1, 1)) + (g.path - Math.asin(D.y)) * 0.6
    q.premultiply(Q.setFromAxisAngle(A.set(-F.z, 0, F.x).normalize(), clamp(miss * 1.8, -0.35, 0.35) * flat * dt))
  }
  axes(g)
  // korouhvička: nos se vrací do proudu; ve skluzu do strany hned, při pádu bez rychlosti padá dolů
  const slip = D.dot(R), low = clamp(1.15 - V / s.vStall, 0, 1)
  q.premultiply(Q.setFromAxisAngle(U, -slip * s.yaw * Math.min(1, V / s.vStall) * dt))
  if (low > 0) { A.crossVectors(F, D); const a = A.length(); if (a > 1e-3) q.premultiply(Q.setFromAxisAngle(A.divideScalar(a), Math.min(a, 0.9) * low * (jet ? 1.6 : 1.3) * dt)) }
  q.normalize(); axes(g)

  // ── síly ──
  let T
  if (jet) {
    g.burner = clamp((g.rpm - AB_FROM) / (1 - AB_FROM), 0, 1)
    T = (s.dry * Math.min(1, g.rpm / AB_FROM) + (s.ab - s.dry) * g.burner) * rho ** 0.58 * (1 + 0.28 * Math.max(0, mach - 0.7))
  } else T = Math.min(s.thrust, s.power / V) * rho ** 0.7 * g.rpm
  // vztlak: míří tam, kam od dráhy ukazuje nos; z boku nese jen trup
  E.copy(F).addScaledVector(D, -F.dot(D))
  const side = E.dot(R); E.addScaledVector(R, -side * (1 - s.side))
  const e = E.length(), want = G / (s.vCruise ** 2 * s.a1g) * rho * V * V * e, L = Math.min(want, nAvail * G)
  g.load = L / G * Math.sign(E.dot(U) || 1)
  const brake = 1 + 1.6 * clamp(1 - g.rpm / 0.15, 0, 1)
  const drag = s.cd * rho * V * V * (jet ? waveDrag(mach) : 1 + 5 * Math.max(0, V / s.vMax - 1)) * brake + s.ci * (L / G) ** 2 / (rho * V * V) * Math.min(1, V / s.vStall)
  vel.addScaledVector(F, T * dt).addScaledVector(D, -Math.min(drag, V / dt * 0.5) * dt)
  if (e > 1e-5) vel.addScaledVector(E, L / e * dt)
  vel.y -= G * dt

  g.pos.addScaledVector(vel, dt); g.pos.x += wind.x * dt; g.pos.z += wind.z * dt; g.pos.y += lift * s.lift * dt
  // totéž řečí přístrojů, kamery, mapky a ducha
  g.v = vel.length(); g.vario = vel.y + lift * s.lift
  if (Math.hypot(F.x, F.z) > 0.03) g.heading = Math.atan2(F.x, -F.z)
  g.theta = -Math.asin(clamp(F.y, -1, 1)); g.bank = Math.atan2(-R.y, U.y)
  // přetažení: pomalu, a křídlo by mělo nést víc, než dokáže
  // dochází rychlost: s nosem nahoru varovat dřív, než přestanou zabírat kormidla (střemhlav se vrátí sama)
  g.slow = F.y > -0.7 && g.v < s.vStall * (1.1 + 0.35 * clamp(F.y * 1.5, 0, 1))
  g.stalled = g.v < s.vStall * 1.3 && Math.abs(F.y) < 0.9 && want > nAvail * G ? 0.4 : Math.max(0, g.stalled - dt)
}
