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
import { CityShadow } from './cityshadow.js'
import { SunMask } from './sunmask.js'
import { Sky } from './sky.js'
import { U } from './shading.js'
import { LEVELS } from './levels.js'

const V = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4()

export class World {
  /** @param crew viz crew.js; core = přesné výšky mapy, když už jsou | null; canvas = plátno ze zkoušky grafiky (probe.js) */
  constructor(terrain, level, crew, core, canvas) {
    this.terrain = terrain; this.level = level; this.scale = 1; this.onHeight = () => {}
    this.onLoad = () => {}; this.frames = 0 // jak dlouho trval snímek i s grafikou, viz _time
    const L = LEVELS[level]
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false, stencil: false })
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap
    r.info.autoReset = false
    r.domElement.id = 'view'; document.body.prepend(r.domElement)
    this.scene = new THREE.Scene(); this.fxScene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 1, 3e5); this.view = new THREE.Frustum()
    this.land = terrain.land = new Land(terrain, r, { crew, core, surf: L.surf })
    this.sky = new Sky(r, this.scene, this.fxScene, this.camera, this.land.frame, L)
    terrain.obstacleAt = (x, z) => this.obstacleAt(x, z)
    this._mapT = 9
  }

  /**
   * Postavit krajinu. Čeká se jen na oblohu; obzor (a nad obcemi přesné výšky)
   * se doplní, jakmile dorazí, a když nedorazí, dá se letět i bez nich.
   * @param o { sky: slib skyFiles(), far: slib askFar() }
   */
  async load({ sky, far }) {
    const soft = (p, what) => p.catch(e => console.warn(`${what} nenačteno:`, e.message))
    const files = await sky
    // velké tabulky světla a tvary mraků (27 MB) po nahrání do grafiky procesor nepotřebuje
    for (const t of [...Object.values(files.atm), files.shape]) if (t.isData3DTexture) t.onUpdate = () => { t.image.data = null; t.onUpdate = null }
    this.sky.build(files)
    const { scene, land, renderer } = this
    this.ground = new Ground(scene, land, renderer)
    this.houses = new Houses(scene, land)
    this.city = new CityShadow(renderer, this.houses)
    this.trees = new Trees(scene, land, renderer)
    // co je blíž nebo levnější, kreslí se dřív: letadlo a domy (0), stromy, a drahý povrch země až tam, kde nic nestojí
    this.trees.nearGroup.renderOrder = 1; this.trees.group.renderOrder = 2; this.ground.group.renderOrder = 3
    this._shadows()
    this.mask = new SunMask(renderer, land, 512)
    land.onChange = (what, rect, keep) => {
      this.mask.refresh(rect); this.nextMask?.refresh(rect)
      if (what !== 'surf') this.ground.heightsChanged(rect, keep)
      if (what === 'far') return
      this.trees.changed(rect, keep)
      if (what === 'height') { this.houses.moved(rect, keep); this.onHeight() }
    }
    soft(land.loadCore(), 'přesné výšky'); soft(land.loadFar(far), 'obzor')
  }

  /** @param o { sunDir, elev (skutečná výška slunce), weather, base (základna mraků), fog, snowLine, soft: za letu, stíny krajiny dopočítat postupně } */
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
    U.uSnowLine.value = o.snowLine ?? 99999; U.uSnow.value = o.snowLine == null ? 0 : 0.94
    if (o.snowLine != null && o.snowLine < this.terrain.meta.hmin) this.sky.grade.get('warm').value *= 0.3 // bílo všude: teplý nádech by ze sněhu udělal písek
    if (!o.soft) this._maskFrom(this.sky.sun)
  }

  /**
   * Nové stíny krajiny: hned jen hrubé, plné rozlišení se dopočítá po čtvercích za běhu.
   * Celá mapa naráz jsou miliardy čtení a slabší grafika u nich stála i vteřiny.
   */
  _maskFrom(sun, coarse = true) {
    this.nextMask?.dispose(); this.nextMask = null
    if (coarse) { if (this.mask.size > 512) { this.mask.dispose(); this.mask = new SunMask(this.renderer, this.land, 512) } this.mask.update(sun, true) }
    const size = LEVELS[this.level].mask; if (this.mask.size === size) return
    const shown = U.uSunMask.value
    this.nextMask = new SunMask(this.renderer, this.land, size); U.uSunMask.value = shown // než bude hotová, platí dosavadní
  }

  _maskStep() {
    const m = this.nextMask, sun = this.sky.sun
    if (!m) { this.mask.update(sun); return }
    m.update(sun)
    if (!m.list.length) { this.mask.dispose(); this.mask = m; this.nextMask = null }
  }

  /** Do ostré mapy stínů (140 m kolem letadla) kreslit jen to, co do ní sahá: dvojníky domů a bližší stromy. */
  _shadows() {
    const s = this.renderer.shadowMap, draw = s.render, root = { visible: true, layers: this.scene.layers, children: null }
    s.render = (lights, scene, camera) => {
      if (!lights.length) return
      const f = this.sky.light.target.position, z = this.sky.sun, x = X.crossVectors(UP, z).normalize(), y = Y.crossVectors(z, x)
      const hit = b => {
        const cx = (b.min.x + b.max.x) / 2 - f.x, cy = (b.min.y + b.max.y) / 2 - f.y, cz = (b.min.z + b.max.z) / 2 - f.z, ex = b.max.x - f.x - cx, ey = b.max.y - f.y - cy, ez = b.max.z - f.z - cz
        const over = (a, lo, hi) => { const d = cx * a.x + cy * a.y + cz * a.z, e = ex * Math.abs(a.x) + ey * Math.abs(a.y) + ez * Math.abs(a.z); return d + e > lo && d - e < hi }
        return over(x, -71, 71) && over(y, -71, 71) && over(z, -1701, 900)
      }
      this.houses.castNear(hit); this.trees.castNear(hit)
      root.children = [...scene.children, this.houses.casters]
      draw.call(s, lights, root, camera)
    }
  }

  setLevel(level) {
    this.level = level
    const L = LEVELS[level]
    this.ground.setDetail(L)
    this.trees.setQuality(L.trees, L.near)
    this.houses.setQuality(L); this.city.setQuality(L.city)
    this.land.setFine(...L.fine)
    this.sky.applyQuality(L)
    if ((this.nextMask || this.mask).size !== L.mask) this._maskFrom(this.sky.sun, false)
    this.resize()
  }

  /** Hustota bodů při měřítku 1. */
  density(level = this.level) { return World.density(level) }
  static density(level) {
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
  /** @param fast letí se tak rychle, že nejjemnější reliéf nemá smysl stahovat */
  update(dt, time, focus, clouds, rain, fast) {
    const cam = this.camera.position, L = LEVELS[this.level]
    U.uTime.value = time; U.uCam.value.copy(cam)
    this.land.update(focus.x, focus.z, L.reach, fast)
    this._maskStep()
    this.ground.update(this.camera, this.renderer.domElement.height)
    this.camera.updateMatrixWorld(); this.view.setFromProjectionMatrix(M.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse))
    this.trees.update(cam, 2, this.view)
    this.houses.update(cam, cam.y - this.land.ground(cam.x, cam.z), dt, this.view)
    this.city.update(cam, this.camera.getWorldDirection(V), this.land.ground(cam.x, cam.z), this.sky.sun, this.houses.stamp, dt)
    this._mapT += dt
    if (this._mapT > 0.4) { this._mapT = 0; this.sky.map.draw(clouds, rain) }
  }

  render(dt, focus) {
    // hlídat přímo rozměr: iPhone při otočení a schování lišt hlásí resize dřív, než platí
    if (innerWidth !== this.w || innerHeight !== this.h) this.resize()
    this.renderer.info.reset(); this.sky.render(dt, focus)
    if (++this.frames % 20 === 0 && !this.timing) this._time()
  }

  /** Změřit, kdy grafika tenhle snímek dokončí (počítá se od začátku snímku, viz main.js). Safari jinak čas grafiky neprozradí. */
  _time() {
    const gl = this.renderer.getContext(), s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), t0 = this.began, { port1, port2 } = new MessageChannel()
    gl.flush(); this.timing = true
    port1.onmessage = () => {
      const t = performance.now() - t0, ok = gl.getSyncParameter(s, gl.SYNC_STATUS) === gl.SIGNALED
      if (!ok && t < 200) { port2.postMessage(0); return }
      gl.deleteSync(s); port1.close(); this.timing = false
      if (ok) this.onLoad(t)
    }
    port2.postMessage(0)
  }

  /**
   * Přeložit shadery předem a souběžně. První snímek by je jinak překládal jeden po druhém
   * a stránka u toho pár vteřin stála. Které to budou, ukáže snímek nanečisto: projde
   * celým zpracováním obrazu, jen místo kreslení si zapíše, čím by se kreslilo.
   * @param frame() jeden snímek hry
   * @returns materiály, které se použijí
   */
  compile(frame) {
    const r = this.renderer, sky = this.sky, draw = r.renderBufferDirect, env = sky.envDir.clone(), list = new Map(); sky.dry = true
    const add = (mat, obj, cam, scene, rt) => list.set(mat.id + (obj.isInstancedMesh ? 'i' : ''), [mat, obj, cam, scene || this.scene, rt]) // bez scény se kreslí stíny
    sky.render = (...a) => {
      r.renderBufferDirect = (cam, scene, geo, mat, obj) => { if (!Array.isArray(obj.material)) add(mat, obj, cam, scene, r.getRenderTarget()) }
      try { Object.getPrototypeOf(sky).render.apply(sky, a) } finally { r.renderBufferDirect = draw }
    }
    // světlo oblohy ani stíny mraků se nenakreslily
    try { frame() } finally { delete sky.render; sky.dry = false; sky.shade.reset(); if (!env.equals(sky.envDir)) sky.envDir.set(0, 0, 0) }
    // domy a vzdálené stromy teprve dorazí
    const sample = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), main = [...list.values()].find(e => e[3] === this.scene && !e[0].isMeshDepthMaterial)
    for (const m of [this.houses.mat, this.trees.farMat]) if (m && main) add(m, new THREE.Mesh(sample, m), ...main.slice(2))
    const old = r.getRenderTarget()
    for (const [mat, obj, cam, scene, rt] of list.values()) {
      // three.js pozná hotový shader i podle pořadí přepínačů, a to se zapínáním mění → vždy podle abecedy
      if (mat.defines && !mat.userData.sorted) { mat.defines = new Proxy(mat.defines, { ownKeys: d => Reflect.ownKeys(d).sort() }); mat.userData.sorted = true }
      const m = obj.material; obj.material = mat // rozostření mění materiál téhož obdélníku za běhu
      r.setRenderTarget(rt); r.compile(obj, cam, scene); obj.material = m
    }
    r.setRenderTarget(old)
    return new Set([...list.values()].map(e => e[0]))
  }

  /** Počkat, až grafika doloží; stránka zatím žije. */
  async _compiled() {
    const all = this.renderer.info.programs
    for (let i = 0; i < 600 && !all.every(p => p.isReady()); i++) await new Promise(ok => setTimeout(ok, 16))
    // na seznam proměnných se čeká, než grafika dožene všechno zadané → zeptat se, dokud nekreslí
    let t = performance.now()
    for (const p of [...all]) { p.getUniforms(); if (performance.now() - t > 8) { await new Promise(ok => setTimeout(ok)); t = performance.now() } }
  }

  /** První obraz: shadery a po jedné i velké textury, ať není všechno v jednom snímku. */
  async start(frame) {
    const r = this.renderer, sky = this.sky, tex = new Set()
    r.initTexture(this.land.basePhoto) // největší; za překladem by čekala ve frontě
    // napodruhé, protože mraky se do vzduchu a stínů zapojí až po prvním snímku
    const mats = this.compile(() => { frame(); sky.render(0, sky.light.target.position) })
    for (const m of mats) for (const u of Object.values(m.uniforms || {})) if (u?.value?.isTexture && u.value.version && !u.value.isRenderTargetTexture) tex.add(u.value)
    for (const t of tex) { r.initTexture(t); await new Promise(ok => setTimeout(ok)) }
    await this._compiled()
  }

  /** Shadery jiného stupně kvality předem, ať přepnutí za letu neškubne. Hotové si three.js pamatuje. */
  async prepare(level) {
    const sky = this.sky, now = sky.opt, L = LEVELS[level]
    sky.applyQuality({ ...now, clouds: L.clouds, flare: L.flare })
    try { this.compile(() => { for (let i = 0; i < 2; i++) sky.render(0, sky.light.target.position) }) } finally { sky.applyQuality(now) }
    do await new Promise(ok => setTimeout(ok, 50)); while (this.warming) // překládá se dál, jen neotravovat grafiku při rozjezdu
    await this._compiled()
  }

  /** Urychlit doplnění stromů, domů a snímků v okolí (běží za menu, let na to nečeká). */
  async warm(focus, ms = 4000) {
    const t = performance.now(), cam = this.camera
    cam.updateMatrixWorld(); this.warming = true
    for (let i = 0; performance.now() - t < ms; i++) {
      this.land.update(focus.x, focus.z, LEVELS[this.level].reach)
      this.ground.update(cam, innerHeight)
      for (let k = 0; k < 12 && this.nextMask; k++) this._maskStep()
      const a = this.trees.update(cam.position, 6), b = this.houses.update(cam.position, 200)
      if (i > 6 && a && b && this.ground.pending < 6 && !this.nextMask) break
      await new Promise(r => setTimeout(r, 60))
    }
    this.warming = false
  }
}
