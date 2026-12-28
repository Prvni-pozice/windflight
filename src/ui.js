// ui.js — overlaye (menu / cíl / náraz / žebříček / pilotní průkaz) + letový
// HUD (čas, rychlost, výška, variometr, brány). Jména jen přes textContent.
import { fetchBoard, fetchObce, submitScore, requestSession, getSavedName, saveName } from './leaderboard.js'
import { REGIONS, regionById, placeRegion } from './regions.js'
import { GLIDERS, AIRCRAFT } from './glider.js'
import { IMAGERY } from './geo.js'
import { loadPlaces, searchPlaces, nearestPlace, distKm, MARK_ICON } from './places.js'
import {
  BADGES, GLIDER_UNLOCK, profile, rankName, gliderUnlocked, selectedGlider, getBest, bestKey, streakNow, dailyDoneToday,
  hasStamp, stampPart, stampCount,
} from './profile.js'

export function formatTime(ms) {
  const s = ms / 1000
  const m = Math.floor(s / 60)
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`
}

/** Rozdíl proti duchovi: „−1.4 s“ (vedu) / „+2.3 s“ (ztrácím). */
export function formatDelta(ms) {
  return `${ms <= 0 ? '−' : '+'}${(Math.abs(ms) / 1000).toFixed(1)} s`
}

const $ = id => document.getElementById(id)
/** Text zapsat, jen když se změnil: i stejný znamená pro prohlížeč nové rozvržení stránky. */
const put = (el, text) => { if (el._text !== text) el.textContent = el._text = text }
/** Značka v krajině: posun místo left/top, ať se kvůli ní každý snímek nerozvrhuje stránka. null = schovat. */
export function place(el, x, y, show = 'flex') {
  const on = x === null ? 'none' : show
  if (el._on !== on) { el.style.display = el._on = on; el.style.left = el.style.top = 0; el.style.willChange = 'transform' }
  if (x !== null) el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${show === 'flex' ? -50 : -100}%)`
}
const TASK_ORDER = ['sprint', 'daily', 'race']
// obrys mapy Česka v deníku (zeměpisné meze)
const CZ_BOX = { lon0: 12.05, lon1: 18.9, lat0: 48.5, lat1: 51.1 }

export class UI {
  constructor(o) {
    this.o = o
    this.region = o.region
    this.tasks = o.tasks
    this.taskType = o.taskType
    this.today = o.today
    this.startScreen = $('start-screen')
    this.winOverlay = $('win-overlay')
    this.crashOverlay = $('crash-overlay')
    this.boardOverlay = $('board-overlay')
    this.pauseOverlay = $('pause-overlay')
    this.hud = $('hud')
    this.gateMarker = $('gate-marker'); this.thermalMarker = $('thermal-marker')
    this.nameInput = $('player-name')
    this.saveStatus = $('save-status')
    this.saveScoreBox = $('save-score')
    this.lastMs = null
    this.lastTask = null
    this.runToken = null
    this.boards = {}      // boardKey → poslední načtený žebříček
    this.boardType = o.taskType

    $('start-sub').textContent = `Větroněm ${this.region.title}`
    for (const b of document.querySelectorAll('[data-season]')) b.addEventListener('click', () => o.onSeason(b.dataset.season))
    $('season-btn').addEventListener('click', () => o.onSeason())
    this.setSeason(o.season)
    this._attribution()

    const on = (id, fn) => $(id).addEventListener('click', fn)
    on('start-btn', () => o.onStart())
    on('retry-btn', o.onRetry)
    on('crash-retry-btn', o.onRetry)
    on('free-btn', () => o.onFree())
    on('crash-continue-btn', () => o.onContinue())
    on('board-link', () => this.showBoard())
    on('board-close', () => this.boardOverlay.classList.add('hidden'))
    on('save-score-btn', () => this._submit())
    on('share-btn', () => o.onShare())
    for (const id of ['win-menu-btn', 'crash-menu-btn', 'pause-menu-btn']) on(id, () => o.onMenu())
    on('help-link', () => $('help-overlay').classList.remove('hidden'))
    on('help-close', () => $('help-overlay').classList.add('hidden'))
    on('pilot-link', () => this.showPilot())
    on('pilot-close', () => $('pilot-overlay').classList.add('hidden'))
    on('diary-link', () => this.showDiary())
    on('diary-close', () => $('diary-overlay').classList.add('hidden'))
    on('invite-link', () => o.onInvite())
    $('pilot-line').addEventListener('click', () => this.showPilot())
    // psaní do políček nesmí spouštět klávesy hry (R = restart, C = kokpit…)
    for (const inp of [this.nameInput, $('place-input'), $('share-url')]) {
      inp.addEventListener('keydown', e => e.stopPropagation())
    }
    this.nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') this._submit() })
    this.nameInput.value = getSavedName()

    const muteBtn = $('mute-btn')
    this.onMuteToggle = null
    muteBtn.addEventListener('click', () => {
      if (this.onMuteToggle) muteBtn.textContent = this.onMuteToggle() ? '🔇' : '🔊'
    })

    on('pause-btn', () => o.onPause())
    on('pause-restart-btn', o.onRetry)
    // stejné okno slouží jako pauza i jako nastavení z úvodní obrazovky
    on('pause-resume-btn', () => {
      if (this._settingsMode) { this.hidePause(); this._settingsMode = false; return }
      o.onResume()
    })
    on('settings-link', () => this.openSettings())

    this.onSens = null
    const sens = $('tilt-sens')
    sens.addEventListener('input', () => {
      $('tilt-sens-val').textContent = Math.round(sens.value * 100) + ' %'
      if (this.onSens) this.onSens(+sens.value)
    })
    $('invert-chk').addEventListener('change', e => {
      if (this.onInvertSet) this.onInvertSet(e.target.checked)
    })
    $('quality-sel').addEventListener('change', e => {
      if (this.onQuality) this.onQuality(e.target.value)
    })
    on('rotate-dismiss', () => {
      document.body.classList.add('allow-portrait') // hráč trvá na portrétu
    })

    this.onModeToggle = null
    this.onInvertToggle = null
    this.onViewToggle = null
    on('mode-btn', () => this.onModeToggle && this.onModeToggle())
    on('invert-btn', () => this.onInvertToggle && this.onInvertToggle())
    on('view-btn', () => this.onViewToggle && this.onViewToggle())

    this._buildRegionSelect()
    this._buildGliderSelect()
    this._buildTaskCards()
    this.refreshMenu()
  }

  /** Uvedení zdrojů dat: v menu s odkazy na podmínky, za letu krátce v rohu. */
  _attribution() {
    const srcs = (this.region.source === 'online' ? ['cuzk', 's2'] : ['ign', 'swiss', 's2']).map(k => IMAGERY[k])
    const box = $('attribution')
    box.replaceChildren()
    const add = (text, href) => {
      if (box.childNodes.length) box.append(' · ')
      if (!href) { box.append(text); return }
      const a = document.createElement('a')
      a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = text
      box.append(a)
    }
    for (const src of srcs) add(src.note, src.link)
    if (this.region.source === 'online') {
      add('výšky DMR 5G a DMP © ČÚZK', IMAGERY.cuzk.link)
      add('obce GeoNames', 'https://www.geonames.org/')
    } else add('výšky a porost © IGN-F, Copernicus DEM, ESA WorldCover', IMAGERY.ign.link)
    add('výšky obzoru Mapzen / AWS Terrain Tiles', 'https://registry.opendata.aws/terrain-tiles/')
    add('obloha a mraky Takram (MIT)', 'https://github.com/takram-design-engineering/three-geospatial')
    // budovy a voda: OpenFreeMap žádá právě tohle znění (jiný klient než jejich mapa)
    add('OpenFreeMap', 'https://openfreemap.org/')
    add('© OpenMapTiles', 'https://www.openmaptiles.org/')
    add('data © přispěvatelé OpenStreetMap', 'https://www.openstreetmap.org/copyright')
    add('počasí Open-Meteo', 'https://open-meteo.com/')
    $('attrib').textContent = srcs.map(x => x.note.replace(/ \(.*\)$/, '')).concat('© OpenStreetMap').join(' · ')
  }

  // ── menu: obec / mapa, kluzák, tratě ───────────────────────────────
  _buildRegionSelect() {
    // předvolby jako štítky: nejdřív česká místa, Mont Blanc až na konci
    const chips = $('region-chips')
    const order = [...REGIONS.filter(r => r.source === 'online'), ...REGIONS.filter(r => r.source !== 'online')]
    for (const r of order) {
      const b = document.createElement('button')
      b.textContent = r.name.split(' · ')[0]
      b.title = r.name
      b.classList.toggle('sel', r.id === this.region.id)
      b.addEventListener('click', () => { if (r.id !== this.region.id) this.o.onRegion(r) })
      chips.appendChild(b)
    }
    const input = $('place-input')
    if (this.region.place) input.value = this.region.place.name
    let seq = 0
    input.addEventListener('input', async () => {
      const my = ++seq
      const q = input.value
      const box = $('place-results')
      if (q.trim().length < 2) { box.replaceChildren(); return }
      let d
      try { d = await loadPlaces() } catch { box.replaceChildren(this._muted('Seznam obcí se nepodařilo načíst')); return }
      if (my !== seq) return // mezitím napsal další písmeno
      const hits = searchPlaces(d, q)
      box.replaceChildren()
      if (!hits.length) { box.appendChild(this._muted('Takovou obec neznám — zkus jiný název')); return }
      for (const h of hits) {
        const b = document.createElement('button')
        b.className = 'place-hit'
        b.textContent = h.name + (h.near && h.near !== h.name ? ` (u města ${h.near})` : '') +
          (h.pop ? ` · ${h.pop.toLocaleString('cs-CZ')} obyv.` : '')
        b.addEventListener('click', () => this.o.onRegion(placeRegion(h)))
        box.appendChild(b)
      }
    })
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { const first = document.querySelector('.place-hit'); if (first) first.click() }
    })
    $('place-geo').addEventListener('click', () => {
      const box = $('place-results')
      if (!navigator.geolocation) { box.replaceChildren(this._muted('Prohlížeč polohu nenabízí')); return }
      box.replaceChildren(this._muted('Zjišťuji polohu…'))
      navigator.geolocation.getCurrentPosition(
        async p => {
          try {
            const d = await loadPlaces()
            const near = nearestPlace(d, p.coords.latitude, p.coords.longitude)
            if (distKm(p.coords.latitude, p.coords.longitude, near.lat, near.lon) > 25) {
              box.replaceChildren(this._muted('Vypadá to, že jsi mimo Česko — vyber obec jménem'))
              return
            }
            this.o.onRegion(placeRegion(near))
          } catch { box.replaceChildren(this._muted('Seznam obcí se nepodařilo načíst')) }
        },
        () => box.replaceChildren(this._muted('Polohu se nepodařilo zjistit (funguje jen přes HTTPS a s povolením)')),
        { timeout: 10000 },
      )
    })
  }

  _buildGliderSelect() {
    const sel = $('glider-sel')
    sel.addEventListener('change', () => this.o.onGlider(sel.value))
  }

  _refreshGliders() {
    const sel = $('glider-sel')
    sel.replaceChildren()
    const group = label => { const g = document.createElement('optgroup'); g.label = label; sel.appendChild(g); return g }
    const plain = group('Větroně'), motor = group('S motorem')
    for (const g of Object.values(AIRCRAFT)) {
      const o = document.createElement('option')
      const open = gliderUnlocked(g.id)
      o.value = g.id
      o.disabled = !open
      o.textContent = open ? `✈ ${g.name} — ${g.note}` : `🔒 ${g.name} (${GLIDER_UNLOCK[g.id].hint})`
      ;(g.engine ? motor : plain).appendChild(o)
    }
    sel.value = selectedGlider()
  }

  _buildTaskCards() {
    for (const card of document.querySelectorAll('.task-card')) {
      const type = card.dataset.task
      const t = this.tasks[type]
      // denní úkol je dnes nad jinou mapou → karta tam přepne
      if (type === 'daily' && !t && this.o.dailyRegion) {
        card.querySelector('small').textContent = `dnes: ${this.o.dailyRegion.name.split(' · ')[0]} →`
        card.addEventListener('click', () => this.o.onDailyElsewhere())
        continue
      }
      card.classList.toggle('hidden', !t)
      if (!t) continue
      card.querySelector('small').textContent =
        `${t.gates.length} ${t.gates.length < 5 ? 'brány' : 'bran'} · ${(t.lengthM / 1000).toFixed(0)} km`
      card.addEventListener('click', () => { this.setTask(type); this.o.onTask(type) })
    }
  }

  /** Zvýraznit vybranou trať a ukázat k ní nejlepší piloty. */
  setTask(type) {
    this.taskType = type
    for (const card of document.querySelectorAll('.task-card')) {
      card.classList.toggle('sel', card.dataset.task === type)
    }
    this._renderTop3()
    this.refreshBoard(type)
  }

  /** Vše, co se v menu mění hraním: rekordy na kartách, série, odznaky, kluzáky. */
  refreshMenu() {
    for (const card of document.querySelectorAll('.task-card')) {
      const type = card.dataset.task
      const t = this.tasks[type]
      if (!t) continue
      const best = getBest(bestKey(t.key))
      let txt = best ? `rekord ${formatTime(best.ms)}` : ''
      if (type === 'daily') {
        const n = streakNow(this.today)
        txt = (dailyDoneToday(this.today) && best ? `✔ ${formatTime(best.ms)}` : 'dnes ještě ne') +
          (n ? ` · 🔥 ${n}` : '')
      }
      card.querySelector('.tc-best').textContent = txt
    }
    const n = Object.keys(profile().badges).length
    const streak = streakNow(this.today)
    $('pilot-line').textContent = `🎖 ${rankName()} · ${n}/${BADGES.length} odznaků` +
      (streak ? ` · 🔥 série ${streak} ${streak === 1 ? 'den' : (streak < 5 ? 'dny' : 'dní')}` : '')
    this._refreshGliders()
    this.setTask(this.taskType)
  }

  setChallenge(text) {
    const box = $('challenge-box')
    box.textContent = text || ''
    box.classList.toggle('hidden', !text)
  }

  showPilot() {
    const p = profile()
    $('pilot-rank').textContent = `${rankName()} · letů ${p.flights}${p.motor ? ` + ${p.motor} s motorem` : ''} · dokončených tratí ${p.finishes}` +
      (p.freeBest ? ` · body za odvahu ${p.freeBest}` : '')
    const list = $('badge-list')
    list.replaceChildren()
    for (const b of BADGES) {
      const row = document.createElement('div')
      row.className = 'badge' + (p.badges[b.id] ? ' have' : '')
      const ic = document.createElement('span'); ic.className = 'ic'; ic.textContent = p.badges[b.id] ? b.icon : '🔒'
      const nm = document.createElement('b'); nm.textContent = b.name
      const ds = document.createElement('small'); ds.textContent = b.desc
      row.append(ic, nm, ds)
      list.appendChild(row)
    }
    $('pilot-gliders').textContent = 'Kluzáky: ' + Object.values(GLIDERS)
      .map(g => `${gliderUnlocked(g.id) ? '✈' : '🔒'} ${g.name}${gliderUnlocked(g.id) ? '' : ' (' + GLIDER_UNLOCK[g.id].hint + ')'}`)
      .join(' · ')
    $('pilot-overlay').classList.remove('hidden')
  }

  // ── žebříčky ───────────────────────────────────────────────────────
  async refreshBoard(type = this.taskType) {
    const t = this.tasks[type]
    if (!t || !t.boardKey) { this._renderTop3(); return }
    try {
      this.boards[t.boardKey] = await fetchBoard(t.boardKey)
    } catch {
      this.boards[t.boardKey] = null
    }
    this._renderTop3()
    if (!this.boardOverlay.classList.contains('hidden')) this._renderBoard()
    this._renderWinBoard()
  }

  _muted(text) {
    const el = document.createElement('div')
    el.className = 'muted'
    el.textContent = text
    return el
  }

  _row(prefix, e) {
    const row = document.createElement('div')
    row.className = 'row'
    const m = document.createElement('span'); m.textContent = prefix
    const n = document.createElement('span'); n.className = 'name'; n.textContent = e.name
    const t = document.createElement('span'); t.className = 'time'; t.textContent = formatTime(e.ms)
    row.append(m, n, t)
    return row
  }

  _renderTop3() {
    const box = $('start-top3')
    box.replaceChildren()
    const t = this.tasks[this.taskType]
    if (!t) return
    if (!t.boardKey) return
    const b = this.boards[t.boardKey]
    if (b === null) { box.appendChild(this._muted('Žebříček není dostupný')); return }
    if (!b) return
    // král obce = nejlepší sprint všech dob nad ní
    if (this.region.place && b.ath && t.type === 'sprint') {
      box.appendChild(this._muted(`👑 Král obce ${this.region.place.name}: ${b.ath.name} · ${formatTime(b.ath.ms)}`))
    }
    const src = b.cols[0].list.length ? b.cols[0] : b.cols[1]
    if (!src.list.length) {
      box.appendChild(this._muted(this.region.place && t.type === 'sprint'
        ? `Obec ${this.region.place.name} ještě nemá krále — zaleť Sprint a buď jím`
        : `${t.label}: zatím žádný výsledek — buď první`))
      return
    }
    const medals = ['🥇', '🥈', '🥉']
    box.appendChild(this._muted(`${t.label} · ${src.title.toLowerCase()}:`))
    src.list.slice(0, 3).forEach((e, i) => box.appendChild(this._row(medals[i], e)))
  }

  _renderWinBoard() {
    const wb = $('win-board')
    wb.replaceChildren()
    const t = this.lastTask
    const b = t && t.boardKey && this.boards[t.boardKey]
    if (!b || !b.cols[0].list.length) return
    const medals = ['🥇', '🥈', '🥉']
    wb.appendChild(this._muted(`${t.label} · ${b.cols[0].title.toLowerCase()}:`))
    b.cols[0].list.forEach((e, i) => wb.appendChild(this._row(medals[i] || `${i + 1}.`, e)))
  }

  _fillList(ol, entries) {
    ol.replaceChildren()
    if (!entries || !entries.length) {
      const li = document.createElement('li')
      li.className = 'empty'
      li.textContent = 'Zatím žádný let'
      ol.appendChild(li)
      return
    }
    for (const e of entries) {
      const li = document.createElement('li')
      const n = document.createElement('span'); n.className = 'name'; n.textContent = e.name
      const t = document.createElement('span'); t.className = 'time'; t.textContent = formatTime(e.ms)
      li.append(n, t)
      ol.appendChild(li)
    }
  }

  _renderBoard() {
    const tabs = $('board-tabs')
    tabs.replaceChildren()
    for (const type of TASK_ORDER) {
      const t = this.tasks[type]
      if (!t || !t.boardKey) continue
      const b = document.createElement('button')
      b.textContent = t.label
      b.classList.toggle('sel', type === this.boardType)
      b.addEventListener('click', () => { this.boardType = type; this._renderBoard(); this.refreshBoard(type) })
      tabs.appendChild(b)
    }
    const ob = document.createElement('button')
    ob.textContent = '🏘 Obce'
    ob.classList.toggle('sel', this.boardType === 'obce')
    ob.addEventListener('click', () => { this.boardType = 'obce'; this._renderBoard(); this._loadObce() })
    tabs.appendChild(ob)
    const obce = this.boardType === 'obce'
    $('board-obce').style.display = obce ? '' : 'none'
    for (const el of document.querySelectorAll('#board-overlay .board-cols:not(#board-obce)')) el.style.display = obce ? 'none' : ''
    if (obce) {
      $('board-task').textContent = 'Nad kterou obcí se nalétalo nejvíc — a kdo je jejím králem (nejlepší Sprint)'
      $('board-ath').textContent = ''
      const ol = $('board-obce-list')
      ol.replaceChildren()
      const list = this.obce
      if (!list || !list.length) {
        const li = document.createElement('li'); li.className = 'empty'
        li.textContent = list ? 'Zatím žádná obec — zaleť nad tou svou a pozvi sousedy' : 'Načítám…'
        ol.appendChild(li)
      } else {
        for (const o of list) {
          const li = document.createElement('li')
          const n = document.createElement('span'); n.className = 'name'; n.style.maxWidth = '260px'
          n.textContent = o.name + (o.king ? ` · 👑 ${o.king.name} ${formatTime(o.king.ms)}` : '')
          const t2 = document.createElement('span'); t2.className = 'time'; t2.textContent = `${o.flights}×`
          li.append(n, t2)
          ol.appendChild(li)
        }
      }
      return
    }
    const t = this.tasks[this.boardType]
    const b = t && t.boardKey && this.boards[t.boardKey]
    $('board-task').textContent = t ? `${this.region.name} · ${t.label}` : ''
    for (const i of [0, 1]) {
      $(`board-t${i}`).textContent = b ? b.cols[i].title : ''
      this._fillList($(`board-l${i}`), b ? b.cols[i].list : [])
    }
    $('board-ath').textContent = b && b.ath
      ? `👑 Rekord: ${b.ath.name} · ${formatTime(b.ath.ms)} (${b.ath.date})` : ''
  }

  async _loadObce() {
    try { this.obce = (await fetchObce()).obce } catch { this.obce = [] }
    if (this.boardType === 'obce' && !this.boardOverlay.classList.contains('hidden')) this._renderBoard()
  }

  showBoard() {
    this.boardType = this.tasks[this.taskType] ? this.taskType : 'race'
    this.boardOverlay.classList.remove('hidden')
    this._renderBoard()
    this.refreshBoard(this.boardType)
  }

  /** Minimapa: letecký snímek, nebo podklad z heightmapy (hypsometrie+stín); trať, hráč. */
  buildMinimap(terrain, gates) {
    const W = 240
    const H = Math.round(W * terrain.sizeZ / terrain.sizeX)
    this.mmW = W; this.mmH = H
    this.mmTerrain = terrain
    this.mmGates = gates
    const base = document.createElement('canvas')
    base.width = W; base.height = H
    const ctx = base.getContext('2d')
    if (terrain.ortho) {
      ctx.drawImage(terrain.ortho, 0, 0, W, H)
    } else {
      const img = ctx.createImageData(W, H)
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const wx = x / (W - 1) * terrain.sizeX
          const wz = y / (H - 1) * terrain.sizeZ
          const h = terrain.heightAt(wx, wz)
          const hr = terrain.heightAt(Math.min(terrain.sizeX, wx + 120), wz)
          const shade = Math.max(0.6, Math.min(1.25, 1 - (hr - h) / 260))
          let r, g, b
          if (h > 2800) { r = 244; g = 247; b = 250 }
          else if (h > 2100) { r = 150; g = 142; b = 132 }
          else if (h > 1500) { r = 118; g = 148; b = 98 }
          else { r = 96; g = 138; b = 82 }
          const i = (y * W + x) * 4
          img.data[i] = r * shade; img.data[i + 1] = g * shade; img.data[i + 2] = b * shade
          img.data[i + 3] = 255
        }
      }
      ctx.putImageData(img, 0, 0)
    }
    this.mmBase = base
    const cv = $('minimap')
    cv.width = W; cv.height = H
    this.mmCtx = cv.getContext('2d')

    $('map-btn').addEventListener('click', () => this.toggleMinimap())
    addEventListener('wf-map', () => this.toggleMinimap())
    addEventListener('keydown', e => {
      if (e.code === 'Tab') { e.preventDefault(); this.toggleMinimap() }
    })
  }

  toggleMinimap() {
    this.mmOn = !this.mmOn
    $('minimap').style.display = this.mmOn ? 'block' : 'none'
  }

  /** @param ghost {x,z} | null — poloha ducha (modrý bod) */
  updateMinimap(pos, heading, currentGate, showGates = true, ghost = null) {
    if (!this.mmOn || !this.mmCtx) return
    const c = this.mmCtx, W = this.mmW, H = this.mmH, t = this.mmTerrain
    c.drawImage(this.mmBase, 0, 0)
    const px = x => x / t.sizeX * W
    const pz = z => z / t.sizeZ * H
    if (showGates) {
      // trať
      c.strokeStyle = 'rgba(255,255,255,0.55)'
      c.lineWidth = 1.5
      c.beginPath()
      this.mmGates.list.forEach((g, i) => i ? c.lineTo(px(g.x), pz(g.z)) : c.moveTo(px(g.x), pz(g.z)))
      c.stroke()
      this.mmGates.list.forEach((g, i) => {
        c.fillStyle = g.done ? 'rgba(55,214,122,0.65)' : (i === currentGate ? '#37d67a' : 'rgba(255,255,255,0.85)')
        c.beginPath()
        c.arc(px(g.x), pz(g.z), i === currentGate ? 5 : 3.4, 0, Math.PI * 2)
        c.fill()
      })
    }
    if (ghost) {
      c.fillStyle = '#7cc4ff'
      c.beginPath()
      c.arc(px(ghost.x), pz(ghost.z), 3.2, 0, Math.PI * 2)
      c.fill()
    }
    // hráč: trojúhelníček po směru letu
    const x = px(pos.x), y = pz(pos.z)
    c.save()
    c.translate(x, y)
    c.rotate(heading)
    c.fillStyle = '#ffd23f'
    c.beginPath()
    c.moveTo(0, -7); c.lineTo(4.5, 5); c.lineTo(-4.5, 5); c.closePath()
    c.fill()
    c.restore()
  }

  /** @param secToImpact 0 = čisto, jinak sekundy do nárazu podle dráhy letu */
  setTerrainWarn(secToImpact) {
    const el = $('terrain-warn')
    el.classList.toggle('show', secToImpact > 0)
    if (secToImpact > 0) {
      el.textContent = secToImpact < 4 ? '⛰ TERÉN — VYBER TO!' : '⛰ terén v dráze letu'
      el.classList.toggle('urgent', secToImpact < 4)
    }
  }

  showPause(info) {
    this._settingsMode = false
    $('pause-title').textContent = '⏸ Pauza'
    $('pause-info').textContent = info || 'Čas letu stojí'
    $('pause-resume-btn').innerHTML = '▶&nbsp; Pokračovat'
    $('pause-restart-btn').style.display = ''
    $('pause-menu-btn').style.display = ''
    this.pauseOverlay.classList.remove('hidden')
    this.setCountdown(0)
  }

  openSettings() {
    this._settingsMode = true
    $('pause-title').textContent = '⚙ Nastavení'
    $('pause-info').textContent = 'Platí hned a pamatuje se'
    $('pause-resume-btn').textContent = 'Zavřít'
    $('pause-restart-btn').style.display = 'none'
    $('pause-menu-btn').style.display = 'none'
    this.pauseOverlay.classList.remove('hidden')
  }

  /** Naplnit ovládací prvky nastavení podle skutečného stavu. */
  syncSettings({ sens, invertY, isTouch, quality }) {
    $('tilt-sens').value = sens
    $('tilt-sens-val').textContent = Math.round(sens * 100) + ' %'
    $('invert-chk').checked = !!invertY
    $('quality-sel').value = quality || 'auto'
    // citlivost náklonu nemá na desktopu co ovlivnit
    $('row-sens').classList.toggle('hidden', !isTouch)
    // směr výšky ale ANO — platí i pro šipky a myš, a tlačítko ⇅ je jen
    // na mobilu, takže na desktopu je tenhle řádek jediná cesta k přepnutí
  }

  hidePause() { this.pauseOverlay.classList.add('hidden') }

  /** n>0 = zobraz číslo odpočtu, 0 = schovej. */
  setCountdown(n) {
    const el = $('countdown')
    el.classList.toggle('show', n > 0)
    if (n > 0) el.textContent = String(n)
  }

  /** Krátká zpráva uprostřed nahoře (přepnutí režimu, kamera, pauza…). */
  toast(text, ms = 1900) {
    const el = $('toast')
    el.textContent = text
    el.classList.add('show')
    clearTimeout(this._toastT)
    this._toastT = setTimeout(() => el.classList.remove('show'), ms)
  }

  /** Vybrané roční období: v menu, v pauze i na tlačítku za letu. */
  setSeason(v) {
    for (const b of document.querySelectorAll('[data-season]')) b.classList.toggle('sel', b.dataset.season === v)
    $('season-btn').textContent = { leto: '☀️', zima: '❄️' }[v] || '🌤'
  }

  setViewUi(camMode) {
    $('view-btn').textContent = camMode === 'cockpit' ? '👁 Kokpit' : '🎥 Zvenku'
  }

  /** Stav přepínačů ovládání podle FlightControls. */
  setControlUi({ mode, invertY, tiltAvailable }) {
    const mb = $('mode-btn')
    mb.textContent = mode === 'tilt' ? '📱 Náklon' : '✋ Dotyk'
    // bez povoleného senzoru není mezi čím přepínat
    mb.style.display = tiltAvailable ? 'block' : 'none'
    $('invert-btn').textContent = invertY ? '⇅ Obráceně' : '⇅ Klasicky'
    $('tilt-hint').textContent = mode === 'tilt'
      ? 'Náklon telefonu · dvojklep = rekalibrace držení'
      : (tiltAvailable
        ? 'Táhni prstem po obrazovce = knipl'
        : 'Táhni prstem = knipl (náklon jde jen přes HTTPS)')
  }

  async beginRun() {
    this.runToken = null
    try { this.runToken = await requestSession() } catch { /* offline */ }
  }

  // ── obrazovky ──
  showMenu() {
    for (const el of [this.winOverlay, this.crashOverlay, this.boardOverlay, this.pauseOverlay]) {
      el.classList.add('hidden')
    }
    this._hideFlightHud()
    this.refreshMenu()
    this.startScreen.classList.remove('hidden')
  }

  showFlying(isTouch, runMode = 'race') {
    this.startScreen.classList.add('hidden')
    this.winOverlay.classList.add('hidden')
    this.crashOverlay.classList.add('hidden')
    this.boardOverlay.classList.add('hidden')
    this.pauseOverlay.classList.add('hidden')
    this.setCountdown(0)
    this.hud.classList.add('visible')
    const free = runMode === 'free'
    $('gate-info').style.display = free ? 'none' : 'block'
    $('free-badge').style.display = free ? 'block' : 'none'
    $('vario-gauge').classList.add('visible')
    $('tilt-hint').style.display = isTouch ? 'block' : 'none'
    $('ctrl-btns').classList.toggle('visible', !!isTouch)
  }

  _hideFlightHud() {
    this.hud.classList.remove('visible')
    $('gate-info').style.display = 'none'
    $('free-badge').style.display = 'none'
    $('vario-gauge').classList.remove('visible')
    $('tilt-hint').style.display = 'none'
    $('ctrl-btns').classList.remove('visible')
    $('stall-warn').classList.remove('show')
    this.setTerrainWarn(0)
    this.pauseOverlay.classList.add('hidden')
    this.setCountdown(0)
    place(this.gateMarker, null)
    place(this.thermalMarker, null)
  }

  /** Statistika letu na výsledkovce — z čeho se dá poučit i chlubit. */
  _renderStats(stats) {
    const box = $('win-stats')
    box.replaceChildren()
    if (!stats) return
    const items = [
      ['Nejvyšší bod', `${Math.round(stats.maxAlt)} m`],
      ['Převýšení', `${Math.round(stats.gain)} m`],
      stats.motor ? ['Nejvyšší přetížení', `${stats.maxG.toFixed(1)} g`] : ['Nejlepší stoupák', `${stats.maxClimb > 0 ? '+' : ''}${stats.maxClimb.toFixed(1)} m/s`],
      ['Nejvyšší rychlost', `${Math.round(stats.maxSpeed)} km/h`],
      ['Uletěno', `${(stats.distM / 1000).toFixed(1)} km`],
      stats.motor ? ['Nejvyšší Mach', stats.maxMach.toFixed(2)] : ['Vykroužených stoupáků', String(stats.thermals)],
    ]
    for (const [label, value] of items) {
      const cell = document.createElement('div')
      cell.className = 'stat'
      const l = document.createElement('small'); l.textContent = label
      const v = document.createElement('b'); v.textContent = value
      cell.append(l, v)
      box.appendChild(cell)
    }
  }

  _badgeText(list) {
    return (list || []).map(b => `${b.icon} Nový odznak: ${b.name}`).join(' · ')
  }

  /**
   * @param r { ms, task, stats, isRecord, rivalText, newBadges,
   *            boardNote } — boardNote = proč let nejde do žebříčku (jinak null)
   */
  showWin(r) {
    this._renderStats(r.stats)
    this.lastTask = r.task
    this.lastMs = r.boardNote ? null : r.ms
    $('final-time').textContent = formatTime(r.ms)
    $('win-sub').textContent = `${r.task.label} · ${this.region.name} · ${r.task.gates.length} ` +
      `${r.task.gates.length < 5 ? 'brány' : 'bran'}`
    $('win-cond').textContent = this.weatherLabel
    $('record-badge').classList.toggle('show', !!r.isRecord)
    $('rival-line').textContent = r.rivalText || ''
    $('new-badges').textContent = this._badgeText(r.newBadges)
    this.saveScoreBox.classList.toggle('done', !!r.boardNote)
    this.saveStatus.textContent = r.boardNote || ''
    this.saveStatus.className = r.boardNote ? 'muted' : ''
    const btn = $('save-score-btn')
    btn.disabled = false
    btn.textContent = 'Uložit výsledek'
    this.nameInput.value = getSavedName()
    // sdílet jde jen celý let od startu (má ducha i platný čas)
    $('share-btn').style.display = r.canShare ? '' : 'none'
    $('share-btn').disabled = false
    $('share-url').classList.add('hidden')
    $('card-link').classList.add('hidden')
    this.winOverlay.classList.remove('hidden')
    this._hideFlightHud()
    this._renderWinBoard()
    this.refreshBoard(r.task.type)
  }

  /** Výsledková karta ke stažení (odkaz pod tlačítky). */
  setCard(canvas) {
    const a = $('card-link')
    try {
      a.href = canvas.toDataURL('image/jpeg', 0.86)
      a.classList.remove('hidden')
    } catch { /* plátno nejde přečíst — karta prostě nebude */ }
  }

  showShareUrl(url) {
    const inp = $('share-url')
    inp.value = url
    inp.classList.remove('hidden')
    inp.select()
  }

  /** @param title nadpis — náraz, nebo „Přistání do pole“ */
  showCrash({ title, gatesDone, gateTotal, tip, canContinue, proxText, newBadges }) {
    $('crash-title').textContent = title || '💥 Tvrdé přistání'
    $('crash-info').textContent = gateTotal
      ? `Proletěno bran: ${gatesDone} z ${gateTotal}`
      : 'Konec volného letu'
    $('crash-tip').textContent = tip || ''
    $('crash-prox').textContent = proxText || ''
    $('crash-badges').textContent = this._badgeText(newBadges)
    $('crash-continue-btn').style.display = canContinue ? '' : 'none'
    this.crashOverlay.classList.remove('hidden')
    this._hideFlightHud()
  }

  // ── HUD ──
  /** @param deltaMs rozdíl proti duchovi na téhle bráně (null = není s kým měřit) */
  gatePassed(done, total, deltaMs = null) {
    const el = $('gate-flash')
    const base = done >= total ? '🏁 CÍL!' : `✔ Brána ${done}/${total}`
    el.textContent = deltaMs == null ? base : `${base} · ${formatDelta(deltaMs)}`
    el.className = deltaMs == null ? '' : (deltaMs <= 0 ? 'ahead' : 'behind')
    void el.offsetWidth
    el.classList.add('show')
  }

  setFree(text) { put($('free-badge'), text) }

  /** „Letíš nad: Louny“ — jméno obce pod křídlem (prázdné = nic). */
  setOver(name) { put($('over-place'), name ? `📍 ${name}` : '') }

  setWeather(text) {
    $('weather-line').textContent = this.weatherLabel = text
  }

  setEvent(text) {
    const box = $('event-box')
    box.textContent = text || ''
    box.classList.toggle('hidden', !text)
  }

  /**
   * Popisky zajímavých míst v krajině (hrad, rozhledna, vrchol).
   * @param list [{ id, type, name, ele, sx, sy }] — už promítnuté na obrazovku
   */
  setMarkLabels(list) {
    const box = $('marks')
    while (box.children.length < list.length) {
      const el = document.createElement('div')
      el.className = 'mark-label'
      box.appendChild(el)
    }
    for (let i = 0; i < box.children.length; i++) {
      const el = box.children[i], m = list[i]
      if (!m) { place(el, null); continue }
      place(el, m.sx, m.sy, 'block')
      const got = hasStamp(m.id), part = stampPart(m.id)
      put(el, `${got ? '✓' : part ? '1/' + part : MARK_ICON[m.type]} ${m.name}${m.type === 'V' && m.ele ? ' ' + m.ele + ' m' : ''}`)
      el.classList.toggle('got', got)
    }
  }

  // ── Letecký deník ──
  async showDiary() {
    $('diary-overlay').classList.remove('hidden')
    $('diary-total').textContent = 'Načítám…'
    let d
    try { d = await loadPlaces() } catch { $('diary-total').textContent = 'Deník se nepodařilo načíst'; return }
    const st = profile().stamps
    const byKind = {}
    for (const m of d.marks) {
      const k = byKind[m.type] || (byKind[m.type] = [0, 0])
      k[1]++
      if (st[m.id]) k[0]++
    }
    $('diary-total').textContent = `${stampCount().toLocaleString('cs')} z ${d.marks.length} razítek · ` +
      Object.entries(byKind).map(([k, [a, b]]) => `${MARK_ICON[k]} ${a}/${b}`).join(' · ')

    // mapa Česka: všechna místa slabě, nasbíraná svítí
    const cv = $('diary-map'), c = cv.getContext('2d')
    c.clearRect(0, 0, cv.width, cv.height)
    const X = lon => (lon - CZ_BOX.lon0) / (CZ_BOX.lon1 - CZ_BOX.lon0) * cv.width
    const Y = lat => (CZ_BOX.lat1 - lat) / (CZ_BOX.lat1 - CZ_BOX.lat0) * cv.height
    c.fillStyle = 'rgba(159, 208, 245, 0.22)'
    for (const m of d.marks) if (!st[m.id]) c.fillRect(X(m.lon) - 1, Y(m.lat) - 1, 2, 2)
    for (const m of d.marks) {
      if (!st[m.id] && !stampPart(m.id)) continue
      c.fillStyle = st[m.id] ? '#7dffb0' : '#ffb84d' // oranžově jen díl z motorového letadla
      c.beginPath(); c.arc(X(m.lon), Y(m.lat), 3.5, 0, Math.PI * 2); c.fill()
    }
    // kde právě létám
    const ctr = this.region.center
    if (this.region.source === 'online') {
      c.strokeStyle = '#ffd23f'; c.lineWidth = 2
      c.strokeRect(X(ctr.lon) - 16, Y(ctr.lat) - 11, 32, 22)
    }

    // co se dá sebrat na téhle mapě
    const near = $('diary-near')
    if (this.region.source === 'online') {
      const here = d.marks.filter(m => distKm(ctr.lat, ctr.lon, m.lat, m.lon) < 15)
      const todo = here.filter(m => !st[m.id]).sort((a, b) =>
        distKm(ctr.lat, ctr.lon, a.lat, a.lon) - distKm(ctr.lat, ctr.lon, b.lat, b.lon))
      near.textContent = here.length
        ? `Na téhle mapě: ${here.length - todo.length} z ${here.length}.` +
          (todo.length ? ' Ještě chybí: ' + todo.slice(0, 10).map(m => `${MARK_ICON[m.type]} ${m.name}`).join(', ') +
            (todo.length > 10 ? ` a ${todo.length - 10} dalších` : '') : ' Všechno sebráno! 🎉')
        : 'Na téhle mapě žádné místo z deníku není.'
    } else near.textContent = 'Razítka se sbírají nad Českem — vyber si v menu obec nebo českou mapu.'

    const sets = $('diary-sets')
    sets.replaceChildren()
    for (const s2 of Object.values(d.sets)) {
      const have = s2.ids.filter(i => st[i]).length
      const row = document.createElement('div')
      row.className = 'set' + (have === s2.ids.length ? ' done' : '')
      const b = document.createElement('b'); b.textContent = `${s2.title} — ${have}/${s2.ids.length}`
      const sm = document.createElement('small')
      sm.textContent = s2.ids.map(i => `${st[i] ? '✓' : '·'} ${d.byId.get(i).name}`).join('  ')
      row.append(b, sm)
      sets.appendChild(row)
    }
  }

  /** Desetkrát za vteřinu stačí: čísla měněná každý snímek nejdou přečíst a stojí nové rozvržení stránky. */
  _hudDue(ms) {
    if (Math.abs(ms - (this._hudMs ?? -1e9)) < 95) return false
    this._hudMs = ms; return true
  }

  setGateInfo(num, total, name, distM, glide) {
    put($('gate-text'),
      `⭘ ${num}/${total} ${name} · ${distM > 1500 ? (distM / 1000).toFixed(1) + ' km' : Math.round(distM) + ' m'}`)
    const el = $('gate-glide')
    if (!glide) { put(el, ''); return }
    const m = Math.round(glide.margin)
    // ▲ = tolik metrů přiletím nad bránu, ▼ = tolik mi chybí
    put(el, `${glide.ridge ? '⛰' : ''}${m >= 0 ? '▲ +' : '▼ '}${m} m`)
    el.className = m > 150 ? 'ok' : (m >= 0 ? 'tight' : 'short')
  }

  setVarioAvg(v) {
    put($('hud-vario-avg'), (v > 0 ? '+' : '') + v.toFixed(1))
  }

  /** @returns true, když se tentokrát přepsala i čísla (viz _hudDue) */
  updateHud({ ms, speedKmh, altM, aglM, vario, stalled, slow, headingDeg, windDirDeg, stfKmh, climbKmh, vMaxKmh, motor }) {
    if (motor) $('thr-fill').style.transform = `scaleY(${motor.thr.toFixed(3)})`
    const needle = $('vario-needle')
    needle.style.transform = `translateY(${-Math.max(-5, Math.min(5, vario)) * 9}px)`
    $('stall-warn').classList.toggle('show', stalled || slow)
    put($('stall-warn'), motor ? '⚠ MALÁ RYCHLOST — nos dolů a plyn!' : '⚠ MALÁ RYCHLOST — potlač!')
    if (!this._hudDue(ms)) return false
    put($('hud-time'), formatTime(ms))
    put($('hud-speed'), String(Math.round(speedKmh)))
    put($('hud-alt'), String(Math.round(altM)))
    put($('hud-agl'), String(Math.round(aglM)))
    const v = $('hud-vario')
    put(v, (vario > 0 ? '+' : '') + vario.toFixed(1))
    v.className = vario > 0.2 ? 'up' : vario < -2 ? 'down' : ''
    needle.style.background = vario > 0.2 ? '#7dffb0' : (vario < -2 ? '#ff9c8f' : '#dfe9f2')
    $('hud-agl').classList.toggle('low', aglM < 150)
    // šipka: KAM vítr fouká, v souřadnicích obrazovky (nahoře = můj kurz)
    const rel = (windDirDeg + 180) - headingDeg
    $('wind-arrow').style.transform = `rotate(${rel.toFixed(1)}deg)`
    if (motor) { // místo doporučené rychlosti Mach (stíhačka), nebo přetížení (závoďák)
      put($('hud-stf-l'), motor.jet ? 'MACH' : 'G'); put($('hud-stf'), motor.jet ? motor.mach.toFixed(2) : motor.load.toFixed(1))
      put($('thr-val'), String(Math.round(motor.thr * 100))); put($('thr-l'), motor.burner > 0 ? 'FORSÁŽ' : 'PLYN'); $('throttle').classList.toggle('ab', motor.burner > 0)
      return true
    }
    put($('hud-stf-l'), 'LEŤ')
    // speed-to-fly: ve stoupání zpomal k minimálnímu opadání, v klesáku utíkej
    const stf = vario > 0.4 ? Math.round(climbKmh / 5) * 5 : Math.round(Math.min(vMaxKmh - 30, stfKmh) / 5) * 5
    put($('hud-stf'), String(stf))
    return true
  }

  async _submit() {
    if (this.lastMs == null || !this.lastTask || !this.lastTask.boardKey) return
    const name = this.nameInput.value.trim()
    if (!name) { this.nameInput.focus(); return }
    saveName(name)
    const key = this.lastTask.boardKey
    const btn = $('save-score-btn')
    btn.disabled = true
    btn.textContent = 'Ukládám…'
    try {
      if (!this.runToken) this.runToken = await requestSession()
      const resp = await submitScore(name, this.lastMs, this.runToken, key, this.region.place && this.region.place.name)
      this.boards[key] = resp.board || resp
      this._renderWinBoard()
      this._renderTop3()
      this.saveScoreBox.classList.add('done')
      this.saveStatus.textContent = '✅ Uloženo do žebříčku.'
      this.saveStatus.className = 'ok'
    } catch (e) {
      btn.textContent = 'Zkusit znovu'
      this.saveStatus.textContent = `Uložení selhalo: ${e.message}`
      this.saveStatus.className = 'err'
    } finally {
      btn.disabled = false
      if (this.saveScoreBox.classList.contains('done')) btn.textContent = 'Uložit výsledek'
    }
  }
}
