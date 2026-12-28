// Detail kolem kluzáku a měření: výšky, zapečené rastry, nárazy do překážek,
// rozklad budov z mapových dlaždic, převod metrů mapy ↔ Mercator a
// anonymní počítadla. Spuštění: node tests/detail.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { THREE, REGIONS, loadTerrain } from './helpers/world.mjs'

const { mercFrame, lonToPx, latToPx } = await import('../src/geo.js')
const { polygonsOf } = await import('../src/osm-tiles.js')
const { pack8, pack16, un8, unHeights, spline, touched, calm, FAR, FAR_STEP } = await import('../src/gfx/codec.js')
const { Glider, GLIDERS } = await import('../src/glider.js')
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

await test('výšky leží tam, kde snímek: mřížka po šířkách ↔ svět v Mercatoru', () => {
  const m = terrain.meta, f = mercFrame(m, 0)
  let worst = 0
  for (let j = 0; j < m.gh; j += 7) { // řádek mřížky má známou šířku; ta má známé místo na mapě
    const lat = m.lat1 - j / (m.gh - 1) * (m.lat1 - m.lat0), z = f.toWorld(0, latToPx(lat, 0))[1]
    worst = Math.max(worst, Math.abs(terrain.gridZ(z) - j) * terrain.sizeZ / (m.gh - 1))
  }
  assert.ok(worst < 0.5, `chyba ${worst.toFixed(2)} m`)
  const p = terrain.fromLatLon(50.4071, 13.7716), [px, py] = f.toPx(p.x, p.z)
  assert.ok(Math.abs(px - lonToPx(13.7716, 0)) < 1e-9 && Math.abs(py - latToPx(50.4071, 0)) < 1e-9)
})

await test('zapečené rastry: zabalit a rozbalit beze ztráty, výšky hladce', () => {
  const N = 64, a = new Uint8Array(N * N), h = new Uint16Array(N * N)
  for (let i = 0; i < a.length; i++) { a[i] = (i * 7919) % 256; h[i] = 5000 + Math.round(4000 * Math.sin(i / 90)) + (i % 13) * 300 }
  assert.deepEqual(un8(pack8(a, N), N), a)
  const back = unHeights(pack16(h, N), N)
  for (let i = 0; i < h.length; i++) assert.ok(Math.abs(back[i] - h[i] / 10) < 1e-3)
  const plane = Float32Array.from({ length: N * N }, (_, i) => (i % N) * 2 + Math.floor(i / N) * 3)
  assert.ok(Math.abs(spline(plane, N, 20.3, 31.7) - (20.3 * 2 + 31.7 * 3)) < 1e-3, 'rovina zůstane rovinou')
})

await test('přesné výšky z grafiky platí pro let, termika dál počítá s hrubými', () => {
  terrain.land = { height: (x, z) => terrain.heightAt(x, z) + 12 }
  assert.equal(terrain.surfaceAt(9000, 9000), terrain.heightAt(9000, 9000) + 12)
  terrain.land = null
  assert.equal(terrain.surfaceAt(9000, 9000), terrain.heightAt(9000, 9000))
})

await test('do stromů a střech se dá narazit, na volném poli přistát', () => {
  const flat = o => ({ surfaceAt: () => 500, heightAt: () => 500, ...o })
  const run = world => {
    const g = new Glider({ add() {} }, GLIDERS.standard)
    g.reset(new THREE.Vector3(5000, 512, 5000), 0)
    for (let i = 0; i < 1200 && !g.crashed && !g.landed; i++) g.update(1 / 30, { pitch: 0, roll: 0 }, 0, new THREE.Vector3(), world)
    return g
  }
  assert.ok(run(flat({ obstacleAt: (x, z) => (z < 4900 ? 520 : 500) })).crashed, 'les v cestě = náraz')
  assert.ok(run(flat({ normalAt: () => new THREE.Vector3(0, 1, 0), obstacleAt: () => 500 })).landed, 'volné pole = přistání')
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

await test('výšky z IGN: posunuté řádky a schody se srovnají, svah zůstane', () => {
  const n = 40, a = new Float32Array(n * n)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a[y * n + x] = 1000 + 3 * x - 5 * (y % 4 === 3 ? y - 3 : y) // každý čtvrtý řádek je kopie jiného
  const b = calm(a, n, 1)
  let worst = 0
  for (let y = 5; y < n - 5; y++) for (let x = 5; x < n - 5; x++) worst = Math.max(worst, Math.abs(b[y * n + x] - (1000 + 3 * x - 5 * y)))
  assert.ok(worst < 6, `odchylka ${worst}`)
  const hole = a.slice(); hole[20 * n + 20] = NaN
  assert.ok(Number.isNaN(calm(hole, n, 0)[20 * n + 20]) && Number.isFinite(calm(hole, n, 1)[20 * n + 22]), 'díra zůstane dírou a nerozleze se')
})

await test('po posunu jemného výřezu se přesazuje jen to, co se opravdu změnilo', () => {
  const r = [0, 0, 5000, 4000], keep = [1000, 500, 4000, 3500]
  assert.equal(touched(null, null, 0, 0, 1, 1), true)
  assert.equal(touched(r, keep, 6000, 0, 6200, 200), false, 'mimo')
  assert.equal(touched(r, keep, 2000, 2000, 2256, 2256), false, 'uvnitř beze změny')
  assert.equal(touched(r, keep, 900, 2000, 1156, 2256), true, 'na hraně')
  assert.equal(touched(r, undefined, 2000, 2000, 2256, 2256), true, 'první výřez')
})

await test('každá předvolba má zapečenou krajinu a ta sedí na svou mapu', () => {
  const read = f => inflateRawSync(readFileSync(new URL('../public/terrain/' + f, import.meta.url)))
  for (const r of REGIONS) {
    const file = r.source === 'baked' ? r.id : 'cz-' + r.id, t = loadTerrain(r), N = 2048, NF = 1024
    const h = unHeights(read(file + '-height.bin'), N), far = unHeights(read(file + '-far.bin'), NF, FAR_STEP)
    const off = [], offFar = []
    for (let j = 40; j < N; j += 97) for (let i = 40; i < N; i += 97) {
      const x = (i + 0.5) / N * t.sizeX, z = (j + 0.5) / N * t.sizeZ, u = Math.floor(((x - t.sizeX / 2) / FAR + 0.5) * NF), v = Math.floor(((z - t.sizeZ / 2) / FAR + 0.5) * NF)
      off.push(Math.abs(h[j * N + i] - t.heightAt(x, z))); offFar.push(Math.abs(far[v * NF + u] - t.heightAt(x, z)))
    }
    const mid = a => a.sort((x, y) => x - y)[a.length >> 1]
    assert.ok(mid(off) < 12 && mid(offFar) < 60, `${r.id}: výšky ${mid(off).toFixed(1)} m, obzor ${mid(offFar).toFixed(1)} m vedle`)
    assert.ok(readFileSync(new URL(`../public/terrain/${file}-far.jpg`, import.meta.url)).length > 2e5)
    for (let b = 0; b < 64; b++) {
      if (r.source !== 'baked' && !((b & 7) % 7 && (b >> 3) % 7)) continue // okraj českých map se dotahuje živě
      assert.equal(read(`${file}-surf/${b}.bin`).length, 2.25 * 512 * 512, `${r.id} blok ${b}`)
    }
  }
})

await test('změna krajiny přepočítá právě čtverce, kam z ní může dopadnout stín', async () => {
  const { SunMask } = await import('../src/gfx/sunmask.js')
  const m = Object.create(SunMask.prototype); Object.assign(m, { n: 16, land: { sx: 35000, sz: 31000 }, reach: 4500, rise: 460 })
  const w = 35000 / 16, h = 31000 / 16, r = [9000, 12000, 13200, 16100]
  for (const [az, el] of [[90, 8], [215, 3], [300, 25], [0, 60]]) { // slunce nad obzorem ve stupních
    const a = az * Math.PI / 180, e = el * Math.PI / 180, k = Math.min(4500, 460 / Math.tan(e))
    m.dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e))
    for (let i = 0; i < 256; i++) {
      let hit = false // hrubou silou: z bodů čtverce ke slunci
      for (let u = 0; u <= 20 && !hit; u++) for (let v = 0; v <= 20 && !hit; v++) for (let t = 0; t <= k; t += k / 40) {
        const x = (i % 16 + u / 20) * w + Math.sin(a) * t, z = ((i >> 4) + v / 20) * h - Math.cos(a) * t
        if (x > r[0] && x < r[2] && z > r[1] && z < r[3]) { hit = true; break }
      }
      if (hit) assert.ok(m._hit(i, r), `slunce ${az}°/${el}°: čtverec ${i} chybí`)
    }
    const count = Array.from({ length: 256 }, (_, i) => m._hit(i, r)).filter(Boolean).length
    assert.ok(count >= 6 && count <= 25, `slunce ${az}°/${el}°: ${count} čtverců`)
  }
})

await test('v plné paměti ustoupí nejdřív snímek, na který se dojde nejpozději', async () => {
  const { Ground } = await import('../src/gfx/ground.js')
  const N = (seen, used, layer = 1) => ({ seen, used, layer, state: 2 })
  const visible = N(1000, 1000), justLeft = N(1000, 990), recent = N(1000, 900), old = N(1000, 300), gone = N(700, 700), empty = N(1000, 100, -1)
  const g = { frame: 1000, photos: { free: [] }, nodes: new Map([visible, justLeft, recent, old, gone, empty].entries()) }
  const order = [gone, recent, old, justLeft]
  for (const n of order) { assert.equal(Ground.prototype._evict.call(g), true); assert.equal(n.layer, -1); assert.equal(n.state, 0) }
  assert.equal(Ground.prototype._evict.call(g), false, 'snímek na obraze se nesmí uvolnit')
  assert.equal(visible.layer, 1); assert.equal(g.photos.free.length, order.length)
})

void THREE
console.log(`OK — detail kolem kluzáku a měření (${n} testů)`)
