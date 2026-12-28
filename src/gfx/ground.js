// ground.js — krajina jako strom dlaždic (CDLOD). Každá dlaždice je tatáž
// mřížka, výšky si čte ve vertex shaderu z textur; blíž ke kameře jsou
// dlaždice menší a snímek ostřejší (z10 až z19: ČÚZK, IGN, swisstopo).
// Kde ostrý snímek není (za hranicí), kreslí se základní snímek mapy.
//
// Lesy zvedají povrch na část výšky porostu: z dálky je vidět jejich hmota
// a zdola do nich stromy (trees.js) prorůstají.
import * as THREE from 'three'
import { FAR, touched } from './codec.js'
import { lit, GLSL_HEIGHT } from './shading.js'
import { IMAGERY } from '../geo.js'

const ZMIN = 9, ZMAX = 19, SEG = 32
export const CANOPY_LIFT = 0.62 // jaký díl výšky lesa zvedne povrch
const LIFT = `float lift(float c) { c *= 51.0; return c * ${CANOPY_LIFT} * smoothstep(3.0, 10.0, c); }\n`
// odkud brát ostré snímky, v pořadí; číslo = způsob doladění barev ve wfColor
const SOURCES = { dmr5g: [[IMAGERY.cuzk, 0]], alps: [[IMAGERY.ign, 1], [IMAGERY.swiss, 2]] }

/** Mřížka 0–1 se sukní po obvodu (zakrývá spáry mezi dlaždicemi). */
function gridGeometry(n) {
  const p = [], idx = [], w = n + 3
  for (let j = -1; j <= n + 1; j++) for (let i = -1; i <= n + 1; i++) {
    const s = i < 0 || j < 0 || i > n || j > n ? 1 : 0
    p.push(Math.max(0, Math.min(n, i)) / n, s, Math.max(0, Math.min(n, j)) / n)
  }
  for (let j = 0; j < w - 1; j++) for (let i = 0; i < w - 1; i++) {
    const a = j * w + i
    idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  g.setIndex(idx)
  return g
}

const HEAD = /* glsl */`
uniform sampler2D uPhoto; uniform vec4 uPhotoRect; uniform sampler2D uNoise; uniform float uPhotoKind, uBaseKind;
uniform sampler2D uBase, uFarPhoto;
${GLSL_HEIGHT}
${LIFT}
bool kindIsSnow() { return uPhotoKind > 0.5; }
vec3 wfColor(vec3 c, float kind) {
  if (kind > 0.5) { // Alpy: snímky jsou světlejší a barevnější než od ČÚZK
    float l = dot(c, vec3(0.25, 0.65, 0.1));
    c = max(vec3(0.0), mix(vec3(l), c, kind > 2.5 ? 1.25 : 1.18));
    c *= (kind > 2.5 ? 1.7 : kind > 1.5 ? 1.05 : 1.25) / (1.0 + 0.55 * l);
    float green = clamp((c.g - max(c.r, c.b)) * 14.0, 0.0, 1.0);
    return c * mix(vec3(1.0), vec3(1.1, 1.05, 0.78), green);
  }
  float teal = clamp((min(c.b, c.g) - c.r) * 30.0, 0.0, 1.0); // tmavé osení je na snímku do modra
  c = mix(c, vec3(max(c.r * 1.35, c.g * 0.72), c.g * 1.08, min(c.b * 0.72, c.g * 0.62)), teal);
  // letecký snímek je tmavý a zašedlý; zesvětlit, dodat barvu, zeleni trochu žluté
  float l = dot(c, vec3(0.25, 0.65, 0.1));
  float soil = clamp((c.r - c.g) * 9.0, 0.0, 1.0);
  c = max(vec3(0.0), mix(vec3(l), c, mix(1.38, 0.95, soil)));
  c *= mix(vec3(1.0), vec3(0.6, 0.72, 0.5), soil);
  c *= 1.55 / (1.0 + 0.9 * l);
  float green = clamp((c.g - max(c.r, c.b)) * 14.0, 0.0, 1.0);
  c *= mix(vec3(1.0), vec3(1.16, 1.06, 0.72), green);
  return c;
}`

// Čtení uvnitř větví mají předem daný stupeň zmenšení (textureLod, textureGrad):
// jinak je překladač pro Windows vytáhne ven a čte se všechno všude.
const NORMAL = /* glsl */`
  highp vec2 q = vWorldP.xz; vec2 su = (q - uMap.xy) * uMap.zw + 0.5, qx = dFdx(q), qy = dFdy(q);
  float px = 0.5 * log2(abs(qx.x * qy.y - qx.y * qy.x) + 1e-7); // velikost bodu obrazu na zemi
  #define NOISE(P) textureLod(uNoise, q / P, px + 8.0 - log2(P))
  float wfIn = inMap(q) ? 1.0 : 0.0, wfDist = distance(vWorldP, uCam);
  vec4 wfS = texture2D(uSurf, su) * wfIn;
  float wfWater = smoothstep(0.42, 0.6, wfS.b);
  { // most přes řeku je na snímku světlý a šedý → není to hladina
    float hi = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), lo = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
    wfWater *= 1.0 - smoothstep(0.16, 0.3, hi) * (1.0 - smoothstep(0.25, 0.5, (hi - lo) / hi));
    wfWater *= 1.0 - 0.9 * snowAt(vWorldP.y, 1.0, 0.5); // nad sněhovou čarou jsou rybníky zamrzlé
  }
  float wfWood = smoothstep(2.0, 6.0, wfS.r * 51.0);
  vec3 wfN;
  {
    float e = clamp(wfDist * 0.006, 7.5, 300.0), c = lift(wfS.r);
    vec2 sl = landG(q, qx, qy) - (vec2(c) - vec2(lift(texture2D(uSurf, su + vec2(e * uMap.z, 0.0)).r), lift(texture2D(uSurf, su + vec2(0.0, e * uMap.w)).r))) * wfIn / e;
    wfN = normalize(vec3(-sl.x, 1.0, -sl.y));
  }
  float wfUp = wfN.y;
  if (wfWood > 0.0 && wfDist < 9000.0) { // koruny: hrbolatý povrch lesa
    vec2 r = NOISE(46.0).rg - 0.5, r2 = textureLod(uNoise, q / 260.0 + 0.3, px).rg - 0.5;
    wfN.xz += (r * 2.4 + r2 * 0.9) * wfWood * (1.0 - smoothstep(2500.0, 9000.0, wfDist));
  }
  if (wfWater > 0.01) {
    vec2 w1 = textureLod(uNoise, q / 9.0 + uTime * vec2(0.035, 0.02), px + 4.8).rg - 0.5, w2 = textureLod(uNoise, q / 31.0 - uTime * vec2(0.012, 0.019), px + 3.0).rg - 0.5;
    float calm = 1.0 / (1.0 + wfDist / 700.0);
    wfN = mix(wfN, normalize(vec3((w1 * 0.05 + w2 * 0.045) * (0.35 + calm), 1.0).xzy), wfWater);
    roughnessFactor = mix(roughnessFactor, 0.07 + 0.12 * smoothstep(300.0, 8000.0, wfDist), wfWater);
  }
  wfN = normalize(wfN); normal = normalize((viewMatrix * vec4(wfN, 0.0)).xyz);`

// Světlo. Suchá zem má drsnost 1: odlesk i rozptyl oblohy pak míří do normály,
// takže výpočet z three.js vyjde stejně na jedno čtení a pár násobení místo
// šesti čtení. Celý se počítá jen tam, kde se něco leskne (voda, sníh).
const LIGHT = /* glsl */`
  IncidentLight directLight; getDirectionalLightInfo(directionalLights[0], directLight);
  vec3 wfV = normalize(vViewPosition), wfSky = textureCubeUV(envMap, envMapRotation * wfN, 1.0).rgb * envMapIntensity;
  float nl = saturate(dot(normal, directLight.direction)), nv = saturate(dot(normal, wfV)), wfSun = landShade(vWorldP);
  if (nl * wfSun > 0.0) {
    wfSun *= cloudShade(vWorldP);
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      DirectionalLightShadow s = directionalLightShadows[0];
      if (receiveShadow) wfSun *= getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[0]);
    #endif
  }
  directLight.color *= wfSun;
  if (roughnessFactor > 0.999) {
    float shine = 0.0165 / (nv + 0.19); // odrazivost oblohy (tabulka dfgLUT pro drsnost 1)
    reflectedLight.directDiffuse = nl * directLight.color * RECIPROCAL_PI * (diffuseColor.rgb + F_Schlick(0.04, 1.0, sqrt(max(0.0, 0.5 + 0.5 * dot(wfV, directLight.direction)))) * 0.5 / max(nl + nv, 1e-4));
    reflectedLight.indirectDiffuse = wfSky * diffuseColor.rgb * (1.0 - shine);
    reflectedLight.indirectSpecular = wfSky * shine;
  } else {
    PhysicalMaterial material;
    material.diffuseColor = material.diffuseContribution = diffuseColor.rgb; material.metalness = 0.0; material.roughness = max(roughnessFactor, 0.0525);
    material.specularColor = material.specularColorBlended = vec3(0.04); material.specularF90 = 1.0;
    RE_Direct(directLight, -vViewPosition, normal, wfV, vec3(0.0), material, reflectedLight);
    RE_IndirectSpecular(getIBLRadiance(wfV, normal, material.roughness), wfSky * PI, vec3(0.0), -vViewPosition, normal, wfV, vec3(0.0), material, reflectedLight);
  }`

export class Ground {
  constructor(scene, land, renderer) {
    this.land = land; this.frameOf = land.frame; this.src = SOURCES[land.src] || []
    this.group = new THREE.Group(); scene.add(this.group)
    this.geo = gridGeometry(SEG)
    this.detail = 2.4 // dlaždice se dělí, když je blíž než detail × její velikost
    this.maxZoom = ZMAX
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    this.nodes = new Map()
    this.pool = []
    this.queue = []; this.ready = []; this.loading = 0; this.frame = 0; this.renderer = renderer
    this.loaded = 0; this.failed = 0
    this.frustum = new THREE.Frustum(); this._m = new THREE.Matrix4(); this._b = new THREE.Box3()
    this.shared = { ...land.U, uNoise: { value: noiseTexture() }, uBaseKind: { value: land.src === 'alps' ? 3 : 0 } }
    const f = this.frameOf, [x0, y0] = f.tileAt(ZMIN, f.cx - FAR / 2, f.cz - FAR / 2), [x1, y1] = f.tileAt(ZMIN, f.cx + FAR / 2, f.cz + FAR / 2)
    this.roots = []
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.roots.push([ZMIN, x, y])
  }

  _node(z, x, y) {
    const key = z * 1e14 + x * 1e7 + y
    let n = this.nodes.get(key)
    if (!n) {
      const { ox, oz, sx, sz } = this.frameOf.tile(z, x, y), size = Math.max(sx, sz)
      let lo = Infinity, hi = -Infinity
      for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) { const h = this.land.ground(ox + i * sx / 4, oz + j * sz / 4); lo = Math.min(lo, h); hi = Math.max(hi, h) }
      const pad = Math.min(400, size * 0.12) + 5
      n = { key, z, x, y, size, ox, oz, sx, sz, box: new THREE.Box3(new THREE.Vector3(ox, lo - pad, oz), new THREE.Vector3(ox + sx, hi + pad + 45, oz + sz)), tex: null, kind: 0, state: 0, seen: 0, mesh: null }
      this.nodes.set(key, n)
    }
    return n
  }

  _mesh(n) {
    const m = this.pool.pop() || this._newMesh()
    const u = m.material.userData.u
    u.uTile.value.set(n.ox, n.oz, n.sx, n.sz)
    // vzdálenost, na které se dlaždice má už krýt s hrubší sousední mřížkou
    u.uMorph.value.set(n.size * 2 * this.detail * 0.72, n.size * 2 * this.detail * 0.97)
    m.visible = true
    n.mesh = m; u.src = null
    this.group.add(m)
  }

  _newMesh() {
    const u = {
      uTile: { value: new THREE.Vector4() }, uMorph: { value: new THREE.Vector2() },
      uPhoto: { value: this.land.basePhoto }, uPhotoRect: { value: new THREE.Vector4() }, uPhotoKind: { value: 0 },
      ...this.shared,
    }
    const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 })
    mat.userData.u = u
    lit(mat, {
      key: 'terrain', uniforms: u, ownPosition: true, head: HEAD,
      vertHead: `uniform vec4 uTile; uniform vec2 uMorph; uniform vec3 uCam; uniform vec4 uMap;\n${GLSL_HEIGHT}\n${LIFT}`,
      patch(sh) {
        sh.vertexShader = sh.vertexShader
          .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
          .replace('#include <begin_vertex>', /* glsl */`
            vec2 g = position.xz;
            vec2 w0 = uTile.xy + g * uTile.zw;
            float d0 = distance(vec3(w0.x, landRough(w0), w0.y), uCam);
            float mk = smoothstep(uMorph.x, uMorph.y, d0);
            g -= fract(g * ${(SEG / 2).toFixed(1)}) / ${(SEG / 2).toFixed(1)} * mk;
            vec2 wp = uTile.xy + g * uTile.zw;
            float hh = landH(wp) + lift(surfAt(wp).r) * smoothstep(400.0, 40.0, uTile.z / ${SEG}.0);
            vec3 transformed = vec3(wp.x, hh - position.y * uTile.z * 0.06, wp.y);
            vWorldP = vec3(wp.x, hh, wp.y);`)
        const fs = sh.fragmentShader, cut = '#include <lights_fragment_end>'
        sh.fragmentShader = (fs.slice(0, fs.indexOf('#include <lights_physical_fragment>')) + LIGHT + fs.slice(fs.indexOf(cut) + cut.length))
          .replace('#include <map_fragment>', /* glsl */`
            vec2 puv = (vWorldP.xz - uPhotoRect.xy) * uPhotoRect.zw;
            vec4 ph = texture2D(uPhoto, puv);
            // čistá bílá nebo průhledná = tady ostrý snímek není → základní mapa, za okrajem obzor
            vec3 wide = kindIsSnow() ? textureLod(uPhoto, puv, 5.0).rgb : ph.rgb; // v horách je bílý i sníh → rozhoduje okolí
            float miss = max(1.0 - ph.a, smoothstep(0.94, 0.985, min(wide.r, min(wide.g, wide.b)))), kind = uPhotoKind;
            vec3 raw = ph.rgb; ph.rgb = wfColor(raw, kind);
            if (miss > 0.0) {
              vec2 c = vWorldP.xz - uMap.xy; float pd = distance(vWorldP, uCam);
              vec3 fb = wfColor(textureLod(uFarPhoto, c / ${FAR.toFixed(1)} + 0.5, clamp(log2(pd / 60000.0), 0.0, 5.0)).rgb, 3.0);
              if (inMap(vWorldP.xz)) {
                vec3 b = textureLod(uBase, c * uMap.zw + 0.5, clamp(log2(pd / 9000.0), 0.0, 6.0)).rgb;
                fb = mix(wfColor(b, uBaseKind), fb, uBaseKind < 0.5 ? smoothstep(0.9, 0.96, min(b.r, min(b.g, b.b))) : 0.0);
              }
              ph.rgb = mix(ph.rgb, fb, miss);
            }
            diffuseColor.rgb = ph.rgb;`)
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness;')
          .replace('#include <normal_fragment_maps>', NORMAL + /* glsl */`
            // zblízka by byl snímek rozmazaný → jemná kresba trávy a hlíny
            float near = 1.0 - smoothstep(60.0, 900.0, wfDist), grain = 0.0;
            if (near > 0.0) {
              grain = (NOISE(13.0).b - 0.5) * 0.5;
              if (wfDist < 260.0) grain += (NOISE(2.3).b - 0.5) * 0.55 * (1.0 - smoothstep(30.0, 260.0, wfDist));
              if (wfDist < 50.0) grain += (NOISE(0.61).b - 0.5) * 0.7 * (1.0 - smoothstep(6.0, 50.0, wfDist));
              grain *= near; diffuseColor.rgb *= 1.0 + grain * (1.0 - wfWater);
            }
            // podrost: zelenohnědá tma pod stromy místo rozmazané fotky korun
            float wl = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 1.0, 0.45) * (0.012 + wl * 0.42), wfWood * mix(0.6, 0.85, 1.0 - smoothstep(500.0, 3000.0, wfDist)));
            if (uSnow > 0.0) { // sníh podle skutečné sněhové čáry
              float sn = snowAt(vWorldP.y, wfUp, NOISE(410.0).b) * (1.0 - wfWater) * (1.0 - 0.45 * wfWood);
              if (sn > 0.0) {
                float gr = NOISE(38.0).b, l0 = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
                // skály, rýhy a vyfoukaná místa ze snímku prosvítají i sněhem, jinak je plochý
                float rock = clamp(1.0 + 1.5 * dot(raw - textureLod(uPhoto, puv, 3.0).rgb, vec3(0.333)), 0.62, 1.22);
                sn *= smoothstep(0.12, 0.62, sn + (rock - 1.0) * 1.4); // okraj sněhu kopíruje skály, není rozmazaný
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.77, 0.81, 0.87) * (0.88 + 0.16 * gr) * (0.78 + 0.22 * smoothstep(0.02, 0.2, l0)) * rock * (1.0 + 0.3 * grain), sn);
                roughnessFactor = mix(roughnessFactor, 0.55, sn);
              }
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.022, 0.02) + diffuseColor.rgb * 0.12, wfWater);`)
      },
    })
    const m = new THREE.Mesh(this.geo, mat)
    m.frustumCulled = false; m.matrixAutoUpdate = false; m.receiveShadow = true
    return m
  }

  _release(n) {
    if (!n.mesh) return
    this.group.remove(n.mesh); this.pool.push(n.mesh); n.mesh = null
  }

  /** Snímek dlaždice, nebo nejbližšího předka, který už ho má. Vrací, o kolik stupňů je hrubší. */
  _photo(n) {
    const u = n.mesh.material.userData.u
    let z = n.z, x = n.x, y = n.y
    while (z >= 10) {
      const p = this.nodes.get(z * 1e14 + x * 1e7 + y)
      if (p?.tex) {
        if (u.src !== p) { u.src = p; u.uPhoto.value = p.tex; u.uPhotoRect.value.set(p.ox, p.oz, 1 / p.sx, 1 / p.sz); u.uPhotoKind.value = p.kind }
        p.seen = this.frame
        return n.z - z
      }
      z--; x >>= 1; y >>= 1
    }
    // žádný předek snímek nemá: uvnitř mapy základní, jinak obzor
    const f = this.frameOf, e = 1, inside = n.ox > -e && n.oz > -e && n.ox + n.sx < f.sx + e && n.oz + n.sz < f.sz + e
    if (u.src === inside && u.ver === this.land.farPhoto) return 9
    u.src = inside; u.ver = this.land.farPhoto
    u.uPhoto.value = inside ? this.land.basePhoto : this.land.farPhoto
    u.uPhotoKind.value = inside ? this.shared.uBaseKind.value : 3
    if (inside) u.uPhotoRect.value.set(0, 0, 1 / f.sx, 1 / f.sz)
    else u.uPhotoRect.value.set(f.cx - FAR / 2, f.cz - FAR / 2, 1 / FAR, 1 / FAR)
    return 9
  }

  _want(n, d) {
    if (n.state || n.z < 10 || !this.src.length) return
    n.state = 1; n.d = d
    this.queue.push(n)
  }

  _pump() {
    if (this.queue.length > 1) this.queue.sort((a, b) => a.d / a.size - b.d / b.size)
    while (this.loading < 14 && this.queue.length) {
      const n = this.queue.shift()
      if (n.seen < this.frame - 60) { n.state = 0; continue } // mezitím zmizela z výhledu
      this.loading++
      this._fetch(n).then(im => { this.ready.push([n, im]) }, () => { n.state = 3; this.failed++ }).finally(() => { this.loading-- })
    }
  }

  /** ImageBitmap se dekóduje mimo hlavní vlákno; do grafiky jde v _upload(). */
  async _fetch(n) {
    for (const [src, kind] of this.src) {
      try {
        const r = await fetch(src.url(n.z, n.x, n.y), { signal: AbortSignal.timeout(25000) })
        if (!r.ok) continue
        const b = await r.blob()
        if (b.size < 1900) continue // celá bílá nebo průhledná dlaždice = mimo území
        n.kind = kind
        return await createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
      } catch { /* zkusit další zdroj */ }
    }
    throw new Error('bez snímku')
  }

  /** Výšky se změnily: obálky dlaždic spočítat znovu (rect, keep viz land.js). */
  heightsChanged(r, keep) {
    for (const n of this.nodes.values()) {
      if (!touched(r, keep, n.ox, n.oz, n.ox + n.sx, n.oz + n.sz)) continue
      let lo = Infinity, hi = -Infinity
      for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) { const h = this.land.ground(n.ox + i * n.sx / 4, n.oz + j * n.sz / 4); lo = Math.min(lo, h); hi = Math.max(hi, h) }
      const pad = Math.min(400, n.size * 0.12) + 5
      n.box.min.y = lo - pad; n.box.max.y = hi + pad + 45
    }
  }

  /** Jemnost dělení; morfování na ní závisí, dlaždice se založí znovu. */
  setDetail(d) { this.detail = d; for (const n of this.nodes.values()) this._release(n) }

  /** Nahrát do grafiky nejvýš pár snímků najednou, jinak obraz cukne. */
  _upload(max = 3) {
    for (const [n, im] of this.ready.splice(0, max)) {
      const t = new THREE.Texture(im)
      t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = this.aniso
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true
      t.onUpdate = () => { im.close(); t.onUpdate = null }
      this.renderer.initTexture(t)
      n.tex = t; n.state = 2; this.loaded++
    }
  }

  get pending() { return this.queue.length + this.loading + this.ready.length }

  update(camera, heightPx) {
    this.frame++
    const cam = camera.position
    this.frustum.setFromProjectionMatrix(this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const q = this.detail
    const draw = new Set()
    const visit = (z, x, y, up, up2) => { // up2 = dlaždice o dva stupně výš
      const n = this._node(z, x, y)
      const vis = this.frustum.intersectsBox(n.box)
      const d = n.box.distanceToPoint(cam)
      n.seen = this.frame
      if (z < this.maxZoom && d < n.size * q) {
        for (let k = 0; k < 4; k++) visit(z + 1, x * 2 + (k & 1), y * 2 + (k >> 1), n, up)
        return
      }
      if (!vis) return
      this._want(n, d)
      draw.add(n)
      if (!n.mesh) this._mesh(n)
      // hodně hrubé → napřed jeden snímek pro 16 dlaždic, ať popředí nezůstane rozmazané
      if (this._photo(n) > 2 && up2) this._want(up2, up2.box.distanceToPoint(cam))
    }
    for (const [z, x, y] of this.roots) visit(z, x, y)
    for (const n of this.nodes.values()) {
      if (n.mesh && !draw.has(n)) this._release(n)
      if (n.seen < this.frame - 900 && n.state !== 1) { n.tex?.dispose(); this.nodes.delete(n.key) }
    }
    this.count = draw.size
    this._upload(); this._pump()
  }
}

/** Dlaždicový šum: RG = vektor pro normály, B = zrnitost. */
function noiseTexture() {
  const n = 256, d = new Uint8Array(n * n * 4)
  const layer = (f, seed) => {
    const g = new Float32Array(f * f)
    let s = seed
    for (let i = 0; i < g.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; g[i] = s / 4294967296 }
    return (x, y) => {
      const u = x / n * f, v = y / n * f, i = Math.floor(u), j = Math.floor(v)
      let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b)
      const q = (p, r) => g[(r % f) * f + p % f]
      return (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b
    }
  }
  const L = [0, 1, 2].map(c => [16, 32, 64, 128].map((f, i) => layer(f, 91 + c * 31 + i * 7)))
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 3; c++) {
    const l = L[c], v = c < 2 ? l[0](x, y) * 0.5 + l[1](x, y) * 0.3 + l[2](x, y) * 0.2 : l[1](x, y) * 0.25 + l[2](x, y) * 0.35 + l[3](x, y) * 0.4
    d[(y * n + x) * 4 + c] = Math.max(0, Math.min(255, (v - 0.5) * 1.5 * 255 + 128))
  }
  for (let i = 3; i < d.length; i += 4) d[i] = 255
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true
  return t
}
