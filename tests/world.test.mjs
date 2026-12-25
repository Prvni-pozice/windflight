// Svět kolem letu: hledání obcí, sněhová čára, přistání do pole.
// Spuštění: node tests/world.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { THREE } from './helpers/world.mjs'

const PL = await import('../src/places.js')
const { snowLine, seasonDate, sunPosition, SEASONS } = await import('../src/weather.js')
const { Glider, GLIDERS } = await import('../src/glider.js')
const { activeEvent } = await import('../src/events.js')

let n = 0
const test = (name, fn) => { fn(); n++ }

// stejný tvar, jaký vrací loadPlaces() v prohlížeči
const raw = JSON.parse(readFileSync(new URL('../public/data/cz.json', import.meta.url), 'utf8'))
const d = {
  places: raw.places.map(([id, name, lat, lon, pop]) => ({ id, name, lat, lon, pop })),
  marks: raw.marks.map(([id, type, name, lat, lon, ele]) => ({ id, type, name, lat, lon, ele })),
  sets: raw.sets,
}
d.byId = new Map(d.marks.map(m => [m.id, m]))

test('data: obce i místa jsou v Česku a sady odkazují na existující místa', () => {
  assert.ok(d.places.length > 10000 && d.marks.length > 2000)
  for (const o of [...d.places, ...d.marks]) {
    assert.ok(o.lat > 48.4 && o.lat < 51.2 && o.lon > 12 && o.lon < 19, `${o.name} mimo ČR`)
  }
  assert.equal(new Set(d.marks.map(m => m.id)).size, d.marks.length, 'id míst nejsou jedinečná')
  for (const [key, s] of Object.entries(d.sets)) {
    assert.ok(s.ids.length >= 6, key)
    for (const id of s.ids) assert.ok(d.byId.has(id), `${key}: chybí ${id}`)
  }
  assert.equal(d.sets.koruna.ids.length, 14)
})

test('hledání obce: bez háčků, větší obec dřív, stejnojmenné vsi se rozliší městem', () => {
  assert.equal(PL.searchPlaces(d, 'telc')[0].name, 'Telč')
  assert.equal(PL.searchPlaces(d, 'Prah')[0].name, 'Praha')
  assert.equal(PL.searchPlaces(d, 'plzen')[0].name, 'Plzeň')
  assert.deepEqual(PL.searchPlaces(d, 'x'), [])
  const lhoty = PL.searchPlaces(d, 'Lhota')
  assert.ok(lhoty.length >= 5)
  assert.ok(lhoty.every(p => p.near), 'vesnice bez nejbližšího města')
  assert.equal(PL.searchPlaces(d, 'Brno')[0].near, '') // město rozlišovat netřeba
})

test('nejbližší obec a obec pod křídlem', () => {
  assert.equal(PL.nearestPlace(d, 49.1842, 15.4527).name, 'Telč')
  const towns = [{ name: 'Ves', x: 0, z: 0, pop: 200 }, { name: 'Město', x: 3000, z: 0, pop: 90000 }]
  assert.equal(PL.townUnder(towns, 300, 0).name, 'Ves')
  assert.equal(PL.townUnder(towns, 1900, 0).name, 'Město')   // velké město dosáhne dál
  assert.equal(PL.townUnder(towns, 0, 9000), null)
})

test('sněhová čára: leží-li sníh v buňce modelu, je pod ní; jinak v zimě pod nulovou izotermou', () => {
  assert.equal(snowLine(0.2, 900, 450, 0), 300)
  assert.equal(snowLine(0, 1200, 450, 0), 1050)
  assert.equal(snowLine(0, 300, 450, 0), 550)      // nikdy těsně nad buňkou bez sněhu
  assert.equal(snowLine(0, 3200, 450, 6), null)    // v létě bez sněhu nic
  assert.equal(snowLine(0.1, 3200, 2400, 6), 2250) // ledovec v létě ano
})

test('přistání do pole: měkce na rovinu = přistál, prudce nebo do svahu = náraz', () => {
  const scene = { add() {}, remove() {} }
  const wind = new THREE.Vector3()
  const flat = { heightAt: () => 300, normalAt: (x, z, o) => o.set(0, 1, 0), coverAt: () => 30 }
  const run = (terrain, pitch, v0, roll = 0) => {
    const g = new Glider(scene, GLIDERS.standard)
    g.reset(new THREE.Vector3(0, 306, 0), 0)
    if (v0) g.v = v0
    for (let i = 0; i < 600 && !g.crashed && !g.landed; i++) g.update(0.05, { pitch, roll }, 0, wind, terrain)
    return g
  }
  assert.equal(run(flat, -0.15).landed, true, 'klidné dosednutí')
  assert.equal(run(flat, 1, 50).crashed, true, 'střemhlav')
  assert.equal(run({ ...flat, normalAt: (x, z, o) => o.set(0.4, 0.9, 0).normalize() }, -0.15).crashed, true, 'do svahu')
  assert.equal(run({ ...flat, coverAt: () => 10 }, -0.15).crashed, true, 'do lesa')
  assert.equal(run(flat, -0.15, 0, 1).crashed, true, 'v náklonu')
  // po přistání se kluzák už nehýbe
  const g = run(flat, -0.15)
  const x = g.pos.z
  g.update(0.05, { pitch: 0, roll: 0 }, 0, wind, flat)
  assert.equal(g.pos.z, x)
})

test('všechny kluzáky mají smysluplnou poláru', () => {
  for (const s of Object.values(GLIDERS)) {
    assert.ok(s.vStall < s.vMinSink && s.vMinSink < s.vTrim + 2 && s.vTrim < s.vMax, s.id)
    const ld = s.vMinSink / s.sinkMin
    assert.ok(ld > 22 && ld < 55, `${s.id}: klouzavost ${ld.toFixed(0)}`)
  }
})

test('sezónní akce podle data', () => {
  assert.equal(activeEvent('2026-12-24').id, 'vanoce')
  assert.equal(activeEvent('2026-12-27'), null)
  assert.equal(activeEvent('2027-04-30').id, 'carodejnice')
  assert.equal(activeEvent('2027-05-01').id, 'carodejnice')
  assert.equal(activeEvent('2026-12-10'), null)
})

test('léto a zima: v kteroukoli hodinu je den a slunce odpovídá období', () => {
  for (const [lat, lon] of [[50.1, 14.4], [45.92, 6.87]]) {
    for (let h = 0; h < 24; h++) {
      const now = new Date(Date.UTC(2026, 11, 25, h, 40)), elev = s => sunPosition(lat, lon, seasonDate(s, lon, now)).elevDeg
      assert.ok(elev('leto') > 20 && elev('leto') < 69, `léto v ${h}:40 UTC: slunce ${elev('leto').toFixed(0)}°`)
      assert.ok(elev('zima') > 10 && elev('zima') < 26, `zima v ${h}:40 UTC: slunce ${elev('zima').toFixed(0)}°`)
      assert.equal(+seasonDate('dnes', lon, now), +now, 'dnešní počasí nechává skutečný čas')
    }
  }
  assert.ok(SEASONS.leto.weather.snowLine === null && !SEASONS.leto.snow && SEASONS.zima.snow)
})

console.log(`OK — svět kolem letu (${n} testů)`)
