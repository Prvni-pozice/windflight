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

await test('Letecký deník: razítko jen jednou, sběratelské odznaky a dokončená sada', () => {
  const sets = { hrady: { ids: ['a', 'b'] }, koruna: { ids: ['a', 'x'] } }
  assert.deepEqual(P.addStamp('a', '2026-12-10', sets), [])
  assert.equal(P.addStamp('a', '2026-12-11', sets), null)        // podruhé nic
  assert.equal(P.profile().stamps.a, '2026-12-10')
  assert.deepEqual(P.addStamp('b', '2026-12-10', sets).map(b => b.id), ['set_hrady'])
  for (let i = 0; i < 7; i++) P.addStamp('m' + i, '2026-12-10', sets)
  assert.deepEqual(P.addStamp('m9', '2026-12-10', sets).map(b => b.id), ['stamps10'])
  assert.equal(P.stampCount(), 10)
  assert.equal(P.gliderUnlocked('orlik'), true)
  assert.equal(P.gliderUnlocked('vso10'), false)
})

await test('Letecký deník s motorem: jen díl razítka podle rychlosti, větroň ho doplní na celé', () => {
  localStorage.clear(); P._resetCache()
  const { edge, f15 } = P.GLIDER_UNLOCK, sets = { hrady: { ids: ['a', 'b'] } }
  assert.deepEqual(P.addStamp('a', 'd', sets, f15.per), []); assert.equal(P.stampCount(), 0.1); assert.equal(P.hasStamp('a'), false)
  assert.equal(P.addStamp('a', 'd', sets, f15.per), null)                                   // podruhé totéž nic
  assert.deepEqual(P.addStamp('a', 'd', sets, edge.per), []); assert.equal(P.stampPart('a'), 4) // pomalejší letadlo dá větší díl
  assert.equal(P.addStamp('a', 'd', sets, f15.per), null); assert.equal(P.stampPart('a'), 4)    // a rychlejší ho nezmenší
  assert.deepEqual(P.addStamp('b', 'd', sets, edge.per), [], 'sada z dílů nesmí být hotová')
  P.addStamp('a', 'd', sets); assert.equal(P.stampPart('a'), 0)
  assert.deepEqual(P.addStamp('b', 'd', sets).map(b => b.id), ['set_hrady']); assert.equal(P.stampCount(), 2)
  // Orlík: 2 celá + 72 devítin = 10
  for (let i = 0; i < 71; i++) assert.deepEqual(P.addStamp('m' + i, 'd', sets, f15.per), [])
  assert.equal(P.gliderUnlocked('orlik'), false); assert.equal(P.stampCount(), 9.8)
  assert.deepEqual(P.addStamp('m71', 'd', sets, f15.per).map(b => b.id), ['stamps10']); assert.equal(P.gliderUnlocked('orlik'), true)
  // profil z verze 1 (bez dílů) se načte beze ztráty
  localStorage.setItem('windflight-profile', JSON.stringify({ stamps: { x: '2026-08-08', y: '2026-08-09' }, badges: { solo: '2026-08-08' } })); P._resetCache()
  assert.equal(P.stampCount(), 2); assert.deepEqual(P.addStamp('z', 'd', {}, 9), [])
})

await test('přistání do pole dá odznak Polňák, náraz ne', () => {
  assert.ok(!flight({}).some(b => b.id === 'field'))
  assert.ok(flight({ landed: true }).some(b => b.id === 'field'))
})

await test('rekordy po tratích + převzetí starého rekordu velkého úkolu', () => {
  assert.equal(P.getBest('chamonix:sprint'), null)
  localStorage.setItem('windflight-best-ms', '1234567')
  assert.equal(P.getBest('chamonix:race').ms, 1234567)
  P.setBest('chamonix:sprint', { ms: 200000, splits: [1, 2, 3], ghost: 'AAAA' })
  assert.equal(P.getBest('chamonix:sprint').ms, 200000)
  P.setBest('daily:2026-12-09', { ms: 1, splits: [] })
  P.setBest('daily:2026-12-10', { ms: 2, splits: [] })
  P.pruneDaily('2026-12-10')
  assert.equal(P.getBest('daily:2026-12-09'), null)
  assert.equal(P.getBest('daily:2026-12-10').ms, 2)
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
  const st = new Map()
  return {
    secret: randomBytes(16).toString('hex'), st, // podpisový klíč jen pro tenhle běh
    get: k => (st.has(k) ? JSON.parse(st.get(k)) : null),
    set: (k, v) => { st.set(k, JSON.stringify(v)) },
  }
}
// token vydaný před `ageMs` — jako by kolo už tak dlouho běželo
function oldToken(secret, ageMs) {
  const real = Date.now
  Date.now = () => real() - ageMs
  try { return L.signToken(secret) } finally { Date.now = real }
}

await test('žebříčky jsou oddělené po tratích; starý společný žebříček převezme velký úkol', async () => {
  const io = makeIo()
  io.set('', { scores: [{ name: 'Stará', ms: 900000, date: L.todayPrague(), weekId: L.isoWeekId(L.todayPrague()), ts: 1 }] })
  const post = (task, ms, name, place) => L.handleScores({ method: 'POST', body: { name, ms, task, place, token: oldToken(io.secret, ms + 1000) } }, io)
  assert.equal((await post('chamonix:sprint', 200000, 'A')).status, 200)
  assert.equal((await post('rana:race', 800000, 'B')).status, 200)
  assert.equal((await post('daily', 500000, 'C')).status, 200)
  assert.equal((await post('praha:sprint', 300000, 'P')).status, 200)
  assert.equal((await post('nesmysl:race', 500000, 'D')).status, 400)
  assert.equal((await post('rana:daily', 500000, 'D')).status, 400)   // denní úkol má jediný klíč „daily“
  assert.equal((await post('o12x:sprint', 500000, 'D')).status, 400)
  const board = async task => (await L.handleScores({ method: 'GET', query: { task } }, io)).body
  assert.deepEqual((await board('chamonix:sprint')).cols[1].list.map(e => e.name), ['A'])
  assert.deepEqual((await board('rana:race')).cols[1].list.map(e => e.name), ['B'])
  assert.deepEqual((await board('chamonix:race')).cols[1].list.map(e => e.name), ['Stará'])
  assert.deepEqual((await board(undefined)).cols[1].list.map(e => e.name), ['Stará'])
  // nový výsledek velkého úkolu staré nezahodí
  assert.equal((await post('chamonix:race', 850000, 'Nová')).status, 200)
  assert.deepEqual((await board('chamonix:race')).cols[1].list.map(e => e.name), ['Nová', 'Stará'])
  const daily = await board('daily')
  assert.deepEqual(daily.cols.map(c => c.title), ['Dnes', 'Včera'])
  assert.deepEqual(daily.cols[0].list.map(e => e.name), ['C'])
  assert.equal(daily.ath, null)
  assert.deepEqual((await board('chamonix:daily')).cols[0].list.map(e => e.name), ['C']) // starý název klíče
})

await test('obce: vlastní žebříček, král obce a tabulka nejlétavějších', async () => {
  const io = makeIo()
  const post = (task, ms, name, place) => L.handleScores({ method: 'POST', body: { name, ms, task, place, token: oldToken(io.secret, ms + 1000) } }, io)
  await post('o3064316:sprint', 240000, 'Pepa', 'Telč')
  await post('o3064316:sprint', 200000, 'Jana', 'Telč')
  await post('o3064316:race', 900000, 'Pepa', 'Telč<b>')
  await post('o111:sprint', 300000, 'Olda', 'Lhota')
  const telc = (await L.handleScores({ method: 'GET', query: { task: 'o3064316:sprint' } }, io)).body
  assert.equal(telc.ath.name, 'Jana')                         // král = nejlepší sprint všech dob
  assert.deepEqual(telc.cols[1].list.map(e => e.name), ['Jana', 'Pepa'])
  const obce = (await L.handleScores({ method: 'GET', query: { obce: '1' } }, io)).body.obce
  assert.deepEqual(obce.map(o => [o.name, o.flights]), [['Telčb', 3], ['Lhota', 1]]) // jméno pročištěné
  assert.deepEqual(obce[0].king, { name: 'Jana', ms: 200000 })
  assert.equal(obce[0].id, 3064316)
})

await test('žebříček tratě nepřeroste (drží posledních 500 výsledků)', async () => {
  const io = makeIo()
  io.set('board:rana:sprint', { scores: Array.from({ length: 500 }, (_, i) => ({ name: 'P' + i, ms: 100000 + i, date: '2026-01-01', weekId: 'x', ts: i })) })
  await L.handleScores({ method: 'POST', body: { name: 'Nový', ms: 90000, task: 'rana:sprint', token: oldToken(io.secret, 95000) } }, io)
  const stored = io.get('board:rana:sprint').scores
  assert.equal(stored.length, 500)
  assert.equal(stored[499].name, 'Nový')
})

await test('čas rychlejší, než jak dlouho kolo běží, server odmítne', async () => {
  const io = makeIo()
  const r = await L.handleScores({ method: 'POST', body: { name: 'X', ms: 200000, task: 'chamonix:sprint', token: oldToken(io.secret, 5000) } }, io)
  assert.equal(r.status, 403)
  assert.equal(io.get('board:chamonix:sprint'), null)
})

await test('výzva: uložit jde jen platný duch s tokenem, načíst jen podle id', async () => {
  const io = makeIo()
  const body = { type: 'sprint', region: { id: 'rana' }, name: 'Pepa<script>', ms: 180000, splits: [60000, 120000, 180000], data: 'A'.repeat(400), where: 'nad Českým středohořím' }
  const bad = async extra => (await L.handleGhost({ method: 'POST', body: { ...body, token: oldToken(io.secret, 200000), ...extra } }, io)).status
  const forged = ['x', 'y', 'z'].join('.') // tvar tokenu, ale bez platného podpisu
  assert.equal(await bad({ token: forged }), 403)
  assert.equal(await bad({ data: '<b>' }), 400)
  assert.equal(await bad({ data: 'A'.repeat(L.GHOST_MAX_B64 + 4) }), 400)
  assert.equal(await bad({ type: 'free' }), 400)
  assert.equal(await bad({ region: { id: 'atlantida' } }), 400)
  assert.equal(await bad({ region: { lat: 49, lon: 15 } }), 400)   // obec bez id
  assert.equal(await bad({ type: 'daily' }), 400)            // denní úkol bez data
  const ok = await L.handleGhost({ method: 'POST', body: { ...body, token: oldToken(io.secret, 200000) } }, io)
  assert.equal(ok.status, 200)
  assert.match(ok.body.id, /^[a-f0-9]{12}$/)
  const got = await L.handleGhost({ method: 'GET', query: { id: ok.body.id } }, io)
  assert.equal(got.body.name, 'Pepascript')                  // jméno pročištěné
  assert.deepEqual(got.body.region, { id: 'rana' })
  assert.equal((await L.handleGhost({ method: 'GET', query: { id: '../../etc' } }, io)).status, 400)
  assert.equal((await L.handleGhost({ method: 'GET', query: { id: 'abcdefabcdef' } }, io)).status, 404)
  assert.equal((await L.handleGhost({ method: 'GET', query: { id: ok.body.id, card: '1' } }, io)).status, 404) // bez karty
  // obec: id + zaokrouhlené souřadnice + pročištěné jméno
  const c = await L.handleGhost({ method: 'POST', body: { ...body, region: { o: 3064316, lat: 49.184256, lon: 15.452777, name: 'Telč' }, token: oldToken(io.secret, 200000) } }, io)
  assert.deepEqual(io.get(`ghost:${c.body.id}`).region, { o: 3064316, lat: 49.1843, lon: 15.4528, name: 'Telč' })
})

await test('výsledková karta: uloží se jen JPEG rozumné velikosti a vydá se jako obrázek', async () => {
  const io = makeIo()
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')
  const body = { type: 'sprint', region: { id: 'rana' }, name: 'Pepa', ms: 180000, data: 'A'.repeat(400) }
  const up = async card => (await L.handleGhost({ method: 'POST', body: { ...body, card, token: oldToken(io.secret, 200000) } }, io)).body.id
  const good = await up('data:image/jpeg;base64,' + jpg)
  const card = await L.handleGhost({ method: 'GET', query: { id: good, card: '1' } }, io)
  assert.equal(card.status, 200)
  assert.deepEqual([...card.jpeg.subarray(0, 3)], [0xff, 0xd8, 0xff])
  for (const badCard of ['data:text/html;base64,' + jpg, 'data:image/jpeg;base64,' + 'A'.repeat(L.CARD_MAX_B64 + 4), '<svg/>']) {
    const id = await up(badCard) // výzva se uloží, karta ne
    assert.equal((await L.handleGhost({ method: 'GET', query: { id, card: '1' } }, io)).status, 404)
  }
})

await test('stránka s náhledem odkazu: titulek výzvy i obce, nic nebezpečného neprojde', async () => {
  const io = makeIo()
  const up = await L.handleGhost({ method: 'POST', body: { type: 'sprint', region: { id: 'rana' }, name: 'Pepa', ms: 192300, data: 'A'.repeat(400), where: 'nad Českým středohořím', token: oldToken(io.secret, 200000) } }, io)
  const v = (await L.handleShare({ query: { v: up.body.id } }, io, 'https://hra.test')).html
  assert.match(v, /og:title" content="Pepa: Sprint nad Českým středohořím za 3:12\.3"/)
  assert.ok(v.includes(`url=/?vyzva=${up.body.id}`))
  assert.ok(v.includes('og:image" content="https://hra.test/og.jpg"'))  // bez karty obecný obrázek
  const o = (await L.handleShare({ query: { o: '3064316', n: 'Telč"><script>alert(1)</script>' } }, io, 'https://hra.test')).html
  assert.ok(o.includes('og:title" content="Proleť se nad obcí Telčscriptalert(1)'), 'jméno obce pročištěné a zkrácené')
  assert.ok(!o.includes('<script>alert'))
  assert.ok(o.includes('url=/?obec=3064316'))
  // neznámé id a nesmysly skončí na úvodní stránce, i bez úložiště
  const none = (await L.handleShare({ query: { v: '"><img>', o: 'x' } }, null, 'https://hra.test')).html
  assert.ok(none.includes('url=/"') && !none.includes('<img>'))
})

console.log(`OK — postup pilota, duch a API (${n} testů)`)
