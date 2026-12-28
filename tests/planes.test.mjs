// Motorová letadla (planes.js): výkony, obratnost a hlavně to, že se dají řídit.
// Spuštění: node tests/planes.test.mjs
import assert from 'node:assert/strict'
import { THREE } from './helpers/world.mjs'

const { Glider, AIRCRAFT, GLIDERS } = await import('../src/glider.js')
const { PLANES, waveDrag, turnBack } = await import('../src/planes.js')
const { GLIDER_UNLOCK, gliderUnlocked, bestKey, selectGlider, recordFlight, _resetCache } = await import('../src/profile.js')

let n = 0
const test = (name, fn) => { fn(); n++ }
const calm = new THREE.Vector3(), low = { surfaceAt: () => -1e5, heightAt: () => -1e5, normalAt: (x, z, o) => o.set(0, 1, 0) }
const mk = (id, y = 1000, thr = 1) => { const g = new Glider(new THREE.Scene(), PLANES[id]); g.initTrails(new THREE.Scene()); g.reset(new THREE.Vector3(0, y, 0), 0); g.thr = thr; return g }
/** Letět s vstupem inp(g, t); until(g, t) → true = konec. Vrací čas. */
function run(g, s, inp, until = () => false, terrain = low) {
  for (let t = 0; t < s; t += 1 / 60) { g.update(1 / 60, inp(g, t), 0, calm, terrain); if (until(g, t)) return t }
  return s
}
const idle = () => ({ pitch: 0, roll: 0 }), level = h => g => ({ pitch: Math.max(-1, Math.min(1, (g.pos.y - h) * 0.004 + g.vel.y * 0.03)), roll: 0 })
const both = fn => Object.keys(PLANES).forEach(fn)

test('každé letadlo je v nabídce odemčené a má model i foukání', () => both(id => {
  assert.ok(gliderUnlocked(id) && GLIDER_UNLOCK[id].motor, id)
  const u = mk(id).model.userData
  for (const k of ['move', 'run', 'panel', 'eye', 'tips', 'smoke', 'fx', 'sun']) assert.ok(u[k], `${id}: chybí ${k}`)
}))

test('rychlosti: Edge kolem 420 km/h, F-15 nadzvuk jen s forsáží, ve výšce přes Mach 2', () => {
  const top = (id, h, thr) => { const g = mk(id, h, thr); run(g, 150, level(h)); assert.ok(Math.abs(g.pos.y - h) < 60, `${id} neudržel výšku`); return g }
  const e = top('edge', 500, 1).v * 3.6
  assert.ok(e > 390 && e < 450, `Edge ${e.toFixed(0)} km/h`)
  assert.ok(top('f15', 1000, 0.85).mach < 1, 'bez forsáže u země nadzvuk nemá jít')
  const a = top('f15', 1000, 1).mach, b = top('f15', 11000, 1).mach
  assert.ok(a > 1.2 && a < 1.5, `u země Mach ${a.toFixed(2)}`); assert.ok(b > 2 && b < 2.6, `ve výšce Mach ${b.toFixed(2)}`)
  assert.ok(waveDrag(1.05) > waveDrag(0.8) && waveDrag(1.05) > waveDrag(1.8), 'odpor má mít hrb kolem rychlosti zvuku')
})

test('přitáhnout = nos nahoru, potlačit = dolů, doprava = doprava', () => both(id => {
  const up = mk(id); run(up, 1.6, () => ({ pitch: -0.5, roll: 0 })); assert.ok(up.vel.y > 5 && up.theta < 0, `${id} nestoupá`)
  const dn = mk(id); run(dn, 1.6, () => ({ pitch: 0.5, roll: 0 })); assert.ok(dn.vel.y < -5 && dn.theta > 0, `${id} neklesá`)
  const r = mk(id); run(r, 4, g => ({ pitch: 0, roll: g.bank < 1 ? 0.5 : 0 })); assert.ok(r.bank > 0.6 && r.heading > 0.1 && r.pos.x > 10, `${id} nezatáčí doprava`)
}))

test('knipl v klidu: letí rovně, v náklonu točí a neztrácí výšku', () => both(id => {
  const g = mk(id, 1000, 0.8); run(g, 30, idle); assert.ok(Math.abs(g.pos.y - 1000) < 15 && Math.abs(g.bank) < 0.01, `${id} uhnul o ${(g.pos.y - 1000).toFixed(0)} m`)
  const t = mk(id, 1000, 0.9); run(t, 12, g => ({ pitch: 0, roll: (1 - g.bank) * 1.2 })); assert.ok(Math.abs(t.pos.y - 1000) < 30, `${id} v zatáčce ${(t.pos.y - 1000).toFixed(0)} m`)
}))

test('telefon: výchylka znamená náklon a po puštění se letadlo srovná', () => both(id => {
  const g = mk(id); run(g, 3, () => ({ pitch: 0, roll: 0.5, hold: true })); assert.ok(Math.abs(g.bank - 0.8) < 0.15, `${id} náklon ${g.bank.toFixed(2)}`)
  run(g, 4, () => ({ pitch: 0, roll: 0, hold: true })); assert.ok(Math.abs(g.bank) < 0.05, `${id} zůstal nakloněný`)
}))

test('přemet a výkrut: otočí se celé a přetížení nepřeleze mez', () => both(id => {
  const g = mk(id, 3000); let turn = 0, last = 0, max = 0
  const t = run(g, 40, () => ({ pitch: -1, roll: 0 }), g => { const f = new THREE.Vector3(0, 0, -1).applyQuaternion(g.q), a = Math.atan2(f.y, -f.z), d = Math.atan2(Math.sin(a - last), Math.cos(a - last)); last = a; turn += d; max = Math.max(max, g.load); return turn > Math.PI * 2 })
  assert.ok(turn > 6.28 && t < 25, `${id} přemet nedokončil (${t.toFixed(0)} s)`); assert.ok(max < PLANES[id].nMax * 1.15, `${id} ${max.toFixed(1)} g`)
  const r = mk(id, 3000); let roll = 0, lb = 0
  const s = run(r, 6, () => ({ pitch: 0, roll: 1 }), g => { roll += Math.atan2(Math.sin(g.bank - lb), Math.cos(g.bank - lb)); lb = g.bank; return roll > Math.PI * 2 })
  assert.ok(s < 3, `${id} výkrut ${s.toFixed(1)} s`)
}))

test('bez plynu a s nosem vzhůru spadne, s plynem se zase rozletí', () => both(id => {
  const g = mk(id, 6000, 0); let slow = false
  run(g, 40, g => ({ pitch: g.theta > -0.5 ? -0.5 : 0, roll: 0 }), g => (slow ||= g.stalled > 0)); assert.ok(slow, `${id} se nepřetáhl`)
  g.thr = 1; run(g, 30, g => ({ pitch: Math.max(-0.5, Math.min(0.5, g.vel.y * 0.03)), roll: 0 })); assert.ok(g.v > PLANES[id].vStall * 1.4 && g.pos.y > 1500, `${id} se nevybral: ${g.v.toFixed(0)} m/s, ${g.pos.y.toFixed(0)} m`)
}))

test('čísla zůstanou konečná i při nesmyslném řízení a dlouhých krocích', () => both(id => {
  const g = mk(id, 5000)
  for (let i = 0; i < 4000; i++) g.update(0.05, { pitch: Math.sin(i * 0.37), roll: Math.cos(i * 0.11), hold: i % 500 > 250 }, Math.sin(i) * 8, calm, low)
  assert.ok([g.v, g.pos.x, g.pos.y, g.heading, g.bank, g.theta, g.load].every(Number.isFinite)); assert.ok(Math.abs(g.q.length() - 1) < 1e-6 && g.v < 1200, `${id} ${g.v}`)
}))

test('přistání: pomalu a rovně sedne, střemhlav ne', () => both(id => {
  const flat = { surfaceAt: () => 0, heightAt: () => 0, normalAt: (x, z, o) => o.set(0, 1, 0), coverAt: () => 30 }, s = PLANES[id]
  const g = mk(id, s.foot + 10, 0.1); g.vel.setLength(s.vStall * 1.6); g.rpm = 0.1
  run(g, 20, g => ({ pitch: Math.max(-1, Math.min(1, (g.vel.y + 2) * 0.12)), roll: 0 }), g => g.landed || g.crashed, flat); assert.ok(g.landed && !g.crashed, `${id} nepřistál`)
  const c = mk(id, 600); run(c, 20, () => ({ pitch: 0.4, roll: 0 }), g => g.landed || g.crashed, flat); assert.ok(c.crashed, `${id} přežil náraz`)
}))

test('svíčka: když dochází rychlost, varuje včas a letadlo pořád poslouchá; v přemetu mlčí', () => both(id => {
  const s = PLANES[id], climb = push => { // nahoru skoro kolmo, pustit knipl a čekat na varování
    const g = mk(id, 1000, 0.7); run(g, 20, () => ({ pitch: -0.6, roll: 0 }), g => g.theta < -1.48)
    assert.ok(!g.slow, `${id} varuje moc brzo`); run(g, 60, idle, g => g.slow); assert.ok(g.slow && g.v > s.vStall * 1.3, `${id} varuje pozdě: ${(g.v / s.vStall).toFixed(2)}×`)
    const q = g.q.clone(); run(g, 1.5, () => ({ pitch: push, roll: 0 })); return q.angleTo(g.q) * 57.3
  }
  for (const push of [1, -1]) assert.ok(climb(push) > (id === 'edge' ? 45 : 22), `${id} ve svíčce neposlouchá: ${climb(push).toFixed(0)}°`)
  const l = mk(id, 2000, 0.75); let turned = 0, warned = false; const last = l.q.clone()
  run(l, 40, () => ({ pitch: -1, roll: 0 }), g => { turned += last.angleTo(g.q); last.copy(g.q); warned ||= g.slow; return turned > 6.28 }); assert.ok(turned > 6.28 && !warned, `${id} varuje v přemetu`)
  // ani s kniplem naplno nesmí přetížení přelézt, co drak vydrží
  const d = mk(id, 6000, 1); run(d, 12, g => ({ pitch: g.theta < 1.3 ? 0.5 : 0, roll: 0 })); let most = 0; run(d, 3, () => ({ pitch: -1, roll: 0 }), g => { most = Math.max(most, g.load); return false }); assert.ok(most < s.nMax * 1.25, `${id} přetížení ${most.toFixed(1)} g`)
}))

test('konec světa: letadlo se bez zásahu hráče otočí, srovná a letí domů, ne dokola', () => {
  const S = [34886, 30961]
  for (const [id, v, y, hd] of [['edge', 95, 1500, 1.57], ['edge', 95, 1500, 0.7], ['f15', 250, 3000, 1.57], ['f15', 400, 6000, 0.52], ['f15', 600, 11000, 1.57]]) {
    const g = mk(id, y, id === 'edge' ? 0.75 : v > 300 ? 1 : 0.8); g.reset(new THREE.Vector3(S[0] + 29000, y, 15000), hd); g.vel.setLength(v)
    let asks = 0, was = false, turned = 0, last = null, far = 0
    run(g, 240, g => { const a = turnBack(g, ...S); if (g.back && !was) asks++; was = g.back; if (asks && !was) { if (last != null) turned += Math.abs(Math.atan2(Math.sin(g.heading - last), Math.cos(g.heading - last))); last = g.heading } far = Math.max(far, g.pos.x - S[0]); return a || idle() }, g => asks > 1)
    assert.equal(asks, 1, `${id} ${v} m/s: hranici přeletěl znovu`); assert.ok(turned < 0.4 && Math.abs(g.bank) < 0.05, `${id} ${v} m/s po puštění dál točí`)
    assert.ok(g.pos.x < S[0] + 28000 && far < 45000, `${id} ${v} m/s neletí domů`)
  }
})

test('po restartu nezůstane kouř natažený od nárazu ke startu', () => {
  const g = mk('edge'), cam = { position: new THREE.Vector3(0, 1000, 50) }
  for (let i = 0; i < 120; i++) { g.update(1 / 60, idle(), 0, calm, low); g.runFx(1 / 60, cam, calm, 500) }
  assert.ok(g.smokes[0].pts.length > 5 && g.smokes[0].mesh.visible)
  g.reset(new THREE.Vector3(9000, 1000, 9000), 0); assert.ok(!g.smokes[0].pts.length && !g.smokes[0].mesh.visible)
})

test('rekordy: motorová letadla mají svoje, odznaky za plachtění nedostanou', () => {
  const box = {}; globalThis.localStorage = { getItem: k => box[k] ?? null, setItem: (k, v) => { box[k] = v }, removeItem: k => { delete box[k] } }; _resetCache()
  assert.equal(bestKey('x:sprint'), 'x:sprint')
  assert.ok(selectGlider('f15')); assert.equal(bestKey('x:sprint'), 'f15:x:sprint')
  assert.deepEqual(recordFlight({ motor: true, type: 'race', finished: true, scoring: true, ms: 1e6, stats: { gain: 9000, distM: 9e4 }, today: '2026-12-28' }), [])
  assert.deepEqual(Object.keys(JSON.parse(box['windflight-profile']).badges), [])
  for (const id of Object.keys(AIRCRAFT)) assert.ok(GLIDER_UNLOCK[id], id); assert.ok(!Object.values(GLIDERS).some(g => g.engine))
})

console.log(`OK — motorová letadla (${n} testů)`)
