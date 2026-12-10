// Doletitelnost tratí: jednoduchý AI pilot letí každou trať nad SKUTEČNÝM
// kódem hry (terén, pole termik, fyzika kluzáku, brány). Když trať nedoletí
// on, nedá ji ani nováček — generátor tratí nebo termiky je pak špatně.
//
// Pilot není chytrý: letí na bránu, když na ni doklouže; jinak doletí do
// nejbližší použitelné termiky a krouží, dokud nemá výšku s rezervou.
//
// Spuštění: node tests/fly.mjs            (všechny oblasti, 2 počasí)
//           node tests/fly.mjs rana       (jen jedna oblast)
import { THREE, REGIONS, loadTerrain } from './helpers/world.mjs'

const { buildTasks, liftSetup, addDays, dailyRegionId } = await import('../src/tasks.js')
const { LiftField } = await import('../src/lift.js')
const { Glider, GLIDERS, polarSink } = await import('../src/glider.js')
const { Gates } = await import('../src/gates.js')
const { deriveConditions, sunDirVector } = await import('../src/weather.js')

const scene = { add() {}, remove() {} }
const DT = 0.1
const LIMIT_S = 45 * 60

// dvě povětrnostní situace: pěkný letní den a slabý den s větrem z druhé strany
const WEATHERS = [
  { name: 'pěkný den', w: { windSpeed: 4.5, windDirDeg: 300, cloudCover: 0.3, temp: 18 }, sun: { elevDeg: 45, azimuthDeg: 180 } },
  { name: 'slabý den', w: { windSpeed: 7, windDirDeg: 120, cloudCover: 0.8, temp: 6 }, sun: { elevDeg: 12, azimuthDeg: 140 } },
]

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))

/** Rezerva doklouzání na bod (stejná úvaha jako Game._finalGlide). */
function glideMargin(pos, gate, wind, terrain, spec) {
  const dx = gate.x - pos.x, dz = gate.z - pos.z
  const dist = Math.hypot(dx, dz)
  if (dist < 1) return pos.y - gate.y
  const ux = dx / dist, uz = dz / dist
  const vAir = spec.vMinSink + 3
  const ld = Math.max(5, vAir + wind.x * ux + wind.z * uz) / polarSink(vAir, spec)
  let need = gate.y + dist / ld
  const steps = Math.min(40, Math.max(2, Math.ceil(dist / 300)))
  for (let i = 1; i < steps; i++) {
    const f = i / steps
    need = Math.max(need, terrain.heightAt(pos.x + dx * f, pos.z + dz * f) + 60 + dist * (1 - f) / ld)
  }
  return pos.y - need
}

function fly(terrain, task, lift, cond, maxAlt, spec) {
  const gates = new Gates(scene, terrain, maxAlt)
  gates.setRoute(task.gates, task.start)
  const g = new Glider(scene, spec)
  g.reset(new THREE.Vector3(task.start.x, task.start.alt, task.start.z), task.start.heading)
  const wind = cond.windVec
  let t = 0, climbing = false, climbT = 0, climbBest = 0
  const input = { pitch: 0, roll: 0 }
  while (t < LIMIT_S) {
    const gate = gates.next
    const margin = glideMargin(g.pos, gate, wind, terrain, spec)
    if (climbing ? margin > 220 : margin > 60) climbing = false
    else if (margin < 0) { if (!climbing) { climbT = 0; climbBest = margin } climbing = true }
    // strop termiky: když už výš nejde a na bránu to (těsně) vychází, letět
    if (climbing) {
      climbT += DT
      if (margin > climbBest + 15) { climbBest = margin; climbT = 0 }
      if (climbT > 75 && margin > 30) climbing = false
    }

    let tx = gate.x, tz = gate.z, wantV = spec.vMinSink + 4
    const dGate = Math.hypot(gate.x - g.pos.x, gate.z - g.pos.z)
    let orbit = false
    if (climbing) {
      const th = lift.nearestThermal(g.pos)
      if (th) {
        tx = th.x; tz = th.z
        if (th.d < 110) orbit = true // v jádru: kroužit
        wantV = th.d < 400 ? spec.vMinSink + 1 : spec.vMinSink + 6
      }
    } else {
      // výška navíc se mění za rychlost; těsně před bránou srovnat výšku na ni
      const over = g.pos.y - gate.y - dGate * 0.05
      wantV = Math.min(spec.vMax - 4, spec.vMinSink + 4 + Math.max(0, over) * 0.2)
      // moc vysoko těsně před bránou → ostrá sestupná spirála
      if (dGate < 700 && g.pos.y - gate.y > 100 + dGate * 0.1) { orbit = true; wantV = spec.vMax * 0.7 }
    }
    const want = Math.atan2(tx - g.pos.x, -(tz - g.pos.z))
    const err = wrap(want - g.heading)
    input.roll = orbit ? (climbing ? 0.62 : 1) : Math.max(-1, Math.min(1, err * 1.6))
    // terén v dráze (8 s): přitáhnout a uhnout
    let warn = false
    for (let s = 2; s <= 8; s += 2) {
      const x = g.pos.x + Math.sin(g.heading) * g.v * s, z = g.pos.z - Math.cos(g.heading) * g.v * s
      if (g.pos.y + g.vario * s < terrain.heightAt(x, z) + 50) warn = true
    }
    if (warn) {
      // uhnout na tu stranu, kde je terén níž (ne slepě směrem k cíli)
      const probe = a => terrain.heightAt(g.pos.x + Math.sin(g.heading + a) * 600, g.pos.z - Math.cos(g.heading + a) * 600)
      wantV = spec.vMinSink + 2
      input.roll = probe(-1) < probe(1) ? -0.95 : 0.95
    }
    // knipl: rychlost drží přes podélný sklon (pitch > 0 = nos dolů)
    input.pitch = Math.max(-0.7, Math.min(1, (wantV - spec.vTrim) / spec.vSpan))
    if (process.env.DBG && Math.round(t * 10) % 300 === 0) console.log(Math.round(t), 'gate', gates.current + 1, 'alt', Math.round(g.pos.y), 'agl', Math.round(g.pos.y - terrain.heightAt(g.pos.x, g.pos.z)), 'gateY', Math.round(gate.y), 'dGate', Math.round(dGate), 'margin', Math.round(margin), climbing ? 'CLIMB' : 'go', orbit ? 'orbit' : '', 'v', Math.round(g.v), 'vario', g.vario.toFixed(1))
    g.update(DT, input, lift.liftAt(g.pos), wind, terrain)
    t += DT
    if (g.crashed) return { ok: false, why: `náraz u brány ${gates.current + 1} (${gate.name})`, t }
    if (gates.check(g.pos) && !gates.next) return { ok: true, t }
  }
  return { ok: false, why: `nestihl do ${LIMIT_S / 60} min (brána ${gates.current + 1})`, t }
}

const only = process.argv.slice(2)
let failed = 0
for (const region of REGIONS) {
  if (only.length && !only.includes(region.id)) continue
  const terrain = loadTerrain(region)
  // Sprint a velký úkol jsou pevné; denní úkol je pokaždé jiný a na mapu
  // přijde jednou za 11 dní → ověřit tři nejbližší kola.
  const dates = ['2026-12-10']
  for (let d = 0; d < 33; d++) {
    const date = addDays('2026-12-10', d)
    if (dailyRegionId(date) === region.id && !dates.includes(date)) dates.push(date)
  }
  for (let day = 0; day < dates.length; day++) {
  const tasks = buildTasks(region, terrain, dates[day])
  for (const wx of WEATHERS) {
    const sunDir = sunDirVector(wx.sun)
    const cond = deriveConditions(wx.w, wx.sun.elevDeg, region.cloud, region.source === 'online' ? terrain.meta.hmax : 0)
    // stejné pole termik jako ve hře: všechny tratě + uvítací stoupák
    const { routes, forced, avoid } = liftSetup(tasks)
    const lift = new LiftField(scene, terrain, cond, sunDir, routes, { thermal: region.thermal, ridge: region.ridge, forced, avoid })
    for (const task of Object.values(tasks)) {
      if (!task || (day > 0 && task.type !== 'daily')) continue
      const r = fly(terrain, task, lift, cond, cond.cloudBase - 250, GLIDERS.standard)
      const mm = `${Math.floor(r.t / 60)}:${String(Math.round(r.t % 60)).padStart(2, '0')}`
      console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${region.id.padEnd(9)} ${task.type.padEnd(6)} ${wx.name.padEnd(9)} ${mm.padStart(6)}` +
        `  ${(task.lengthM / 1000).toFixed(1)} km${task.type === 'daily' ? '  ' + task.gates.map(g => g.name).join(' > ') : ''}` +
        (r.ok ? '' : '  — ' + r.why))
      if (!r.ok) failed++
    }
  }
  }
}
if (failed) { console.error(`\n${failed} tratí AI pilot nedoletěl`); process.exit(1)
} else console.log('\nOK — všechny tratě jsou doletitelné')
