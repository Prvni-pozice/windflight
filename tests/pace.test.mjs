// Hlídání plynulosti na vymyšlených zařízeních: cena snímku v ms podle hustoty bodů a stupně.
// Spuštění: node tests/pace.test.mjs
import assert from 'node:assert/strict'
import { Pace, startAt } from '../src/gfx/pace.js'

let n = 0
const test = (name, fn) => { try { fn(); n++ } catch (e) { e.message = `${name}: ${e.message}`; throw e } }
const PHONE = [1.28, 1.5, 1.73, 2] // hustota bodů stupňů při měřítku 1 (telefon s displejem 3×)

/**
 * Nechá zařízení běžet `s` sekund.
 * @param cost(hustota, stupeň, čas) → ms na snímek; o.hz obnovovací frekvence, o.lock strop úsporného režimu,
 *   o.fence zná se čas grafiky, o.menu smí se přidávat stupně, o.top nejvyšší stupeň, o.manual stupeň vybral hráč
 */
function run(cost, o = {}, s = 180, st = { scale: o.scale ?? 1, level: o.level ?? 0, cap: 9 }, pace = new Pace()) {
  const D = o.d || PHONE, log = []
  let bad = 0
  for (let t = 0, i = 0; t < s; i++) {
    const w = cost(D[st.level] * st.scale, st.level, t), vs = 1000 / (o.hz || 60)
    const dt = Math.max(o.lock ? 1000 / o.lock : vs, o.vsync ? Math.ceil(w / vs - 1e-6) * vs : w) / 1000; t += dt
    if (o.fence && i % 20 === 0) pace.load(w)
    const auto = !o.manual, up = st.level + 1
    const r = pace.step(dt, st.scale, {
      d: D[st.level], sharp: o.manual ? D[st.level] : 2, min: auto && !st.level ? 0.6 : 0.75,
      lower: auto && st.level ? D[st.level - 1] : 0, upper: auto && o.menu && up <= Math.min(o.top ?? 2, st.cap) ? D[up] : 0,
    })
    if (r) { if (r.level < 0) st.cap = st.level - 1; st.level += r.level; st.scale = r.scale; log.push(`${t.toFixed(0)} s: ${st.level}@${st.scale.toFixed(2)}`) }
    if (dt > 0.03) bad += dt
  }
  return { ...st, log, bad, pace, d: D[st.level] * st.scale }
}
const px = (a, b) => (d, l) => a[l] + b[l] * d * d // pevná cena + cena bodů po stupních

test('špičkový telefon dojde v menu z nízké až na vysokou v plné hustotě', () => {
  const r = run(px([2, 3, 4], [1, 1.2, 1.5]), { fence: true, menu: true }, 60)
  assert.equal(r.level, 2, r.log.join(', ')); assert.ok(Math.abs(r.d - 2) < 0.02, `hustota ${r.d}`)
})
test('totéž bez měření grafiky, jen podle snímků za vteřinu', () => {
  const r = run(px([2, 3, 4], [1, 1.2, 1.5]), { menu: true }, 120)
  assert.equal(r.level, 2, r.log.join(', ')); assert.ok(r.d > 1.95, `hustota ${r.d}`)
})
test('displej 120 Hz: přidává se, dokud zbude 60 snímků za vteřinu', () => {
  const r = run(px([2, 3, 4], [1, 1.2, 1.5]), { fence: true, menu: true, hz: 120 }, 60)
  assert.equal(r.level, 2, r.log.join(', ')); assert.ok(r.d > 1.95, `hustota ${r.d}`)
  assert.equal(r.bad, 0)
})
test('za letu se přidává jen ostrost, stupeň ne', () => {
  const r = run(px([2, 3, 4], [1, 1.2, 1.5]), { fence: true })
  assert.equal(r.level, 0); assert.ok(Math.abs(r.d - 2) < 0.02, `hustota ${r.d}`)
})
for (const fence of [true, false]) {
  for (const level of [0, 1, 2]) {
    test(`úsporný režim (strop 30 snímků/s) kvalitu nesebere (stupeň ${level}, měření ${fence})`, () => {
      const r = run(px([4, 5, 6], [1, 1.5, 2]), { lock: 30, level, fence, menu: true, vsync: true })
      assert.equal(r.level, level, r.log.join(', ')); assert.equal(r.scale, 1)
      assert.ok(r.log.length <= 6, `zbytečných změn ${r.log.length}`)
    })
  }
}
test('slabé zařízení ubere ostrost jen k podlaze a tam zůstane', () => {
  const r = run(px([10], [24]))
  assert.equal(r.level, 0); assert.ok(r.scale >= 0.6 && r.scale < 0.7, `měřítko ${r.scale}`)
  assert.ok(r.log.length <= 6, r.log.join(', '))
})
test('střední telefon najde rovnováhu a nekmitá', () => {
  const r = run(px([4, 9, 14], [6, 9, 14]), { menu: true }, 300)
  assert.equal(r.level, 0); assert.ok(r.log.length <= 6, r.log.join(', '))
})
test('vysoká, která nestíhá, ubere stupeň a už se na něj nevrací', () => {
  const r = run(px([4, 6, 30], [2, 2, 3]), { level: 2, menu: true, fence: true })
  assert.equal(r.level, 1, r.log.join(', ')); assert.ok(r.d > 1.45, `hustota ${r.d}`)
  assert.ok(r.bad < 12, `trhalo se ${r.bad.toFixed(0)} s`)
})
test('hodně slabý počítač na vysoké se do 25 vteřin dostane na nejnižší', () => {
  const r = run(px([12, 40, 90], [14, 40, 80]), { level: 2, d: [0.8, 1, 1.5, 2] }, 25)
  assert.equal(r.level, 0, r.log.join(', '))
})
test('ručně zvolený stupeň zůstane, ubírá se jen ostrost', () => {
  const r = run(px([5, 5, 5, 20], [1, 1, 1, 10]), { level: 3, manual: true })
  assert.equal(r.level, 3); assert.ok(r.scale >= 0.75 && r.scale < 0.8, `měřítko ${r.scale}`)
})
test('zahřátý telefon ubere a po vychladnutí zase zaostří', () => {
  const r = run((d, l, t) => (5 + 3 * d * d) * (t > 60 && t < 120 ? 2 : 1), { level: 1, fence: true }, 240)
  assert.ok(r.d > 1.6, r.log.join(', '))
})
test('jednorázové zadrhnutí nic nezmění', () => {
  const p = new Pace(); let r = null
  for (let i = 0; i < 1200; i++) r ||= p.step(i % 300 === 299 ? 0.4 : 1 / 60, 1, { d: 1, sharp: 1, min: 0.75, lower: 0.8, upper: 0 })
  assert.equal(r, null)
})
test('výchozí stupeň roste s výkonem a neznámé cenu nepřecení', () => {
  const cost = [[20, 40], [30, 60], [45, 90], [60, 130]], pts = [0.55, 0.75, 1, 1.4], at = s => startAt(s, pts, cost)
  assert.equal(at(0.1), 0); assert.equal(at(1e3), 3)
  let last = 0; for (let s = 1; s < 100; s *= 1.3) { assert.ok(at(s) >= last); last = at(s) }
})
{
  const box = {}; globalThis.localStorage = { getItem: k => box[k] ?? null, setItem: (k, v) => { box[k] = v }, removeItem: k => { delete box[k] } }
  const settings = await import('../src/settings.js'), { afterCrash } = await import('../src/rescue.js'), order = ['low', 'med', 'high', 'ultra']
  test('hra zavřená normálně nic nemění', () => { assert.equal(afterCrash(order, 'dnes'), null); assert.equal(settings.get('auto'), undefined) })
  test('po pádu začne o stupeň níž a výš ten den nejde', () => {
    box['windflight-bezi'] = 'high'; assert.equal(afterCrash(order, 'dnes'), 'high')
    assert.deepEqual(settings.get('auto'), { level: 'med', scale: 1, cap: 1, day: 'dnes' }); assert.equal(box['windflight-bezi'], undefined)
    box['windflight-bezi'] = 'low'; afterCrash(order, 'dnes'); assert.equal(settings.get('auto').level, 'low')
  })
  test('kvalitu, kterou si hráč vybral sám, pád nezmění', () => {
    settings.set('quality', 'ultra'); settings.set('auto', undefined); box['windflight-bezi'] = 'ultra'; afterCrash(order, 'dnes'); assert.equal(settings.get('auto'), undefined)
  })
}

console.log(`OK — plynulost (${n} testů)`)
