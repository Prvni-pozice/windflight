// events.js — sezónní akce. Krátké, jednou za rok, bez zásahu do žebříčků:
//   🎄 Vánoční let (20.–26. 12.)  — celá mapa pod sněhem, sněží, zlaté brány
//   🔥 Čarodějnice (30. 4.–1. 5.) — na kopcích hoří ohně a nad každým je stoupák
// Vyzkoušet jde kdykoli přes ?akce=vanoce / ?akce=carodejnice.
import * as THREE from 'three'

export function activeEvent(date) {
  const q = typeof location !== 'undefined' && new URLSearchParams(location.search).get('akce')
  const md = date.slice(5) // MM-DD
  if (q === 'vanoce' || (!q && md >= '12-20' && md <= '12-26')) {
    return { id: 'vanoce', text: '🎄 Vánoční let — krajina pod sněhem, sněží a brány jsou zlaté' }
  }
  if (q === 'carodejnice' || (!q && (md === '04-30' || md === '05-01'))) {
    return { id: 'carodejnice', text: '🔥 Čarodějnice — na kopcích hoří ohně a nad každým stoupá vzduch' }
  }
  return null
}

function sprite(rgb) {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16)
  g.addColorStop(0, `rgba(${rgb},1)`)
  g.addColorStop(1, `rgba(${rgb},0)`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 32, 32)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** Sněžení: mrak vloček, který se drží kolem kamery a padá po větru. */
export class Snowfall {
  constructor(scene, wind) {
    this.N = 900
    this.R = 260
    this.wind = wind
    const pos = new Float32Array(this.N * 3)
    for (let i = 0; i < this.N * 3; i++) pos[i] = (Math.random() - 0.5) * 2 * this.R
    this.geo = new THREE.BufferGeometry()
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    this.points = new THREE.Points(this.geo, new THREE.PointsMaterial({
      color: 0xffffff, size: 2.4, map: sprite('255,255,255'), transparent: true, opacity: 0.85,
      sizeAttenuation: true, depthWrite: false,
    }))
    this.points.frustumCulled = false
    scene.add(this.points)
  }

  update(dt, cam) {
    const a = this.geo.attributes.position.array, R = this.R
    for (let i = 0; i < this.N; i++) {
      a[i * 3] += this.wind.x * dt * 0.6
      a[i * 3 + 1] -= 9 * dt
      a[i * 3 + 2] += this.wind.z * dt * 0.6
      // vločka, která vypadla z krychle kolem kamery, se vrátí protější stěnou
      for (let k = 0; k < 3; k++) {
        if (a[i * 3 + k] > R) a[i * 3 + k] -= 2 * R
        else if (a[i * 3 + k] < -R) a[i * 3 + k] += 2 * R
      }
    }
    this.geo.attributes.position.needsUpdate = true
    this.points.position.copy(cam.position)
  }
}

/** Ohně na kopcích: záře + jiskry stoupající vzhůru. @param sites [{x, y, z}] */
export class Bonfires {
  constructor(scene, sites) {
    this.sites = sites
    this.P = 14
    const n = sites.length * this.P
    this.phase = new Float32Array(n)
    for (let i = 0; i < n; i++) this.phase[i] = Math.random()
    this.geo = new THREE.BufferGeometry()
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    this.points = new THREE.Points(this.geo, new THREE.PointsMaterial({
      // barva nad jedničkou, ať oheň přeteče do záře (bloom) a je vidět zdálky
      color: new THREE.Color(0xff8a2a).multiplyScalar(2.6), size: 46, map: sprite('255,170,80'),
      transparent: true, opacity: 0.9, sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }))
    this.points.frustumCulled = false
    scene.add(this.points)
    this.t = 0
  }

  update(dt) {
    this.t += dt
    const a = this.geo.attributes.position.array
    let i = 0
    for (const s of this.sites) {
      for (let k = 0; k < this.P; k++, i++) {
        const f = (this.t * 0.35 + this.phase[i]) % 1 // 0 = u ohně, 1 = jiskra dohasíná nahoře
        const ang = this.phase[i] * 40 + this.t
        a[i * 3] = s.x + Math.cos(ang) * 6 * f
        a[i * 3 + 1] = s.y + 4 + f * f * 120
        a[i * 3 + 2] = s.z + Math.sin(ang) * 6 * f
      }
    }
    this.geo.attributes.position.needsUpdate = true
  }
}
