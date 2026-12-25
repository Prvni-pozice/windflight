// Hlídání plynulosti na vymyšlených zařízeních: fps(měřítko, stupeň).
// Spuštění: node tests/pace.test.mjs
import assert from 'node:assert/strict'
import { Pace } from '../src/gfx/pace.js'

let n = 0
const test = (name, fn) => { fn(); n++ }
/** Nechá zařízení běžet `s` sekund; vrátí { scale, level, moves }. */
function run(fps, o, s = 180, st = { scale: 1, level: o.level ?? 0 }, pace = new Pace()) {
  let moves = 0
  for (let t = 0; t < s;) {
    const dt = 1 / fps(st.scale, st.level, t); t += dt
    const r = pace.step(dt, st.scale, { min: o.min ?? 0.6, max: o.max ?? 1, lower: !o.manual && st.level > 0 })
    if (r === 'down') { st.level--; st.scale = 1; pace.reset(); moves++ } else if (r) { st.scale = r; moves++ }
  }
  return { ...st, moves, pace }
}

test('silný telefon se sám zaostří až na strop', () => {
  const r = run(() => 60, { max: 1.6 })
  assert.ok(Math.abs(r.scale - 1.6) < 1e-9, `měřítko ${r.scale}`)
})
test('úsporný režim (strop 30 snímků/s) obraz nerozmaže', () => {
  const r = run(() => 30, { max: 1.6 })
  assert.equal(r.scale, 1); assert.equal(r.level, 0)
  assert.ok(r.moves <= 2, `zbytečných změn ${r.moves}`)
})
test('slabé zařízení ubere ostrost jen k podlaze a tam zůstane', () => {
  const r = run(s => Math.min(60, 20 / (s * s)), { max: 1.6 })
  assert.ok(r.scale >= 0.6 && r.scale < 0.8, `měřítko ${r.scale}`)
})
test('střední telefon najde rovnováhu a nekmitá', () => {
  const r = run(s => Math.min(60, 62 / (s * s)), { max: 1.6 }, 300)
  assert.ok(r.scale >= 1 && r.scale <= 1.2, `měřítko ${r.scale}`)
  assert.ok(r.moves <= 3, `změn ${r.moves}`)
})
test('automatika na vysoké, která nestíhá, ubere stupeň', () => {
  const r = run((s, l) => (l >= 2 ? 22 : 60), { level: 2 })
  assert.equal(r.level, 1); assert.equal(r.scale, 1)
})
test('ručně zvolený stupeň zůstane, ubírá se jen ostrost', () => {
  const r = run(s => 25 / (s * s), { level: 3, manual: true, min: 0.75 })
  assert.equal(r.level, 3); assert.ok(r.scale >= 0.75)
})
test('po přepnutí stupně se začíná znovu (reset)', () => {
  const a = run(s => 20 / (s * s), { level: 3, manual: true, min: 0.75 })
  a.pace.reset()
  const b = run(() => 60, { manual: true, min: 0.75 }, 60, { scale: 1, level: 1 }, a.pace)
  assert.equal(b.scale, 1); assert.equal(b.moves, 0)
})

console.log(`OK — plynulost (${n} testů)`)
