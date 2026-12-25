// lift.js — model a VIZUALIZACE proudění: termické komíny na osluněných
// svazích (částicové víry + kumulus + kroužící ptáci), svahové proudění na
// návětrných hřebenech, klesání v závětří. Jádro hry: pilot čte krajinu.
import * as THREE from 'three'

function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class LiftField {
  /**
   * routePoints: [{x,z}] — body všech tratí oblasti; podél nich jsou zaručené
   *   „domovské" termiky.
   * opts.thermal / opts.ridge — výšková pásma oblasti (viz regions.js)
   * opts.forced: [{x,z}] — termiky přesně na daném místě (uvítací stoupák
   *   před nosem po startu, ať nováček nespadne dřív, než pochopí hru)
   */
  constructor(scene, terrain, cond, sunDir, routePoints = [], opts = {}, seed = 20260801) {
    this.terrain = terrain
    this.cond = cond          // {thermalStrength, cloudBase, windVec}
    this.sunDir = sunDir
    this.routePoints = routePoints
    this.tp = opts.thermal || { hMin: 900, hMax: 3100, hOpt: 1900, hSpan: 2400, minSlope: 0.08, flat: 0 }
    this.rp = opts.ridge || { hMin: 1100, hMax: 3400 }
    this.forced = opts.forced || []
    // místa, kde stoupák NEchceme: cílové brány — do cíle se klesá a jádro
    // termiky přesně nad ním by z doletu dělalo přetahovanou s variometrem
    this.avoid = opts.avoid || []
    this.group = new THREE.Group()
    this.time = 0
    const rng = mulberry32(seed)

    this._placeThermals(rng)
    this._buildThermalViz(rng)
    scene.add(this.group)
  }

  // ── termika: skóruj náhodná místa podle oslunění svahu a výšky ──
  _placeThermals(rng) {
    this.thermals = []
    const t = this.terrain
    const sunAz = Math.atan2(this.sunDir.x, -this.sunDir.z) // azimut KE slunci v osách světa
    const tries = 4000
    const candidates = []
    for (let i = 0; i < tries; i++) {
      const x = 1500 + rng() * (t.sizeX - 3000)
      const z = 1500 + rng() * (t.sizeZ - 3000)
      const h = t.heightAt(x, z)
      const tp = this.tp
      if (h < tp.hMin || h > tp.hMax) continue
      const { slope, aspect } = t.slopeAspect(x, z)
      if (slope < tp.minSlope) continue
      // svah kouká ke slunci → dobrý sběrač; aspect je směr po svahu dolů
      const facing = Math.cos(aspect - sunAz)
      // `flat` > 0: stoupá to i z roviny (česká pole), svah ke slunci je bonus
      const hTerm = tp.hSpan ? 1 - Math.abs(h - tp.hOpt) / tp.hSpan : 1
      const score = (tp.flat + facing * Math.min(0.5, slope)) * hTerm
      if (this.avoid.some(a => Math.hypot(a.x - x, a.z - z) < 700)) continue
      if (score > 0.03) candidates.push({ x, z, h, score })
    }
    candidates.sort((a, b) => b.score - a.score)

    const add = (c, strengthBoost = 1) => {
      const s = this.cond.thermalStrength * (0.75 + rng() * 0.5) * strengthBoost
      this.thermals.push({
        x: c.x, z: c.z, ground: c.h,
        r: 240 + rng() * 160,
        strength: s,
        top: Math.min(this.cond.cloudBase, c.h + 1700 + s * 450),
        phase: rng() * Math.PI * 2,
        birds: rng() < 0.45,
      })
    }

    // 0) vynucené termiky (uvítací stoupák před startem)
    for (const f of this.forced) {
      add({ x: f.x, z: f.z, h: t.heightAt(f.x, f.z) }, 1.25)
      this.thermals[this.thermals.length - 1].birds = true
    }

    // 1) DOMOVSKÉ termiky podél trati: u každého bodu trati a mezilehu
    //    najdi nejlepšího kandidáta do 1 500 m — trať je tím vždy letitelná,
    //    hráč je jen musí umět najít a využít.
    // routePoints smí být i víc tratí za sebou (pole polí) — sprint, velký
    // úkol a denní úkol sdílejí jedno pole termik
    const routes = Array.isArray(this.routePoints[0]) ? this.routePoints : [this.routePoints]
    const anchors = []
    const pushAnchor = p => {
      if (!anchors.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 700)) anchors.push(p)
    }
    for (const route of routes) {
      for (let i = 0; i < route.length; i++) {
        // cíl (poslední bod) kotvu nedostává — tam už výšku nepotřebuješ
        if (i < route.length - 1 || route.length === 1) pushAnchor(route[i])
        if (i + 1 < route.length) {
          const a = route[i], b = route[i + 1]
          const d = Math.hypot(b.x - a.x, b.z - a.z)
          // mezilehlé kotvy po ~2,6 km — dlouhý úsek nesmí zůstat bez stoupáku
          const n = Math.floor(d / 2600)
          for (let k = 1; k <= n; k++) {
            pushAnchor({ x: a.x + (b.x - a.x) * k / (n + 1), z: a.z + (b.z - a.z) * k / (n + 1) })
          }
        }
      }
    }
    for (const an of anchors) {
      const near = candidates.find(c =>
        Math.hypot(c.x - an.x, c.z - an.z) < 1500 &&
        !this.thermals.some(q => Math.hypot(q.x - c.x, q.z - c.z) < 900))
      if (near) { add(near, 1.15); continue }
      // žádný kandidát (např. bod nad údolím) → syntetická termika na
      // nejbližším svahu směrem k trati
      let best = null, bestD = 1e9
      for (const c of candidates) {
        const d = Math.hypot(c.x - an.x, c.z - an.z)
        if (d < bestD && !this.thermals.some(q => Math.hypot(q.x - c.x, q.z - c.z) < 900)) {
          bestD = d; best = c
        }
      }
      if (best && bestD < 3000) add(best, 1.15)
    }

    // 2) zbytek mapy — volná krajina (ať se dá létat i mimo trať)
    for (const c of candidates) {
      if (this.thermals.length >= MAX_THERMALS) break
      if (this.thermals.some(q => Math.hypot(q.x - c.x, q.z - c.z) < 880)) continue
      add(c)
    }
  }

  /** Nejbližší použitelná termika (jádro v mé výšce, strop nade mnou). */
  nearestThermal(pos) {
    const wind = this.cond.windVec
    const wl = Math.max(1, wind.length())
    let best = null, bestD = Infinity
    for (const th of this.thermals) {
      if (th.top < pos.y + 120) continue // už by mě nezvedla
      const drift = Math.max(0, pos.y - th.ground) * 0.11
      const cx = th.x + wind.x * drift / wl
      const cz = th.z + wind.z * drift / wl
      const d = Math.hypot(pos.x - cx, pos.z - cz)
      if (d < bestD) {
        bestD = d
        best = { x: cx, y: Math.min(th.top - 100, Math.max(pos.y, th.ground + 400)), z: cz, d }
      }
    }
    return best
  }

  /** Vertikální rychlost vzduchu v bodě (m/s, + nahoru) */
  liftAt(pos) {
    let w = -0.35 // plošné mírné klesání mezi stoupáky
    const wind = this.cond.windVec

    for (const th of this.thermals) {
      if (pos.y > th.top + 150 || pos.y < th.ground - 50) continue
      // komín se s výškou naklání po větru
      const drift = (pos.y - th.ground) * 0.11
      const cx = th.x + wind.x * drift / Math.max(1, wind.length())
      const cz = th.z + wind.z * drift / Math.max(1, wind.length())
      const d = Math.hypot(pos.x - cx, pos.z - cz)
      if (d > th.r * 2.2) continue
      const core = Math.exp(-(d * d) / (th.r * th.r * 0.55))
      // slábne u vrcholu, sílí kus nad zemí
      const hFrac = (pos.y - th.ground) / (th.top - th.ground)
      const prof = hFrac < 0 ? 0 : hFrac > 1 ? Math.max(0, 1 - (hFrac - 1) * 4) : 0.8 + 0.2 * Math.sin(Math.min(1, hFrac * 1.15) * Math.PI)
      w += th.strength * core * prof
      // věnec slabého klesání okolo komína
      if (d > th.r && d < th.r * 2.2) w -= 0.5 * (1 - Math.abs(d - th.r * 1.6) / (th.r * 0.6)) * prof
    }

    // svahové proudění: vítr do svahu = stoupání podél svahu (do ~400 m AGL)
    const ground = this.terrain.heightAt(pos.x, pos.z)
    const agl = pos.y - ground
    if (agl < 450 && wind.lengthSq() > 0.4) {
      const n = this.terrain.normalAt(pos.x, pos.z, _nrm)
      const horiz = _tmp.set(n.x, 0, n.z)
      const upslope = -(wind.x * horiz.x + wind.z * horiz.z) // vítr PROTI normále = návětrný svah
      const band = Math.max(0, 1 - agl / 450)
      if (upslope > 0) w += Math.min(4, upslope * 0.9) * band
      else w += Math.max(-2, upslope * 0.5) * band // závětří = klesák (zmírněno, ať je hra fér)
    }
    return w
  }

  /** Měkký kulatý sprite (radiální gradient) pro Points. */
  _softSprite(rgb = '255,242,200') {
    const c = document.createElement('canvas')
    c.width = c.height = 32
    const ctx = c.getContext('2d')
    const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15)
    g.addColorStop(0, `rgba(${rgb},0.9)`)
    g.addColorStop(1, `rgba(${rgb},0)`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 32, 32)
    return new THREE.CanvasTexture(c)
  }

  // ── vizualizace: částicové sloupce + kumulus + ptáci ──
  _buildThermalViz(rng) {
    const P_PER = (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) ? 14 : 26
    const n = this.thermals.length * P_PER
    this._pPer = P_PER
    this.partBase = new Float32Array(n * 4) // x,z,phase,radiusFrac
    const positions = new Float32Array(n * 3)
    let pi = 0
    for (let ti = 0; ti < this.thermals.length; ti++) {
      const th = this.thermals[ti]
      for (let k = 0; k < P_PER; k++) {
        this.partBase[pi * 4] = th.x
        this.partBase[pi * 4 + 1] = th.z
        this.partBase[pi * 4 + 2] = rng() * Math.PI * 2
        this.partBase[pi * 4 + 3] = 0.25 + rng() * 0.75
        positions[pi * 3 + 1] = th.ground
        pi++
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    this.particles = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xffffff, size: 15, transparent: true, opacity: 0.42,
      map: this._softSprite('255,242,200'), sizeAttenuation: true, depthWrite: false,
    }))
    this.group.add(this.particles)

    // svahové proudění: proudící částice na návětrných svazích (vidět, kde zvedá)
    this._buildRidgeViz(rng)

    // Kumulus nad každou termikou — ukazuje strop stoupání. Kreslí ho objemové
    // mraky (gfx/weathermap.js); tady je jen poloha, velikost a stáří.
    this.clouds = this.thermals.map(th => ({ x: th.x, z: th.z, r: 800 + rng() * 420 + th.r * 0.9, k: 1, seed: rng(), cycle: rng() }))

    // ptáci: jednoduché "V" kroužící v termice = jistota stoupání
    this.birds = []
    const birdGeo = new THREE.BufferGeometry()
    birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      -5, 0, 0, 0, 1, 1.5, 0, 0, 0, 5, 0, 0, 0, 1, 1.5,
    ], 3))
    birdGeo.setIndex([0, 1, 2, 2, 1, 3, 1, 4, 3])
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x222222, side: THREE.DoubleSide, transparent: true })
    for (const th of this.thermals) {
      if (!th.birds) continue
      const flock = []
      const count = 2 + (rng() * 2 | 0)
      for (let b = 0; b < count; b++) {
        const m = new THREE.Mesh(birdGeo, birdMat)
        flock.push({ m, off: rng() * Math.PI * 2, alt: 0.35 + rng() * 0.4, r: 60 + rng() * 60 })
        this.group.add(m)
      }
      this.birds.push({ th, flock })
    }
  }

  _buildRidgeViz(rng) {
    this.ridgeSites = []
    const wind = this.cond.windVec
    if (wind.length() < 2) { this.ridge = null; return }
    const t = this.terrain
    for (let gz = 1200; gz < t.sizeZ - 1200 && this.ridgeSites.length < 240; gz += 620) {
      for (let gx = 1200; gx < t.sizeX - 1200 && this.ridgeSites.length < 240; gx += 620) {
        const n = t.normalAt(gx, gz)
        const upslope = -(wind.x * n.x + wind.z * n.z)
        if (upslope < 1.4) continue
        const h = t.heightAt(gx, gz)
        if (h < this.rp.hMin || h > this.rp.hMax) continue
        // směr po svahu nahoru (proti gradientu)
        const len = Math.hypot(n.x, n.z) || 1
        this.ridgeSites.push({
          x: gx + (rng() - 0.5) * 300, z: gz + (rng() - 0.5) * 300,
          dx: -n.x / len, dz: -n.z / len, s: Math.min(3, upslope),
        })
      }
    }
    const P = 3
    const count = this.ridgeSites.length * P
    if (!count) { this.ridge = null; return }
    this._ridgeP = P
    const pos = new Float32Array(count * 3)
    this.ridgePhase = new Float32Array(count)
    for (let i = 0; i < count; i++) this.ridgePhase[i] = rng()
    const geo2 = new THREE.BufferGeometry()
    geo2.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    this.ridge = new THREE.Points(geo2, new THREE.PointsMaterial({
      color: 0xffffff, size: 12, transparent: true, opacity: 0.26,
      map: this._softSprite('214,232,248'), sizeAttenuation: true, depthWrite: false,
    }))
    this.group.add(this.ridge)
  }

  update(dt) {
    this.time += dt
    const pos = this.particles.geometry.attributes.position
    const wind = this.cond.windVec
    const wl = Math.max(1, wind.length())
    let pi = 0
    for (const th of this.thermals) {
      const span = th.top - th.ground
      const rate = th.strength * 0.55 // vizuální rychlost stoupání částic
      for (let k = 0; k < this._pPer; k++, pi++) {
        const phase = this.partBase[pi * 4 + 2]
        const rf = this.partBase[pi * 4 + 3]
        const cyc = ((this.time * rate + phase * 40) % span)
        const y = th.ground + cyc
        const drift = cyc * 0.11
        const ang = phase + this.time * (0.55 + rf * 0.3)
        pos.array[pi * 3] = th.x + wind.x * drift / wl + Math.cos(ang) * th.r * rf * 0.8
        pos.array[pi * 3 + 1] = y
        pos.array[pi * 3 + 2] = th.z + wind.z * drift / wl + Math.sin(ang) * th.r * rf * 0.8
      }
    }
    pos.needsUpdate = true

    // kumuly: pomalý drift po větru, zrod → rozpad (cyklus ~3 min)
    for (let ci = 0; ci < this.clouds.length; ci++) {
      const cl = this.clouds[ci], th = this.thermals[ci]
      const cyc = cl.cycle = (cl.cycle + dt / 180) % 1
      const drift = (th.top - th.ground) * 0.11
      cl.x = th.x + wind.x * drift / wl + wind.x * cyc * 140
      cl.z = th.z + wind.z * drift / wl + wind.z * cyc * 140
      const op = Math.sin(Math.PI * Math.min(1, cyc * 1.25)) // rychlý zrod, pomalý rozpad
      cl.k = 0.45 + 0.55 * op
    }

    // svahové částice: kloužou po svahu vzhůru a rozpouštějí se
    if (this.ridge) {
      const rp = this.ridge.geometry.attributes.position
      for (let i = 0; i < this.ridgePhase.length; i++) {
        const site = this.ridgeSites[(i / this._ridgeP) | 0]
        const f = (this.time * 0.12 * site.s + this.ridgePhase[i]) % 1
        const dist = f * 620
        const x = site.x + site.dx * dist
        const z = site.z + site.dz * dist
        rp.array[i * 3] = x
        rp.array[i * 3 + 1] = this.terrain.heightAt(x, z) + 26 + f * 90
        rp.array[i * 3 + 2] = z
      }
      rp.needsUpdate = true
    }

    for (const grp of this.birds) {
      const th = grp.th
      for (const b of grp.flock) {
        const ang = this.time * 0.5 + b.off
        const y = th.ground + (th.top - th.ground) * b.alt + Math.sin(this.time * 0.4 + b.off) * 30
        const drift = (y - th.ground) * 0.11
        b.m.position.set(
          th.x + wind.x * drift / wl + Math.cos(ang) * b.r,
          y,
          th.z + wind.z * drift / wl + Math.sin(ang) * b.r,
        )
        b.m.rotation.y = -ang - Math.PI / 2
        b.m.rotation.z = 0.3
        b.m.scale.y = 0.6 + Math.abs(Math.sin(this.time * 6 + b.off * 3)) * 0.9 // mávání
      }
    }
  }
}

const MAX_THERMALS = 72
const _nrm = new THREE.Vector3()
const _tmp = new THREE.Vector3()
