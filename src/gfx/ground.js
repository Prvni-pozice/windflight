// ground.js — krajina jako strom dlaždic (CDLOD). Každá dlaždice je tatáž
// mřížka, výšky si čte ve vertex shaderu z textur; blíž ke kameře jsou
// dlaždice menší a snímek ostřejší (z10 až z19: ČÚZK, IGN, swisstopo).
// Kreslí se po instancích od nejbližší k nejvzdálenější, ať se body schované za
// kopcem vůbec nepočítají. Hustota mřížky (8, 16, 32) se řídí členitostí: rovina
// vypadá stejně i s šestnáctinou trojúhelníků.
// Kde ostrý snímek není (za hranicí), kreslí se základní snímek mapy.
//
// Lesy zvedají povrch na část výšky porostu: z dálky je vidět jejich hmota
// a zdola do nich stromy (trees.js) prorůstají.
import * as THREE from 'three'
import { FAR, touched } from './codec.js'
import { lit, GLSL_HEIGHT } from './shading.js'
import { Photos } from './photos.js'
import { LEVELS } from './levels.js'
import { IMAGERY } from '../geo.js'

const ZMIN = 9, ZMAX = 19, SEGS = [8, 16, 32], MAX = 1024 // nejvíc dlaždic na obraze od jedné hustoty
const FLOATS = 11, H = new Float64Array(25)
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
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  g.setIndex(idx)
  return g
}

const HEAD = /* glsl */`
uniform mediump sampler2DArray uPhoto; uniform sampler2D uNoise, uBase, uFarPhoto; uniform float uBaseKind;
varying highp vec2 vPuv; varying vec2 vPhoto; // místo ve snímku; vrstva (−1 = bez snímku) a druh barev
${GLSL_HEIGHT}
${LIFT}
float white(vec3 c) { return smoothstep(0.94, 0.985, min(c.r, min(c.g, c.b))); }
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

const PHOTO = /* glsl */`
  highp vec2 q = vWorldP.xz; vec2 qx = dFdx(q), qy = dFdy(q);
  float px = 0.5 * log2(abs(qx.x * qy.y - qx.y * qy.x) + 1e-7); // velikost bodu obrazu na zemi (log2 m)
  vec3 at = vec3(vPuv, max(vPhoto.x, 0.0));
  vec4 ph = texture(uPhoto, at);
  // čistá bílá nebo průhledná = tady ostrý snímek není → základní mapa, za okrajem obzor
  float miss = max(1.0 - ph.a, white(ph.rgb));
  if (miss > 0.0 && vPhoto.y > 0.5) miss = max(1.0 - ph.a, white(textureLod(uPhoto, at, 5.0).rgb)); // v horách je bílý i sníh → rozhoduje okolí
  if (vPhoto.x < -0.5) miss = 1.0;
  vec3 raw = ph.rgb; ph.rgb = wfColor(raw, vPhoto.y);
  if (miss > 0.0) {
    vec2 c = q - uMap.xy; vec3 b = vec3(0.0), fb = b; float far = 1.0;
    if (inMap(q)) {
      b = textureGrad(uBase, c * uMap.zw + 0.5, qx * uMap.zw, qy * uMap.zw).rgb; fb = wfColor(b, uBaseKind);
      far = uBaseKind < 0.5 ? smoothstep(0.9, 0.96, min(b.r, min(b.g, b.b))) : 0.0;
    }
    if (far > 0.0) {
      vec3 f = textureGrad(uFarPhoto, c / ${FAR.toFixed(1)} + 0.5, qx / ${FAR.toFixed(1)}, qy / ${FAR.toFixed(1)}).rgb;
      b = mix(b, f, far); fb = mix(fb, wfColor(f, 3.0), far);
    }
    ph.rgb = mix(ph.rgb, fb, miss); raw = mix(raw, b, miss);
  }
  diffuseColor.rgb = ph.rgb;`

// Čtení uvnitř větví mají předem daný stupeň zmenšení (textureLod, textureGrad):
// jinak je překladač pro Windows vytáhne ven a čte se všechno všude.
const NORMAL = /* glsl */`
  #define NOISE(P) textureLod(uNoise, q / P, px + 8.0 - log2(P))
  vec2 su = (q - uMap.xy) * uMap.zw + 0.5;
  float wfIn = inMap(q) ? 1.0 : 0.0, wfDist = distance(vWorldP, uCam);
  vec4 wfS = texture2D(uSurf, su) * wfIn;
  float wfWater = smoothstep(0.42, 0.6, wfS.g);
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

const DETAIL = /* glsl */`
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
      vec3 soft = miss > 0.5 ? textureLod(uBase, su, max(px + log2(float(textureSize(uBase, 0).x) * uMap.z), 0.0) + 3.0).rgb : textureLod(uPhoto, at, 3.0).rgb;
      float rock = clamp(1.0 + 1.5 * dot(raw - soft, vec3(0.333)), 0.62, 1.22);
      sn *= smoothstep(0.12, 0.62, sn + (rock - 1.0) * 1.4); // okraj sněhu kopíruje skály, není rozmazaný
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.77, 0.81, 0.87) * (0.88 + 0.16 * gr) * (0.78 + 0.22 * smoothstep(0.02, 0.2, l0)) * rock * (1.0 + 0.3 * grain), sn);
      roughnessFactor = mix(roughnessFactor, 0.55, sn);
    }
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.022, 0.02) + diffuseColor.rgb * 0.12, wfWater);`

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
    this.nodes = new Map()
    this.queue = []; this.ready = []; this.loading = 0; this.frame = 0
    this.loaded = 0; this.failed = 0
    this.frustum = new THREE.Frustum(); this._m = new THREE.Matrix4()
    this.photos = new Photos(renderer)
    this.U = {
      ...land.U, uNoise: { value: noiseTexture() }, uBaseKind: { value: land.src === 'alps' ? 3 : 0 },
      uPhoto: { value: null }, uMorph: { value: new THREE.Vector2() },
    }
    const f = this.frameOf, [x0, y0] = f.tileAt(ZMIN, f.cx - FAR / 2, f.cz - FAR / 2), [x1, y1] = f.tileAt(ZMIN, f.cx + FAR / 2, f.cz + FAR / 2)
    this.roots = []
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.roots.push([ZMIN, x, y])
    this.vis = []; this._mesh() // vrstvy pro snímky založí až setDetail()
  }

  _node(z, x, y) {
    const key = z * 1e14 + x * 1e7 + y
    let n = this.nodes.get(key)
    if (!n) {
      const { ox, oz, sx, sz } = this.frameOf.tile(z, x, y), size = Math.max(sx, sz)
      // layer = vrstva se snímkem (−1 = nemá), used = kdy byl naposledy na obraze, state: 1 = stahuje se, 2 = má, 3 = není
      n = { key, z, x, y, size, ox, oz, sx, sz, box: new THREE.Box3(), layer: -1, kind: 0, state: 0, seen: 0, used: 0, d: 0, err: 0, stale: false, up: null, up2: null }
      this._box(n); this.nodes.set(key, n)
    }
    return n
  }

  /** Obálka dlaždice podle výšek v síti 5×5 a z téhož odhad, o kolik metrů by se spletla mřížka 16×16. */
  _box(n) {
    let lo = Infinity, hi = -Infinity, c = 0, wood = 0
    for (let k = 0; k < 25; k++) {
      const x = n.ox + k % 5 * n.sx / 4, z = n.oz + (k / 5 | 0) * n.sz / 4, h = H[k] = this.land.ground(x, z)
      lo = Math.min(lo, h); hi = Math.max(hi, h); wood += this.land.trees(x, z) > 4
    }
    for (let j = 0; j < 5; j++) for (let i = 1; i < 4; i++) c += (H[j * 5 + i - 1] - 2 * H[j * 5 + i] + H[j * 5 + i + 1]) ** 2 + (H[i * 5 - 5 + j] - 2 * H[i * 5 + j] + H[i * 5 + 5 + j]) ** 2
    // podíl změřen na mapách Křemešníku, Prahy, Lysé hory a Chamonix
    n.err = Math.sqrt(c / 30) * 0.08 * 2 ** (0.4 * Math.max(0, 16 - n.z)) + (wood && wood < 25 ? 1.3 : 0) // + kraje lesa
    const pad = Math.min(400, n.size * 0.12) + 5
    n.stale = false; n.box.min.set(n.ox, lo - pad, n.oz); n.box.max.set(n.ox + n.sx, hi + pad + 45, n.oz + n.sz)
  }

  /** Nejřidší mřížka, která se od přesného tvaru nikde neliší o víc než asi bod obrazu; hustší než výšky samy nemá smysl. */
  _seg(n) {
    const may = this.tol * n.size
    if (n.err * 2.3 < may || n.size < 16 * this.step) return 0
    return n.err < may || n.size < 32 * this.step ? 1 : 2
  }

  _mesh() {
    const mat = lit(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
      key: 'terrain', uniforms: this.U, ownPosition: true, head: HEAD,
      vertHead: `attribute vec4 aTile, aRect; attribute vec3 aPhoto; varying highp vec2 vPuv; varying vec2 vPhoto; uniform vec2 uMorph; uniform vec3 uCam; uniform vec4 uMap;\n${GLSL_HEIGHT}\n${LIFT}`,
      patch(sh) {
        sh.vertexShader = sh.vertexShader
          .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
          .replace('#include <begin_vertex>', /* glsl */`
            vec2 g = position.xz;
            vec2 w0 = aTile.xy + g * aTile.zw;
            float d0 = distance(vec3(w0.x, landRough(w0), w0.y), uCam), size = max(aTile.z, aTile.w);
            g -= fract(g * aPhoto.z) / aPhoto.z * smoothstep(uMorph.x * size, uMorph.y * size, d0);
            vec2 wp = aTile.xy + g * aTile.zw;
            float hh = landH(wp);
            // les v dálce: řidší vrcholy potřebují vyhlazenou mapu, nakonec splyne s terénem
            if (d0 < 42000.0 && inMap(wp)) hh += lift(textureLod(uSurf, (wp - uMap.xy) * uMap.zw + 0.5, log2(max(d0 / 4000.0, 1.0))).r) * smoothstep(42000.0, 6000.0, d0);
            vec3 transformed = vec3(wp.x, hh - position.y * aTile.z * 0.06, wp.y);
            vWorldP = vec3(wp.x, hh, wp.y); vPuv = (wp - aRect.xy) * aRect.zw; vPhoto = aPhoto.xy;`)
        const fs = sh.fragmentShader, cut = '#include <lights_fragment_end>'
        sh.fragmentShader = (fs.slice(0, fs.indexOf('#include <lights_physical_fragment>')) + LIGHT + fs.slice(fs.indexOf(cut) + cut.length))
          .replace('#include <map_fragment>', PHOTO)
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness;')
          .replace('#include <normal_fragment_maps>', NORMAL + DETAIL)
      },
    })
    this.sets = SEGS.map(k => {
      const g = gridGeometry(k), b = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * FLOATS), FLOATS)
      b.setUsage(THREE.DynamicDrawUsage)
      g.setAttribute('aTile', new THREE.InterleavedBufferAttribute(b, 4, 0)) // roh a rozměr dlaždice
      g.setAttribute('aRect', new THREE.InterleavedBufferAttribute(b, 4, 4)) // roh a 1/rozměr snímku (může být od předka)
      g.setAttribute('aPhoto', new THREE.InterleavedBufferAttribute(b, 3, 8)) // vrstva, druh barev, polovina hustoty rodiče = mřížka, do které se přelévá
      const m = new THREE.Mesh(g, mat)
      m.frustumCulled = false; m.matrixAutoUpdate = false; m.receiveShadow = true
      this.group.add(m)
      return { m, g, b, n: 0 }
    })
  }

  /** Dlaždice, jejíž snímek se tu použije: sama, nebo nejbližší předek, který ho má. */
  _photo(n) {
    for (let { z, x, y } = n, p = n; z >= 10; p = this.nodes.get(--z * 1e14 + (x >>= 1) * 1e7 + (y >>= 1))) if (p?.layer >= 0) { p.used = this.frame; return p }
    return null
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

  /** Výšky se změnily: obálky dlaždic spočítat znovu (rect, keep viz land.js) — po troškách v update(). */
  heightsChanged(r, keep) {
    for (const n of this.nodes.values()) if (touched(r, keep, n.ox, n.oz, n.ox + n.sx, n.oz + n.sz)) n.stale = true
  }

  /** Stupeň kvality se pozná podle jemnosti dělení (detail v levels.js). */
  setDetail(d) {
    const L = Object.values(LEVELS).find(l => l.detail === d)
    this.detail = d // dlaždice se dělí, když je blíž než detail × její velikost
    // vzdálenost v násobcích velikosti, na které se má dlaždice už krýt s hrubší sousední mřížkou
    this.U.uMorph.value.set(2 * d * 0.72, 2 * d * 0.97)
    const keep = [...this.nodes.values()].filter(n => n.layer >= 0).sort((a, b) => b.used - a.used)
    this.photos.resize(L.tiles, L.aniso, keep); this.U.uPhoto.value = this.photos.tex
    for (const n of keep) if (n.layer < 0) n.state = 0
  }

  /**
   * Uvolnit vrstvu jednoho snímku; false = všechny jsou právě na obraze. Napřed ty, ke
   * kterým se dělení už nedostane, pak ten, co ze záběru zmizel nejpozději: v kroužení se
   * na něj dojde nejdýl. (Nejdéle nepoužitý je v kruhu zrovna ten, který přijde na řadu.)
   */
  _evict() {
    let o = null, best = -Infinity
    for (const n of this.nodes.values()) {
      if (n.layer < 0 || n.used >= this.frame - 1) continue
      const k = n.seen < this.frame - 1 ? 1e9 - n.used : n.used < this.frame - 40 ? n.used : -n.used // těsně za okrajem až nakonec, pohled se kýve
      if (k > best) { best = k; o = n }
    }
    if (!o) return false
    this.photos.free.push(o.layer); o.layer = -1; o.state = 0
    return true
  }

  /** Nahrát do grafiky nejvýš pár snímků najednou, jinak obraz cukne. */
  _upload(max = 3) {
    for (const [n, im] of this.ready.splice(0, max)) {
      if (this.nodes.get(n.key) === n && (this.photos.free.length || this._evict())) { n.layer = this.photos.put(im); n.used = this.frame; n.state = 2; this.loaded++ } else n.state = 3
      im.close()
    }
  }

  get pending() { return this.queue.length + this.loading + this.ready.length }
  get count() { return this.vis.length }

  update(camera, heightPx) {
    this.frame++
    const cam = camera.position, q = this.detail, vis = this.vis
    this.tol = 1.25 * 2 / (camera.projectionMatrix.elements[5] * heightPx) * q // bod obrazu na nejbližším místě dlaždice, díl její velikosti
    this.step = this.land.fineStep || 6
    this.frustum.setFromProjectionMatrix(this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    vis.length = 0
    let fix = 30
    const visit = (z, x, y, up, up2) => { // up2 = dlaždice o dva stupně výš
      const n = this._node(z, x, y)
      n.seen = this.frame
      if (n.stale && fix-- > 0) this._box(n)
      const d = n.box.distanceToPoint(cam)
      if (z < ZMAX && d < n.size * q) {
        for (let k = 0; k < 4; k++) visit(z + 1, x * 2 + (k & 1), y * 2 + (k >> 1), n, up)
        return
      }
      if (!this.frustum.intersectsBox(n.box)) return
      this._want(n, d); n.d = d; n.up = up; n.up2 = up2; vis.push(n)
    }
    for (const [z, x, y] of this.roots) visit(z, x, y)
    vis.sort((a, b) => a.d - b.d)
    for (const t of this.sets) t.n = 0
    for (const n of vis) {
      const p = this._photo(n), t = this.sets[this._seg(n)], a = t.b.array
      if (t.n === MAX) continue
      let o = t.n++ * FLOATS
      a[o++] = n.ox; a[o++] = n.oz; a[o++] = n.sx; a[o++] = n.sz
      a[o++] = p ? p.ox : 0; a[o++] = p ? p.oz : 0; a[o++] = p ? 1 / p.sx : 0; a[o++] = p ? 1 / p.sz : 0
      a[o++] = p ? p.layer : -1; a[o++] = p ? p.kind : 0; a[o] = SEGS[n.up ? this._seg(n.up) : 2] / 2
      // hodně hrubé → napřed jeden snímek pro 16 dlaždic, ať popředí nezůstane rozmazané
      if (n.up2 && (!p || n.z - p.z > 2)) this._want(n.up2, n.up2.box.distanceToPoint(cam))
    }
    for (const t of this.sets) { t.g.instanceCount = t.n; t.m.visible = t.n > 0; t.b.clearUpdateRanges(); t.b.addUpdateRange(0, t.n * FLOATS); t.b.needsUpdate = true }
    if (this.frame % 60 === 0) {
      for (const n of this.nodes.values()) if (n.seen < this.frame - 900 && n.state !== 1 && n.layer < 0) this.nodes.delete(n.key)
    }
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
