// world.js — celý obraz na jednom místě: krajina, lesy, domy, stíny, obloha.
// Hra (main.js) mu řekne počasí, slunce a kde je letadlo; o streamování dat
// a stupně kvality se stará sám.
//   scene    svět, na který svítí slunce a leží na něm vzduch a mraky
//   fxScene  průhledné věci a značky hry, kreslí se přes hotový obraz (fx.js)
import * as THREE from 'three'
import { Land } from './land.js'
import { Ground } from './ground.js'
import { Trees } from './trees.js'
import { Houses } from './houses.js'
import { SunMask } from './sunmask.js'
import { Sky } from './sky.js'
import { U } from './shading.js'
import { LEVELS } from './levels.js'

const late = (p, ms) => Promise.race([p, new Promise((_, bad) => setTimeout(() => bad(new Error('trvá moc dlouho')), ms))])

export class World {
  constructor(terrain, alps, level) {
    this.terrain = terrain; this.level = level; this.scale = 1; this.onHeight = () => {}
    const L = LEVELS[level]
    const r = this.renderer = new THREE.WebGLRenderer({ powerPreference: 'high-performance', antialias: false, stencil: false })
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap
    r.info.autoReset = false
    r.domElement.id = 'view'; document.body.prepend(r.domElement)
    this.scene = new THREE.Scene(); this.fxScene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 1, 3e5)
    this.land = terrain.land = new Land(terrain, r, { src: alps ? 'alps' : 'dmr5g', surf: L.surf })
    this.sky = new Sky(r, this.scene, this.fxScene, this.camera, this.land.frame, L)
    terrain.obstacleAt = (x, z) => this.obstacleAt(x, z)
    this.alps = alps; this._mapT = 9
  }

  /** Stáhnout základ. Bez přesných výšek nebo obzoru se dá letět, bez oblohy ne. */
  async load(progress = () => {}) {
    const soft = (p, what, ms) => late(p, ms).catch(e => console.warn(`${what} nenačteno:`, e.message))
    let n = 0; const total = this.alps ? 4 : 3, step = p => p.then(v => { progress(++n / total); return v })
    await Promise.all([
      step(this.sky.load()),
      step(soft(this.land.loadCore(), 'přesné výšky', 25000)),
      step(soft(this.land.loadFar(LEVELS[this.level].far), 'obzor', 25000)),
      this.alps && step(soft(this.land.loadBaked(), 'lesy', 25000)),
    ])
    const { scene, land, renderer } = this
    this.ground = new Ground(scene, land, renderer)
    this.houses = new Houses(scene, land)
    this.trees = new Trees(scene, land, renderer)
    this.mask = new SunMask(renderer, land, LEVELS[this.level].mask)
    land.onChange = (what, rect, keep) => {
      this.mask.refresh()
      if (what !== 'surf') this.ground.heightsChanged(rect, keep)
      if (what === 'far') return
      this.trees.changed(rect, keep)
      if (what === 'height') { this.houses.moved(rect, keep); this.onHeight() }
    }
  }

  /** @param o { sunDir, elev (skutečná výška slunce), weather, base (základna mraků), fog, snowLine } */
  setDay(o) {
    const w = o.weather, cc = w.cloudCover, wet = Math.min(1, w.precip / 2)
    this.sky.setWeather({
      base: o.base, high: Math.max((w.cloudHigh || 0) * 0.9, (cc - 0.35) / 0.65, 0), rain: wet, fog: o.fog,
      // opar je vázaný na výšku nad mořem → v horách přidat, ať je i v údolí
      haze: 2e-5 * Math.exp((this.terrain.meta.hmin - 400) / 1000) * (1 + cc * 0.7 + wet * 1.5),
    })
    this.sky.setSun(o.sunDir)
    this.sky.setOvercast(cc * cc)
    this.houses.uDusk.value = Math.max(0, Math.min(1, (7 - o.elev) / 11))
    if (o.snowLine != null) { U.uSnowLine.value = o.snowLine; U.uSnow.value = 0.94 }
    this.mask.update(this.sky.sun, true)
  }

  setLevel(level) {
    this.level = level
    const L = LEVELS[level]
    this.ground.setDetail(L.detail)
    this.trees.setQuality(L.trees, L.near)
    this.houses.radius = L.houses; this.houses.sharp = L.sharp
    this.land.setFine(...L.fine)
    this.sky.applyQuality(L)
    if (this.mask.size !== L.mask) { this.mask.dispose(); this.mask = new SunMask(this.renderer, this.land, L.mask); this.mask.update(this.sky.sun, true) }
    this.resize()
  }

  /** Hustota bodů při měřítku 1. */
  density(level = this.level) {
    const L = LEVELS[level]
    return Math.min(devicePixelRatio || 1, 2, Math.max(L.pr, Math.sqrt(L.mp * 1e6 / (innerWidth * innerHeight))))
  }

  resize() {
    const c = this.camera
    this.w = innerWidth; this.h = innerHeight
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, this.density() * this.scale))
    this.renderer.setSize(innerWidth, innerHeight)
    this.sky.setSize(innerWidth, innerHeight)
    c.aspect = innerWidth / innerHeight; c.updateProjectionMatrix()
  }

  /** Vršek toho, do čeho se dá narazit: koruny stromů a střechy. */
  obstacleAt(x, z) {
    const h = this.land.height(x, z), t = this.land.trees(x, z)
    return Math.max(t > 4 ? h + t * 0.7 : h, this.houses.topAt(x, z))
  }

  /** Je letadlo na slunci? Paprsek nad krajinou (stíny mraků řeší shader). */
  sunAt(p) {
    const s = this.sky.sun, h = Math.max(1e-3, Math.hypot(s.x, s.z)), k = s.y / h, top = this.terrain.meta.hmax + 40
    let o = 1
    for (let d = 30; d < 9000; d *= 1.35) {
      const x = p.x + s.x / h * d, z = p.z + s.z / h * d, y = p.y + k * d
      if (y > top) break
      o = Math.min(o, 0.5 + (y - this.land.ground(x, z) - this.land.trees(x, z)) / (1 + d * 0.012))
    }
    return Math.max(0, Math.min(1, o))
  }

  /**
   * Jednou za snímek, když už kamera stojí na místě.
   * @param focus kolem čeho držet detail; clouds, rain viz weathermap.js
   */
  update(dt, time, focus, clouds, rain) {
    const cam = this.camera.position, L = LEVELS[this.level]
    U.uTime.value = time; U.uCam.value.copy(cam)
    this.land.update(focus.x, focus.z, L.reach)
    this.mask.update(this.sky.sun)
    this.ground.update(this.camera, this.renderer.domElement.height)
    this.trees.update(cam, 2)
    this.houses.update(cam, cam.y - this.land.ground(cam.x, cam.z))
    this._mapT += dt
    if (this._mapT > 0.4) { this._mapT = 0; this.sky.map.draw(clouds, rain) }
  }

  render(dt, focus) {
    // hlídat přímo rozměr: iPhone při otočení a schování lišt hlásí resize dřív, než platí
    if (innerWidth !== this.w || innerHeight !== this.h) this.resize()
    this.renderer.info.reset(); this.sky.render(dt, focus)
  }

  /** Před startem: doplnit stromy, domy a snímky v okolí, ať se neskládají před očima. */
  async warm(focus, ms = 4000) {
    const t = performance.now(), cam = this.camera
    cam.updateMatrixWorld()
    for (let i = 0; performance.now() - t < ms; i++) {
      this.land.update(focus.x, focus.z, LEVELS[this.level].reach)
      this.ground.update(cam, innerHeight)
      const a = this.trees.update(cam.position, 6), b = this.houses.update(cam.position, 200)
      if (i > 6 && a && b && this.ground.pending < 6) break
      await new Promise(r => setTimeout(r, 60))
    }
  }
}
