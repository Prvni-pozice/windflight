// Postup pilota, duch a API žebříčku — vše, co drží hráče u hry, musí
// počítat správně: odznaky, série dní, odemykání kluzáků, mezičasy ducha,
// žebříčky po tratích a ukládání výzev.
// Spuštění: node tests/progress.test.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import './helpers/world.mjs'

const P = await import('../src/profile.js')
const { GhostRecorder, decodeGhost, ghostStateAt, GHOST_STEP_MS } = await import('../src/ghost.js')
const L = await import('../api/_lib.js')

let n = 0
const test = async (name, fn) => { localStorage.clear(); P._resetCache(); await fn(); n++ }
const flight = o => P.recordFlight({ type: 'sprint', online: false, finished: false, scoring: true, ms: 60000, stats: { gain: 0, distM: 0 }, prox: 0, today: '2026-12-10', ...o })

await test('první dokončená trať dá První sólo a odemkne Blaník', () => {
  assert.equal(P.gliderUnlocked('blanik'), false)
  assert.deepEqual(flight({}).map(b => b.id), [])           // náraz = nic
  assert.deepEqual(flight({ finished: true }).map(b => b.id), ['solo'])
  assert.deepEqual(flight({ finished: true }).map(b => b.id), [])  // podruhé už ne
  assert.equal(P.gliderUnlocked('blanik'), true)
  assert.equal(P.gliderUnlocked('racer'), false)
  assert.equal(P.selectGlider('racer'), false)
  assert.equal(P.selectGlider('blanik'), true)
  assert.equal(P.selectedGlider(), 'blanik')
  assert.equal(P.rankName(), 'Sólista')
})

await test('stříbrné C: výška, přelet, vytrvalost → závodní kluzák', () => {
  const got = flight({ type: 'free', stats: { gain: 1200, distM: 31000 }, ms: 16 * 60000 }).map(b => b.id)
  assert.deepEqual(got, ['silver_h', 'silver_d', 'silver_t'])
  assert.equal(P.gliderUnlocked('racer'), true)
  assert.deepEqual(flight({ stats: { gain: 2100, distM: 61000 } }).map(b => b.id), ['gold_h', 'gold_d'])
})

await test('diamant jen za velký úkol bez pokračování od brány', () => {
  assert.ok(!flight({ type: 'race', finished: true, scoring: false }).some(b => b.id === 'diamond'))
  assert.ok(flight({ type: 'race', finished: true, scoring: true }).some(b => b.id === 'diamond'))
  assert.ok(flight({ type: 'sprint', finished: true, online: true }).some(b => b.id === 'home'))
})

await test('série denních úkolů: roste po dnech, víckrát za den se nepočítá, vynechání ji shodí', () => {
  const day = (d, extra = {}) => flight({ type: 'daily', finished: true, today: d, ...extra })
  day('2026-12-08'); day('2026-12-08')
  assert.equal(P.streakNow('2026-12-08'), 1)
  day('2026-12-09')
  const got = day('2026-12-10').map(b => b.id)
  assert.ok(got.includes('streak3'))
  assert.equal(P.streakNow('2026-12-10'), 3)
  assert.equal(P.streakNow('2026-12-11'), 3)   // dnes ještě neletěl, ale série platí
  assert.equal(P.streakNow('2026-12-12'), 0)   // vynechal den
  assert.equal(P.dailyDoneToday('2026-12-10'), true)
  day('2026-12-13')
  assert.equal(P.streakNow('2026-12-13'), 1)
  assert.equal(P.profile().streak.best, 3)
  // pokračování od brány se do série nepočítá
  day('2026-12-14', { scoring: false })
  assert.equal(P.profile().streak.last, '2026-12-13')
})

await test('body za odvahu: rekord a odznak', () => {
  flight({ type: 'free', prox: 1200 })
  assert.equal(P.profile().freeBest, 1200)
  assert.ok(flight({ type: 'free', prox: 3400 }).some(b => b.id === 'brave'))
  flight({ type: 'free', prox: 100 })
  assert.equal(P.profile().freeBest, 3400)
})

await test('rekordy po tratích + převzetí starého rekordu velkého úkolu', () => {
  assert.equal(P.getBest('chamonix:sprint'), null)
  localStorage.setItem('windflight-best-ms', '1234567')
  assert.equal(P.getBest('chamonix:race').ms, 1234567)
  P.setBest('chamonix:sprint', { ms: 200000, splits: [1, 2, 3], ghost: 'AAAA' })
  assert.equal(P.getBest('chamonix:sprint').ms, 200000)
  P.setBest('chamonix:daily:2026-12-09', { ms: 1, splits: [] })
  P.setBest('chamonix:daily:2026-12-10', { ms: 2, splits: [] })
  P.pruneDaily('2026-12-10')
  assert.equal(P.getBest('chamonix:daily:2026-12-09'), null)
  assert.equal(P.getBest('chamonix:daily:2026-12-10').ms, 2)
  assert.equal(P.getBest('chamonix:sprint').ms, 200000)
})

await test('duch: záznam → base64 → přehrání sedí na původní dráhu', () => {
  const rec = new GhostRecorder()
  const g = { pos: { x: 0, y: 0, z: 0 }, heading: 0, bank: 0 }
  for (let ms = 0; ms <= 10000; ms += 16) {
    g.pos.x = 1000 + ms * 0.03; g.pos.y = 2500 - ms * 0.002; g.pos.z = 20000 - ms * 0.01
    g.heading = 6.2 + ms * 0.00005   // přechází přes sever (2π → 0)
    g.bank = Math.sin(ms / 1000) * 0.9
    rec.sample(ms, g)
  }
  const arr = decodeGhost(rec.encode())
  assert.equal(arr.length / 5, Math.floor(10000 / GHOST_STEP_MS) + 1)
  const s = ghostStateAt(arr, 5125)
  assert.ok(Math.abs(s.x - (1000 + 5125 * 0.03)) < 3, `x ${s.x}`)
  assert.ok(Math.abs(s.y - (2500 - 5125 * 0.002)) < 2)
  assert.ok(Math.abs(s.bank - Math.sin(5.125) * 0.9) < 0.08, `bank ${s.bank}`)
  // kurz interpoluje nejkratší cestou, i když jeden vzorek je 6,28 a další 0,01
  const want = (6.2 + 5125 * 0.00005) % (Math.PI * 2)
  const dh = Math.atan2(Math.sin(s.heading - want), Math.cos(s.heading - want))
  assert.ok(Math.abs(dh) < 0.02, `kurz ${s.heading} vs ${want}`)
  assert.equal(ghostStateAt(arr, 11000), null) // po konci záznamu duch zmizí
  assert.equal(decodeGhost('%%%'), null)
})

// ── API ──
const makeIo = () => {
  const st = { scores: [] }, ghosts = new Map()
  return {
    secret: randomBytes(16).toString('hex'), st, ghosts, // podpisový klíč jen pro tenhle běh
    load: () => st, save: () => {},
    getGhost: id => ghosts.get(id) || null,
    putGhost: (id, o) => ghosts.set(id, o),
  }
}
// token vydaný před `ageMs` — jako by kolo už tak dlouho běželo
function oldToken(secret, ageMs) {
  const real = Date.now
  Date.now = () => real() - ageMs
  try { return L.signToken(secret) } finally { Date.now = real }
}

await test('žebříčky jsou oddělené po tratích; starý výsledek bez tratě patří velkému úkolu', async () => {
  const io = makeIo()
  io.st.scores.push({ name: 'Stará', ms: 900000, date: L.todayPrague(), weekId: L.isoWeekId(L.todayPrague()), ts: 1 })
  const post = (task, ms, name) => L.handleScores({ method: 'POST', body: { name, ms, task, token: oldToken(io.secret, ms + 1000) } }, io)
  assert.equal((await post('chamonix:sprint', 200000, 'A')).status, 200)
  assert.equal((await post('rana:race', 800000, 'B')).status, 200)
  assert.equal((await post('chamonix:daily', 500000, 'C')).status, 200)
  assert.equal((await post('nesmysl:race', 500000, 'D')).status, 400)
  assert.equal((await post('rana:daily', 500000, 'D')).status, 400)   // denní úkol je jen nad Mont Blankem
  const board = async task => (await L.handleScores({ method: 'GET', query: { task } }, io)).body
  assert.deepEqual((await board('chamonix:sprint')).cols[1].list.map(e => e.name), ['A'])
  assert.deepEqual((await board('rana:race')).cols[1].list.map(e => e.name), ['B'])
  assert.deepEqual((await board('chamonix:race')).cols[1].list.map(e => e.name), ['Stará'])
  assert.deepEqual((await board(undefined)).cols[1].list.map(e => e.name), ['Stará'])
  const daily = await board('chamonix:daily')
  assert.deepEqual(daily.cols.map(c => c.title), ['Dnes', 'Včera'])
  assert.deepEqual(daily.cols[0].list.map(e => e.name), ['C'])
  assert.equal(daily.ath, null)
})

await test('čas rychlejší, než jak dlouho kolo běží, server odmítne', async () => {
  const io = makeIo()
  const r = await L.handleScores({ method: 'POST', body: { name: 'X', ms: 200000, task: 'chamonix:sprint', token: oldToken(io.secret, 5000) } }, io)
  assert.equal(r.status, 403)
  assert.equal(io.st.scores.length, 0)
})

await test('výzva: uložit jde jen platný duch s tokenem, načíst jen podle id', async () => {
  const io = makeIo()
  const body = { type: 'sprint', region: { id: 'rana' }, name: 'Pepa<script>', ms: 180000, splits: [60000, 120000, 180000], data: 'A'.repeat(400) }
  const bad = async extra => (await L.handleGhost({ method: 'POST', body: { ...body, token: oldToken(io.secret, 200000), ...extra } }, io)).status
  const forged = ['x', 'y', 'z'].join('.') // tvar tokenu, ale bez platného podpisu
  assert.equal(await bad({ token: forged }), 403)
  assert.equal(await bad({ data: '<b>' }), 400)
  assert.equal(await bad({ data: 'A'.repeat(L.GHOST_MAX_B64 + 4) }), 400)
  assert.equal(await bad({ type: 'free' }), 400)
  assert.equal(await bad({ region: { id: 'atlantida' } }), 400)
  assert.equal(await bad({ type: 'daily' }), 400)            // denní úkol bez data
  const ok = await L.handleGhost({ method: 'POST', body: { ...body, token: oldToken(io.secret, 200000) } }, io)
  assert.equal(ok.status, 200)
  assert.match(ok.body.id, /^[a-f0-9]{12}$/)
  const got = await L.handleGhost({ method: 'GET', query: { id: ok.body.id } }, io)
  assert.equal(got.body.name, 'Pepascript')                  // jméno pročištěné
  assert.deepEqual(got.body.region, { id: 'rana' })
  assert.equal((await L.handleGhost({ method: 'GET', query: { id: '../../etc' } }, io)).status, 400)
  assert.equal((await L.handleGhost({ method: 'GET', query: { id: 'abcdefabcdef' } }, io)).status, 404)
  // vlastní místo: souřadnice se zaokrouhlí, jméno pročistí
  const c = await L.handleGhost({ method: 'POST', body: { ...body, region: { lat: 49.123456, lon: 15.987654, name: 'Doma' }, token: oldToken(io.secret, 200000) } }, io)
  assert.deepEqual(io.ghosts.get(c.body.id).region, { lat: 49.123, lon: 15.988, name: 'Doma' })
})

console.log(`OK — postup pilota, duch a API (${n} testů)`)
