// Tratě: generátor musí být deterministický (denní úkol vyjde všem stejně),
// každý den jiný, a brány musí ležet uvnitř mapy v rozumných rozestupech.
// Spuštění: node tests/tasks.test.mjs
import assert from 'node:assert/strict'
import { REGIONS, regionById, loadTerrain } from './helpers/world.mjs'

const { buildTasks, liftSetup, todayPrague, addDays } = await import('../src/tasks.js')

const names = t => t.gates.map(g => g.name).join('>')
let n = 0
const test = (name, fn) => { fn(); n++ }

const cham = regionById('chamonix'), chamT = loadTerrain(cham)

test('denní úkol: stejný den = stejná trať, jiný den = jiná', () => {
  const a = buildTasks(cham, chamT, '2026-12-10').daily
  const b = buildTasks(cham, chamT, '2026-12-10').daily
  assert.equal(names(a), names(b))
  assert.equal(a.key, 'chamonix:daily:2026-12-10')
  assert.equal(a.boardKey, 'chamonix:daily')
  const seen = new Set()
  for (let d = 0; d < 14; d++) seen.add(names(buildTasks(cham, chamT, addDays('2026-12-10', d)).daily))
  assert.ok(seen.size >= 8, `za 14 dní jen ${seen.size} různých tratí`)
})

test('denní úkol končí v Chamonix a má 4 brány', () => {
  for (let d = 0; d < 30; d++) {
    const t = buildTasks(cham, chamT, addDays('2026-01-01', d)).daily
    assert.equal(t.gates.length, 4)
    assert.equal(t.gates[3].name, 'cíl — Chamonix')
    assert.ok(t.lengthM > 6000 && t.lengthM < 19000, `délka ${t.lengthM}`)
  }
})

test('velký úkol nad Mont Blankem je původní trať (drží starý žebříček)', () => {
  const t = buildTasks(cham, chamT).race
  assert.equal(names(t), 'Brévent>La Flégère>Argentière>Plan de l\'Aiguille>cíl — Chamonix')
  assert.equal(t.key, 'chamonix:race')
})

test('české předvolby: sprint je krátký, velký úkol delší, vše uvnitř mapy', () => {
  for (const region of REGIONS.filter(r => r.source === 'online')) {
    const terrain = loadTerrain(region)
    const t = buildTasks(region, terrain)
    assert.equal(t.daily, null)
    assert.equal(t.sprint.gates.length, 3)
    assert.equal(t.race.gates.length, 5)
    assert.ok(t.sprint.lengthM < 11000, `${region.id} sprint ${t.sprint.lengthM}`)
    assert.ok(t.race.lengthM > 15000 && t.race.lengthM < 27000, `${region.id} race ${t.race.lengthM}`)
    assert.equal(names(t.sprint), names(buildTasks(region, terrain).sprint), 'sprint není deterministický')
    for (const task of [t.sprint, t.race]) {
      let prev = task.start
      for (const g of task.gates) {
        assert.ok(g.x > 1000 && g.z > 1000 && g.x < terrain.sizeX - 1000 && g.z < terrain.sizeZ - 1000,
          `${region.id}: brána ${g.name} mimo mapu`)
        assert.ok(g.alt > terrain.heightAt(g.x, g.z) + 150, `${region.id}: ${g.name} moc nízko`)
        assert.ok(Math.hypot(g.x - prev.x, g.z - prev.z) > 900, `${region.id}: ${g.name} moc blízko předchozí`)
        prev = g
      }
      // start míří na první bránu
      const hd = Math.atan2(task.gates[0].x - task.start.x, -(task.gates[0].z - task.start.z))
      assert.ok(Math.abs(Math.atan2(Math.sin(hd - task.start.heading), Math.cos(hd - task.start.heading))) < 0.2)
    }
  }
})

test('uvítací stoupák neleží nad cílem', () => {
  for (const region of REGIONS) {
    const s = liftSetup(buildTasks(region, loadTerrain(region)))
    assert.ok(s.forced.length >= 1, region.id)
    for (const f of s.forced) for (const a of s.avoid) assert.ok(Math.hypot(a.x - f.x, a.z - f.z) >= 700)
  }
})

test('dnešek v Praze je platné datum', () => {
  assert.match(todayPrague(), /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
})

console.log(`OK — tratě (${n} testů)`)
