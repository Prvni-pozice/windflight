// main.js — WINDFLIGHT: větroněm nad Mont Blankem i nad Českem. Reálný terén,
// skutečné dnešní počasí (Open-Meteo), viditelné proudění vzduchu.
// Úkol: prolétnout všemi branami — bez využití termiky a svahů to nejde.
// Tratě: sprint (pár minut), denní úkol, velký úkol; proti duchovi vlastního
// rekordu nebo kamaráda, který poslal výzvu.
import * as THREE from 'three'
import { Terrain } from './terrain.js'
import { FarTerrain } from './far-terrain.js'
import { loadWeather, deriveConditions, sunPosition, sunDirVector } from './weather.js'
import { LiftField } from './lift.js'
import { Glider, GLIDERS, polarSink } from './glider.js'
import { Gates } from './gates.js'
import { Vario } from './vario.js'
import { FlightControls } from './controls.js'
import { UI } from './ui.js'
import { buildScenery } from './scenery.js'
import { SnowSpray } from './spray.js'
import { Forest } from './trees.js'
import * as settings from './settings.js'
import { PostFX } from './postfx.js'
import { Atmosphere } from './atmosphere.js'
import { currentRef, regionById, placeRegion, regionRef, switchRegion, CHAMONIX } from './regions.js'
import { buildTasks, liftSetup, findPeaks, dailyRegionId, todayPrague, TASK_LABEL } from './tasks.js'
import { loadPlaces, placeById, nearestPlace, localPlaces, townUnder } from './places.js'
import { activeEvent, Snowfall, Bonfires } from './events.js'
import { loadOnlineTerrain, loadOnlineFar, loadPhoto } from './online-terrain.js'
import { PhotoPatch } from './photo-patch.js'
import { FineTerrain } from './fine-terrain.js'
import { Buildings } from './buildings.js'
import { WaterMask } from './water-mask.js'
import { installHaze } from './haze.js'
import { track, trackVisit, once, fpsBucket } from './stats.js'
import { IMAGERY } from './geo.js'
import { GhostRecorder, GhostPlayer, decodeGhost, ghostStateAt } from './ghost.js'
import {
  profile, recordFlight, getBest, setBest, pruneDaily, selectedGlider, selectGlider, addStamp, stampCount,
} from './profile.js'
import { uploadGhost, fetchGhost, getSavedName } from './leaderboard.js'
import { buildCard, shareChallenge } from './share.js'
import { formatTime, formatDelta } from './ui.js'

const TASK_TYPES = ['sprint', 'daily', 'race']
const LEVELS = ['low', 'med', 'high']

class Game {
  /** @param challenge výzva od kamaráda (z /api/ghost) nebo null */
  constructor(region, terrain, weather, far, challenge = null) {
    this._chal = challenge
    this.region = region
    this.terrain = terrain
    this.weather = weather
    this.far = far
    this.today = todayPrague()
    pruneDaily(this.today)
    this.state = 'menu' // menu | flying | done | crashed
    this.runMs = 0      // čas letu (jen běžící simulace, bez pauz)
    this.paused = false
    this.isTouch = matchMedia('(pointer: coarse)').matches

    this._setupRenderer()
    this._setupScene()
    this._applyQuality()

    this.controls = new FlightControls()
    this.vario = new Vario()
    this.glider = new Glider(this.scene, GLIDERS[selectedGlider()])
    this.glider.initTrails(this.scene)
    this.recorder = new GhostRecorder()
    this.ghost = new GhostPlayer(this.scene)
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
      weatherLabel: `${weather.label} · vítr ${Math.round(weather.windSpeed)} m/s ` +
        `${dirName(weather.windDirDeg)} · oblačnost ${Math.round(weather.cloudCover * 100)} %` +
        (weather.precip > 0.05 ? ` · déšť ${weather.precip.toFixed(1)} mm/h` : ''),
      onStart: () => start('race'),
      onFree: () => start('free'),
      onRetry: () => this._startRun(this.runMode),
      onPause: () => this._pause(),
      onResume: () => this._resume(),
      onContinue: () => this._continueFromGate(),
      onTask: type => { this._setTask(type); settings.set('task', type) },
      onRegion: r => switchRegion(r),
      onGlider: id => {
        if (selectGlider(id)) this.glider.setSpec(GLIDERS[id])
        this._spawn()
      },
      onShare: () => this._share(),
      onMenu: () => this._toMenu(),
      dailyRegion,
      onDailyElsewhere: () => switchRegion(dailyRegion, '?ukol=daily'),
      onInvite: () => this._invite(),
    })
    if (this.event) this.ui.setEvent(this.event.text)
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
    this.ui.onViewToggle = () => this._toggleView()
    addEventListener('keydown', e => { if (e.code === 'KeyC') this._toggleView() })
    this.ui.onInvertToggle = () => {
      const inv = this.controls.toggleInvertY()
      this._syncSettings()
      this.ui.toast(inv ? 'Náklon/tah k sobě = nos DOLŮ' : 'Náklon/tah k sobě = nos NAHORU')
    }
    this.ui.onInvertSet = v => { this.controls.setInvertY(v); this._syncSettings() }
    this.ui.onSens = v => this.controls.setSens(v)
    this.ui.onQuality = v => {
      settings.set('quality', v)
      this._applyQuality()
      this.ui.toast('Kvalita: ' + { auto: 'automaticky', low: 'nízká', med: 'střední', high: 'vysoká' }[v])
    }
    this._syncSettings()
    document.getElementById('mute-btn').textContent = this.vario.muted ? '🔇' : '🔊'
    this._spawn()

    this.clock = new THREE.Clock()
    this.renderer.setAnimationLoop(() => this._tick())
    addEventListener('resize', () => this._onResize())
    // ladicí hák pro screenshotové kontroly (viz ?cas= ve weather.js)
    if (new URLSearchParams(location.search).has('debug')) window.__wf = this
  }

  _setupRenderer() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    this._prMax = Math.min(devicePixelRatio, this.isTouch ? 1.6 : 2)
    this._pr = this._prMax
    this.renderer.setPixelRatio(this._pr)
    this.renderer.setSize(innerWidth, innerHeight)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.02
    document.body.appendChild(this.renderer.domElement)
    this.camera = new THREE.PerspectiveCamera(66, innerWidth / innerHeight, 2, 90000)
  }

  _setupScene() {
    this.scene = new THREE.Scene()

    // slunce podle skutečného času v místě oblasti
    const region = this.region
    this.sun = sunPosition(region.center.lat, region.center.lon)
    this.sunDir = sunDirVector(this.sun)
    this.cond = deriveConditions(this.weather, this.sun.elevDeg, region.cloud,
      region.source === 'online' ? this.terrain.meta.hmax : 0)

    // nálada dne: zataženo = měkčí slunce, víc rozptylu, šedavější opar
    const cc = this.weather.cloudCover
    // zlatá hodinka: nízké slunce = teplé světlo (skutečný čas v Chamonix)
    const golden = Math.max(0, Math.min(1, 1 - this.sun.elevDeg / 22))
    const sunCol = new THREE.Color(0xfff3dd).lerp(new THREE.Color(0xffb066), golden * 0.85)
    // Světelný rozpočet: dřív dir 2,1 + hemi 0,85 přes už zapečený hillshade
    // = přes trojnásobek, všechno vypálené do sytě zelené. Teď stínuje jen
    // skutečné slunce a součet drží pod ~1,8, takže terén má tvar a barvu.
    const sunLight = new THREE.DirectionalLight(sunCol, 1.5 * (1 - 0.5 * cc))
    sunLight.position.copy(this.sunDir).multiplyScalar(20000)
    this.scene.add(sunLight)
    // oblohové světlo vyplňuje stíny domodra, odraz od země dozelena
    // Oblohové světlo musí být silné: v horách svítí i stinná strana hřebene
    // rozptýleným světlem oblohy (proto jsou stíny modré, ne černé).
    // Barva musí být bledá: sytě modré nebe obarvilo celou severní stěnu
    // masivu do ocelova, přitom sníh ve stínu je světle modrobílý.
    // odraz od země zeleněji — sytá vegetace si říká o sytější bounce
    this.scene.add(new THREE.HemisphereLight(0xc2d8ee, 0x86975e, 0.8 + 0.5 * cc))

    // obloha: gradient + sluneční kotouč + opar u horizontu
    // barva oparu se počítá dřív než obloha — sdílejí ji (viz uHorizon)
    const fogCol = new THREE.Color().lerpColors(
      new THREE.Color(0xcfe0ee), new THREE.Color(0xc2c9d1), cc)

    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: this.sunDir },
        uHaze: { value: 0.5 + this.weather.cloudCover * 0.4 },
        uGolden: { value: golden },
        // obzor musí mít PŘESNĚ barvu oparu, jinak je vidět šev tam, kde
        // vzdálené hory přecházejí do oblohy
        uHorizon: { value: fogCol },
      },
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uSunDir;
        uniform float uHaze;
        uniform float uGolden;
        uniform vec3 uHorizon;
        varying vec3 vDir;
        void main() {
          float h = max(vDir.y, 0.0);
          vec3 zenith = mix(vec3(0.13, 0.34, 0.72), vec3(0.20, 0.28, 0.54), uGolden);
          vec3 horizon = mix(uHorizon, vec3(0.98, 0.72, 0.45), uGolden * 0.7);
          // mocnina 0.42 drží modrou níž k obzoru — obloha nad horami
          // není bílá až do půli nebe
          vec3 col = mix(horizon, zenith, pow(h, 0.42));
          float s = max(dot(vDir, uSunDir), 0.0);
          vec3 sunTint = mix(vec3(1.0, 0.93, 0.8), vec3(1.0, 0.62, 0.3), uGolden);
          col += sunTint * (pow(s, 800.0) * 1.4 + pow(s, 32.0) * (0.18 + uGolden * 0.25));
          // pod obzorem plynule do oparu, ať tam není ostrá hrana
          col = mix(col, uHorizon, smoothstep(0.03, -0.08, vDir.y));
          // Barvy nahoře jsou psané "jak to má vypadat na displeji", takže
          // je tu převedeme do lineárního prostoru a necháme projít stejným
          // tónovým mapováním jako zbytek scény. Bez toho vypadá obloha bez
          // efektů jinak než s nimi (post-processing ji převáděl podruhé).
          gl_FragColor = vec4(pow(col, vec3(2.2)) * 1.35, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(70000, 32, 16), skyMat)
    this.scene.add(this.sky)

    // Vzdušná perspektiva: v horách je hloubka vidět hlavně přes opar.
    // Lineární mlha ubírala i ve 20 km sotva pětinu, takže vzdálené hřebeny
    // vypadaly jako kulisa nalepená na blízké. Exponenciální mlha odpovídá
    // tomu, jak světlo v atmosféře ubývá doopravdy.
    this.scene.fog = new THREE.FogExp2(fogCol, 0.000026 * (1 + cc * 0.5))
    // opar houstne směrem dolů: údolí zastřená, hřebeny ostré (haze.js)
    installHaze(this.terrain.heightPercentile(0.1))

    this._fogDensity0 = this.scene.fog.density
    // Horizont: skutečné Alpy do ~120 km (FarTerrain). Když se data
    // nenačtou, zůstane aspoň zástěra pod okrajem mapy, ať není vidět
    // do prázdna.
    this.terrain.addTo(this.scene, { withSkirt: !this.far })
    if (this.far) this.far.addTo(this.scene)
    this.fakeHouses = buildScenery(this.scene, this.terrain, this.sun, region)
    // les staví až _applyQuality() — jeho hustota závisí na nastavení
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
    this.gates = new Gates(this.scene, this.terrain, this.cond.cloudBase - 250)
    // jedno pole termik pro všechny tratě: domovské stoupáky podél každé
    // z nich + uvítací stoupák 750 m před nosem po startu
    const { routes, forced, avoid } = liftSetup(this.tasks)

    // sezónní akce (events.js)
    this.event = activeEvent(this.today)
    this.snowLineEff = this.terrain.ortho ? this.weather.snowLine : null
    if (this.event && this.event.id === 'vanoce') {
      if (this.terrain.ortho) this.snowLineEff = this.terrain.meta.hmin - 200 // bílé Vánoce všude
      this.snowfall = new Snowfall(this.scene, this.cond.windVec)
      this.gates.matNext.color.set(0xffd23f)
      this.gates.beam.material.color.set(0xffd23f)
    }
    if (this.event && this.event.id === 'carodejnice') {
      // oheň na každém výrazném kopci — a nad ním zaručený stoupák
      const sites = findPeaks(this.terrain, this.terrain.sizeX / 2, this.terrain.sizeZ / 2, { maxR: 14000 }).slice(0, 10)
        .filter(p => !avoid.some(a => Math.hypot(a.x - p.x, a.z - p.z) < 900))
      for (const p of sites) { p.y = this.terrain.heightAt(p.x, p.z); forced.push(p) }
      this.bonfires = new Bonfires(this.scene, sites)
    }
    this.lift = new LiftField(this.scene, this.terrain, this.cond, this.sunDir, routes,
      { thermal: region.thermal, ridge: region.ridge, forced, avoid })

    // stíny až tady: potřebují znát slunce (terén se staví dřív) i mraky
    this.terrain.applyShadows(this.sunDir, this.lift.cloudShadowTexture(this.sunDir, this.terrain))

    // nálada dne: ranní inverze, cirry, dešťové clony, sněžné vlajky, glare
    this.atmo = new Atmosphere(this.scene, this.terrain, this.weather, this.cond, this.sun, this.sunDir,
      region.fogTop)
    this.spray = new SnowSpray(this.scene)

    // sníh podle skutečné sněhové čáry (jen nad fotkou — malovaný terén má vlastní)
    const sl = this.snowLineEff
    if (sl != null && this.terrain.ortho) {
      this.terrain.u.uSnowLine.value = sl
      this.terrain.u.uSnow.value = 0.84 // ne úplně krycí — pod sněhem zůstane znát kresba krajiny
    }
    // ostré výřezy snímku, které se drží kolem kluzáku: A ≈ 3 m/px (6 km),
    // B ≈ 0,75 m/px (1,5 km, jen nízko nad zemí). Zapíná je _applyQuality.
    const patchSrc = this.terrain.ortho && region.imagery.patch && IMAGERY[region.imagery.patch]
    if (patchSrc) {
      const u = this.terrain.u
      this.patchA = new PhotoPatch(this.terrain, patchSrc.url, 15, { tex: u.uPatchA, rect: u.uPatchARect, on: u.uPatchAOn })
      this.patchB = new PhotoPatch(this.terrain, patchSrc.url, 17, { tex: u.uPatchB, rect: u.uPatchBRect, on: u.uPatchBOn })
    }

    // Detail kolem kluzáku: jemný reliéf, skutečné domy a vodní hladiny.
    // Co z toho se zapne, řídí _applyQuality.
    const tu = this.terrain.u
    this.fine = new FineTerrain(this.scene, this.terrain, {
      source: region.fine.source, onSwap: () => this._onRelief(),
    })
    this.terrain.fine = this.fine
    this.buildings = new Buildings(this.scene, this.terrain)
    this.water = new WaterMask(this.terrain, { tex: tu.uWater, rect: tu.uWaterRect, on: tu.uWaterOn })
    // za soumraku se v oknech rozsvítí; hladina odráží dnešní oblohu
    tu.uDusk.value = Math.max(0, Math.min(1, (7 - this.sun.elevDeg) / 11))
    tu.uSky.value.setRGB(0.26, 0.40, 0.60).lerp(new THREE.Color(0.50, 0.53, 0.57), cc)
      .lerp(new THREE.Color(0.75, 0.50, 0.32), golden * 0.5)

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
      this._menuCam = { cx: home.x, cz: home.z, r: 5200, alt: gh + 1500, look: new THREE.Vector3(home.x, gh + 100, home.z) }
    }
  }

  /** Vybrat trať: postaví její brány a přesune start. */
  _setTask(type) {
    this.taskType = type
    this.task = this.tasks[type]
    this.gates.setRoute(this.task.gates, this.task.start)
    if (this.glider) this._spawn()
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
    track('start_' + (this.runMode === 'free' ? 'free' : this.task.type))
    if (once('start')) track('first_start')
    this._spawn()
    this.gates.group.visible = this.runMode === 'race'
    this.state = 'flying'
    this.paused = false
    this._resumeT = 0
    this.runMs = 0 // čas letu se sčítá z kroků simulace → pauza se nepočítá
    this.stats = { maxAlt: 0, maxClimb: 0, maxSpeed: 0, distM: 0, thermals: 0, gain: 0 }
    this._minAlt = this.glider.pos.y
    this._climbRun = 0
    this._climbCounted = false
    this.splits = []
    this.recorder.reset()
    this.prox = { score: 0, pot: 0, lowT: 0, highT: 0 }
    // nováčkovi první tři lety napovídáme, co má dělat
    this.coach = (this.runMode === 'race' && profile().flights < 3) ? { step: 0, t: 0 } : null
    this._pickRival()
    this.ui.beginRun()
    this.ui.showFlying(this.isTouch, this.runMode)
    // volný let nad Českem začíná na zemi: naviják tě vytáhne z domovského pole
    this.launch = null
    if (this.runMode === 'free' && this.region.source === 'online') {
      const home = this.task.gates[this.task.gates.length - 1]
      this.launch = { t: 0, s: 0, x: home.x, z: home.z, hd: this.task.start.heading }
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
      const c = this.challenge
      if (c && c.taskKey === this.task.key) {
        this.rival = { data: c.data, splits: c.splits || [], ms: c.ms, label: c.name, isChallenge: true }
      } else {
        const best = getBest(this.task.key)
        const data = best && best.ghost && decodeGhost(best.ghost)
        if (best) this.rival = { data, splits: best.splits || [], ms: best.ms, label: 'tvůj rekord' }
      }
    }
    this.ghost.set(this.rival && this.rival.data, this.rival ? this.rival.label : '')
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
        const got = addStamp(m.id, this.today, this.sets)
        if (got) {
          this.vario.blip({ freq: 700, dur: 0.14, vol: 0.12, to: 1050 })
          this.ui.toast(`📒 Razítko do deníku: ${m.name} (${stampCount()}/${this.markTotal})` +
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
      p.pot += 40 * (1 - agl / 100) * (g.v / 30) * this._proxMult() * dt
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
    const vx = Math.sin(g.heading) * g.v + this.cond.windVec.x
    const vz = -Math.cos(g.heading) * g.v + this.cond.windVec.z
    s.distM += Math.hypot(vx, vz) * dt
    // termika se počítá až jako souvislé stoupání přes 6 s (ne každý poryv)
    if (g.vario > 0.8) {
      this._climbRun += dt
      if (this._climbRun > 6 && !this._climbCounted) { s.thermals++; this._climbCounted = true }
    } else if (g.vario < 0.2) {
      this._climbRun = 0
      this._climbCounted = false
    }
  }

  /** Jemný reliéf se pod kluzákem vyměnil → stromy a domy posadit na nový povrch. */
  _onRelief() {
    if (this.forest) this.forest.reseat()
    this.buildings.reseat()
    if (this.local) for (const m of this.local.marks) m.y = this.terrain.surfaceAt(m.x, m.z) + 70
  }

  /** 'auto' → podle zařízení (a podle toho, jak na něm hra běžela); jinak co si hráč vybral. */
  _quality() {
    const q = settings.get('quality')
    if (q === 'low' || q === 'med' || q === 'high') return q
    const base = this.isTouch ? 'med' : 'high'
    const cap = settings.get('autoQ') // strop, na který hra sama slezla kvůli plynulosti
    return LEVELS.indexOf(cap) >= 0 && LEVELS.indexOf(cap) < LEVELS.indexOf(base) ? cap : base
  }

  /**
   * Automatická kvalita: když ani nejnižší rozlišení nedrží plynulost, slézt
   * o stupeň níž (vysoká → střední → nízká) a zapamatovat si to pro příště.
   * Jen když si hráč kvalitu nevybral sám. Volá se každé 2 s z _tick.
   */
  _autoQuality() {
    const manual = ['low', 'med', 'high'].includes(settings.get('quality'))
    const q = this._quality()
    if (manual || q === 'low' || this.state !== 'flying' || this.paused || document.hidden) { this._slowN = 0; return }
    // „pomalu“ = pod 27 snímků, i když už se kreslí v nejnižším rozlišení
    this._slowN = (this._fps < 27 && this._pr <= 1) ? (this._slowN || 0) + 1 : 0
    if (this._slowN < 4) return // 8 vteřin v kuse, ne jedno zaškobrtnutí při načítání
    this._slowN = 0
    const next = LEVELS[LEVELS.indexOf(q) - 1]
    settings.set('autoQ', next)
    this._applyQuality()
    this._fps = 40 // nové měření od čistého stolu
    track('quality_down')
    this.ui.toast(`Kvalitu jsem kvůli plynulosti snížil na ${next === 'med' ? 'střední' : 'nízkou'} (změníš v ⚙)`, 4200)
  }

  /** Přestavět les, dohlednost a rozlišení podle kvality (platí hned). */
  _applyQuality() {
    const q = this._quality()
    this._prMax = Math.min(devicePixelRatio, { low: 1, med: 1.5, high: 2 }[q])
    this._pr = this._prMax
    this.renderer.setPixelRatio(this._pr)
    // nižší kvalita = hustší opar, tím se schová kratší dohlednost
    this.scene.fog.density = this._fogDensity0 * { low: 1.8, med: 1.25, high: 1 }[q]
    if (this.forest) this.forest.dispose()
    this.forest = new Forest(this.scene, this.terrain, q, { ...this.region, snowLine: this.snowLineEff })
    // ostré výřezy snímku: na nízké kvalitě žádné (šetří data i paměť),
    // na střední jen hrubší, na vysoké oba
    if (this.patchA) this.patchA.setEnabled(q !== 'low')
    if (this.patchB) this.patchB.setEnabled(q === 'high')
    // jemný reliéf, domy a voda kolem kluzáku: nízká nic, střední menší okruh
    const fs = this.region.fine.size
    this.fine.setLevel({ low: 0, med: 384, high: 512 }[q], q === 'med' ? Math.round(fs * 0.8) : fs)
    this.buildings.setLevel({ low: 0, med: 3, high: 4 }[q], q === 'med' ? 60 : 25)
    this.water.setLevel({ low: 0, med: 3, high: 4 }[q])
    if (this.fakeHouses) this.fakeHouses.visible = q === 'low' // jinak stojí skutečné domy z mapy
    this.forest.update(this.camera.position.x, this.camera.position.z)

    // obrazové efekty stojí několik celoobrazovkových průchodů — jen "vysoká"
    if (q === 'high' && !this.postfx) {
      this.postfx = new PostFX(this.renderer, this.scene, this.camera)
    } else if (q !== 'high' && this.postfx) {
      this.postfx.dispose()
      this.postfx = null
    }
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
    this.ui.toast(this.camMode === 'cockpit' ? '👁 Pohled z kokpitu' : '🎥 Pohled za kluzákem')
  }

  _applyCamMode() {
    // v kokpitu je nos 1,6 m před okem — bez posunu near roviny by zmizel
    this.camera.near = this.camMode === 'cockpit' ? 1.2 : 2
    this.camera.updateProjectionMatrix()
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
      prox: this.prox.score, today: this.today,
    })
  }

  _finish() {
    this.state = 'done'
    track('finish')
    if (once('finish')) track('first_finish')
    this.vario.silence() // fanfáru brány to neutne, jede po vlastních uzlech
    // čas v okamžiku průletu cílem — runMs tenhle krok ještě o snímek poskočí
    const task = this.task, ms = this.finalMs = this.runMs
    const best = getBest(task.key)
    const isRecord = this.scoring && (!best || ms < best.ms)
    this._lastGhost = this.scoring ? this.recorder.encode() : null
    if (isRecord) {
      setBest(task.key, { ms: Math.round(ms), splits: this.splits.map(Math.round), ghost: this._lastGhost, date: this.today })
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
      : (!task.boardKey ? 'Výzva z jiného dne — mimo dnešní žebříček.' : null)
    this.ui.showWin({
      ms, task, stats: this.stats, isRecord, rivalText, boardNote,
      newBadges: this._record(true), canShare: this.scoring,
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
    const free = this.runMode === 'free'
    let proxText = ''
    if (free) {
      const lost = Math.round(this.prox.pot)
      const sc = Math.round(this.prox.score)
      const prev = profile().freeBest
      proxText = `🦅 Body za odvahu: ${sc}` + (lost >= 1 ? ` (o ${lost} v banku jsi nárazem přišel)` : '') +
        (sc > prev && sc > 0 ? ' — nový rekord!' : (prev ? ` · rekord ${prev}` : ''))
    }
    this.ui.showCrash({
      gatesDone: this.gates.current, gateTotal: free ? 0 : this.gates.total,
      tip: wasStall ? 'Přetažení u země — hlídej rychlost, ať nesvítí varování.'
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
      title: '🌾 Přistání do pole',
      gatesDone: this.gates.current, gateTotal: free ? 0 : this.gates.total,
      tip: `Čisté dosednutí${where}.${miss} Vozík pro tebe už jede. 🚜`,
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

  _tick() {
    const rawDt = this.clock.getDelta()
    const dt = Math.min(rawDt, 0.05)
    const t = this.clock.elapsedTime

    // adaptivní kvalita: EMA fps → pixelRatio (plynulost > ostrost)
    this._fps = (this._fps ?? 60) * 0.95 + (1 / Math.max(rawDt, 1e-3)) * 0.05
    this._qT = (this._qT ?? 0) + rawDt
    if (this._qT > 2) {
      this._qT = 0
      const prBefore = this._pr
      if (this._fps < 45 && this._pr > 1) this._pr = Math.max(1, this._pr - 0.25)
      else if (this._fps > 57 && this._pr < this._prMax) this._pr = Math.min(this._prMax, this._pr + 0.25)
      if (this._pr !== prBefore) {
        this.renderer.setPixelRatio(this._pr)
        if (this.postfx) this.postfx.setSize(innerWidth, innerHeight)
      }
      this._autoQuality()
    }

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
      const input = this._inSm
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

      if (this.glider.stalled > 0 && !this._stallBuzz) {
        this._stallBuzz = true
        this.vario.noise({ dur: 0.45, cutoff: 1100, to: 400, vol: 0.16 }) // třepetání
        if (navigator.vibrate) navigator.vibrate([40, 60, 40])
      } else if (this.glider.stalled <= 0) this._stallBuzz = false

      this.runMs += dt * 1000
      // jak hra na tomhle zařízení běží: jednou, po půl minutě letu
      this._flownS = (this._flownS || 0) + dt
      if (this._flownS > 30 && !this._fpsSent) { this._fpsSent = true; track(fpsBucket(this._fps)) }
      this._collectStats(dt)
      if (this.runMode === 'free') { if (!this.launch) this._updateProx(dt) }
      else {
        if (this.scoring) this.recorder.sample(this.runMs, this.glider)
        this.ghost.update(this.runMs)
        if (this.coach) this._updateCoach(dt)
      }
      const sp = this.glider.spec
      this.ui.updateHud({
        ms: this.runMs,
        speedKmh: this.glider.v * 3.6,
        altM: this.glider.pos.y,
        aglM: this.glider.pos.y - this.terrain.surfaceAt(this.glider.pos.x, this.glider.pos.z),
        vario: this.glider.vario + 0, // m/s
        stalled: this.glider.stalled > 0,
        slow: !this.launch && this.glider.v < sp.vStall + 2.5, // rozjezd na laně není přetažení
        headingDeg: this.glider.heading * 180 / Math.PI,
        windDirDeg: this.weather.windDirDeg,
        stfKmh: (sp.vTrim + Math.max(0, -(this.glider.vario + 0.6)) * 3.6) * 3.6,
        climbKmh: sp.vMinSink * 3.6, vMaxKmh: sp.vMax * 3.6,
      })
      this.vario.update(this.glider.vario, dt)
      this.vario.updateWind(this.glider.v, this.glider.stalled > 0)
      this._updateGateMarker()
      this._updateThermalMarker()
      this.ui.updateMinimap(this.glider.pos, this.glider.heading, this.gates.current,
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
      // stíny mraků plují s mraky — přepéct občas (drift za 4 s je pod
      // desetinou poloměru stínu, takže skok není vidět)
      this._cloudShT = (this._cloudShT ?? 0) + dt
      if (this._cloudShT > 4) {
        this._cloudShT = 0
        this.terrain.updateCloudShadows(this.lift.cloudShadowTexture(this.sunDir, this.terrain))
      }
    }
    this.gates.update(this._worldT ?? t)
    const gp = this.glider.pos
    if (this.patchA) {
      this.patchA.update(gp.x, gp.z)
      // nejjemnější výřez má smysl jen nízko — z výšky ho oko nerozliší
      if (gp.y - this.terrain.heightAt(gp.x, gp.z) < 900) this.patchB.update(gp.x, gp.z)
    }
    // detail se drží kolem kluzáku; v menu kolem místa, na které se dívá kamera
    const fx = this.state === 'menu' ? this._menuCam.look.x : gp.x
    const fz = this.state === 'menu' ? this._menuCam.look.z : gp.z
    this.fine.update(fx, fz)
    this.buildings.update(fx, fz)
    this.water.update(fx, fz)
    this.terrain.u.uTime.value = this._worldT ?? t
    this.glider.updateShadow(this.terrain)
    this.forest.update(this.camera.position.x, this.camera.position.z)
    this._updateCamera(dt)

    // FOV dýchá s rychlostí (pocit svištění)
    const fovT = 64 + Math.min(18, Math.max(0, (this.glider.v - 24) * 0.5))
    if (Math.abs(this.camera.fov - fovT) > 0.1) {
      this.camera.fov += (fovT - this.camera.fov) * Math.min(1, dt * 2.5)
      this.camera.updateProjectionMatrix()
    }
    this.sky.position.copy(this.camera.position)
    if (this.snowfall) this.snowfall.update(dt, this.camera)
    this._projectMarks()
    this.atmo.updateGlare(this.camera, dt)
    if (this.postfx) this.postfx.setThermals(this._shimmerCols(), this._worldT ?? t)
    if (this.postfx) this.postfx.render()
    else this.renderer.render(this.scene, this.camera)
    if (this._shotPending) { this._shotPending = false; this._shareId = null; this._takeShot() }
  }

  _updateCamera(dt) {
    // v menu: pomalý orbit nad krajinou (Mont Blanc / domovský bod oblasti)
    if (this.state === 'menu') {
      const t = this.clock ? this.clock.elapsedTime : 0
      const m = this._menuCam
      const ang = t * 0.045
      this.camera.position.set(
        m.cx + Math.cos(ang) * m.r,
        m.alt + Math.sin(t * 0.11) * 300,
        m.cz + Math.sin(ang) * m.r,
      )
      this.camera.lookAt(m.look)
      return
    }
    const g = this.glider
    // kokpit: kamera sedí pilotovi na místě, orientaci bere přímo z modelu
    // (nos = −z, stejně jako se dívá kamera) → vidíš křídla i sklon v zatáčce
    if (this.camMode === 'cockpit') {
      _camTarget.set(0, 0.62, -1.5)
      g.model.localToWorld(_camTarget)
      this.camera.position.copy(_camTarget)
      this.camera.quaternion.copy(g.model.quaternion)
      return
    }
    // chase kamera za kluzákem, jemně zpožděná, výš při pohledu do údolí
    const back = (26 + g.v * 0.25) * (this._camZoom || 1)
    const sh = Math.sin(g.heading), ch = Math.cos(g.heading)
    _camTarget.set(
      g.pos.x - sh * back,
      g.pos.y + 8.5,
      g.pos.z + ch * back,
    )
    const k = Math.min(1, dt * 3.4)
    this.camera.position.lerp(_camTarget, k)
    _lookTarget.set(g.pos.x + sh * 60, g.pos.y - 4, g.pos.z - ch * 60)
    this.camera.lookAt(_lookTarget)
    this.camera.rotation.z += -g.bank * 0.35 // náklon horizontu v zatáčce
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
    const g = this.glider
    const vx = Math.sin(g.heading) * g.v + this.cond.windVec.x
    const vz = -Math.cos(g.heading) * g.v + this.cond.windVec.z
    for (let s = 1; s <= 8; s++) {
      const x = g.pos.x + vx * s, z = g.pos.z + vz * s, y = g.pos.y + g.vario * s
      if (y < this.terrain.surfaceAt(x, z) + 30) return s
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
    if (!gate) return null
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
  _updateThermalMarker() {
    const el = document.getElementById('thermal-marker')
    const th = this.lift.nearestThermal(this.glider.pos)
    if (!th || th.d < 220) { el.style.display = 'none'; return } // v termice netřeba
    _proj.set(th.x, th.y, th.z).project(this.camera)
    if (_proj.z > 1) { el.style.display = 'none'; return } // za zády: neukazovat (nemást s bránou)
    const sx = (_proj.x * 0.5 + 0.5) * innerWidth
    const sy = (-_proj.y * 0.5 + 0.5) * innerHeight
    const pad = 26
    if (sx < pad || sx > innerWidth - pad || sy < pad || sy > innerHeight - pad) {
      el.style.display = 'none'
      return
    }
    el.style.display = 'flex'
    el.style.left = sx + 'px'
    el.style.top = sy + 'px'
    el.querySelector('.dist').textContent = th.d > 1500 ? (th.d / 1000).toFixed(1) + ' km' : Math.round(th.d) + ' m'
  }

  _updateGateMarker() {
    const g = this.runMode === 'free' ? null : this.gates.next
    const el = this.ui.gateMarker
    if (!g) { el.style.display = 'none'; return }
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
    el.style.display = 'flex'
    el.style.left = sx + 'px'
    el.style.top = sy + 'px'
    const d = Math.hypot(g.x - this.glider.pos.x, g.y - this.glider.pos.y, g.z - this.glider.pos.z)
    this.ui.setGateInfo(this.gates.current + 1, this.gates.total, g.name, d, this._finalGlide())
  }

  _onResize() {
    this.camera.aspect = innerWidth / innerHeight
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(innerWidth, innerHeight)
    if (this.postfx) this.postfx.setSize(innerWidth, innerHeight)
  }
}

function dirName(deg) {
  const names = ['S', 'SV', 'V', 'JV', 'J', 'JZ', 'Z', 'SZ']
  return names[Math.round(((deg % 360) + 360) % 360 / 45) % 8]
}

const _camTarget = new THREE.Vector3()
const _lookTarget = new THREE.Vector3()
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
  loadingEl.textContent = `Načítám: ${region.name}… ⛰`
  const q = settings.get('quality')
  const auto = q !== 'high' && q !== 'med' && q !== 'low'
  const lowEnd = q === 'low' || (auto && (matchMedia('(pointer: coarse)').matches || settings.get('autoQ') === 'low'))
  const weatherP = loadWeather(region.center.lat, region.center.lon)

  const onProgress = text => { loadingEl.textContent = `${region.name} — ${text}` }
  const baked = region.source === 'baked'
  // výšky (+ skutečné pokrytí u Mont Blancu), pak letecký / satelitní snímek
  const d = baked ? await Terrain.loadBaked() : await loadOnlineTerrain(region, { onProgress })
  const photo = await loadPhoto(region, d.meta, { orthoZ: lowEnd ? 12 : 13, onProgress })
  const terrain = new Terrain(d.meta, d.heights, d.cover || photo.cover, photo.ortho,
    { gain: region.imagery.gain, sat: region.imagery.sat, lift: region.imagery.lift, photoRGB: photo.rgb })
  // daleký horizont je bonus — když se nepovede, hra se rozjede bez něj
  let far = null
  try {
    if (baked) far = await FarTerrain.load(terrain, lowEnd ? 2 : 1)
    else {
      const f = await loadOnlineFar(region)
      far = new FarTerrain(f.meta, f.heights, terrain, lowEnd ? 2 : 1)
    }
  } catch (e) { console.warn('horizont nenačten:', e) }
  const game = new Game(region, terrain, await weatherP, far, challenge)
  loadingEl.style.display = 'none'
  trackVisit(game.isTouch, region.custom ? 'obec' : baked ? 'alps' : 'cz')
  // obce a místa pod křídlem — nad Českem; dotáhnou se na pozadí
  if (!baked) loadPlaces().then(d => game.setPlaces(d)).catch(e => console.warn('místa nenačtena:', e))
  return region
}

boot().catch(e => {
  console.error(e)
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
