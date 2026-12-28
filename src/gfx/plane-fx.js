// plane-fx.js — průhledné věci kolem motorových letadel: kotouč vrtule, plamen
// forsáže, oblak u rychlosti zvuku a kouřová stopa. Kreslí se do fxScene (viz
// fx.js), tedy s barvami, jaké jsou zadané.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const glow = (o, fragment, vary = '') => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, uniforms: { uK: { value: 0 }, uT: { value: 0 }, uA: { value: 0 } }, ...o,
  vertexShader: /* glsl */`varying vec2 vU; varying float vF; ${vary}
    void main() { vU = uv; vec4 p = modelViewMatrix * vec4(position, 1.0); vec3 n = normalize(normalMatrix * normal); vF = abs(dot(n, normalize(p.xyz))); gl_Position = projectionMatrix * p; }`,
  fragmentShader: `uniform float uK, uT, uA; varying vec2 vU; varying float vF;\nvoid main() {${fragment}}`,
})

/** Roztočená vrtule: průsvitný kotouč s náznakem listů. */
export function propDisc(r) {
  return new THREE.Mesh(new THREE.CircleGeometry(r, 48), glow({}, /* glsl */`
    vec2 p = vU * 2.0 - 1.0; float d = length(p), a = atan(p.y, p.x);
    float blade = pow(max(0.0, 0.5 + 0.5 * cos(3.0 * (a + uA * 0.13))), 6.0);
    float tip = smoothstep(0.9, 0.94, d) * smoothstep(1.0, 0.97, d);
    float k = smoothstep(0.14, 0.3, d) * smoothstep(1.0, 0.97, d) * (0.07 + 0.14 * blade);
    gl_FragColor = vec4(mix(vec3(0.1, 0.11, 0.13), vec3(0.95, 0.75, 0.1), tip), (k + tip * 0.2) * smoothstep(0.2, 0.5, uK));`))
}

/** Plamen forsáže: zužuje se dozadu, uvnitř rázové kosočtverce. */
export function flame() {
  // tři pláště v sobě: zezadu se na jeden kouká z boku stěny a nebyl by vidět
  const g = mergeGeometries([1, 0.66, 0.34].map(k => { const c = new THREE.CylinderGeometry(0.1 * k, 0.42 * k, 6.4 * (0.55 + 0.45 * k), 24, 12, true); c.rotateX(Math.PI / 2); c.translate(0, 0, 3.2 * (0.55 + 0.45 * k)); return c }))
  return new THREE.Mesh(g, glow({ blending: THREE.AdditiveBlending }, /* glsl */`
    float v = vU.y, core = 0.16 + 0.6 * pow(vF, 1.6), flick = 0.9 + 0.1 * sin(uT * 61.0 + v * 30.0) * sin(uT * 37.0);
    float dia = 0.55 + 0.45 * pow(max(0.0, 0.5 + 0.5 * cos(v * 38.0 - 0.6)), 3.0);
    vec3 c = mix(vec3(1.0, 0.86, 0.62), vec3(1.0, 0.42, 0.12), smoothstep(0.0, 0.5, v)); c = mix(c, vec3(0.42, 0.4, 0.95), smoothstep(0.5, 1.0, v) * 0.5);
    gl_FragColor = vec4(c * core * pow(max(0.0, 1.0 - v), 1.3) * dia * flick * uK * 1.15, 1.0);`))
}

/** Oblak sražené páry za křídlem těsně pod rychlostí zvuku. */
export function vapour() {
  const p = []; for (let i = 0; i <= 14; i++) { const t = i / 14; p.push(new THREE.Vector2(1.9 + 5.2 * t ** 0.8, t * 3.4)) }
  const g = new THREE.LatheGeometry(p, 48); g.rotateX(Math.PI / 2)
  return new THREE.Mesh(g, glow({}, /* glsl */`
    float a = vU.x * 6.2832, v = vU.y;
    float n = 0.7 + 0.16 * sin(a * 5.0 + uT * 7.0 + sin(a * 3.0) * 2.0) * sin(v * 7.0 - uT * 11.0) + 0.1 * sin(a * 13.0 + v * 6.0 - uT * 9.0);
    gl_FragColor = vec4(vec3(0.96, 0.98, 1.0), uK * n * smoothstep(0.0, 0.25, v) * pow(max(0.0, 1.0 - v), 0.8) * 0.62);`))
}

/**
 * Kouřová stopa (závodní speciál) a kondenzační pruh (stíhačka vysoko): pás natočený
 * ke kameře, který se stárnutím rozšiřuje a mizí.
 */
export class Smoke {
  constructor(scene, n = 70, life = 5) {
    this.n = n; this.life = life; this.pts = []; this.t = 0
    const g = this.geo = new THREE.BufferGeometry(), idx = []
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3)); g.setAttribute('aA', new THREE.BufferAttribute(new Float32Array(n * 4), 2))
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) }
    g.setIndex(idx)
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      vertexShader: 'attribute vec2 aA; varying vec2 vA; void main() { vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vA; void main() { gl_FragColor = vec4(vec3(0.95, 0.96, 0.98), vA.x * (1.0 - vA.y * vA.y)); }',
    }))
    this.mesh.frustumCulled = false; scene.add(this.mesh)
  }

  /** @param at bod vzniku, on = právě se kouří, wide = počáteční šířka m */
  update(dt, at, on, camera, wind, wide = 0.25) {
    this.t += dt
    for (const p of this.pts) { p.age += dt; p.p.addScaledVector(wind, dt) }
    while (this.pts.length && this.pts[0].age > this.life) this.pts.shift()
    if (this.t > this.life / (this.n - 2)) { this.t = 0; if (on || this.pts.length) this.pts.push({ p: at.clone(), age: 0, on: on ? 1 : 0 }); if (this.pts.length > this.n - 1) this.pts.shift() }
    const L = this.pts, m = L.length, P = this.geo.attributes.position, A = this.geo.attributes.aA
    this.mesh.visible = m > 1 && L.some(p => p.on)
    if (!this.mesh.visible) return
    for (let i = 0; i <= m; i++) { // poslední bod je přímo u letadla
      const q = L[Math.min(i, m - 1)], pos = i === m ? at : q.p, prev = L[Math.max(0, i - 1)].p, next = i >= m - 1 ? at : L[i + 1].p
      const age = i === m ? 0 : q.age / this.life, w = wide * (1 + age * 9)
      D.subVectors(next, prev); S.subVectors(camera.position, pos).cross(D).normalize().multiplyScalar(w)
      P.setXYZ(i * 2, pos.x + S.x, pos.y + S.y, pos.z + S.z); P.setXYZ(i * 2 + 1, pos.x - S.x, pos.y - S.y, pos.z - S.z)
      const o = (i === m ? (on ? 1 : 0) : q.on) * 0.6 * (1 - age) ** 1.4 / (1 + age * 1.5); A.setXY(i * 2, o, -1); A.setXY(i * 2 + 1, o, 1)
    }
    P.needsUpdate = A.needsUpdate = true; this.geo.setDrawRange(0, m * 6)
  }
}
const D = new THREE.Vector3(), S = new THREE.Vector3()
