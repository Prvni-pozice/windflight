// glider.js — fyzika a model větroně.
// Zjednodušená, ale poctivá plachtařská fyzika:
//  - rychlostní polára: opadání roste kvadraticky od rychlosti minimálního opadání
//  - pitch input řídí CÍLOVOU rychlost; změna rychlosti si bere/dává výšku (výměna energie)
//  - zatáčení náklonem: dψ/dt = g·tan(φ)/v, v náklonu roste opadání (1/cos φ)^1.5
//  - přetažení pod ~60 km/h: čumák padá, chvilkově nejde řídit
//  - vítr snáší kluzák (poloha = vzduchová rychlost + vítr)
import * as THREE from 'three'

const G = 9.81
export const V_MIN_SINK = 23   // m/s (~83 km/h) rychlost minimálního opadání
export const V_STALL = 16.5    // m/s (~59 km/h)
export const V_MAX = 58        // m/s (~209 km/h)
const SINK_MIN = 0.58          // m/s opadání při V_MIN_SINK (výkonný větroň, L/D ~42)

/**
 * Kluzáky. Každý je kompromis, ne jen „lepší“: Blaník krouží pomalu a těsně
 * (v termice ho nic nepředčí), ale při přeskoku padá; závodní speciál letí
 * rychle a daleko, jenže se s ním hůř točí a dřív se přetáhne.
 *   vMinSink/sinkMin — vrchol poláry, kFast/kSlow — jak rychle se od něj horší
 *   vTrim/vSpan — rychlost s kniplem v klidu a rozsah, který knipl ovládá
 */
export const GLIDERS = {
  standard: {
    id: 'standard', name: 'Standard 15 m', note: 'vyvážený — klouzavost 42',
    vMinSink: V_MIN_SINK, vStall: V_STALL, vMax: V_MAX, sinkMin: SINK_MIN,
    kFast: 0.0042, kSlow: 0.010, vTrim: 27, vSpan: 17,
    look: { body: 0xf2f4f6, accent: 0xd03a2c, span: 1 },
  },
  blanik: {
    id: 'blanik', name: 'L-13 Blaník', note: 'pomalý a hodný — král termiky, přeskoky bolí',
    vMinSink: 19, vStall: 14, vMax: 50, sinkMin: 0.74,
    kFast: 0.0075, kSlow: 0.012, vTrim: 23, vSpan: 15,
    look: { body: 0xc9ced3, accent: 0x2a5fa8, span: 1.06 },
  },
  orlik: {
    id: 'orlik', name: 'VT-116 Orlík', note: 'dřevěná klasika — lehký, obratný, klouzavost 32',
    vMinSink: 20, vStall: 14.5, vMax: 52, sinkMin: 0.66,
    kFast: 0.0060, kSlow: 0.011, vTrim: 24, vSpan: 16,
    look: { body: 0xe9e2c8, accent: 0xc2452d, span: 1.04 },
  },
  vso10: {
    id: 'vso10', name: 'VSO-10 Gradient', note: 'klubový závoďák z Orličan — rychlejší přeskoky, klouzavost 36',
    vMinSink: 22, vStall: 16, vMax: 60, sinkMin: 0.64,
    kFast: 0.0046, kSlow: 0.011, vTrim: 27, vSpan: 18,
    look: { body: 0xf3f1ea, accent: 0x1f7a4a, span: 1 },
  },
  racer: {
    id: 'racer', name: 'Závodní 18 m', note: 'rychlý a doletí daleko — hůř krouží, dřív se přetáhne',
    vMinSink: 26, vStall: 19, vMax: 68, sinkMin: 0.52,
    kFast: 0.0030, kSlow: 0.013, vTrim: 31, vSpan: 20,
    look: { body: 0xf6f7f8, accent: 0x1d2b4a, span: 1.2 },
  },
}

export function polarSink(v, spec = GLIDERS.standard) {
  const dv = v - spec.vMinSink
  return spec.sinkMin + (dv > 0 ? spec.kFast : spec.kSlow) * dv * dv
}

/** Model větroně (nos na −z). Sdílí ho hráč i duch (ten průsvitný). */
export function buildGliderModel({ body = 0xf2f4f6, accent = 0xd03a2c, span = 1, ghost = false } = {}) {
  const g = new THREE.Group()
  const extra = ghost ? { transparent: true, opacity: 0.42, depthWrite: false } : {}
  // Kluzák je v chase kameře pořád na očích, tak ať má lesk laminátu.
  const white = new THREE.MeshPhongMaterial({ color: body, shininess: 70, specular: 0x9aa4ad, ...extra })
  const red = new THREE.MeshPhongMaterial({ color: accent, shininess: 60, specular: 0x8a5c56, ...extra })

  // trup: štíhlý, kapkovitý
  const fus = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 6.4, 6, 10), white)
  fus.rotation.x = Math.PI / 2
  g.add(fus)
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.44, 10, 8), red)
  nose.position.z = -3.6
  nose.scale.z = 1.6
  g.add(nose)
  // kabina
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.4, 10, 8),
    new THREE.MeshPhongMaterial({
      color: 0x2b3a4e, shininess: 110, specular: 0xcfe4ff,
      transparent: true, opacity: ghost ? 0.3 : 0.75, depthWrite: !ghost,
    }),
  )
  canopy.position.set(0, 0.32, -2.1)
  canopy.scale.set(0.8, 0.62, 1.7)
  g.add(canopy)
  // křídla: rozpětí 15 m (× span), mírné vzepětí, barevné konce
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(7.4 * span, 0.13, 1.05), white)
    wing.position.set(side * 3.75 * span, 0.18 + 0.12, -1.4)
    wing.rotation.z = side * 0.055
    g.add(wing)
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.8), red)
    tip.position.set(side * 7.35 * span, 0.32, -1.45)
    tip.rotation.z = side * 0.055
    g.add(tip)
  }
  // ocasní T-plochy
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.5, 0.9), white)
  fin.position.set(0, 0.8, 3.2)
  g.add(fin)
  const stab = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.09, 0.7), red)
  stab.position.set(0, 1.5, 3.25)
  g.add(stab)
  return g
}

const _gn = new THREE.Vector3()

export class Glider {
  constructor(scene, spec = GLIDERS.standard) {
    this.spec = spec
    this.pos = new THREE.Vector3()
    this.heading = 0        // rad, 0 = sever (−z), kladně po směru hodin
    this.bank = 0           // rad, kladně doprava
    this.theta = 0          // letová poloha (podélný sklon), + = nos dolů
    this.v = 28             // vzdušná rychlost m/s
    this.vario = 0          // aktuální vertikální rychlost m/s
    this.stalled = 0        // >0 = zbývající čas přetažení
    this.crashed = false
    this.landed = false     // měkké dosednutí na rovinu = přistání do pole, ne náraz

    this._buildModel(scene)
  }

  /** Přesednout do jiného kluzáku (mění poláru i vzhled). */
  setSpec(spec) {
    if (spec === this.spec) return
    this.spec = spec
    const scene = this.model.parent
    scene.remove(this.model)
    this.model = buildGliderModel(spec.look)
    this.model.position.copy(this.pos)
    scene.add(this.model)
  }

  reset(pos, heading) {
    this.pos.copy(pos)
    this.heading = heading
    this.bank = 0
    this.theta = 0
    this.v = this.spec.vTrim + 1
    this.vario = 0
    this.stalled = 0
    this._stallSink = 0
    this.crashed = false
    this.landed = false
    if (this.model) {
      this.model.position.copy(pos)
      this.model.rotation.set(0, 0, 0)
      this.model.rotateY(-heading)
    }
  }

  /** @param input {pitch,roll} -1..1; lift = svislá rychlost vzduchu; wind = vektor větru
   *
   * Podélná dynamika se SETRVAČNOSTÍ:
   *  - stav `theta` (podélný sklon) se k požadavku blíží omezenou úhlovou
   *    rychlostí — letadlo nikdy "necvakne" do nové polohy
   *  - účinnost kormidel roste s dynamickým tlakem (~v²): pod pádovkou jsou
   *    kormidla měkká, kontrola se vrací až s rychlostí
   *  - rychlost se k rovnovážné pro daný sklon blíží pomalu (nabírání trvá)
   *  - přetažení: nos padá SÁM, řízení skoro nefunguje, zotavení = až je
   *    rychlost zpět a odezní (žádné skákání nahoru-dolů jako hračka)
   */
  update(dt, input, lift, wind, terrain) {
    if (this.crashed || this.landed) return

    const sp = this.spec
    // účinnost kormidel podle rychlosti (dynamický tlak)
    const eff = Math.min(1, (this.v / (sp.vTrim - 3)) ** 2)

    // náklon: pomalejší při malé rychlosti, v přetažení skoro neřídí
    const bankTarget = input.roll * 0.96 * (this.stalled > 0 ? 0.25 : 1)
    this.bank += (bankTarget - this.bank) * Math.min(1, dt * (0.7 + 2.6 * eff))

    // požadovaný podélný sklon (+ = nos dolů → rychleji)
    let thetaTarget = input.pitch * 0.40
    if (this.stalled > 0) {
      this.stalled -= dt
      thetaTarget = 0.5 // nos padá sám, dokud se neobnoví proudění
      this.bank += Math.sin(performance.now() * 0.006) * 0.22 * dt // buffet
      if (this.v > sp.vStall + 3 && this.stalled > 0.6) this.stalled = 0.6 // rychlost zpět → dozotavení
    } else if (this.v < sp.vStall) {
      this.stalled = 2.4
    }

    // setrvačnost v klopení: omezená úhlová rychlost, měkká kormidla pomalu
    const maxRate = 0.85 * (0.3 + 0.7 * eff) // rad/s
    let dTh = (thetaTarget - this.theta) * Math.min(1, dt * 2.0)
    dTh = Math.max(-maxRate * dt, Math.min(maxRate * dt, dTh))
    this.theta += dTh

    // rychlost: pomalu k rovnovážné pro daný sklon; podélné zrychlení
    // omezeno na ~1/3 g (větroň není auto — nabírání/vybíjení trvá)
    const vEq = Math.max(9, Math.min(sp.vMax, sp.vTrim + (this.theta / 0.40) * sp.vSpan))
    const accel = Math.max(-3.2, Math.min(3.2, (vEq - this.v) * 0.45))
    const dv = accel * dt
    this.v += dv
    const zoom = -(this.v * dv) / G // dh = −v·dv/g (výměna energie)

    // zatáčka
    if (this.v > 4) this.heading += G * Math.tan(this.bank) / this.v * dt

    // opadání (v náklonu horší) + prostředí; propad z přetažení nabíhá
    // plynule (odtržení proudění není skokové) — žádné cuknutí
    const sink = polarSink(this.v, sp) * Math.pow(1 / Math.max(0.35, Math.cos(this.bank)), 1.5)
    const stallTarget = this.stalled > 0 ? -2.8 : 0
    this._stallSink += (stallTarget - this._stallSink) * Math.min(1, dt * 2.2)
    const wAir = lift - sink + this._stallSink
    this.vario = wAir

    // pohyb: vzdušný vektor + vítr
    const sh = Math.sin(this.heading), ch = Math.cos(this.heading)
    this.pos.x += (sh * this.v + wind.x) * dt
    this.pos.z += (-ch * this.v + wind.z) * dt
    this.pos.y += wAir * dt + zoom

    // Dotyk se zemí. Plachtař, který nedoletí, sedá do pole — to není
    // havárie, to je sport. Za přistání se počítá měkké dosednutí
    // v rozumné rychlosti, s křídly skoro rovně a na rovné ploše.
    const ground = terrain.surfaceAt ? terrain.surfaceAt(this.pos.x, this.pos.z) : terrain.heightAt(this.pos.x, this.pos.z)
    if (this.pos.y < ground + 1.2) {
      this.pos.y = ground + 1.2
      const vz = wAir + zoom / Math.max(dt, 1e-3) // skutečná svislá rychlost (i z potlačení)
      const flat = terrain.normalAt ? terrain.normalAt(this.pos.x, this.pos.z, _gn).y > 0.985 : false
      const forest = terrain.coverAt ? terrain.coverAt(this.pos.x, this.pos.z) === 10 : false
      if (flat && !forest && this.stalled <= 0 && vz > -3.4 && this.v < sp.vStall * 2.4 && Math.abs(this.bank) < 0.3) {
        this.landed = true
        this.touchdown = { vz, v: this.v }
      } else this.crashed = true
    }

    this.syncModel()
  }

  /**
   * Vizuální model = skutečná letová poloha.
   * POZOR na znaménko: nos modelu míří na −z, takže rotateX(+a) ho ZVEDÁ,
   * kdežto theta > 0 znamená nos DOLŮ (a fyzika podle toho zrychluje).
   * Bez té mínusky letadlo kreslilo pravý opak toho, co dělalo — hráč
   * viděl stoupání a přitom zrychloval a padal.
   */
  syncModel() {
    this.model.position.copy(this.pos)
    this.model.rotation.set(0, 0, 0)
    this.model.rotateY(-this.heading)
    this.model.rotateX(-this.theta * 1.15 + (this.stalled > 0 ? 0.08 * Math.sin(performance.now() * 0.008) : 0))
    this.model.rotateZ(-this.bank)
  }

  _buildModel(scene) {
    this.model = buildGliderModel(this.spec.look)
    scene.add(this.model)

    // měkký stín na terénu — zásadní pro odhad výšky nad zemí
    const shadowTex = (() => {
      const c = document.createElement('canvas')
      c.width = c.height = 64
      const ctx = c.getContext('2d')
      const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30)
      grad.addColorStop(0, 'rgba(0,0,0,0.42)')
      grad.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, 64, 64)
      const t = new THREE.CanvasTexture(c)
      return t
    })()
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
    )
    this.shadow.rotation.x = -Math.PI / 2
    scene.add(this.shadow)
  }

  /** Vlečky z konců křídel — viditelné při rychlém letu / utažené zatáčce. */
  initTrails(scene) {
    this.trails = []
    for (const side of [-1, 1]) {
      const N = 50
      const pos = new Float32Array(N * 3)
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      // depthWrite: false — i zcela průhledná vlečka jinak zapisovala hloubku
      // a v ranní mlze po ní zůstávaly tmavé čáry (díry v mlze za kluzákem)
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, depthWrite: false,
      }))
      line.frustumCulled = false
      scene.add(line)
      this.trails.push({ line, pts: [], side, tip: new THREE.Vector3() })
    }
  }

  updateTrails() {
    if (!this.trails) return
    const show = this.v > 36 || Math.abs(this.bank) > 0.72
    for (const tr of this.trails) {
      tr.tip.set(tr.side * 7.35 * this.spec.look.span, 0.3, -1.45)
      this.model.localToWorld(tr.tip)
      tr.pts.push(tr.tip.clone())
      if (tr.pts.length > 50) tr.pts.shift()
      const arr = tr.line.geometry.attributes.position.array
      for (let i = 0; i < 50; i++) {
        const p = tr.pts[Math.min(i, tr.pts.length - 1)] || tr.tip
        arr[i * 3] = p.x; arr[i * 3 + 1] = p.y; arr[i * 3 + 2] = p.z
      }
      tr.line.geometry.attributes.position.needsUpdate = true
      const target = show ? 0.42 : 0
      tr.line.material.opacity += (target - tr.line.material.opacity) * 0.12
    }
  }

  /** Stín: na terén pod kluzákem, slábne a roste s výškou. */
  updateShadow(terrain) {
    const gy = terrain.surfaceAt ? terrain.surfaceAt(this.pos.x, this.pos.z) : terrain.heightAt(this.pos.x, this.pos.z)
    const agl = Math.max(0, this.pos.y - gy)
    this.shadow.position.set(this.pos.x, gy + 1.5, this.pos.z)
    const k = Math.max(0.25, 1 - agl / 900)
    const sc = 1 + agl / 90
    this.shadow.scale.set(sc, sc, 1)
    this.shadow.material.opacity = k
    this.shadow.rotation.z = -this.heading
  }
}
