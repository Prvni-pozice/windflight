// Tratě: generátor musí být deterministický (denní úkol vyjde všem stejně),
// každý den jiný, a brány musí ležet uvnitř mapy v rozumných rozestupech.
// Spuštění: node tests/tasks.test.mjs
import assert from 'node:assert/strict'
import { THREE, REGIONS, regionById, placeRegion, loadTerrain } from './helpers/world.mjs'

const { buildTasks, liftSetup, dailyRegionId, todayPrague, addDays } = await import('../src/tasks.js')
const { Glider } = await import('../src/glider.js')
const { Gates, GATE_R } = await import('../src/gates.js')

const names = t => t.gates.map(g => g.name).join('>')
let n = 0
const test = (name, fn) => { fn(); n++ }

const cham = regionById('chamonix'), chamT = loadTerrain(cham)
/** Nejbližší den (od zadaného), kdy je denní úkol nad danou mapou. */
const dayOf = (id, from = '2026-12-10') => {
  for (let d = 0; d < 40; d++) if (dailyRegionId(addDays(from, d)) === id) return addDays(from, d)
  throw new Error('mapa nemá denní úkol: ' + id)
}

test('denní úkol se střídá po mapách: každá předvolba přijde na řadu', () => {
  const seen = new Set()
  for (let d = 0; d < 11; d++) seen.add(dailyRegionId(addDays('2026-12-10', d)))
  assert.equal(seen.size, 11)
  for (const id of seen) assert.ok(regionById(id), id)
  // všem stejně a nezávisle na tom, kdo se ptá
  assert.equal(dailyRegionId('2026-12-10'), dailyRegionId('2026-12-10'))
  assert.notEqual(dailyRegionId('2026-12-10'), dailyRegionId('2026-12-11'))
})

test('denní úkol existuje jen na mapě, která je na řadě (nebo na vyžádání výzvou)', () => {
  const d1 = dayOf('chamonix')
  const t = buildTasks(cham, chamT, d1).daily
  assert.equal(t.gates.length, 4)
  assert.equal(t.gates[3].name, 'cíl — Chamonix')
  assert.equal(t.key, `daily:${d1}`)
  assert.equal(t.boardKey, 'daily')
  assert.equal(names(t), names(buildTasks(cham, chamT, d1).daily), 'stejný den = stejná trať')
  const other = addDays(d1, 1)
  assert.equal(buildTasks(cham, chamT, other).daily, null)
  assert.equal(buildTasks(cham, chamT, other, { forceDaily: true }).daily.gates.length, 4)
})

test('denní úkol nad Mont Blankem je pokaždé jiný', () => {
  const seen = new Set()
  for (let k = 0, d = '2026-12-10'; k < 12; k++) {
    d = dayOf('chamonix', d)
    const t = buildTasks(cham, chamT, d).daily
    assert.ok(t.lengthM > 6000 && t.lengthM < 19000, `délka ${t.lengthM}`)
    seen.add(names(t))
    d = addDays(d, 1)
  }
  assert.ok(seen.size >= 7, `ve 12 kolech jen ${seen.size} různých tratí`)
})

test('velký úkol nad Mont Blankem je původní trať (drží starý žebříček)', () => {
  const t = buildTasks(cham, chamT).race
  assert.equal(names(t), 'Brévent>La Flégère>Argentière>Plan de l\'Aiguille>cíl — Chamonix')
  assert.equal(t.key, 'chamonix:race')
})

test('české předvolby: sprint je krátký, velký úkol delší, vše uvnitř mapy', () => {
  for (const region of REGIONS.filter(r => r.source === 'online')) {
    const terrain = loadTerrain(region)
    const day = dayOf(region.id)
    const t = buildTasks(region, terrain, day)
    assert.equal(t.daily.gates.length, 4, `${region.id}: denní úkol`)
    assert.ok(t.daily.lengthM > 6000 && t.daily.lengthM < 19000, `${region.id} denní ${t.daily.lengthM}`)
    assert.equal(buildTasks(region, terrain, addDays(day, 1)).daily, null)
    assert.equal(t.sprint.gates.length, 3)
    assert.equal(t.race.gates.length, 5)
    assert.ok(t.sprint.lengthM < 11000, `${region.id} sprint ${t.sprint.lengthM}`)
    assert.ok(t.race.lengthM > 15000 && t.race.lengthM < 27000, `${region.id} race ${t.race.lengthM}`)
    assert.equal(names(t.sprint), names(buildTasks(region, terrain).sprint), 'sprint není deterministický')
    for (const task of [t.sprint, t.race, t.daily]) {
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

test('mapa obce: klíč podle id obce, okolní hrady a vrchy jsou body tratí', () => {
  const marks = [
    { id: 'n1', type: 'H', name: 'hrad Kousek', lat: 49.44, lon: 15.25 },
    { id: 'n2', type: 'V', name: 'Daleká hora', lat: 49.9, lon: 15.9 },   // 60 km — mimo
    { id: 'n3', type: 'L', name: 'Letiště', lat: 49.43, lon: 15.24 },      // letiště bránou není
  ]
  const r = placeRegion({ id: 3068582, name: 'Pelhřimov', lat: 49.4313, lon: 15.2234 }, marks)
  assert.equal(r.id, 'o3068582')
  assert.equal(r.custom, true)
  assert.deepEqual(r.pois.map(p => p[2]), ['Pelhřimov', 'hrad Kousek'])
  // stejné výšky jako předvolba Křemešník nejsou — stačí ověřit klíče tratí
  assert.equal(`${r.id}:sprint`, 'o3068582:sprint')
})

test('uvítací stoupák neleží nad cílem', () => {
  for (const region of REGIONS) {
    const s = liftSetup(buildTasks(region, loadTerrain(region), dayOf(region.id)))
    assert.ok(s.forced.length >= 1, region.id)
    for (const f of s.forced) for (const a of s.avoid) assert.ok(Math.hypot(a.x - f.x, a.z - f.z) >= 700)
  }
})

test('na každou bránu pod sebou jde doletět rovně, bez vykroužení výšky', () => {
  const scene = { add() {}, remove() {} }, wind = new THREE.Vector3(), air = { heightAt: () => -1e4 }
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
  /** Jediný přímý nálet; vrací, o kolik metrů proletí moc vysoko (0 = trefil / je nízko). */
  const over = (from, heading, g) => {
    const p = new Glider(scene); p.reset(new THREE.Vector3(from.x, from.y, from.z), heading)
    let best = Infinity, hi = 0, near = Infinity
    for (let t = 0; t < 600; t += 0.1) {
      const D = Math.hypot(g.x - p.pos.x, g.z - p.pos.z), up = p.pos.y - g.y, d = Math.hypot(D, up)
      if (d < best) { best = d; hi = up }
      near = Math.min(near, D); if (best < GATE_R || D > near + 40) break
      const e = wrap(Math.atan2(g.x - p.pos.x, -(g.z - p.pos.z)) - p.heading)
      p.update(0.1, { roll: Math.max(-1, Math.min(1, e * 2)), pitch: up > 20 ? 1 : up < -20 ? -0.2 : 0 }, 0, wind, air)
    }
    return best > GATE_R && hi > 0 ? best - GATE_R : 0
  }
  for (const region of REGIONS) {
    const terrain = loadTerrain(region)
    for (const task of Object.values(buildTasks(region, terrain, dayOf(region.id)))) for (const top of [Infinity, 1500]) { // i pod nízkými mraky
      const gates = new Gates(scene, terrain, top); gates.setRoute(task.gates, task.start)
      let p = { x: task.start.x, y: task.start.alt, z: task.start.z }
      gates.list.forEach((g, i) => {
        const m = over(p, i ? Math.atan2(g.x - p.x, -(g.z - p.z)) : task.start.heading, g)
        assert.equal(m, 0, `${region.id} ${task.type}, brána ${i + 1} ${g.name} (strop ${top}): o ${Math.round(m)} m moc nízko`)
        p = g
      })
    }
  }
})

test('dnešek v Praze je platné datum', () => {
  assert.match(todayPrague(), /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
})

console.log(`OK — tratě (${n} testů)`)
