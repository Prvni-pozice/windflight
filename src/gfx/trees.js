// trees.js — les ze skutečných dat: kde model povrchu ČÚZK vidí porost,
// tam stojí stromy té výšky, a barvu mají z leteckého snímku.
// Blízko kamery jsou prostorové (smrk, listnáč), dál obrázky předkreslené
// z téhož modelu ze čtyř výšek pohledu, ještě dál stačí zvednutý terén.
import * as THREE from 'three'
import { lit } from './shading.js'
import { CANOPY_LIFT } from './ground.js'
import { touched } from './codec.js'

const CH = 256, STEP = 6.2, MAX = 900
const rnd = (i, j, k) => { let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }

/** Větev smrku (vlevo) a chomáč listí (vpravo), kresleno na plátno. */
function foliageTexture() {
  const S = 512, c = document.createElement('canvas'); c.width = S * 2; c.height = S
  const g = c.getContext('2d', { willReadFrequently: true }); let s = 7 // přes grafiku je tisíc drobných tahů až 20× pomalejší
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  g.lineCap = 'round'
  // větev: osa zdola nahoru, z ní větvičky šikmo ven, na nich jehlice
  const needles = (x, y, a, len, dark) => {
    const n = Math.floor(len / 2.6)
    for (let i = 0; i < n; i++) {
      const t = i / n, px = x + Math.cos(a) * len * t, py = y + Math.sin(a) * len * t
      for (const sd of [-1, 1]) {
        const na = a + sd * (0.75 + r() * 0.45), nl = (13 - 6 * t) * (0.7 + r() * 0.6), v = dark + r() * 0.35
        g.strokeStyle = `rgb(${70 * v + 30 | 0},${112 * v + 38 | 0},${58 * v + 26 | 0})`; g.lineWidth = 2.4
        g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl); g.stroke()
      }
    }
  }
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 22; i++) {
    const t = i / 22, y = S - 8 - t * (S - 60), L = (1 - t) ** 0.75 * 205 + 24
    for (const sd of [-1, 1]) needles(S / 2, y, -Math.PI / 2 + sd * (1.0 - t * 0.35 + r() * 0.12), L * (0.85 + r() * 0.25), pass ? 0.75 : 0.35)
  }
  needles(S / 2, S - 10, -Math.PI / 2, S - 30, 0.8)
  for (let i = 0; i < 900; i++) { // listí
    const a = r() * 6.283, d = Math.sqrt(r()) * (S * 0.45) * (0.82 + 0.18 * Math.sin(a * 5 + 1)), v = 0.35 + 0.65 * (i / 900) + r() * 0.15
    const x = S * 1.5 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, w = 9 + r() * 12
    g.fillStyle = `rgb(${96 * v + 24 | 0},${132 * v + 28 | 0},${46 * v + 18 | 0})`
    g.save(); g.translate(x, y); g.rotate(r() * 6.283); g.beginPath(); g.ellipse(0, 0, w, w * 0.55, 0, 0, 6.283); g.fill(); g.restore()
  }
  // okolí obarvit, ať zmenšené úrovně textury nemají tmavý lem
  const im = g.getImageData(0, 0, S * 2, S), d = im.data
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { const left = (i / 4) % (S * 2) < S; d[i] = left ? 62 : 80; d[i + 1] = left ? 96 : 108; d[i + 2] = left ? 52 : 42; d[i + 3] = 0 }
  const t = new THREE.DataTexture(new Uint8Array(d.buffer), S * 2, S, THREE.RGBAFormat)
  t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true
  return t
}

const smooth01 = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x) }

/** Strom výšky 1 stojící v počátku. Barva vrcholu = zastínění uvnitř koruny. */
function treeGeometry(kind, dense = 1) {
  const P = [], N = [], T = [], C = [], I = []
  let s = kind ? 41 : 17; const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  const quad = (pts, nor, uv, col) => { const b = P.length / 3; pts.forEach((p, i) => { P.push(p.x, p.y, p.z); const n = nor[i]; N.push(n.x, n.y, n.z); T.push(...uv[i]); C.push(col[i], col[i], col[i]) }); I.push(b, b + 1, b + 2, b, b + 2, b + 3) }
  const V = (x, y, z) => new THREE.Vector3(x, y, z)
  // kmen
  const tr = kind ? 0.018 : 0.012, th = kind ? 0.5 : 0.9
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * 6.283, b = (i + 1) / 5 * 6.283, A = V(Math.cos(a), 0, Math.sin(a)), B = V(Math.cos(b), 0, Math.sin(b))
    const u = kind ? 0.75 : 0.25 // kmen bere barvu z husté části kresby
    quad([A.clone().multiplyScalar(tr), B.clone().multiplyScalar(tr), B.clone().multiplyScalar(tr * 0.4).setY(th), A.clone().multiplyScalar(tr * 0.4).setY(th)], [A, B, B, A], [[u, 0.5], [u + 0.01, 0.5], [u + 0.01, 0.52], [u, 0.52]], [0.3, 0.3, 0.3, 0.3])
  }
  if (!kind) { // smrk: patra větví, dole delší a svěšené
    const tiers = Math.round(17 * dense)
    for (let k = 0; k < tiers; k++) {
      const t = k / (tiers - 1), y = 0.1 + t * 0.84, L = (1 - t) ** 0.82 * 0.185 + 0.022, n = Math.round((t > 0.8 ? 4 : 6) * dense)
      for (let i = 0; i < n; i++) {
        const a = (i + (k % 2) * 0.5 + r() * 0.35) / n * 6.283, l = L * (0.85 + r() * 0.3), dx = Math.cos(a), dz = Math.sin(a), w = l * 0.62
        const drop = -0.16 - 0.38 * (1 - t) + (t > 0.85 ? 0.5 : 0), side = V(-dz, 0, dx), tip = V(dx * l, y + drop * l, dz * l), root = V(0, y + l * 0.12, 0)
        const no = V(dx * 0.75, 0.62, dz * 0.75).normalize(), nl = no.clone().addScaledVector(side, -0.55).normalize(), nr = no.clone().addScaledVector(side, 0.55).normalize()
        quad([root.clone().addScaledVector(side, -w * 0.55), root.clone().addScaledVector(side, w * 0.55), tip.clone().addScaledVector(side, w), tip.clone().addScaledVector(side, -w)], [nl, nr, nr, nl], [[0, 1], [0.5, 1], [0.5, 0], [0, 0]], [0.42, 0.42, 1, 1])
      }
    }
    for (let i = 0; i < 2; i++) { const a = i * 1.57, d = V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.03), n = V(0, 0.8, 0.6); quad([d.clone().negate().setY(0.86), d.clone().setY(0.86), d.clone().setY(1), d.clone().negate().setY(1)], [n, n, n, n], [[0.1, 1], [0.4, 1], [0.4, 0], [0.1, 0]], [0.8, 0.8, 1, 1]) }
  } else { // listnáč: chomáče listí na povrchu několika laloků koruny
    const lobes = [[0, 0.58, 0, 0.19]]
    for (let i = 0; i < 15; i++) { const a = i * 2.4 + r(), y = 0.32 + 0.54 * (i / 14), q = Math.sin(Math.min(1, (y - 0.16) / 0.78) * Math.PI) * 0.27; lobes.push([Math.cos(a) * q * (0.7 + r() * 0.5), y, Math.sin(a) * q * (0.7 + r() * 0.5), 0.085 + r() * 0.06]) }
    const c0 = V(0, 0.5, 0)
    for (const [lx, ly, lz, R] of lobes) for (let i = 0, n = Math.round(R * 105 * dense); i < n; i++) {
      const v = 1 - 2 * (i + 0.5) / n, a = i * 2.39996 + r(), q = Math.sqrt(1 - v * v), d = V(Math.cos(a) * q, v, Math.sin(a) * q)
      const p = V(lx, ly, lz).addScaledVector(d, R * (0.62 + r() * 0.3)), z = V(r() - 0.5, r() - 0.3, r() - 0.5).addScaledVector(d, 1.1).normalize()
      const x = V(r() - 0.5, r() - 0.5, r() - 0.5).cross(z).normalize(), yv = z.clone().cross(x), h = 0.075 + R * 0.24 + r() * 0.03
      const nn = p.clone().sub(c0).normalize().addScaledVector(d, 0.8).addScaledVector(z, 0.5).normalize(), ao = 0.5 + 0.5 * Math.min(1, Math.max(0, (p.y - 0.28) / 0.5))
      const at = (sx, sy) => p.clone().addScaledVector(x, sx * h).addScaledVector(yv, sy * h)
      const k = ao * (0.6 + 0.6 * r()) * (0.42 + 0.78 * smooth01((v + 0.75) / 1.5)) // každý chomáč má světlý vršek a tmavý spodek
      quad([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], [nn, nn, nn, nn], [[0.5, 1], [1, 1], [1, 0], [0.5, 0]], [k * 0.8, k * 0.8, k * 1.1, k * 1.1])
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I)
  return g
}

const FR = 4, PX = 256, HALF = 0.56 // snímků (0°, 30°, 60°, 90°), rozlišení, polovina záběru

/** Předkreslí oba stromy ze čtyř výšek: barva s průhledností a normály. */
function bakeImpostors(renderer, geos, map) {
  const make = srgb => new THREE.WebGLRenderTarget(PX * FR, PX * 2, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace, anisotropy: 4 })
  const out = [make(true), make(false)]
  const cam = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0.1, 10)
  const old = { rt: renderer.getRenderTarget(), c: renderer.getClearColor(new THREE.Color()), a: renderer.getClearAlpha(), tm: renderer.toneMapping }
  renderer.toneMapping = THREE.NoToneMapping
  out.forEach((rt, pass) => {
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, vertexColors: true, uniforms: { map: { value: map } },
      vertexShader: 'varying vec2 vUv; varying vec3 vN, vC; void main(){ vUv = uv; vC = color; vN = normalMatrix * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vUv; varying vec3 vN, vC; uniform sampler2D map; void main(){ vec4 t = texture2D(map, vUv); if (t.a < 0.4) discard; ${pass ? 'gl_FragColor = vec4(normalize(vN) * 0.5 + 0.5, 1.0);' : 'gl_FragColor = vec4(t.rgb * vC, 1.0);\n#include <colorspace_fragment>'} }`,
    })
    renderer.setRenderTarget(rt); renderer.setClearColor(pass ? 0x8080ff : 0x000000, 0); renderer.clear()
    geos.forEach((g, k) => {
      const sc = new THREE.Scene(); sc.add(new THREE.Mesh(g, mat))
      for (let f = 0; f < FR; f++) {
        const e = f * Math.PI / 6 * 0.9999
        cam.position.set(0, 0.5 + Math.sin(e) * 4, Math.cos(e) * 4); cam.up.set(0, Math.cos(e), -Math.sin(e)); cam.lookAt(0, 0.5, 0); cam.updateMatrixWorld()
        rt.viewport.set(f * PX, k * PX, PX, PX); rt.scissor.set(f * PX, k * PX, PX, PX); rt.scissorTest = true
        renderer.setRenderTarget(rt)
        const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(sc, cam); renderer.autoClear = ac
      }
    })
    mat.dispose()
  })
  renderer.setRenderTarget(old.rt); renderer.setClearColor(old.c, old.a); renderer.toneMapping = old.tm
  return out
}

export class Trees {
  constructor(scene, world, renderer) { // world = Land
    this.scene = scene; this.world = world; this.radius = 2400; this.nearR = 130
    this.chunks = new Map(); this.free = []
    const map = foliageTexture()
    this.geos = [treeGeometry(0), treeGeometry(1)]
    const baked = this.baked = bakeImpostors(renderer, this.geos, map), [col, nor] = baked.map(o => o.texture)
    this.map = map
    this.uNear = { value: new THREE.Vector4(0, 0, 0, 0) }; this.uFar = { value: 2400 }

    // ── vzdálené stromy ──
    this.quad = new THREE.PlaneGeometry(2, 2)
    this.farMat = lit(new THREE.MeshStandardMaterial({ roughness: 1, alphaTest: 0.42 }), {
      key: 'treefar', ownPosition: true, back: 0.3, uniforms: { uCol: { value: col }, uNor: { value: nor }, uNear: this.uNear, uFar: this.uFar },
      land: 'landShade(vWorldP + vec3(uSunDir.x, 0.0, uSunDir.z) * 14.0) * mix(0.4, 1.0, smoothstep(0.25, 0.85, vQ.y))', // spodek koruny stíní sousedi
      vertHead: 'attribute vec4 aPos; attribute vec4 aTint; uniform vec3 uCam; uniform vec4 uNear; uniform float uFar; varying vec3 vTint; varying vec4 vFr; varying vec2 vQ;',
      head: 'uniform sampler2D uCol, uNor; varying vec3 vTint; varying vec4 vFr; varying vec2 vQ;',
      patch(sh) {
        sh.vertexShader = sh.vertexShader
          .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
          .replace('#include <begin_vertex>', /* glsl */`
            float d = distance(aPos.xyz, uCam);
            float h = aPos.w * mix(1.0, ${CANOPY_LIFT}, smoothstep(uFar * 0.7, uFar, d));
            float hide = step(distance(aPos.xz, uNear.xy), uNear.z) + step(uFar, d);
            vec3 c = aPos.xyz + vec3(0.0, h * 0.5, 0.0), to = normalize(uCam - c);
            vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), to) + vec3(1e-5, 0.0, 0.0)), up = cross(to, r);
            vec3 transformed = c + (r * position.x + up * position.y) * h * ${HALF} * step(hide, 0.5);
            vWorldP = c + vec3(0.0, position.y * h * 0.4, 0.0);
            float fr = clamp(asin(clamp(to.y, 0.0, 1.0)) / 0.5236, 0.0, 2.999);
            vFr = vec4(floor(fr), smoothstep(0.25, 0.75, fract(fr)), aTint.a, 0.0);
            vQ = position.xy * 0.5 + 0.5; if (fract(aPos.x * 3.7) > 0.5) vQ.x = 1.0 - vQ.x;
            vTint = aTint.rgb;`)
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <map_fragment>', /* glsl */`
            vec2 q = clamp(vQ, 0.01, 0.99);
            vec2 q0 = (vec2(vFr.x, vFr.z) + q) / vec2(${FR}.0, 2.0), q1 = q0 + vec2(1.0 / ${FR}.0, 0.0);
            vec4 tc = mix(texture2D(uCol, q0, -0.6), texture2D(uCol, q1, -0.6), vFr.y);
            float lod = clamp(float(textureSize(uCol, 0).x) * length(dFdx(q0)) * 0.5, 0.0, 8.0);
            diffuseColor = vec4(tc.rgb / max(tc.a, 0.05) * vTint, tc.a * (1.0 + lod * 0.32));
            float sn = snowAt(vWorldP.y, 1.0, 0.5);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.115, 0.095, 0.08) * (0.4 + 2.2 * tc.g), sn * vFr.z); // v zimě listnáče bez listí
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.60, 0.66), sn * (0.05 + 0.5 * smoothstep(0.35, 0.95, q.y) * smoothstep(0.06, 0.3, tc.g)) * (1.0 - 0.55 * vFr.z));`)
          .replace('#include <normal_fragment_maps>', /* glsl */`
            vec3 tn = mix(texture2D(uNor, q0), texture2D(uNor, q1), vFr.y).xyz * 2.0 - 1.0;
            // listí není hladká koule: okraj koruny nesmí zčernat
            normal = normalize(vec3(tn.xy * 0.62, max(tn.z, 0.0) * 0.6 + 0.4) + (viewMatrix * vec4(0.0, 0.3, 0.0, 0.0)).xyz);`)
      },
    })

    // ── blízké stromy ──
    this.nearMat = lit(new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }), {
      key: 'treenear', back: 0.3, land: 'landShade(vWorldP + vec3(uSunDir.x, 0.0, uSunDir.z) * 8.0)',
      patch(sh) { // plochy listí mají světlo podle tvaru koruny, ne podle natočení
        sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.66, 0.72), snowAt(vWorldP.y, 1.0, 0.5) * 0.62 * smoothstep(-0.1, 0.8, (vec4(normal, 0.0) * viewMatrix).y));')
      },
    })
    this.near = this.geos.map(gg => {
      const m = new THREE.InstancedMesh(gg, this.nearMat, MAX)
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3)
      m.count = 0; m.castShadow = m.receiveShadow = true; m.frustumCulled = false
      scene.add(m); return m
    })
    this.nearPos = new THREE.Vector3(1e9, 0, 0)
    this.block = [] // místa bez stromů (dráha): {x, z, dx, dz, a, b}
  }

  setQuality(radius, nearR) { this.radius = radius; this.nearR = nearR; this.uFar.value = radius; this.nearPos.x = 1e9 }

  _make(i0, j0) {
    const w = this.world, n = Math.round(CH / STEP), st = CH / n, pos = [], tint = [], c = [0, 0, 0]
    const X0 = i0 * CH, Z0 = j0 * CH
    let lo = Infinity, hi = -Infinity
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = i0 * n + i, b = j0 * n + j
      const x = X0 + (i + 0.12 + 0.76 * rnd(a, b, 1)) * st, z = Z0 + (j + 0.12 + 0.76 * rnd(a, b, 2)) * st
      const t = w.trees(x, z)
      if (t < 2.6) continue
      if (this.block.some(k => { const u = x - k.x, v = z - k.z; return Math.abs(u * k.dx + v * k.dz) < k.a && Math.abs(u * k.dz - v * k.dx) < k.b })) continue
      const con = w.conifer(x, z), leaf = rnd(a, b, 3) > con * 1.25 - 0.08 ? 1 : 0
      const h = Math.min(38, t * (0.98 + 0.34 * rnd(a, b, 4))) + 0.8
      w.tint(x, z, c)
      { const g = (c[0] + 2 * c[1] + c[2]) / 4; for (let q = 0; q < 3; q++) c[q] = g + (c[q] - g) * 0.7 }
      const l = (c[0] + c[1] * 2 + c[2]) / 4 + 1, v = 0.82 + 0.4 * rnd(a, b, 5), lum = Math.min(1.6, Math.max(0.75, l / 62)) * v
      // z fotky jen odstín a trochu jasu; jehličnany do modra, listnáče do žluta
      const m = lum * (leaf ? 0.37 : 0.53)
      tint.push(m * (0.55 + 0.45 * c[0] / l) * (leaf ? 0.86 : 0.86), m * (0.55 + 0.45 * c[1] / l) * (leaf ? 0.82 : 0.9), m * (0.55 + 0.45 * c[2] / l) * (leaf ? 1.2 : 0.76), leaf)
      const y = w.ground(x, z) - 0.2
      pos.push(x, y, z, h); lo = Math.min(lo, y); hi = Math.max(hi, y + h)
    }
    if (!pos.length) return { mesh: null }
    const g = new THREE.InstancedBufferGeometry()
    g.index = this.quad.index; g.setAttribute('position', this.quad.attributes.position); g.setAttribute('uv', this.quad.attributes.uv); g.setAttribute('normal', this.quad.attributes.normal)
    g.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(pos), 4))
    g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(tint), 4))
    g.instanceCount = pos.length / 4
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(X0 + CH / 2, (lo + hi) / 2, Z0 + CH / 2), Math.hypot(CH * 0.72, (hi - lo) / 2 + 10))
    const mesh = new THREE.Mesh(g, this.farMat)
    this.scene.add(mesh)
    return { mesh, pos, tint }
  }

  update(cam, budget = 2) {
    const ci = Math.floor(cam.x / CH), cj = Math.floor(cam.z / CH), R = Math.ceil(this.radius / CH)
    const agl = cam.y - this.world.ground(cam.x, cam.z)
    const reach = Math.sqrt(Math.max(0, this.radius ** 2 - agl ** 2)) // z výšky se kruh zmenší
    const todo = []
    if (reach > 0) for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const d = Math.hypot((ci + i + 0.5) * CH - cam.x, (cj + j + 0.5) * CH - cam.z)
      if (d > reach + CH * 0.7) continue
      const key = (ci + i) + ',' + (cj + j), c = this.chunks.get(key)
      if (!c || c.stale) todo.push([c ? d + 300 : d, key, ci + i, cj + j]) // chybějící mají přednost před přesazením
    }
    todo.sort((a, b) => a[0] - b[0])
    const t0 = performance.now()
    for (const [, key, i, j] of todo.slice(0, budget)) {
      if (budget < 5 && performance.now() - t0 > 2.5) break // za letu nejvýš pár milisekund na snímek
      const old = this.chunks.get(key); if (old?.mesh) { this.scene.remove(old.mesh); old.mesh.geometry.dispose(); this.nearPos.x = 1e9 }
      this.chunks.set(key, { ...this._make(i, j), i, j })
    }
    for (const [key, c] of this.chunks) {
      const d = Math.hypot((c.i + 0.5) * CH - cam.x, (c.j + 0.5) * CH - cam.z)
      if (d > this.radius + CH * 3) { if (c.mesh) { this.scene.remove(c.mesh); c.mesh.geometry.dispose() } this.chunks.delete(key) } else if (c.mesh) c.mesh.visible = d < reach + CH
    }
    if (this.nearPos.distanceTo(cam) > this.nearR * 0.12) this._near(cam, agl)
    return todo.length <= budget
  }

  /** Krajina se v obdélníku změnila (null = všude) → stromy se tam přesadí. */
  changed(r, keep) { for (const c of this.chunks.values()) if (touched(r, keep, c.i * CH, c.j * CH, (c.i + 1) * CH, (c.j + 1) * CH)) c.stale = true }

  _near(cam, agl) {
    this.nearPos.copy(cam)
    const R = agl > this.nearR + 40 ? 0 : this.nearR, n = [0, 0], m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3()
    this.uNear.value.set(cam.x, cam.z, R, 0)
    const list = []
    if (R) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const c = this.chunks.get(Math.floor(cam.x / CH + i) + ',' + Math.floor(cam.z / CH + j))
      if (!c?.mesh) continue
      for (let k = 0; k < c.pos.length; k += 4) { const d = Math.hypot(c.pos[k] - cam.x, c.pos[k + 2] - cam.z); if (d <= R) list.push([d, c, k]) }
    }
    if (list.length > MAX) { // víc, než se vejde: blízkou zónu zmenšit, ať nevznikne prázdné místo
      list.sort((a, b) => a[0] - b[0]); this.uNear.value.z = list[MAX][0] - 1e-3; list.length = MAX
    }
    for (const [, c, k] of list) {
      const t = c.tint[k + 3], h = c.pos[k + 3], me = this.near[t], a = rnd(k, c.i, c.j) * 6.283, w = h * (0.88 + 0.25 * rnd(k, c.j, c.i))
      m.compose(p.set(c.pos[k], c.pos[k + 1], c.pos[k + 2]), q.setFromAxisAngle(up, a), s.set(w, h, w))
      me.setMatrixAt(n[t], m); me.instanceColor.setXYZ(n[t]++, c.tint[k], c.tint[k + 1], c.tint[k + 2])
    }
    this.near.forEach((me, t) => { me.count = n[t]; me.instanceMatrix.needsUpdate = me.instanceColor.needsUpdate = true })
  }
}
