// Detail kolem kluzáku a měření: jemný reliéf (míchání s hrubou sítí),
// rozklad budov z mapových dlaždic, převod metrů mapy ↔ Mercator a
// anonymní počítadla. Spuštění: node tests/detail.test.mjs
import assert from 'node:assert/strict'
import { THREE, REGIONS, loadTerrain } from './helpers/world.mjs'

const { mercFrame, lonToPx, latToPx } = await import('../src/geo.js')
const { polygonsOf } = await import('../src/osm-tiles.js')
const { FineTerrain } = await import('../src/fine-terrain.js')
const { fpsBucket } = await import('../src/stats.js')
const { handleStat, STAT_EVENTS, todayPrague, prevDay } = await import('../api/_lib.js')

let n = 0
const test = async (name, fn) => { await fn(); n++ }
const region = REGIONS.find(r => r.id === 'rana')
const terrain = loadTerrain(region)

await test('převod metrů mapy na Mercator sedí v rozích a jde vrátit', () => {
  const m = terrain.meta, f = mercFrame(m, 14)
  const [px, py] = f.toPx(0, 0)
  assert.ok(Math.abs(px - lonToPx(m.lon0, 14)) < 1e-6 && Math.abs(py - latToPx(m.lat1, 14)) < 1e-6)
  const [qx, qy] = f.toPx(m.widthM, m.heightM)
  assert.ok(Math.abs(qx - lonToPx(m.lon1, 14)) < 1e-6 && Math.abs(qy - latToPx(m.lat0, 14)) < 1e-6)
  const [x, z] = f.toWorld(...f.toPx(12345, 6789))
  assert.ok(Math.abs(x - 12345) < 1e-6 && Math.abs(z - 6789) < 1e-6)
  // EPSG:3857: východ roste s x, sever klesá se z; metr mapy ≈ 1/cos(šířky) metru Mercatoru
  const [ax, ay] = f.toMerc(0, 0), [bx, by] = f.toMerc(1000, 1000)
  const k = 1 / Math.cos((m.lat0 + m.lat1) / 2 * Math.PI / 180)
  assert.ok(Math.abs((bx - ax) / 1000 - k) < 0.01, 'měřítko východ')
  // (na sever o 0,7 % víc: mapa měří poledník po elipsoidu, Mercator po kouli)
  assert.ok(Math.abs((ay - by) / 1000 - k) < 0.02, 'měřítko sever')
})

await test('budovy slité do jednoho prvku se rozdělí na domy a díry', () => {
  const ring = pts => pts.map(([x, y]) => ({ x, y }))
  const sq = (x, y, s) => ring([[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]])
  const hole = (x, y, s) => ring([[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]])
  const polys = polygonsOf([sq(0, 0, 10), hole(2, 2, 4), sq(20, 0, 5), ring([[0, 0], [1, 1]])])
  assert.equal(polys.length, 2)
  assert.equal(polys[0].holes.length, 1)
  assert.equal(polys[0].area, 100)
  assert.equal(polys[0].outer.length, 8, 'koncový bod se nezdvojuje')
  assert.equal(polys[1].holes.length, 0)
  assert.equal(polys[1].area, 25)
})

await test('jemný reliéf: uprostřed jemná data, na okraji a bez dat hrubá síť', async () => {
  const scene = { add() {}, remove() {} }
  let swaps = 0
  const fine = new FineTerrain(scene, terrain, { source: 'x', onSwap: () => swaps++ })
  terrain.fine = fine
  fine.setLevel(65, 2048)
  const N = 65, x0 = 8000, z0 = 9000
  assert.equal(terrain.surfaceAt(x0 + 1000, z0 + 1000), terrain.heightAt(x0 + 1000, z0 + 1000), 'před načtením hrubá')
  // jemná data = hrubá + 50 m; levá třetina bez dat (za hranicí)
  const h = new Float32Array(N * N), w = new Float32Array(N * N)
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      h[j * N + i] = terrain.heightAt(x0 + i * fine.step, z0 + j * fine.step) + 50
      w[j * N + i] = i > 21 ? 1 : 0
    }
  }
  await fine._buildBack(x0, z0, h, w)
  fine.H.set(fine._back.H); fine.x0 = x0; fine.z0 = z0; fine.ready = true
  const d = (x, z) => terrain.surfaceAt(x, z) - terrain.heightAt(x, z)
  assert.ok(Math.abs(d(x0 + 1500, z0 + 1024) - 50) < 0.5, 'uvnitř platných dat jemná výška')
  assert.ok(Math.abs(d(x0 + 300, z0 + 1024)) < 0.01, 'bez dat hrubá výška')
  assert.ok(Math.abs(d(x0 + 2047, z0 + 1024)) < 1, 'na okraji výřezu navazuje na hrubou')
  assert.ok(Math.abs(d(x0 + 2047.9, z0 + 5)) < 0.5, 'v rohu taky')
  const mid = d(x0 + 21.5 * fine.step + 200, z0 + 1024)
  assert.ok(mid > 1 && mid < 49, `u hranice dat plynulý přechod (${mid.toFixed(1)})`)
  assert.equal(terrain.surfaceAt(x0 - 10, z0 + 5), terrain.heightAt(x0 - 10, z0 + 5), 'mimo výřez hrubá')
  // normály míří vzhůru a jsou jednotkové
  const nor = fine._back.nor, k = (32 * N + 40) * 3
  assert.ok(nor[k + 1] > 0.5 && Math.abs(Math.hypot(nor[k], nor[k + 1], nor[k + 2]) - 1) < 1e-4)
  fine.setLevel(0)
  assert.equal(terrain.surfaceAt(x0 + 1500, z0 + 1024), terrain.heightAt(x0 + 1500, z0 + 1024), 'po vypnutí hrubá')
  assert.ok(swaps >= 1, 'vypnutí ohlásí změnu povrchu')
  terrain.fine = null
})

await test('počítadla: jen známé události, součty po dnech, tabulka', async () => {
  const store = new Map()
  const io = {
    get: k => store.get(k) || null,
    incr(k, f) { const o = store.get(k) || {}; o[f] = (o[f] || 0) + 1; store.set(k, o) },
    hashes: keys => keys.map(k => store.get(k) || {}),
  }
  const post = ev => handleStat({ method: 'POST', body: { ev } }, io)
  assert.equal((await post('visit')).status, 200)
  await post('visit'); await post('start_sprint'); await post('start_free'); await post('finish')
  assert.equal((await post('<script>')).status, 400)
  assert.equal((await post(undefined)).status, 400)
  assert.equal((await handleStat({ method: 'POST', body: null }, io)).status, 400)
  assert.equal(store.size, 1, 'neznámá událost nic nezaloží')
  const today = todayPrague()
  store.set(`stat:${prevDay(today)}`, { visit: 7, crash: 2 })
  const out = await handleStat({ method: 'GET', query: { days: '3' } }, io)
  assert.equal(out.body.days.length, 3)
  assert.deepEqual([out.body.days[0].date, out.body.days[0].visit, out.body.days[0].starts, out.body.days[0].finish], [today, 2, 2, 1])
  assert.equal(out.body.days[1].visit, 7)
  assert.equal(out.body.days[2].starts, 0)
  assert.equal((await handleStat({ method: 'GET', query: { days: '9999' } }, io)).body.days.length, 90)
  const page = await handleStat({ method: 'GET', query: { html: '1' } }, io)
  assert.ok(page.html.includes('<table') && page.html.includes(today) && page.html.includes('noindex'))
  for (const ev of ['visit', 'first_start', 'gate1', 'finish', 'share', 'quality_down', 'fps_lt20']) {
    assert.ok(STAT_EVENTS.includes(ev), ev)
  }
})

await test('plynulost se třídí do čtyř košů, které server zná', () => {
  assert.deepEqual([12, 20, 29.9, 30, 44, 45, 60].map(fpsBucket),
    ['fps_lt20', 'fps_20_30', 'fps_20_30', 'fps_30_45', 'fps_30_45', 'fps_45plus', 'fps_45plus'])
  for (const f of [5, 25, 40, 90]) assert.ok(STAT_EVENTS.includes(fpsBucket(f)))
})

void THREE
console.log(`OK — detail kolem kluzáku a měření (${n} testů)`)
