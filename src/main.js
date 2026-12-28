// main.js — WINDFLIGHT: větroněm nad Mont Blankem i nad Českem. Reálný terén,
// skutečné dnešní počasí (Open-Meteo), viditelné proudění vzduchu.
// Úkol: prolétnout všemi branami — bez využití termiky a svahů to nejde.
// Tratě: sprint (pár minut), denní úkol, velký úkol; proti duchovi vlastního
// rekordu nebo kamaráda, který poslal výzvu.
import * as THREE from 'three'
import { Terrain } from './terrain.js'
import { loadWeather, deriveConditions, sunPosition, sunDirVector, applyUrlOverrides, seasonDate, SEASONS } from './weather.js'
import { LiftField } from './lift.js'
import { Glider, AIRCRAFT, polarSink } from './glider.js'
import { turnBack } from './planes.js'
import { Gates } from './gates.js'
import { Vario } from './vario.js'
import { FlightControls } from './controls.js'
import { UI } from './ui.js'
import { SnowSpray } from './spray.js'
import * as settings from './settings.js'
import { Atmosphere } from './atmosphere.js'
import { currentRef, regionById, placeRegion, regionRef, switchRegion, CHAMONIX } from './regions.js'
import { buildTasks, liftSetup, findPeaks, dailyRegionId, todayPrague, TASK_LABEL } from './tasks.js'
import { loadPlaces, placeById, nearestPlace, localPlaces, townUnder } from './places.js'
import { activeEvent, Snowfall, Bonfires } from './events.js'
import { loadOnlineTerrain, loadPhoto } from './online-terrain.js'
import { bboxAround, GRID } from './geo.js'
import { World } from './gfx/world.js'
import { Crew } from './gfx/crew.js'
import { askCore, askFar } from './gfx/land.js'
import { skyFiles } from './gfx/sky.js'
import { LEVELS, ORDER } from './gfx/levels.js'
import { Pace, startAt } from './gfx/pace.js'
import { probe } from './gfx/probe.js'
import { afterCrash, guard } from './rescue.js'
import { initFullscreen } from './fullscreen.js'
import { track, trackVisit, once, fpsBucket } from './stats.js'
import { GhostRecorder, GhostPlayer, decodeGhost, ghostStateAt } from './ghost.js'
import {
  profile, recordFlight, getBest, setBest, bestKey, pruneDaily, selectedGlider, selectGlider, addStamp, stampCount, GLIDER_UNLOCK,
} from './profile.js'
import { uploadGhost, fetchGhost, getSavedName } from './leaderboard.js'
import { buildCard, shareChallenge } from './share.js'
import { formatTime, formatDelta, place } from './ui.js'

const TASK_TYPES = ['sprint', 'daily', 'race']
const SEASON_NEXT = { dnes: 'leto', leto: 'zima', zima: 'dnes' }
const LEVEL_NAME = { low: 'nízká', med: 'střední', high: 'vysoká', ultra: 'nejvyšší' }

class Game {
  /** @param weather skutečné počasí, nebo null (hraje se vybrané roční období a ještě nedorazilo)
   *  @param challenge výzva od kamaráda (z /api/ghost) nebo null */
  constructor(region, terrain, weather, world, challenge = null) {
    this._chal = challenge
    this.region = region
    this.terrain = terrain
    this.live = weather
    this.world = world
    this.renderer = world.renderer
    this.camera = world.camera
    this.today = todayPrague()
    pruneDaily(this.today)
    this.state = 'menu' // menu | flying | done | crashed
    this.runMs = 0      // čas letu (jen běžící simulace, bez pauz)
    this.paused = false
    this.isTouch = matchMedia('(pointer: coarse)').matches

    this._setupScene()
    this.pace = new Pace()
    const learned = !ORDER.includes(settings.get('quality')) && autoLevel()
    this._setLevel(world.level, learned?.level === world.level ? learned.scale : 1)
    this.world.onHeight = () => this._seatMarks()
    this.world.onLoad = ms => this.pace.load(ms)

    this.controls = new FlightControls()
    this.vario = new Vario()
    this.glider = new Glider(world.scene, AIRCRAFT[selectedGlider()])
    this.glider.initTrails(world.fxScene)
    this.recorder = new GhostRecorder()
    this.ghost = new GhostPlayer(world.fxScene)
    this.rival = null // { data, splits, ms, label, isChallenge } — s kým se v tomhle letu měřím
    this._camZoom = 1
    addEventListener('wheel', e => {
      this._camZoom = Math.max(0.6, Math.min(2.1, this._camZoom + e.deltaY * 0.0011))
    }, { passive: true })

    // výzva: přijde s vlastní tratí (denní úkol toho dne, kdy ji kamarád letěl)
    this.challenge = null
    if (challenge && this.tasks[challenge.type]) {
      const data = decodeGhost(challenge.data)
      if (data) this.challenge = { ...challenge, data, taskKey: this.tasks[challenge.type].key }
    }
    // denní úkol je dnes možná nad jinou mapou — karta v menu tam přepne
    const dailyRegion = this.tasks.daily ? null : regionById(dailyRegionId(this.today))
    const saved = new URLSearchParams(location.search).get('ukol') || settings.get('task')
    this.taskType = this.challenge ? this.challenge.type
      : (TASK_TYPES.includes(saved) && this.tasks[saved] ? saved : 'sprint')
    this._setTask(this.taskType)

    const start = async (mode) => {
      this.vario.init()
      if (this.isTouch) {
        await this.controls.enableTilt() // sám nastaví režim (náklon / dotyk)
        this._syncSettings()
      }
      this._startRun(mode)
    }
    this.ui = new UI({
      region, tasks: this.tasks, taskType: this.taskType, today: this.today,
      season: settings.get('season'),
      onSeason: v => this._setSeason(v),
      onStart: () => start('race'),
      onFree: () => start('free'),
      onRetry: () => this._startRun(this.runMode),
      onPause: () => this._pause(),
      onResume: () => this._resume(),
      onContinue: () => this._continueFromGate(),
      onTask: type => { this._setTask(type); settings.set('task', type) },
      onRegion: r => switchRegion(r),
      onGlider: id => {
        if (selectGlider(id)) this.glider.setSpec(AIRCRAFT[id])
        this._motorUi()
        this.ui.refreshMenu() // rekordy na kartách má každé letadlo svoje
        this._spawn()
      },
      onShare: () => this._share(),
      onMenu: () => this._toMenu(),
      dailyRegion,
      onDailyElsewhere: () => switchRegion(dailyRegion, '?ukol=daily'),
      onInvite: () => this._invite(),
    })
    this._showDay()
    if (this.challenge) {
      const c = this.challenge
      this.ui.setChallenge(`⚔ Výzva: ${c.name} zaletěl ${TASK_LABEL[c.type]} za ${formatTime(c.ms)}. ` +
        'Vzlétni a poraz jeho ducha!')
    }

    // pauza: ESC/P, tlačítko ⏸, a hlavně AUTOMATICKY při odchodu z okna
    // (příchozí hovor / notifikace / přepnutí panelu) — let se jinak
    // "odehrával" bez hráče a čas běžel dál
    addEventListener('keydown', e => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault()
        this.paused ? this._resume() : this._pause()
      }
      // okamžitý restart i z výsledkovky a po nárazu — „ještě jednou“ na jednu klávesu
      if (e.code === 'KeyR' && (this.state === 'done' || this.state === 'crashed')) {
        this._startRun(this.runMode)
      }
    })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this._pause('Hra se sama zastavila, když jsi přepnul jinam')
    })
    // Ztráta fokusu okna pauzne jen na desktopu (klik do jiného okna).
    // Na mobilu NE: prohlížeče tam window blur střílejí i při dotycích a
    // systémových gestech, takže tah prstem po obrazovce zastavoval let.
    // Skutečný odchod ze hry (hovor, přepnutí aplikace) jistí visibilitychange.
    if (!this.isTouch) addEventListener('blur', () => this._pause())

    this.ui.buildMinimap(this.terrain, this.gates)
    this.ui.onMuteToggle = () => this.vario.toggleMute()
    this.ui.onModeToggle = () => {
      const m = this.controls.toggleMode()
      this.ui.setControlUi(this.controls)
      this.ui.toast(m === 'tilt'
        ? '📱 Náklon telefonu — drž ho chvíli v klidu (kalibrace)'
        : '✋ Knipl prstem — táhni kamkoli po obrazovce')
    }
    this.camMode = settings.get('camera') === 'cockpit' ? 'cockpit' : 'chase'
    this._applyCamMode()
    this.controls.bindThrottle(document.getElementById('throttle'))
    this._motorUi()
    this.ui.onViewToggle = () => this._toggleView()
    addEventListener('keydown', e => { if (e.code === 'KeyC') this._toggleView(); if (e.code === 'KeyL' && !e.repeat) this._setSeason() })
    this.ui.onInvertToggle = () => {
      const inv = this.controls.toggleInvertY()
      this._syncSettings()
      this.ui.toast(inv ? 'Náklon/tah k sobě = nos DOLŮ' : 'Náklon/tah k sobě = nos NAHORU')
    }
    this.ui.onInvertSet = v => { this.controls.setInvertY(v); this._syncSettings() }
    this.ui.onSens = v => this.controls.setSens(v)
    this.ui.onQuality = v => {
      settings.set('quality', v)
      if (v === 'auto') settings.set('auto', null) // začít zase od zkoušky grafiky
      this.ui.toast('Kvalita: ' + (LEVEL_NAME[v] || 'automaticky'))
      // přestavba obrazu chvíli trvá → nejdřív nechat zavřít výběr a ukázat hlášku
      requestAnimationFrame(() => setTimeout(() => this._setLevel(startLevel(this.isTouch, v))))
    }
    this.controls.onPad = () => this.ui.toast('🎮 Řídí herní ovladač — šipkou si řízení vezmeš zpátky', 3600)
    this._syncSettings()
    document.getElementById('mute-btn').textContent = this.vario.muted ? '🔇' : '🔊'
    this._spawn()

    this._now = 0
    const q = new URLSearchParams(location.search)
    // ladicí háky pro screenshotové kontroly (viz ?cas= ve weather.js);
    // s ?dev navíc neběží smyčka, hru krokuje skript přes __wf.tick(dt)
    if (q.has('debug') || q.has('dev')) window.__wf = this
    initFullscreen(() => this.state === 'flying' && !this.paused)
  }

  /** Rozběhnout hru. První snímek trvá nejdéle (překládají se shadery), pak se obraz rozsvítí. */
  async run() {
    await this.world.start(() => this.tick(0.001)).catch(e => console.warn('shadery předem:', e))
    this.tick(0.001)
    document.body.classList.add('drawn')
    const i = ORDER.indexOf(this.world.level)
    if (i && !ORDER.includes(settings.get('quality'))) this.world.prepare(ORDER[i - 1]).catch(() => {}) // kdyby se za letu muselo ubrat
    let last = performance.now()
    this.renderer.setAnimationLoop(now => { const dt = (now - last) / 1000; last = now; this.tick(Math.max(0.001, dt)) })
  }

  _setupScene() {
    const region = this.region
    this.tasks = buildTasks(region, this.terrain, this.today)
    // výzva na denní úkol nese trať dne, kdy ji kamarád letěl
    const ch = this._chal
    if (ch && ch.type === 'daily' && ch.date) {
      const t = buildTasks(region, this.terrain, ch.date, { forceDaily: true }).daily
      if (t) {
        if (ch.date !== this.today) t.boardKey = null // jiný den = mimo dnešní žebříček
        this.tasks.daily = t
      }
    }
    this.gates = new Gates(this.world.fxScene, this.terrain)
    this._setupDay()

    // kolem čeho krouží kamera v menu: masiv Mont Blancu / domovský bod oblasti
    if (region.menuLook) {
      const mb = this.terrain.fromLatLon(region.menuLook.lat, region.menuLook.lon)
      this._menuCam = {
        cx: this.terrain.sizeX * 0.52, cz: this.terrain.sizeZ * 0.30, r: 6500, alt: 3300,
        look: new THREE.Vector3(mb.x, region.menuLook.alt, mb.z),
      }
    } else {
      const g = this.tasks.sprint.gates
      const home = g[g.length - 1] // cíl = domovský bod
      const gh = this.terrain.heightAt(home.x, home.z)
      this._menuCam = { cx: home.x, cz: home.z, r: 2600, alt: gh + 760, look: new THREE.Vector3(home.x, gh + 60, home.z) }
    }
  }

  /**
   * Slunce, počasí a vše, co z nich plyne (termika, mraky, sníh). Znovu při změně ročního období.
   * @param air false = jen vzhled: za letu se stoupáky ani vítr měnit nesmí
   */
  _setupDay(air = true) {
    const region = this.region, name = settings.get('season'), season = SEASONS[name]
    const weather = season ? applyUrlOverrides({ ...season.weather }) : this.live
    if (air) this.weather = weather
    // slunce podle skutečného času v místě oblasti
    this.sun = sunPosition(region.center.lat, region.center.lon, seasonDate(name, region.center.lon))
    this.sunDir = sunDirVector(this.sun)
    if (air) {
      this.cond = deriveConditions(weather, this.sun.elevDeg, region.cloud,
        region.source === 'online' ? this.terrain.meta.hmax : 0)
      this.gates.maxAlt = this.cond.cloudBase - 250
    }
    this._airOf = air ? name : this._airOf // pro které období platí stoupáky

    // co patří ke dni, je v jedné skupině, ať se dá vyměnit najednou
    const fresh = old => {
      old?.removeFromParent(); old?.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose() })
      const g = new THREE.Group(); this.world.fxScene.add(g); return g
    }
    const fxScene = this.fxDay = fresh(this.fxDay)

    // jedno pole termik pro všechny tratě: domovské stoupáky podél každé
    // z nich + uvítací stoupák 750 m před nosem po startu
    const { routes, forced, avoid } = liftSetup(this.tasks)

    // sezónní akce (events.js)
    this.event = activeEvent(this.today)
    if (name === 'leto' && this.event?.id === 'vanoce') this.event = null
    const xmas = this.event?.id === 'vanoce'
    this.snowLineEff = !this.terrain.ortho ? null
      : xmas || season?.snow ? this.terrain.meta.hmin - 200 : weather.snowLine // bílo všude / podle počasí
    this.snowfall = xmas ? new Snowfall(fxScene, this.cond.windVec) : null
    for (const m of [this.gates.matNext, this.gates.beam.material]) m.color.set(xmas ? 0xffd23f : 0x37d67a)
    this.bonfires = null
    if (this.event && this.event.id === 'carodejnice') {
      // oheň na každém výrazném kopci — a nad ním zaručený stoupák
      const sites = findPeaks(this.terrain, this.terrain.sizeX / 2, this.terrain.sizeZ / 2, { maxR: 14000 }).slice(0, 10)
        .filter(p => !avoid.some(a => Math.hypot(a.x - p.x, a.z - p.z) < 900))
      for (const p of sites) { p.y = this.terrain.heightAt(p.x, p.z); forced.push(p) }
      this.bonfires = new Bonfires(fxScene, sites)
    }
    if (air) {
      this.fxAir = fresh(this.fxAir)
      this.lift = new LiftField(this.fxAir, this.terrain, this.cond, this.sunDir, routes,
        { thermal: region.thermal, ridge: region.ridge, forced, avoid })
    }

    // nálada dne: ranní inverze, dešťové clony, sněžné vlajky, duha
    this.atmo = new Atmosphere(fxScene, this.terrain, weather, this.cond, this.sun, this.sunDir,
      region.fogTop)
    this.spray = new SnowSpray(fxScene)
    this.world.setDay({
      sunDir: this.sunDir, elev: this.sun.elevDeg, weather, fog: this.atmo.fog,
      base: this.cond.cloudBase + 200, snowLine: this.snowLineEff, soft: !air,
    })
  }

  /** Popsat den v menu. */
  _showDay() {
    const w = this.weather
    this.ui.setWeather(`${w.label} · vítr ${Math.round(w.windSpeed)} m/s ` +
      `${dirName(w.windDirDeg)} · oblačnost ${Math.round(w.cloudCover * 100)} %` +
      (w.precip > 0.05 ? ` · déšť ${w.precip.toFixed(1)} mm/h` : ''))
    this.ui.setEvent(this.event?.text)
  }

  /**
   * 'dnes' = skutečné počasí, 'leto' / 'zima' = pěkný den v tom období; bez
   * hodnoty další v pořadí. Za letu se vymění jen vzhled krajiny, stoupáky
   * zůstanou, kde byly — celé období začne platit s dalším startem.
   */
  async _setSeason(v = SEASON_NEXT[settings.get('season')] || 'leto') {
    if (v === settings.get('season')) return
    this._seasonAsk = v
    if (!SEASONS[v]) this.live ??= await this.weatherP // přepnout, až když je podle čeho; start mezitím platí pro dosavadní období
    if (this._seasonAsk !== v) return // hráč mezitím vybral jiné
    settings.set('season', v)
    this.ui.setSeason(v)
    if (this.state !== 'menu') {
      this._setupDay(false)
      this.ui.toast({ leto: '☀️ Léto', zima: '❄️ Zima' }[v] || '🌤 Dnešní počasí', 1400)
      return
    }
    this._newDay()
  }

  /** Celý den podle zvoleného období, i se stoupáky. */
  _newDay() {
    this._setupDay()
    this._setTask(this.taskType) // strop bran závisí na základně mraků
    this._showDay()
    if (this.region.source === 'online') this.findField() // vzlétá se proti větru
  }

  /** Vybrat trať: postaví její brány a přesune start. */
  _setTask(type) {
    this.taskType = type
    this.task = this.tasks[type]
    this.gates.setRoute(this.task.gates, this.task.start)
    if (this.glider) this._spawn()
  }

  /** Přístroje podle letadla: větroň variometr, motorové páku plynu. */
  _motorUi() {
    const e = this.glider.spec.engine
    document.body.classList.toggle('motor', !!e); document.body.classList.toggle('jet', e === 'jet')
  }

  _spawn() {
    const s = this.task.start
    this.glider.reset(new THREE.Vector3(s.x, s.alt, s.z), s.heading)
    this.gates.reset()
    // kamera hned za kluzák (ať se menu nedívá do země)
    this._updateCamera(1)
  }

  /** @param runMode 'race' = vybraná trať na čas, 'free' = volný let bez bran */
  _startRun(runMode = 'race') {
    if (this._inSm) { this._inSm.pitch = 0; this._inSm.roll = 0 }
    this.runMode = runMode === 'free' ? 'free' : 'race'
    this.scoring = this.runMode === 'race'
    this.vario.winch(null, true)
    if (this._airOf !== settings.get('season')) this._newDay() // období přepnuté za letu
    track('start_' + (this.runMode === 'free' ? 'free' : this.task.type))
    if (once('start')) track('first_start')
    this._spawn()
    this.gates.group.visible = this.runMode === 'race'
    this.state = 'flying'
    this.paused = false
    this._resumeT = 0
    this.runMs = 0 // čas letu se sčítá z kroků simulace → pauza se nepočítá
    const motor = this.glider.spec.engine
    this.stats = { maxAlt: 0, maxClimb: 0, maxSpeed: 0, distM: 0, thermals: 0, gain: 0, motor, maxG: 1, maxMach: 0 }
    this._sonic = this._out = 0; this.controls.lever = null
    this._minAlt = this.glider.pos.y
    this._climbRun = 0
    this._climbCounted = false
    this.splits = []
    this.recorder.reset()
    this.prox = { score: 0, pot: 0, lowT: 0, highT: 0 }
    // nováčkovi první tři lety napovídáme, co má dělat
    this.coach = (!motor && this.runMode === 'race' && profile().flights < 3) ? { step: 0, t: 0 } : null
    this._pickRival()
    this.ui.beginRun()
    this.ui.showFlying(this.isTouch, this.runMode)
    // volný let nad Českem začíná na zemi: naviják tě vytáhne z domovského pole
    this.launch = null
    if (motor) this.ui.toast(`${this.isTouch ? 'Plyn je páka vpravo' : 'Plyn: W přidat, S ubrat'}${motor === 'jet' ? ' · nad 86 % hoří forsáž' : ''}`, 4200)
    if (!motor && this.runMode === 'free' && this.region.source === 'online') {
      const home = this.task.gates[this.task.gates.length - 1]
      const f = this._field || { x: home.x, z: home.z, heading: this.task.start.heading }
      this.launch = { t: 0, s: 0, x: f.x, z: f.z, hd: f.heading }
      this._updateLaunch(0)
      this._updateCamera(1)
      this.ui.toast('🪝 Start navijákem — drž se, lano tě vytáhne do 380 m', 3200)
    }
    if (this.runMode === 'free') this._updateProx(0)
    else if (this.rival) this.ui.toast(`👻 Letíš proti: ${this.rival.label} (${formatTime(this.rival.ms)})`, 2600)
  }

  /** Soupeř pro tenhle let: duch z výzvy, jinak vlastní rekord na téhle trati. */
  _pickRival() {
    this.rival = null
    if (this.runMode === 'race') {
      const c = this.challenge, spec = this.glider.spec
      if (c && c.taskKey === this.task.key && !spec.engine) {
        this.rival = { data: c.data, splits: c.splits || [], ms: c.ms, label: c.name, isChallenge: true }
      } else {
        const best = getBest(bestKey(this.task.key))
        const data = best && best.ghost && decodeGhost(best.ghost)
        if (best) this.rival = { data, splits: best.splits || [], ms: best.ms, label: 'tvůj rekord' }
      }
    }
    this.ghost.set(this.rival && this.rival.data, this.rival ? this.rival.label : '', this.glider.spec.engine ? this.glider.spec : undefined)
  }

  /**
   * Start navijákem (volný let nad Českem): 22 vteřin po dráze — rozjezd,
   * strmé stoupání, přechod do vodorovného letu a vypnutí ve 380 m nad
   * zemí. Řízení přebírá hráč až po vypnutí.
   */
  _updateLaunch(dt) {
    const L = this.launch, g = this.glider, T = 22
    L.t += dt
    const v = Math.min(30, 5 + L.t * 7)
    const k = Math.max(0, Math.min(1, (L.t - 2.2) / (T - 4.2)))
    const h = 380 * k * k * (3 - 2 * k)
    const climb = dt > 0 ? (h - (L.h || 0)) / dt : 0
    L.h = h
    L.s += Math.sqrt(Math.max(1, v * v - climb * climb)) * dt
    const x = L.x + Math.sin(L.hd) * L.s, z = L.z - Math.cos(L.hd) * L.s
    // nad zvlněným terénem drž výšku od vyššího z obou bodů, ať lano „nezaryje“
    const ground = Math.max(this.terrain.surfaceAt(x, z), this.terrain.surfaceAt(L.x, L.z))
    g.pos.set(x, ground + 1.3 + h, z)
    g.heading = L.hd
    g.bank = 0
    g.v = v
    g.vario = climb
    g.theta = -Math.min(0.62, climb / Math.max(8, v)) // nos vzhůru podle strmosti
    g.syncModel()
    this.vario.winch(L.t / T)
    if (L.t >= T) {
      this.launch = null
      g.v = g.spec.vTrim + 2
      g.theta = 0
      this.vario.winch(null)
      this.ui.toast('🪝 Lano vypnuto — jsi v tom sám, najdi stoupák 🌀', 3200)
    }
  }

  // ── obce a zajímavá místa pod křídlem (places.js) ──
  /** Data dorazila (načítají se na pozadí): připravit místa téhle mapy. */
  setPlaces(d) {
    this.local = localPlaces(d, this.terrain)
    this.sets = d.sets
    this.markTotal = d.marks.length
    for (const m of this.local.marks) m.y = this.terrain.surfaceAt(m.x, m.z) + 70
    this._near = []
  }

  /** Najít u domovského bodu volné pole pro start navijákem (na pozadí). */
  async findField() {
    const g = this.tasks.sprint.gates, home = g[g.length - 1], w = this.cond.windVec, k = Math.max(0.1, w.length())
    this._field = await this.world.land.ask('field', { x: home.x, z: home.z, wind: [w.x / k, w.z / k] })
  }

  /** Dvakrát za vteřinu: nad kterou obcí jsem, co mám na dohled, razítka. */
  _updatePlaces() {
    if (!this.local) return
    const p = this.glider.pos
    const town = townUnder(this.local.towns, p.x, p.z)
    this.ui.setOver(town ? town.name : '')
    const near = []
    for (const m of this.local.marks) {
      const d = Math.hypot(m.x - p.x, m.z - p.z)
      if (d < 9000) near.push({ m, d })
      // razítko: stačí přeletět (do 350 m vodorovně), výška nerozhoduje
      if (d < 350 && !this.launch) {
        const per = GLIDER_UNLOCK[this.glider.spec.id].per // s motorem jen díl razítka
        const got = addStamp(m.id, this.today, this.sets, per)
        if (got) {
          this.vario.blip({ freq: 700, dur: 0.14, vol: 0.12, to: 1050 })
          this.ui.toast(`📒 ${per ? `1/${per} razítka` : 'Razítko'} do deníku: ${m.name} (${stampCount().toLocaleString('cs')}/${this.markTotal})` +
            got.map(b => ` · ${b.icon} ${b.name}!`).join(''), 3400)
        }
      }
    }
    near.sort((a, b) => a.d - b.d)
    this._near = near.slice(0, 6).map(o => o.m)
  }

  /** Popisky míst na obrazovce (každý snímek — letadlo se hýbe). */
  _projectMarks() {
    if (!this.local) return
    const out = []
    if (this.state === 'flying' && !this.paused) {
      for (const m of this._near) {
        _proj.set(m.x, m.y, m.z).project(this.camera)
        if (_proj.z > 1 || Math.abs(_proj.x) > 0.96 || _proj.y > 0.8 || _proj.y < -0.72) continue
        const sx = (_proj.x * 0.5 + 0.5) * innerWidth, sy = (-_proj.y * 0.5 + 0.5) * innerHeight
        // ve městě je památka vedle památky — bližší má přednost, překryvy pryč
        if (out.length >= 5 || out.some(o => Math.abs(o.sx - sx) < 150 && Math.abs(o.sy - sy) < 26)) continue
        out.push({ id: m.id, type: m.type, name: m.name, ele: m.ele, sx, sy })
      }
    }
    this.ui.setMarkLabels(out)
  }

  /** Pozvat sousedy: odkaz na tuhle mapu (u obce s vlastním náhledem). */
  async _invite() {
    const r = this.region
    const url = r.place
      ? `${location.origin}/o/${r.place.id}?n=${encodeURIComponent(r.place.name)}`
      : `${location.origin}/?mapa=${r.id}`
    const how = await shareChallenge({ url, text: `Proleť se větroněm ${r.title} — kdo bude nejrychlejší? 🪂` })
    track('invite')
    if (how === 'copied') this.ui.toast('🔗 Odkaz je ve schránce — pošli ho sousedům', 3000)
    if (how === 'manual') this.ui.toast(url, 6000)
  }

  _toMenu() {
    this.state = 'menu'
    this.launch = null
    this.vario.winch(null, true)
    this.ui.setOver('')
    this.paused = false
    this._resumeT = 0
    this.vario.silence()
    this.ghost.hide()
    this.gates.group.visible = true
    if (this._airOf !== settings.get('season')) this._newDay()
    this._spawn()
    this.ui.showMenu()
  }

  /**
   * Body za odvahu (volný let): sbírají se pod 100 m nad terénem, čím níž
   * a rychleji, tím víc, a násobič roste, dokud se držíš dole. Jsou ale
   * jen „v banku“ — připíšou se, až vystoupáš do bezpečí. Náraz je smaže.
   */
  _updateProx(dt) {
    const p = this.prox, g = this.glider
    const agl = g.pos.y - this.terrain.surfaceAt(g.pos.x, g.pos.z)
    if (agl < 100) {
      p.lowT += dt
      p.highT = 0
      p.pot += 40 * (1 - agl / 100) * (g.v / (g.spec.engine ? g.spec.vCruise : 30)) * this._proxMult() * dt
    } else {
      p.highT += dt
      if (p.highT > 2 && p.pot > 0) {
        p.score += p.pot
        if (p.pot >= 50) {
          this.ui.toast(`🦅 +${Math.round(p.pot)} bodů za odvahu`, 1600)
          this.vario.blip({ freq: 880, dur: 0.15, vol: 0.1, to: 1320 })
        }
        p.pot = 0
        p.lowT = 0
      }
    }
    const pot = p.pot >= 1 ? ` · v banku +${Math.round(p.pot)} ×${this._proxMult()}` : ''
    this.ui.setFree(`🦅 ${Math.round(p.score)} bodů${pot}${p.score || p.pot ? '' : ' — leť těsně nad terénem, body připíše vystoupání'}`)
  }

  _proxMult() { return Math.min(5, 1 + Math.floor(this.prox.lowT / 5)) }

  /** Nápověda prvních letů: stoupák → kroužit → doklouzat na bránu. */
  _updateCoach(dt) {
    const c = this.coach
    c.t += dt
    if (c.step === 0 && c.t > 1.5) {
      this.ui.toast('🌀 Před tebou stoupá teplý vzduch — vleť do víru částic pod kroužícími ptáky', 5200)
      c.step = 1
    } else if (c.step === 1 && this.glider.vario > 1) {
      this.ui.toast('⬆ Stoupáš! Kruž na místě, dokud variometr pípá', 4200)
      c.step = 2; c.t = 0
    } else if (c.step === 2 && c.t > 6) {
      const fg = this._finalGlide()
      if (fg && fg.margin > 60) {
        this.ui.toast('▲ Doklouzání dole svítí zeleně — výška stačí, leť na bránu', 4200)
        this.coach = null
      }
    }
  }

  /**
   * Restart u poslední proleté brány. Náraz v páté bráně po dvaceti
   * minutách jinak znamená celou trať znovu — to hráče od hry odradí víc
   * než těžká termika. Takový let se ale do žebříčku nepočítá.
   */
  _continueFromGate() {
    const done = this.gates.current
    const from = done > 0 ? this.gates.list[done - 1] : null
    const start = this.task.start
    const p = from
      ? new THREE.Vector3(from.x, from.y + 120, from.z)
      : new THREE.Vector3(start.x, start.alt, start.z)
    const nxt = this.gates.next
    const heading = nxt
      ? Math.atan2(nxt.x - p.x, -(nxt.z - p.z))
      : start.heading
    if (this._inSm) { this._inSm.pitch = 0; this._inSm.roll = 0 }
    this.glider.reset(p, heading)
    this.scoring = false
    this.rival = null // čas už nesedí — duch by jen mátl
    this.ghost.set(null)
    this.state = 'flying'
    this.paused = false
    this._resumeT = 0
    this.ui.showFlying(this.isTouch, this.runMode)
    this.ui.toast('Pokračuješ od brány — tenhle let se do žebříčku nepočítá', 2600)
  }

  /** Čísla do výsledkovky — co se z letu dá vyprávět. */
  _collectStats(dt) {
    const g = this.glider, s = this.stats
    if (!s) return
    s.maxAlt = Math.max(s.maxAlt, g.pos.y)
    // převýšení = nejvíc metrů nabraných od dosud nejnižšího bodu letu
    this._minAlt = Math.min(this._minAlt, g.pos.y)
    s.gain = Math.max(s.gain, g.pos.y - this._minAlt)
    s.maxSpeed = Math.max(s.maxSpeed, g.v * 3.6)
    s.maxClimb = Math.max(s.maxClimb, this._varioAvg ?? 0)
    // dráha nad zemí (i s driftem po větru) — to hráč reálně uletěl
    const { x: vx, z: vz } = this._overGround()
    s.distM += Math.hypot(vx, vz) * dt
    if (s.motor) { s.maxG = Math.max(s.maxG, g.load); s.maxMach = Math.max(s.maxMach, g.mach); return }
    // termika se počítá až jako souvislé stoupání přes 6 s (ne každý poryv)
    if (g.vario > 0.8) {
      this._climbRun += dt
      if (this._climbRun > 6 && !this._climbCounted) { s.thermals++; this._climbCounted = true }
    } else if (g.vario < 0.2) {
      this._climbRun = 0
      this._climbCounted = false
    }
  }

  /** Vodorovná rychlost nad zemí i s větrem (m/s). */
  _overGround() {
    const g = this.glider, w = this.cond.windVec
    if (g.spec.engine) return _vel.set(g.vel.x + w.x, 0, g.vel.z + w.z)
    return _vel.set(Math.sin(g.heading) * g.v + w.x, 0, -Math.cos(g.heading) * g.v + w.z)
  }

  /**
   * Motorové letadlo: plyn, rychlost zvuku a konec světa. Krajina je i za hranicí
   * mapy (hrubší), ale ne donekonečna — 30 km za ní se letadlo samo otočí zpátky.
   */
  _flyMotor(dt, thr, input) {
    const g = this.glider, c = this.controls, t = this.terrain, p = g.pos
    if (c.lever != null) { g.thr = c.lever; c.lever = null }
    g.thr = Math.max(0, Math.min(1, g.thr + thr * dt * 0.6))
    if (g.mach >= 1 && this._sonic !== 1) {
      if (!this._sonic) this.ui.toast('💥 Mach 1 — jsi rychlejší než zvuk', 3000)
      this._sonic = 1; this.vario.boom()
      if (navigator.vibrate) navigator.vibrate([60, 40, 120])
    } else if (g.mach < 0.96 && this._sonic === 1) this._sonic = 2 // příště zaduní znovu
    if (!this._out && (p.x < 0 || p.z < 0 || p.x > t.sizeX || p.z > t.sizeZ)) { this._out = 1; this.ui.toast('🗺 Za hranicí mapy je krajina už jen zhruba', 3000) }
    const was = g.back, auto = turnBack(g, t.sizeX, t.sizeZ)
    if (g.back && !was) this.ui.toast('↩ Dál už krajina není, letadlo se samo otáčí zpět', 4200)
    return auto || input
  }

  /** Výšky se zpřesnily → popisky míst posadit na nový povrch. */
  _seatMarks() {
    if (this.local) for (const m of this.local.marks) m.y = this.terrain.surfaceAt(m.x, m.z) + 70
  }

  /** Přepnout stupeň; ostrost začíná na plné, ne na tom, kam klesla u předchozího. */
  _setLevel(level, scale = 1) {
    this.world.scale = scale
    this.world.setLevel(level)
    this.pace.reset()
  }

  /** Změna stupně za běhu: počkat s ní, až budou přeložené shadery, dosavadní obraz zatím jede dál. */
  async _changeLevel(level, scale) {
    this.changing = true
    await this.world.prepare(level).catch(e => console.warn('shadery předem:', e)) // přeloží se pak až při kreslení
    this.changing = false
    if (ORDER.includes(settings.get('quality'))) return // hráč si mezitím vybral sám
    if (this.state === 'flying' && !this.paused && ORDER.indexOf(level) > ORDER.indexOf(this.world.level)) { // mezitím odstartoval: za letu se nepřidává
      settings.set('auto', { ...settings.get('auto'), level: this.world.level, scale: this.world.scale })
      return this.pace.reset()
    }
    this.world.scale = scale; this.world.setLevel(level)
  }

  /**
   * Plynulost (pace.js): nejdřív ubrat ostrost, pak teprve stupeň kvality; kde je
   * rezerva, naopak přidat. Celý stupeň se přidává jen mimo let (v menu se kreslí
   * tentýž svět). Když si hráč stupeň vybral sám, mění se jen ostrost.
   * Co se automatika naučila, platí i příště.
   */
  _watchFps(dt) {
    if (document.hidden || this.world.warming || this.changing) return // dokud se staví okolí, není co měřit
    const w = this.world, i = ORDER.indexOf(w.level), auto = !ORDER.includes(settings.get('quality'))
    const top = Math.min(ORDER.indexOf(this.isTouch ? 'high' : 'ultra'), autoLevel()?.cap ?? 9)
    const act = this.pace.step(Math.min(dt, 0.5), w.scale, {
      d: w.density(), sharp: auto && this.isTouch ? Math.min(devicePixelRatio || 1, 2) : w.density(), min: auto && !i ? 0.6 : 0.75,
      lower: auto && i ? w.density(ORDER[i - 1]) : 0, upper: auto && i < top && (this.state !== 'flying' || this.paused) ? w.density(ORDER[i + 1]) : 0,
    })
    if (!act) return
    const level = ORDER[i + act.level]
    if (act.level) this._changeLevel(level, act.scale); else { w.scale = act.scale; w.resize() }
    if (act.level < 0) {
      track('quality_down')
      if (this.state === 'flying') this.ui.toast(`Kvalitu jsem kvůli plynulosti snížil na ${{ mini: 'nejnižší', low: 'nízkou', med: 'střední', high: 'vysokou' }[level]} (změníš v ⚙)`, 4200)
    }
    const cap = autoLevel()?.cap // ubrání stupně nepomohlo a vrací se → strop neplatí
    if (auto) settings.set('auto', { level, scale: act.scale, cap: act.level < 0 ? i - 1 : cap < i + act.level ? undefined : cap, day: this.today })
  }

  _syncSettings() {
    this.ui.setControlUi(this.controls)
    this.ui.syncSettings({
      sens: this.controls.sens,
      invertY: this.controls.invertY,
      isTouch: this.isTouch,
      quality: settings.get('quality'),
    })
  }

  _toggleView() {
    this.camMode = this.camMode === 'cockpit' ? 'chase' : 'cockpit'
    settings.set('camera', this.camMode)
    this._applyCamMode()
    this.ui.setViewUi(this.camMode)
    this.ui.toast(this.camMode === 'cockpit' ? '👁 Pohled z kokpitu' : '🎥 Pohled zvenku')
  }

  _applyCamMode() {
    this.ui.setViewUi(this.camMode)
  }

  _pause(info) {
    if (this.state !== 'flying' || this.paused) return
    this.paused = true
    this._resumeT = 0
    this.vario.silence()
    this.ui.showPause(info)
  }

  _resume() {
    if (!this.paused || this._resumeT > 0) return
    this._resumeT = 3.0 // 3…2…1, ať hráč stihne chytit knipl
    this.ui.hidePause()
  }

  /** Zápis letu do profilu pilota (odznaky, série) — vrací nové odznaky. */
  _record(finished, landed = false) {
    return recordFlight({
      landed,
      type: this.runMode === 'free' ? 'free' : this.task.type,
      online: this.region.source === 'online',
      finished, scoring: this.scoring, ms: this.runMs, stats: this.stats,
      prox: this.prox.score, today: this.today, motor: !!this.glider.spec.engine,
    })
  }

  _finish() {
    this.state = 'done'
    track('finish')
    if (once('finish')) track('first_finish')
    this.vario.silence() // fanfáru brány to neutne, jede po vlastních uzlech
    // čas v okamžiku průletu cílem — runMs tenhle krok ještě o snímek poskočí
    const task = this.task, ms = this.finalMs = this.runMs
    const plane = this.glider.spec.engine && this.glider.spec.name, key = bestKey(task.key), best = getBest(key)
    const isRecord = this.scoring && (!best || ms < best.ms)
    this._lastGhost = this.scoring ? this.recorder.encode() : null
    if (isRecord) {
      setBest(key, { ms: Math.round(ms), splits: this.splits.map(Math.round), ghost: this._lastGhost, date: this.today })
    }
    let rivalText = ''
    const r = this.rival
    if (r && this.scoring) {
      const d = ms - r.ms
      rivalText = r.isChallenge
        ? (d < 0 ? `⚔ Porazil jsi pilota ${r.label} o ${(-d / 1000).toFixed(1)} s!`
          : `⚔ ${r.label} byl o ${(d / 1000).toFixed(1)} s rychlejší — zkus to znovu`)
        : `👻 Proti svému rekordu ${formatDelta(d)}`
    }
    const boardNote = !this.scoring ? 'Let pokračoval od brány — mimo žebříček.'
      : plane ? `${plane}: vlastní rekord se počítá zvlášť, žebříček je pro větroně.`
      : (!task.boardKey ? 'Výzva z jiného dne — mimo dnešní žebříček.' : null)
    this.ui.showWin({
      ms, task, stats: this.stats, isRecord, rivalText, boardNote,
      newBadges: this._record(true), canShare: this.scoring && !plane,
    })
    this._shotPending = true // snímek pro výsledkovou kartu se vezme po vykreslení
  }

  _crash() {
    this.state = 'crashed'
    track('crash')
    this.vario.winch(null, true)
    this.vario.crashSound()
    this.vario.silence()
    this.ghost.hide()
    const wasStall = this.glider.stalled > 0
    if (this.glider.spec.engine) this.glider.rpm = this.glider.burner = 0 // motor po nárazu stojí
    const free = this.runMode === 'free'
    let proxText = ''
    if (free) {
      const lost = Math.round(this.prox.pot)
      const sc = Math.round(this.prox.score)
      const prev = profile().freeBest
      proxText = `🦅 Body za odvahu: ${sc}` + (lost >= 1 ? ` (o ${lost} v banku jsi nárazem přišel)` : '') +
        (sc > prev && sc > 0 && !this.glider.spec.engine ? ' — nový rekord!' : (prev ? ` · rekord ${prev}` : ''))
    }
    this.ui.showCrash({
      gatesDone: this.gates.current, gateTotal: free ? 0 : this.gates.total,
      tip: wasStall ? 'Přetažení u země — hlídej rychlost, ať nesvítí varování.'
        : this.glider.spec.engine ? 'Náraz do země — rozjeté letadlo potřebuje na vybrání stovky metrů, přitáhni dřív.'
          : 'Náraz do terénu — přes hřebeny si vytoč výšku v termice.',
      canContinue: !free && this.gates.current > 0,
      proxText, newBadges: this._record(false),
    })
    if (navigator.vibrate) navigator.vibrate(180)
  }

  /**
   * Přistání do pole: měkké dosednutí na rovinu není havárie. Plachtaři to
   * znají — nedoletěl jsi, sedneš do řepky a čekáš na vozík.
   */
  _land() {
    this.state = 'crashed' // stejné ovládání jako po nárazu (R = znovu), jiná zpráva
    track('land')
    this.launch = null
    this.vario.silence()
    this.ghost.hide()
    this.vario.touchdown()
    const motor = this.glider.spec.engine
    if (motor) { this.glider.rpm = 0.2; this.glider.burner = 0 }
    const free = this.runMode === 'free'
    const p = this.glider.pos
    // bezpečné přistání rozehrané body za odvahu připíše (náraz je maže)
    if (free) { this.prox.score += this.prox.pot; this.prox.pot = 0 }
    let town = null, td = 6000
    for (const t of (this.local ? this.local.towns : [])) {
      const d = Math.hypot(t.x - p.x, t.z - p.z)
      if (d < td) { td = d; town = t }
    }
    const where = town ? ` u obce ${town.name}` : ''
    const g = this.gates.next
    const miss = !free && g ? ` Do brány „${g.name}“ chybělo ${(Math.hypot(g.x - p.x, g.z - p.z) / 1000).toFixed(1)} km.` : ''
    const sc = Math.round(this.prox.score)
    this.ui.showCrash({
      title: motor ? '🛬 Přistání' : '🌾 Přistání do pole',
      gatesDone: this.gates.current, gateTotal: free ? 0 : this.gates.total,
      tip: `Čisté dosednutí${where}.${miss}${motor ? '' : ' Vozík pro tebe už jede. 🚜'}`,
      canContinue: !free && this.gates.current > 0,
      proxText: free && sc ? `🦅 Body za odvahu: ${sc}` : '',
      newBadges: this._record(false, true),
    })
  }

  /** Vyzvat kamaráda: nahrát ducha tohohle letu a poslat odkaz s kartou. */
  async _share() {
    const btn = document.getElementById('share-btn')
    if (!this._lastGhost) return
    btn.disabled = true
    try {
      if (!this._shareId) {
        this._shareId = await uploadGhost({
          type: this.task.type, region: regionRef(this.region), date: this.task.date || null,
          name: getSavedName() || 'Pilot', ms: Math.round(this.finalMs), token: this.ui.runToken,
          splits: this.splits.map(Math.round), data: this._lastGhost,
          // karta poslouží jako náhled odkazu (Facebook, WhatsApp…)
          where: this.region.title, card: this._card ? this._card.toDataURL('image/jpeg', 0.8) : null,
        })
      }
      const url = `${location.origin}/v/${this._shareId}`
      const text = `Zaletěl jsem ${this.task.label} ${this.region.title} za ${formatTime(this.finalMs)}. ` +
        'Dáš to rychleji? 🪂'
      const how = await shareChallenge({ url, text, card: this._card })
      track('share')
      if (how === 'copied') this.ui.toast('🔗 Odkaz na výzvu je ve schránce — pošli ho kamarádovi', 3200)
      if (how !== 'shared') this.ui.showShareUrl(url)
    } catch (e) {
      this.ui.toast(`Výzvu se nepodařilo vytvořit: ${e.message}`, 3200)
    } finally {
      btn.disabled = false
    }
  }

  /** Snímek právě vykreslené scény → výsledková karta (musí běžet hned po renderu). */
  _takeShot() {
    try {
      const src = this.renderer.domElement
      const shot = document.createElement('canvas')
      const k = Math.min(1, 1200 / src.width)
      shot.width = Math.round(src.width * k); shot.height = Math.round(src.height * k)
      shot.getContext('2d').drawImage(src, 0, 0, shot.width, shot.height)
      this._card = buildCard(shot, {
        title: `${this.task.label} · ${this.region.name}`,
        time: formatTime(this.finalMs),
        sub: `${this.today.split('-').reverse().map(Number).join('. ')} · vítr ${Math.round(this.weather.windSpeed)} m/s`,
      })
      this.ui.setCard(this._card)
    } catch (e) { console.warn('karta nevznikla:', e) }
  }

  /** Jeden snímek: simulace, kamera, obraz. */
  tick(rawDt) {
    this.world.began = performance.now()
    const dt = Math.min(rawDt, 0.05)
    const t = this._now += rawDt
    this._watchFps(rawDt)

    // pauza: svět stojí, běží jen kamera a odpočet návratu do hry
    if (this.paused) {
      if (this._resumeT > 0) {
        this._resumeT -= rawDt
        this.ui.setCountdown(Math.max(1, Math.ceil(this._resumeT)))
        if (this._resumeT <= 0) { this.paused = false; this.ui.setCountdown(0) }
      }
    }

    if (this.state === 'flying' && !this.paused) {
      const raw = this.controls.getInput()
      if (raw.reset && !this._resetHeld) { this._resetHeld = true; this._startRun(this.runMode); return }
      if (!raw.reset) this._resetHeld = false
      // plynulá rampa vstupu — klávesy dávají skoky, kniple ne
      if (!this._inSm) this._inSm = { pitch: 0, roll: 0 }
      const k = Math.min(1, dt * 6.5)
      // na mobilu (tilt) chráníme před nechtěným přetažením: max přitažení 0.8
      const pitchIn = (this.isTouch && this.controls.mode === 'tilt') ? Math.max(-0.8, raw.pitch) : raw.pitch
      this._inSm.pitch += (pitchIn - this._inSm.pitch) * k
      this._inSm.roll += (raw.roll - this._inSm.roll) * k
      const motor = this.glider.spec.engine
      this._inSm.hold = raw.hold
      const input = motor ? this._flyMotor(dt, raw.thr, this._inSm) : this._inSm
      const lift = this.lift.liftAt(this.glider.pos)
      if (this.launch) this._updateLaunch(dt)
      else this.glider.update(dt, input, lift, this.cond.windVec, this.terrain)

      if (this.glider.crashed) this._crash()
      else if (this.glider.landed) this._land()
      this._placesT = (this._placesT ?? 1) + dt
      if (this._placesT > 0.45) { this._placesT = 0; this._updatePlaces() }

      if (this.runMode !== 'free' && this.gates.check(this.glider.pos)) {
        // mezičas proti duchovi (rekordu / vyzyvateli) na téhle bráně
        this.splits.push(this.runMs)
        const ref = this.rival && this.rival.splits[this.splits.length - 1]
        this.ui.gatePassed(this.gates.current, this.gates.total, ref ? this.runMs - ref : null)
        this.vario.gateChime(!this.gates.next)
        if (this.gates.current === 1) track('gate1')
        if (navigator.vibrate) navigator.vibrate(60)
        if (!this.gates.next) { this._finish() }
      }
      // varování před terénem: houkání + vibrace, dokud je svah v dráze
      const ttc = this.launch ? 0 : this._terrainAlert() // na laně u země se nevaruje
      this.ui.setTerrainWarn(ttc)
      if (ttc > 0) {
        this._gpwsT = (this._gpwsT ?? 9) + dt
        if (this._gpwsT > (ttc < 4 ? 0.45 : 0.8)) { // blíž = hustěji
          this._gpwsT = 0
          this.vario.blip({ freq: 340, dur: 0.24, type: 'square', vol: 0.1, to: 210 })
          if (navigator.vibrate) navigator.vibrate(35)
        }
      } else this._gpwsT = 9

      const slowMotor = motor && this.glider.slow
      if ((this.glider.stalled > 0 || slowMotor) && !this._stallBuzz) {
        this._stallBuzz = true
        this.vario.noise({ dur: 0.45, cutoff: 1100, to: 400, vol: 0.16 }) // třepetání
        if (navigator.vibrate) navigator.vibrate([40, 60, 40])
      } else if (this.glider.stalled <= 0 && !slowMotor) this._stallBuzz = false

      this.runMs += dt * 1000
      // jak hra na tomhle zařízení běží: jednou, po půl minutě letu
      this._flownS = (this._flownS || 0) + dt
      if (this._flownS > 30 && !this._fpsSent) { this._fpsSent = true; track(fpsBucket(this.pace.fps)) }
      this._collectStats(dt)
      if (this.runMode === 'free') { if (!this.launch) this._updateProx(dt) }
      else {
        if (this.scoring) this.recorder.sample(this.runMs, this.glider)
        this.ghost.update(this.runMs)
        if (this.coach) this._updateCoach(dt)
      }
      const sp = this.glider.spec
      const slowly = this.ui.updateHud({ // jen občas: čísla, brána, mapka
        ms: this.runMs,
        speedKmh: this.glider.v * 3.6,
        altM: this.glider.pos.y,
        aglM: this.glider.pos.y - this.terrain.surfaceAt(this.glider.pos.x, this.glider.pos.z),
        vario: this.glider.vario + 0, // m/s
        stalled: this.glider.stalled > 0,
        slow: motor ? slowMotor : !this.launch && this.glider.v < sp.vStall + 2.5 && Math.abs(this.glider.theta) < 0.8, // rozjezd na laně není přetažení
        motor: motor && { jet: motor === 'jet', thr: this.glider.thr, burner: this.glider.burner, mach: this.glider.mach, load: this.glider.load },
        headingDeg: this.glider.heading * 180 / Math.PI,
        windDirDeg: this.weather.windDirDeg,
        stfKmh: (sp.vTrim + Math.max(0, -(this.glider.vario + 0.6)) * 3.6) * 3.6,
        climbKmh: sp.vMinSink * 3.6, vMaxKmh: sp.vMax * 3.6,
      })
      this.vario.update(motor ? 0 : this.glider.vario, dt)
      this.vario.updateWind(motor ? Math.min(46, 12 + this.glider.v / sp.vCruise * 14) : this.glider.v, this.glider.stalled > 0)
      if (motor && this.state === 'flying') this.vario.engine({ jet: motor === 'jet', rpm: this.glider.rpm, burner: this.glider.burner })
      this._updateGateMarker(slowly)
      this._updateThermalMarker(slowly)
      if (slowly) this.ui.updateMinimap(this.glider.pos, this.glider.heading, this.gates.current,
        this.runMode !== 'free',
        this.rival && this.rival.data ? ghostStateAt(this.rival.data, this.runMs, _gs) : null)

      // 20s průměrovač varia (co mi ta termika reálně dává?)
      this._avgAcc = (this._avgAcc ?? 0) + this.glider.vario * dt
      this._avgT = (this._avgT ?? 0) + dt
      if (this._avgT > 0.5) {
        this._varioAvg = (this._varioAvg ?? 0) * 0.9 + (this._avgAcc / this._avgT) * 0.1
        this.ui.setVarioAvg(this._varioAvg)
        this._avgAcc = 0; this._avgT = 0
      }
    } else {
      this.vario.update(0, dt)
      this.vario.updateWind(0, false)
    }

    // v pauze svět stojí (částice, prstence, vlečky) — jen kamera dojíždí
    if (!this.paused) {
      this._worldT = t
      this.lift.update(dt)
      this.atmo.update(dt)
      if (this.bonfires) this.bonfires.update(dt)
      this.spray.update(dt, this.glider, this.terrain, innerHeight)
      this.glider.updateTrails()
      this.glider.runFx(dt, this.camera, this.cond.windVec, this.state === 'menu' ? 999 : this.glider.pos.y - this.terrain.surfaceAt(this.glider.pos.x, this.glider.pos.z))
    }
    this.gates.update(this._worldT ?? t)
    this._updateCamera(dt)

    // zorné pole dýchá s rychlostí (pocit svištění); v kabině je nos těsně před okem
    const cam = this.camera, inside = this.state !== 'menu' && this.camMode === 'cockpit'
    const wide = this.glider.spec.engine ? 14 * Math.min(1.3, this.glider.v / this.glider.spec.vMax) : Math.min(16, Math.max(0, (this.glider.v - 24) * 0.45))
    const fovT = (inside ? 66 : 57) + wide, near = inside ? 0.09 : 1
    if (Math.abs(cam.fov - fovT) > 0.1 || cam.near !== near) {
      cam.fov = cam.near !== near ? fovT : cam.fov + (fovT - cam.fov) * Math.min(1, dt * 2.5)
      cam.near = near
      cam.updateProjectionMatrix()
    }
    cam.updateMatrixWorld()
    if (this.snowfall) this.snowfall.update(dt, cam)
    this._projectMarks()
    this.atmo.updateRainbow(cam)

    // letadlo: kormidla, budíky, slunce na laku
    const g = this.glider, look = g.model.userData, s = this.launch || !g.surf ? { roll: 0, pitch: 0 } : g.surf
    look.move(s.roll, -s.pitch, inside)
    this._sunT = (this._sunT ?? 1) + dt
    if (this._sunT > 0.1) {
      this._sunT = 0; this._sunLit = this.world.sunAt(g.pos)
      if (inside) look.panel({ v: g.v, alt: g.pos.y, vario: g.vario, heading: g.heading })
    }
    look.sun.value += (this._sunLit - look.sun.value) * Math.min(1, dt * 6)

    // detail se drží kolem kluzáku; v menu kolem místa, na které se dívá kamera
    const focus = this.state === 'menu' ? this._menuCam.look : g.pos
    // rychlé letadlo si říká o krajinu, nad kterou bude za dvě vteřiny
    const ahead = g.spec.engine && this.state !== 'menu' ? _ahead.copy(g.vel).multiplyScalar(2).add(g.pos) : focus
    this.world.update(dt, this._worldT ?? t, ahead, this.lift.clouds, this.atmo.rainCells.map(c => c.userData.cloud), this.state === 'flying' && g.v > 140)
    this.world.sky.setThermals(this._shimmerCols(), this._worldT ?? t)
    this.world.render(dt, focus)
    if (this._shotPending) { this._shotPending = false; this._shareId = null; this._takeShot() }
  }

  _updateCamera(dt) {
    // v menu: pomalý orbit nad krajinou (Mont Blanc / domovský bod oblasti)
    if (this.state === 'menu') {
      const t = this._now || 0
      const m = this._menuCam
      const ang = t * 0.045
      this.camera.position.set(
        m.cx + Math.cos(ang) * m.r,
        m.alt + Math.sin(t * 0.11) * m.r * 0.05,
        m.cz + Math.sin(ang) * m.r,
      )
      this.camera.lookAt(m.look)
      return
    }
    const g = this.glider
    // kokpit: kamera sedí pilotovi na místě, orientaci bere přímo z modelu
    // (nos = −z, stejně jako se dívá kamera) → vidíš křídla i sklon v zatáčce
    if (this.camMode === 'cockpit') {
      g.model.updateMatrixWorld()
      g.model.localToWorld(_camTarget.copy(g.model.userData.eye))
      this.camera.position.copy(_camTarget)
      this.camera.quaternion.copy(g.model.quaternion)
      return
    }
    if (g.spec.engine) return this._chase(dt)
    // chase kamera za kluzákem, jemně zpožděná, výš při pohledu do údolí
    const back = (15 + g.v * 0.14) * (this._camZoom || 1)
    const sh = Math.sin(g.heading), ch = Math.cos(g.heading)
    _camTarget.set(
      g.pos.x - sh * back,
      g.pos.y + 1.6 + back * 0.27,
      g.pos.z + ch * back,
    )
    const k = Math.min(1, dt * 3.4)
    this.camera.position.lerp(_camTarget, k)
    const floor = this.terrain.surfaceAt(this.camera.position.x, this.camera.position.z) + 1.6
    if (this.camera.position.y < floor) this.camera.position.y = floor
    _lookTarget.set(g.pos.x + sh * 60, g.pos.y - 2, g.pos.z - ch * 60)
    this.camera.lookAt(_lookTarget)
    this.camera.rotation.z += -g.bank * 0.35 // náklon horizontu v zatáčce
  }

  /**
   * Kamera za motorovým letadlem. Při přemetu a výkrutu nejde koukat podle kurzu
   * (nad hlavou by se otočil o půl kruhu), proto si drží vlastní směr a „nahoře“:
   * směr dobíhá nos letadla, „nahoře“ je něco mezi oblohou a hřbetem letadla.
   * Poloha se nezpožďuje, jinak by stíhačka kameře ujela o sto metrů.
   */
  _chase(dt) {
    const g = this.glider, C = this._chaseCam ??= { f: new THREE.Vector3(), u: new THREE.Vector3(), at: -9 }, jet = g.spec.engine === 'jet'
    _f.set(0, 0, -1).applyQuaternion(g.q); _u.set(0, 1, 0).applyQuaternion(g.q)
    if (dt >= 1 || C.f.dot(_f) < -0.5 || !C.f.lengthSq()) { C.f.copy(_f); C.u.set(0, 1, 0) }
    C.f.lerp(_f, Math.min(1, dt * 5)).normalize()
    C.u.addScaledVector(_u, dt * 1.8).addScaledVector(Y, dt * 2.6 * (1 - Math.abs(_f.y)))
    C.u.addScaledVector(C.f, -C.u.dot(C.f)).normalize()
    const back = ((jet ? 27 : 10.5) + 5 * Math.min(1.5, g.v / g.spec.vMax)) * (this._camZoom || 1), cam = this.camera
    cam.position.copy(g.pos).addScaledVector(C.f, -back).addScaledVector(C.u, back * 0.24)
    const floor = this.terrain.surfaceAt(cam.position.x, cam.position.z) + 1.6
    if (cam.position.y < floor) cam.position.y = floor
    cam.up.copy(C.u); cam.lookAt(_lookTarget.copy(g.pos).addScaledVector(C.f, back * 2.5)); cam.up.set(0, 1, 0)
  }

  /**
   * Rozpálené svahy promítnuté do obrazu — vstup pro tepelné chvění.
   *
   * Kotví se na ZEM v místě, odkud termika startuje (`th.x/th.z/th.ground`),
   * ne do komína ve výšce: horký vzduch, který láme světlo, leží v přízemní
   * vrstvě. Komín se navíc s výškou naklání po větru, takže kotva ve výšce
   * vlnila prázdný vzduch šikmo vedle kopce.
   *
   * Promítají se tři body: kotva (poloha), kotva + poloměr doprava od kamery
   * (šířka v obraze) a kotva + PŘÍZEMNÍ VRSTVA vzhůru (dosah nahoru).
   */
  _shimmerCols() {
    const cols = []
    const gp = this.glider.pos
    const LAYER = 130 // m — dokud je vzduch od kamení znatelně teplejší
    // bez slunce se nic nerozpálí: k večeru chvění mizí i nad skálou
    const sunHeat = Math.max(0, Math.min(1, (this.sun.elevDeg - 6) / 22))
    if (sunHeat <= 0) return cols
    _shRight.setFromMatrixColumn(this.camera.matrixWorld, 0)
    for (const th of this.lift.thermals) {
      const d = Math.hypot(th.x - gp.x, th.z - gp.z)
      const d3 = Math.hypot(d, gp.y - th.ground)
      if (d3 > 2600) continue
      _shA.set(th.x, th.ground + 12, th.z)
      _shB.copy(_shA).addScaledVector(_shRight, th.r)
      _shC.set(th.x, th.ground + LAYER, th.z)
      _shA.project(this.camera)
      _shB.project(this.camera)
      _shC.project(this.camera)
      if (_shA.z > 1 || Math.abs(_shA.x) > 1.7 || Math.abs(_shA.y) > 2) continue
      const r = Math.abs(_shB.x - _shA.x) * 0.5
      const h = Math.abs(_shC.y - _shA.y) * 0.5
      if (r < 0.006 || h < 0.002) continue
      // Vidět je to jen z určité vzdálenosti: zblízka chybí srovnání
      // s okolím, z kilometrů to spolkne opar.
      const near = Math.max(0, Math.min(1, (d3 - 120) / 320))
      const far = 1 - Math.max(0, Math.min(1, (d3 - 1400) / 1200))
      const s = Math.min(1, th.strength / 3) * near * far * sunHeat
      if (s < 0.03) continue
      cols.push({
        x: _shA.x * 0.5 + 0.5,
        y: _shA.y * 0.5 + 0.5,
        r: Math.min(r, 0.34),
        h: Math.min(h, 0.30),
        s,
        d: d3,
      })
    }
    cols.sort((a, b) => a.d - b.d)
    return cols
  }

  /**
   * Varování před terénem (jako GPWS v dopravním letadle): sonda po
   * současné dráze letu — kurz + vítr + aktuální opadání. Vrací počet
   * sekund do nárazu (0 = čisto). Rovná dráha je záměrně konzervativní:
   * v zatáčce svah minu, ale radši varovat dřív než později.
   */
  _terrainAlert() {
    const g = this.glider, motor = g.spec.engine, { x: vx, z: vz } = this._overGround()
    for (let s = 1; s <= (motor ? 4 : 8); s++) {
      const x = g.pos.x + vx * s, z = g.pos.z + vz * s, y = g.pos.y + g.vario * s
      if (y < this.terrain.surfaceAt(x, z) + (motor ? 8 : 30)) return s
    }
    return 0
  }

  /**
   * Doklouzání na další bránu — nejdůležitější údaj plachtaře: o kolik
   * metrů nad (▲) nebo pod (▼) ni doletím, když teď zamířím přímo tam.
   * Počítá se s reálnou polárou, se složkou větru do směru letu (protivítr
   * klouzavost nad zemí ničí) a s hřebeny po trase — mnohdy nerozhoduje
   * brána, ale hora před ní.
   */
  _finalGlide() {
    const gate = this.gates.next
    if (!gate || this.glider.spec.engine) return null // s motorem se doklouzání neřeší
    const p = this.glider.pos
    const dx = gate.x - p.x, dz = gate.z - p.z
    const dist = Math.hypot(dx, dz)
    if (dist < 1) return { margin: p.y - gate.y, ridge: false }
    const ux = dx / dist, uz = dz / dist
    const w = this.cond.windVec
    const vAir = this.glider.spec.vMinSink + 3 // rozumná přeskoková rychlost (~94 km/h)
    const vGround = Math.max(5, vAir + w.x * ux + w.z * uz)
    const ld = vGround / polarSink(vAir, this.glider.spec)
    let need = gate.y + dist / ld
    let ridge = false
    const steps = Math.min(40, Math.max(2, Math.ceil(dist / 300)))
    for (let i = 1; i < steps; i++) {
      const f = i / steps
      const h = this.terrain.heightAt(p.x + dx * f, p.z + dz * f) + 60 + (dist * (1 - f)) / ld
      if (h > need) { need = h; ridge = true }
    }
    return { margin: p.y - need, ridge }
  }

  // marker nejbližšího použitelného stoupáku (🌀) — navádění na termiku
  _updateThermalMarker(slowly) {
    const el = this.ui.thermalMarker, pad = 26
    const th = this.glider.spec.engine ? null : this.lift.nearestThermal(this.glider.pos)
    if (!th || th.d < 220) { place(el, null); return } // v termice netřeba
    _proj.set(th.x, th.y, th.z).project(this.camera)
    const sx = (_proj.x * 0.5 + 0.5) * innerWidth
    const sy = (-_proj.y * 0.5 + 0.5) * innerHeight
    // za zády: neukazovat (nemást s bránou)
    if (_proj.z > 1 || sx < pad || sx > innerWidth - pad || sy < pad || sy > innerHeight - pad) { place(el, null); return }
    place(el, sx, sy)
    if (slowly) el.lastElementChild.textContent = th.d > 1500 ? (th.d / 1000).toFixed(1) + ' km' : Math.round(th.d) + ' m'
  }

  _updateGateMarker(slowly) {
    const g = this.runMode === 'free' ? null : this.gates.next
    const el = this.ui.gateMarker
    if (!g) { place(el, null); return }
    _proj.set(g.x, g.y, g.z).project(this.camera)
    const behind = _proj.z > 1
    let sx = (_proj.x * 0.5 + 0.5) * innerWidth
    let sy = (-_proj.y * 0.5 + 0.5) * innerHeight
    if (behind) { sx = innerWidth - sx; sy = innerHeight - 40 }
    const pad = 30
    const off = behind || sx < pad || sx > innerWidth - pad || sy < pad || sy > innerHeight - pad
    if (off) {
      sx = Math.max(pad, Math.min(innerWidth - pad, sx))
      sy = Math.max(pad, Math.min(innerHeight - pad, sy))
    }
    place(el, sx, sy)
    if (!slowly) return
    const d = Math.hypot(g.x - this.glider.pos.x, g.y - this.glider.pos.y, g.z - this.glider.pos.z)
    this.ui.setGateInfo(this.gates.current + 1, this.gates.total, g.name, d, this._finalGlide())
  }
}

function dirName(deg) {
  const names = ['S', 'SV', 'V', 'JV', 'J', 'JZ', 'Z', 'SZ']
  return names[Math.round(((deg % 360) + 360) % 360 / 45) % 8]
}

const _camTarget = new THREE.Vector3()
const _lookTarget = new THREE.Vector3()
const _vel = new THREE.Vector3(), _ahead = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0)
const _proj = new THREE.Vector3()
const _shA = new THREE.Vector3()
const _shB = new THREE.Vector3()
const _shC = new THREE.Vector3()
const _shRight = new THREE.Vector3()
const _gs = {}

// ── bootstrap: (výzva →) oblast → terén + počasí paralelně ──
const loadingEl = document.getElementById('loading')

/** Odkaz na oblast → oblast. Obce se dohledají v datech (places.js). */
async function resolveRegion(ref) {
  if (ref.id) return regionById(ref.id) || CHAMONIX
  const d = await loadPlaces()
  const known = ref.o ? placeById(d, +ref.o) : null
  const place = known
    || (Number.isFinite(+ref.lat) && Number.isFinite(+ref.lon) ? nearestPlace(d, +ref.lat, +ref.lon) : null)
  return place ? placeRegion(place, d.marks) : CHAMONIX
}

/** Co si automatika pamatuje: { level, scale, cap = výš už to nešlo }. Strop druhý den zkusí znovu, mohl být jen zahřátý telefon. */
function autoLevel() {
  const a = settings.get('auto')
  return ORDER.includes(a?.level) ? { ...a, cap: a.day === todayPrague() ? a.cap : undefined } : null
}

// Cena snímku v krocích zkoušky grafiky (probe.js): [miliony za snímek, na milion bodů].
// Odhad: poměry stupňů z měření softwarovou grafikou, výše podle zařízení v README
// @takram/three-clouds (iPhone 13, iPad M4, M3 Max). Co nesedí, srovná pace.js ještě v menu.
const COST = { low: [30, 180], med: [60, 300], high: [110, 550], ultra: [150, 700] }

/** Stupeň kvality pro start: volba hráče, jinak co se minule osvědčilo, jinak podle rychlosti grafiky. */
function startLevel(touch, q = new URLSearchParams(location.search).get('kvalita') || settings.get('quality')) {
  if (ORDER.includes(q)) return q
  const top = ORDER.indexOf(touch ? 'high' : 'ultra')
  return autoLevel()?.level || ORDER[Math.min(top, startAt(settings.get('gpu') || 0, ORDER.map(l => World.density(l) ** 2 * innerWidth * innerHeight / 1e6), ORDER.map(l => COST[l] || [0, 0])))]
}

async function boot() {
  // odkaz na výzvu nese i oblast, nad kterou se letěla — ta má přednost
  let challenge = null
  const cid = new URLSearchParams(location.search).get('vyzva')
  if (cid) {
    try { challenge = await fetchGhost(cid) } catch (e) { console.warn('výzva nenačtena:', e) }
  }
  let region
  try {
    region = await resolveRegion((challenge && challenge.region) || currentRef())
  } catch (e) {
    console.warn('obec nenalezena:', e)
    region = CHAMONIX
  }
  const baked = region.source === 'baked', { lat, lon } = region.center

  // Všechno se stahuje najednou, nic nečeká na předchozí. Předvolby mají krajinu zapečenou
  // na našem webu, nad obcemi se skládá z veřejných služeb a přesné výšky se doplní za menu.
  const sky = skyFiles(), weatherP = loadWeather(lat, lon)
  const box = baked ? await fetch('/terrain/chamonix.json').then(r => r.json()) : { ...bboxAround(lat, lon), ...GRID }
  // podruhé už se nezkouší; běží, zatímco se stahuje
  let canvas
  if (settings.get('gpu') === undefined) { const p = probe(); canvas = p.canvas; settings.set('gpu', p.speed) }
  if (afterCrash(ORDER, todayPrague())) console.warn('minule hra spadla, začínám o stupeň níž')
  const level = startLevel(matchMedia('(pointer: coarse)').matches)
  let world
  guard(() => world?.level ?? level, () => {
    loadingEl.style.display = ''; loadingEl.textContent = 'Zařízení nemá pro hru dost paměti. Zavři ostatní stránky a načti ji znovu.'
  })
  const crew = new Crew({ meta: box, src: baked ? 'alps' : 'dmr5g', NS: LEVELS[level].surf, file: region.custom ? null : baked ? region.id : `cz-${region.id}` })
  const coreP = region.custom ? null : askCore(crew).catch(e => { console.warn(e.message); return null })
  const far = askFar(crew, box, LEVELS[level].far)
  const parts = [
    baked ? Terrain.loadBaked(box) : loadOnlineTerrain(region),
    loadPhoto(region, box, level === 'low' ? 12 : 13),
    coreP, SEASONS[settings.get('season')] ? null : weatherP, sky,
  ]
  let done = 0
  const tell = () => { loadingEl.textContent = `Načítám: ${region.name}… ${Math.round(done / parts.length * 100)} % ⛰` }
  tell()
  for (const p of parts) Promise.resolve(p).then(() => { done++; tell() }, () => {})
  const [d, photo, core, weather] = await Promise.all(parts)

  const terrain = new Terrain(d.meta, d.heights, d.cover || photo.cover, photo.ortho)
  world = new World(terrain, level, crew, core, canvas)
  await world.load({ sky, far })
  const game = new Game(region, terrain, weather, world, challenge)
  game.weatherP = weatherP
  // menu ukázat ještě před prvním snímkem; stromy, domy a ostré snímky se doplní za ním
  loadingEl.style.display = 'none'
  document.body.classList.add('ready')
  if (!new URLSearchParams(location.search).has('dev')) {
    await new Promise(r => requestAnimationFrame(() => setTimeout(r)))
    await game.run()
    world.warm(game._menuCam.look)
  } else document.body.classList.add('drawn')
  trackVisit(game.isTouch, region.custom ? 'obec' : baked ? 'alps' : 'cz')
  // obce a místa pod křídlem — nad Českem; dotáhnou se na pozadí
  if (!baked) game.findField().catch(e => console.warn('pole pro start nenalezeno:', e))
  if (!baked) loadPlaces().then(d => game.setPlaces(d)).catch(e => console.warn('místa nenačtena:', e))
  return region
}

boot().catch(e => {
  console.error(e)
  loadingEl.style.display = ''
  loadingEl.textContent = 'Chyba načítání: ' + e.message + ' '
  // česká mapa závisí na cizích serverech — vždy musí jít vrátit se na Mont Blanc
  if (currentRef().id !== CHAMONIX.id || location.search) {
    const b = document.createElement('button')
    b.textContent = '← Zpět na Mont Blanc'
    b.style.cssText = 'margin-left:12px;padding:10px 18px;border-radius:10px;border:0;font:inherit;cursor:pointer'
    b.addEventListener('click', () => switchRegion(CHAMONIX))
    loadingEl.appendChild(b)
  }
})
