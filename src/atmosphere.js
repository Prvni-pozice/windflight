// atmosphere.js — nálada dne nad rámec oblohy a mraků (ty jsou v gfx/sky.js):
//  • ranní inverze: hladina a síla moře mlhy v údolích (kreslí ji objemové mraky)
//  • kondenzační pás dopravního letadla v hladině nad tratí
//  • dešťové clony pod tmavými mraky, když v místě opravdu prší, a duha
//  • sněžné vlajky z nejvyšších hřebenů, když nahoře fičí
// Všechno jen vizuální — fyzika letu ani termika se nemění.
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

export class Atmosphere {
  /** @param fogTop hladina ranní mlhy v m n. m. (null = dopočítat z dna mapy) */
  constructor(scene, terrain, weather, cond, sun, sunDir, fogTop = 1400) {
    // bez zadání: mlha jen v nejnižší desetině krajiny (v nížině by jinak
    // jedna hluboká jáma — třeba lom u Mostu — zatopila mlhou celou mapu)
    this.fogTop = fogTop ?? terrain.heightPercentile(0.1) + 45
    this.scene = scene
    this.terrain = terrain
    this.weather = weather
    this.cond = cond
    this.sun = sun
    this.sunDir = sunDir
    this.time = 0
    this.group = new THREE.Group()
    const rng = mulberry32(20260823)
    const strength = this._inversionStrength()
    this.fog = strength < 0.05 ? null : { from: Math.max(0, terrain.meta.hmin - 60), top: this.fogTop + 90 * strength, strength }

    this._buildContrail(rng)
    this._buildRain(rng)
    this._buildSnowBanners(rng)
    this._buildRainbow()
    scene.add(this.group)
  }

  // ── ranní inverze: moře mlhy v údolí ──
  /** Síla 0–1: jen dopoledne, nízké slunce, slabý vítr. `?inverze=0.8` přebije. */
  _inversionStrength() {
    if (typeof location !== 'undefined') {
      const q = new URLSearchParams(location.search).get('inverze')
      if (q != null) return Math.max(0, Math.min(1, parseFloat(q) || 0))
    }
    if (this.sun.azimuthDeg > 195) return 0     // odpoledne je dávno pryč
    if (this.weather.windSpeed > 6.5) return 0  // vítr moře mlhy rozfouká
    return Math.max(0, Math.min(1, (26 - this.sun.elevDeg) / 20))
  }

  // ── kondenzační pás: dopravní letadlo v hladině nad tratí ──
  /**
   * Nad Chamonix je jedna z nejfrekventovanějších leteckých cest v Evropě,
   * takže bílá čára pomalu rostoucí přes celou oblohu je tam skoro pořád.
   * Herně je to měřítko: proti pásu je vidět, jak pomalu se svět hýbe.
   *
   * Stuha se kreslí celá dopředu a odkrývá ji `uProg` — takhle roste jen
   * jedno číslo za snímek a nemusí se přepisovat geometrie. Stáří pruhu
   * (`uProg − t`) mu zároveň řídí šířku (pás se rozplývá) a průhlednost.
   */
  _buildContrail(rng) {
    this.contrail = null
    const ALT = 10600 + rng() * 900
    const t = this.terrain
    // dráha vede přes střed mapy, kolmo si ji hráč nikdy nepostaví
    const ang = rng() * Math.PI * 2
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang))
    const mid = new THREE.Vector3(t.sizeX * 0.5, ALT, t.sizeZ * 0.5)
    const half = 60000
    const perp = new THREE.Vector3(-dir.z, 0, dir.x)
    // odsazení od středu, ať pás nevede vždycky přesně nad hlavou
    mid.addScaledVector(perp, (rng() - 0.5) * 26000)

    const N = 140
    const pos = new Float32Array((N + 1) * 2 * 3)
    const aT = new Float32Array((N + 1) * 2)
    const aSide = new Float32Array((N + 1) * 2)
    const idx = []
    for (let i = 0; i <= N; i++) {
      const f = i / N
      const p = mid.clone().addScaledVector(dir, (f * 2 - 1) * half)
      for (let s = 0; s < 2; s++) {
        const k = (i * 2 + s)
        pos[k * 3] = p.x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = p.z
        aT[k] = f
        aSide[k] = s ? 1 : -1
      }
      if (i < N) {
        const a = i * 2
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('aT', new THREE.BufferAttribute(aT, 1))
    geo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1))
    geo.setIndex(idx)
    geo.computeBoundingSphere()

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uProg: { value: 0 },
        uPerp: { value: perp.clone() },
        uOpacity: { value: 0.42 + 0.34 * (this.weather.cloudHigh ?? 0) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute float aT;
        attribute float aSide;
        uniform float uProg;
        uniform vec3 uPerp;
        varying float vT;
        varying float vSide;
        varying float vAge;
        void main() {
          vT = aT;
          vSide = aSide;
          vAge = clamp(uProg - aT, 0.0, 1.0);
          // čerstvý pás je tenká nitka, starý se rozfoukne do široka —
          // a ne rovnoměrně, takže se cestou nafukuje do nepravidelných vřeten
          float lump = 0.72 + 0.42 * sin(aT * 47.0) * sin(aT * 13.0 + 2.1);
          float w = 55.0 + 900.0 * pow(vAge, 0.7) * lump;
          vec3 p = position + uPerp * aSide * w;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform float uProg;
        uniform float uOpacity;
        varying float vT;
        varying float vSide;
        varying float vAge;
        void main() {
          if (vT > uProg) discard;               // před letadlem ještě nic není
          float across = 1.0 - vSide * vSide;    // měkké okraje stuhy
          // rozplývání: nejdřív skoro nemizí, na konci života rychle
          float life = 1.0 - smoothstep(0.35, 1.0, vAge);
          // roztrhané kusy, jak pás cestou nestejnoměrně vysychá — čerstvý
          // konec je celistvý, teprve stářím se do něj dělají mezery
          float ragged = 1.0 - vAge * (0.55 + 0.45 * sin(vT * 190.0) * sin(vT * 61.0 + 1.7));
          float a = uOpacity * across * life * ragged;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vec3(1.0), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    this.group.add(mesh)

    // samotné letadlo: nepatrný bod v čele pásu (na 10 km ho jinak nevidíš)
    const c = document.createElement('canvas')
    c.width = c.height = 16
    const cx = c.getContext('2d')
    const g = cx.createRadialGradient(8, 8, 0, 8, 8, 8)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    cx.fillStyle = g
    cx.fillRect(0, 0, 16, 16)
    const plane = new THREE.Sprite(new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, fog: false,
      opacity: 0.9,
    }))
    plane.scale.set(320, 320, 1)
    this.group.add(plane)

    // přelet celé oblohy trvá pár minut — spěchat nemá kam
    this.contrail = { mesh, mat, plane, mid, dir, half, speed: 1 / 260, pause: 0 }
  }

  _updateContrail(dt) {
    const c = this.contrail
    if (!c) return
    if (c.pause > 0) { c.pause -= dt; return }
    const p = c.mat.uniforms.uProg
    p.value += c.speed * dt
    const head = c.mid.clone().addScaledVector(c.dir, (Math.min(1, p.value) * 2 - 1) * c.half)
    c.plane.position.copy(head)
    c.plane.material.opacity = p.value < 1 ? 0.9 : 0
    if (p.value > 2.0) { // pás se dorozplynul → za chvíli poletí další
      p.value = 0
      c.pause = 40 + 40 * (1 - (this.weather.cloudHigh ?? 0))
    }
  }

  // ── dešťové clony: šedé závěsy od základny mraků k zemi ──
  _buildRain(rng) {
    this.rainCells = []
    const precip = this.weather.precip ?? 0
    if (precip < 0.05) return
    const t = this.terrain
    const cells = Math.min(4, 1 + Math.floor(precip))

    // textura: svislé šmouhy, nahoře hustší (u základny mraku)
    const c = document.createElement('canvas')
    c.width = 128; c.height = 256
    const ctx = c.getContext('2d')
    const grad = ctx.createLinearGradient(0, 0, 0, 256)
    grad.addColorStop(0, 'rgba(255,255,255,0.5)')
    grad.addColorStop(0.25, 'rgba(255,255,255,0.38)')
    grad.addColorStop(1, 'rgba(255,255,255,0.16)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 128, 256)
    ctx.globalCompositeOperation = 'destination-out'
    for (let k = 0; k < 46; k++) { // prosvítající pruhy = provazce deště
      const x = rng() * 128
      ctx.fillStyle = `rgba(0,0,0,${0.12 + rng() * 0.3})`
      ctx.fillRect(x, 0, 1 + rng() * 4, 256)
    }
    const tex = new THREE.CanvasTexture(c)
    tex.wrapS = THREE.RepeatWrapping
    const mat = new THREE.MeshBasicMaterial({
      map: tex, color: 0x99a3b0, transparent: true,
      depthWrite: false, side: THREE.DoubleSide, fog: true,
    })
    const wind = this.cond.windVec
    const wl = Math.max(0.001, wind.length())
    for (let k = 0; k < cells; k++) {
      // clona stojí nad údolím nebo nízkým svahem, ne na hřebeni
      let x = 0, z = 0, h = 9e9
      for (let tries = 0; tries < 40 && h > 2400; tries++) {
        x = t.sizeX * (0.15 + rng() * 0.7)
        z = t.sizeZ * (0.15 + rng() * 0.7)
        h = t.heightAt(x, z)
      }
      const top = Math.max(h + 900, this.cond.cloudBase - 150)
      const height = top - h
      const grp = new THREE.Group()
      grp.position.set(x, top, z)
      // závěs se s výškou opírá do větru — kapky cestou dolů snáší vítr
      const tilt = Math.atan(wl * 0.045)
      grp.rotateOnAxis(_axis.set(wind.z / wl, 0, -wind.x / wl).normalize(), tilt)
      const r = 550 + rng() * 250
      const curtain = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r * 0.8, height, 20, 1, true), mat)
      curtain.position.y = -height / 2
      curtain.renderOrder = 3
      grp.add(curtain)
      this.group.add(grp)
      this.rainCells.push(grp)
      grp.userData.cloud = { x, z, r: r * 3.4, k: 1, seed: rng() } // tmavý mrak, ze kterého clona visí
    }
  }

  // ── sněžné vlajky: z nejvyšších hřebenů fičí sníh po větru ──
  _findPeaks(minH = 3750, maxPeaks = 7) {
    const t = this.terrain
    const step = 5
    const cand = []
    for (let gz = step * 2; gz < t.gh - step * 2; gz += step) {
      for (let gx = step * 2; gx < t.gw - step * 2; gx += step) {
        const h = t.heights[gz * t.gw + gx]
        if (h < minH) continue
        let isMax = true
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (!dx && !dz) continue
            if (t.heights[(gz + dz * step) * t.gw + gx + dx * step] > h) { isMax = false; break }
          }
          if (!isMax) break
        }
        if (isMax) cand.push({ x: gx / (t.gw - 1) * t.sizeX, z: gz / (t.gh - 1) * t.sizeZ, h })
      }
    }
    cand.sort((a, b) => b.h - a.h)
    const peaks = []
    for (const p of cand) {
      if (peaks.length >= maxPeaks) break
      if (peaks.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 2200)) continue
      peaks.push(p)
    }
    return peaks
  }

  _buildSnowBanners(rng) {
    this.banners = null
    if ((this.weather.windSpeed ?? 0) < 5) return // vlajka chce vítr
    const peaks = this._findPeaks()
    if (!peaks.length) return
    const PER = 48
    const n = peaks.length * PER
    const origins = new Float32Array(n * 3)
    const seeds = new Float32Array(n)
    let i = 0
    for (const p of peaks) {
      for (let k = 0; k < PER; k++, i++) {
        origins[i * 3] = p.x + (rng() - 0.5) * 120
        origins[i * 3 + 1] = p.h + 6 + rng() * 24
        origins[i * 3 + 2] = p.z + (rng() - 0.5) * 120
        seeds[i] = rng()
      }
    }
    const geo = new THREE.BufferGeometry()
    // position je povinný atribut; skutečnou polohu počítá shader z aOrigin
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    geo.setAttribute('aOrigin', new THREE.BufferAttribute(origins, 3))
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(
      this.terrain.sizeX / 2, 4000, this.terrain.sizeZ / 2), 25000)

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uWind: { value: this.cond.windVec },
      },
      vertexShader: /* glsl */`
        attribute vec3 aOrigin;
        attribute float aSeed;
        uniform float uTime;
        uniform vec3 uWind;
        varying float vA;
        void main() {
          float speed = 0.06 + 0.05 * fract(aSeed * 7.31);
          float f = fract(uTime * speed + aSeed);
          float wl = max(length(uWind), 0.001);
          vec3 dir = uWind / wl;
          vec3 perp = normalize(vec3(-dir.z, 0.0, dir.x));
          float L = 90.0 * wl; // délka vlajky roste s větrem
          vec3 p = aOrigin
            + dir * (f * L)
            + perp * sin(f * 14.0 + aSeed * 43.0) * (6.0 + f * 55.0)
            + vec3(0.0, 1.0, 0.0) * (f * 40.0 - f * f * 130.0 + sin(f * 9.0 + aSeed * 20.0) * 12.0);
          vA = (1.0 - f) * 0.75;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (16.0 + f * 95.0) * (380.0 / max(1.0, -mv.z));
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        void main() {
          float a = smoothstep(0.5, 0.12, length(gl_PointCoord - 0.5)) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(pow(vec3(0.97, 0.98, 1.0), vec3(2.2)) * 1.5, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    this.banners = new THREE.Points(geo, mat)
    this.banners.renderOrder = 2
    this.group.add(this.banners)
  }

  // ── duha: když prší a slunce je dost nízko, na protisluneční straně ──
  _buildRainbow() {
    this.rainbow = null
    if ((this.weather.precip ?? 0) < 0.05) return
    const elev = Math.max(0, this.sun.elevDeg)
    const vis = Math.max(0, Math.min(1, (40 - elev) / 12)) // nad 40° se duha nevejde nad obzor
    if (vis <= 0) return
    const c = document.createElement('canvas')
    c.width = c.height = 512
    const ctx = c.getContext('2d')
    // per-pixel, ne tahy štětcem: překrývající se oblouky sčítaly alfu
    // a z duhy byl bílý pruh. Pás fialová uvnitř (r 216) → červená vně (r 246).
    const img = ctx.createImageData(512, 512)
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const r = Math.hypot(x - 256, y - 256)
        if (r < 216 || r > 246) continue
        const t = (r - 216) / 30
        const col = new THREE.Color().setHSL((270 * (1 - t)) / 360, 0.95, 0.55)
        const i = (y * 512 + x) * 4
        img.data[i] = col.r * 255
        img.data[i + 1] = col.g * 255
        img.data[i + 2] = col.b * 255
        img.data[i + 3] = 235 * Math.sin(Math.PI * Math.pow(t, 0.72)) // vrchol k červené
      }
    }
    ctx.putImageData(img, 0, 0)
    const tex = new THREE.CanvasTexture(c)
    // plátno je sRGB — bez anotace by se barvy vyplavily do pastelu
    tex.colorSpace = THREE.SRGBColorSpace
    // Normální průhlednost, NE additive: na syté modré obloze aditivní
    // sčítání červenou nikdy nevyrobí (jen přisvětlí do bílo-modra).
    const mat = new THREE.SpriteMaterial({
      map: tex, transparent: true, fog: false,
      // depthTest ANO: hory duhu zakrývají, takže z ní kouká jen oblouk
      // nad hřebeny — přesně jak to v údolí vypadá
      depthTest: true, depthWrite: false, opacity: 0.3 * vis,
    })
    this.rainbow = new THREE.Sprite(mat)
    // kruh 42° kolem protislunečního bodu: poloměr = D·tan(42°); textura má
    // střed pásu na 231/256 poloviny plátna → měřítko dorovná poměr
    const D = 30000
    const s = 2 * D * Math.tan(42 * Math.PI / 180) * (256 / 231)
    this.rainbow.scale.set(s, s, 1)
    this.group.add(this.rainbow)
  }

  /** Animace světa (volat jen když neběží pauza). */
  update(dt) {
    this.time += dt
    if (this.banners) this.banners.material.uniforms.uTime.value = this.time
    this._updateContrail(dt)
    for (const cell of this.rainCells) {
      cell.position.x += this.cond.windVec.x * dt
      cell.position.z += this.cond.windVec.z * dt
      cell.userData.cloud.x = cell.position.x; cell.userData.cloud.z = cell.position.z
    }
  }

  /** Duha se drží kamery — volat každý snímek. */
  updateRainbow(camera) {
    // duha stojí na protisluneční straně a jede s kamerou (jako doopravdy)
    if (this.rainbow) {
      this.rainbow.position.copy(camera.position).addScaledVector(this.sunDir, -30000)
    }
  }
}

const _axis = new THREE.Vector3()
