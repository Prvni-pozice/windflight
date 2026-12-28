// trees.js — les ze skutečných dat: kde model povrchu ČÚZK vidí porost,
// tam stojí stromy té výšky, a barvu mají z leteckého snímku.
// Blízko kamery jsou prostorové (smrk, listnáč), dál obrázky předkreslené
// z téhož modelu ze čtyř výšek pohledu, ještě dál stačí zvednutý terén.
//
// Obrázky jsou nejdražší část celého obrazu: les je hustý a šikmý pohled jím
// prochází desítkami vrstev. Proto jsou oříznuté těsně na korunu, spodek
// schovaný pod zvednutým lesem se nekreslí, s dálkou stromů plynule ubývá
// (zbylé se rozšíří) a světlo se počítá jednou na strom, ne v každém bodě.
import * as THREE from 'three'
import { lit, U, GLSL_LIGHT } from './shading.js'
import { CANOPY_LIFT } from './ground.js'
import { touched } from './codec.js'

const CH = 256, N = 41, ST = CH / N // blok v metrech, sazenic na stranu
const SUB = 4, CELL = CH / SUB // blízké stromy se zapínají po čtvercích 64 m
const M = 3 // z kolika okolních sazenic se zjišťuje, co je schované pod zvednutým lesem
const RY = 1024, RH = 64, RT = 1.25 // rozsahy uložených výšek (m) a barev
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
      const t = k / (tiers - 1), y = 0.1 + t * 0.84, L = (1 - t) ** 0.82 * 0.185 + 0.03, n = Math.round((t > 0.8 ? 5 : 6) * dense)
      for (let i = 0; i < n; i++) {
        const a = (i + (k % 2) * 0.5 + r() * 0.35) / n * 6.283, l = L * (0.85 + r() * 0.3), dx = Math.cos(a), dz = Math.sin(a), w = l * 0.62
        const drop = -0.16 - 0.38 * (1 - t) + (t > 0.85 ? 0.5 : 0), side = V(-dz, 0, dx), tip = V(dx * l, y + drop * l, dz * l), root = V(0, y + l * 0.12, 0)
        const no = V(dx * 0.75, 0.62, dz * 0.75).normalize(), nl = no.clone().addScaledVector(side, -0.55).normalize(), nr = no.clone().addScaledVector(side, 0.55).normalize()
        quad([root.clone().addScaledVector(side, -w * 0.55), root.clone().addScaledVector(side, w * 0.55), tip.clone().addScaledVector(side, w), tip.clone().addScaledVector(side, -w)], [nl, nr, nr, nl], [[0, 1], [0.5, 1], [0.5, 0], [0, 0]], [0.42, 0.42, 1, 1])
      }
    }
    for (let i = 0; i < 2; i++) { const a = i * 1.57, d = V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.02), n = V(-d.z * 40, 0.6, d.x * 40); quad([d.clone().negate().setY(0.8), d.clone().setY(0.8), d.clone().setY(1), d.clone().negate().setY(1)], [n, n, n, n], [[0.1, 1], [0.4, 1], [0.4, 0], [0.1, 0]], [0.75, 0.75, 1, 1]) }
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
  // kmen a každá druhá plocha napřed: do mapy stínů stačí ty (viz _cell), koruna je i tak neprůhledná
  const first = q => q < 30 || (q / 6 & 1), half = I.filter((_, q) => first(q))
  I.push(...half, ...I.filter((_, q) => !first(q))); I.splice(0, I.length / 2)
  const g = new THREE.BufferGeometry(); g.userData.cast = half.length
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I)
  return g
}

const FR = 4, PX = 256, HALF = 0.56 // snímků (0°, 30°, 60°, 90°), rozlišení, polovina záběru
// Barva kresby je skoro jen odstín jasu → ukládá se jas a zbytek textury nese
// normálu. V jasu je i šero dole mezi stromy (podle výšky na stromě, ne podle
// místa v obrázku): shora tak má každá koruna světlý vršek a tmavý okraj.
const HUE = ['0.42, 1.0, 0.29', '0.534, 1.0, 0.15']

/** Předkreslí oba stromy ze čtyř výšek: R = jas, GB = normála, A = krytí. */
function bakeImpostors(renderer, geos, map) {
  const rt = new THREE.WebGLRenderTarget(PX * FR, PX * 2, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.SRGBColorSpace })
  const cam = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0.1, 10)
  const old = { rt: renderer.getRenderTarget(), c: renderer.getClearColor(new THREE.Color()), a: renderer.getClearAlpha(), tm: renderer.toneMapping, ac: renderer.autoClear }
  renderer.toneMapping = THREE.NoToneMapping
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, vertexColors: true, uniforms: { map: { value: map } },
    vertexShader: 'varying vec2 vUv; varying vec3 vN, vC; void main(){ vUv = uv; vC = color * mix(0.5, 1.05, smoothstep(0.2, 0.9, position.y)); vN = normalMatrix * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; varying vec3 vN, vC; uniform sampler2D map; void main(){ vec4 t = texture2D(map, vUv); if (t.a < 0.4) discard; gl_FragColor = vec4(t.g * vC.g, normalize(vN).xy * 0.5 + 0.5, 1.0); }',
  })
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.autoClear = false
  geos.forEach((g, k) => {
    const sc = new THREE.Scene(); sc.add(new THREE.Mesh(g, mat))
    for (let f = 0; f < FR; f++) {
      const e = f * Math.PI / 6 * 0.9999
      cam.position.set(0, 0.5 + Math.sin(e) * 4, Math.cos(e) * 4); cam.up.set(0, Math.cos(e), -Math.sin(e)); cam.lookAt(0, 0.5, 0); cam.updateMatrixWorld()
      rt.viewport.set(f * PX, k * PX, PX, PX); rt.scissor.set(f * PX, k * PX, PX, PX); rt.scissorTest = true
      renderer.setRenderTarget(rt); renderer.render(sc, cam)
    }
  })
  mat.dispose(); renderer.autoClear = old.ac
  renderer.setRenderTarget(old.rt); renderer.setClearColor(old.c, old.a); renderer.toneMapping = old.tm
  return rt.texture
}

/** Kam v každém snímku strom doopravdy sahá: půlšířka, dolů, nahoru (ve výškách stromu). */
function boxes(geos) {
  return geos.flatMap(g => Array.from({ length: FR }, (_, f) => {
    const p = g.attributes.position.array, c = Math.cos(f * Math.PI / 6), s = Math.sin(f * Math.PI / 6), b = new THREE.Vector3()
    for (let i = 0; i < p.length; i += 3) { const v = (p[i + 1] - 0.5) * c - p[i + 2] * s; b.set(Math.max(b.x, Math.abs(p[i])), Math.max(b.y, -v), Math.max(b.z, v)) }
    return b
  }))
}

// Kolik stromů v dálce d zbývá (podíl) — stejně v shaderu i při počítání, kolik jich kreslit.
const FADE = 0.12 // v jakém rozmezí strom dorůstá
const SPRUCE = 0.6 // smrky jsou úzké: ubývá jich pomaleji, jinak by se z jejich špiček staly chuchvalce
const keepAt = (d, thin, far) => Math.max(1, d / thin) ** -1.2 * (1 - smooth01((d / far - 0.85) / 0.15))
const PLACE = /* glsl */`
attribute vec4 aPos, aTint, aInfo; // místo a výška | barva | pořadí, listnáč, schovaný spodek, náhoda
uniform vec4 uNear; // odkud se měří vzdálenost, do jaké dálky jsou stromy prostorové
vec3 treeBase() { return modelMatrix[3].xyz + (aPos.xyz - vec3(0.5, 0.0, 0.5)) * vec3(${CH}.0, ${RY}.0, ${CH}.0); }
float treeH() { return aPos.w * ${RH}.0; }
bool isNear(vec3 b, float h) { return distance(b + vec3(0.0, h * 0.5, 0.0), uNear.xyz) < uNear.w * (0.85 + 0.15 * aInfo.w); } // přechod je rozptýlený, ne kruh`

const farVertex = p => /* glsl */`
#include <common>
#define ENVMAP_TYPE_CUBE_UV
#define CUBEUV_TEXEL_WIDTH ${(1 / (3 * Math.max(p.envMapCubeUVHeight / 4, 112))).toFixed(9)}
#define CUBEUV_TEXEL_HEIGHT ${(1 / p.envMapCubeUVHeight).toFixed(9)}
#define CUBEUV_MAX_MIP ${(Math.log2(p.envMapCubeUVHeight) - 2).toFixed(1)}
#include <cube_uv_reflection_fragment>
uniform sampler2D envMap; uniform float envMapIntensity;
uniform float uFar, uThin, uPx; uniform vec3 uBox[${FR * 2}];
flat varying vec3 vL; flat varying vec4 vTint, vF, vG; varying vec3 vAmb, vUvY;
${GLSL_LIGHT}
${PLACE}
void main() {
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // nekreslit
  vec3 b = treeBase(); float h = treeH(), d = distance(b + vec3(0.0, h * 0.5, 0.0), uCam);
  float k = pow(max(1.0, d / uThin), -1.2), keep = k * (1.0 - smoothstep(0.85, 1.0, d / uFar));
  float grow = min(1.0, (keep * ${(1 + FADE).toFixed(2)} - aInfo.x) / ${FADE}), kind = min(1.0, k / mix(${SPRUCE}, 1.0, aInfo.y));
  if (grow <= 0.0 || isNear(b, h)) return;
  h *= grow;
  vec3 c = b + vec3(0.0, h * 0.5, 0.0), to = normalize(uCam - c);
  { // mimo záběr → dál nepočítat
    vec4 s = projectionMatrix * viewMatrix * vec4(c, 1.0);
    if (any(greaterThan(abs(s.xy), s.w + 1.3 * h * (1.0 + vec2(projectionMatrix[0][0], projectionMatrix[1][1]))))) return;
  }
  vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), to) + vec3(1e-5, 0.0, 0.0)), up = cross(to, r);
  // dva sousední snímky podle výšky pohledu, většinou stačí jeden
  float fr = clamp(asin(clamp(to.y, 0.0, 1.0)) / 0.5236, 0.0, 2.999), f = floor(fr), m = smoothstep(0.25, 0.75, fr - f);
  if (m >= 1.0) { f += 1.0; m = 0.0; }
  int id = int(f) + (aInfo.y > 0.5 ? ${FR} : 0);
  float px = d * uPx / projectionMatrix[1][1] / h; // bod obrazovky ve výškách stromu
  vec3 box = min((m > 0.0 ? max(uBox[id], uBox[id + 1]) : uBox[id]) + px * 0.7, vec3(${HALF}));
  // celý strom se posune ke kameře po paprsku pohledu: shora je vidět vršek koruny, ne řez v půlce výšky
  float lift = 0.38 * to.y;
  float low = max(-box.y, (aInfo.z / grow - 0.5 - lift * to.y) / max(up.y, 0.02)); // spodek pod zvednutým lesem
  if (low >= box.z) return;
  vec2 v = vec2(position.x * box.x, position.y < 0.0 ? low : box.z), q = v * ${(0.5 / HALF).toFixed(5)} + 0.5;
  float side = aInfo.w > 0.5 ? -1.0 : 1.0; q.x = (q.x - 0.5) * side + 0.5;
  vec3 P = c + (r * v.x * pow(kind, -0.33) + up * v.y) * h;
  P += normalize(uCam - P) * lift * h;
  gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.0);
  float lod = px * ${(PX / 2 / HALF).toFixed(1)}; // bodů obrázku na bod obrazovky
  vF = vec4(m, clamp(log2(lod) - 0.6, 0.0, 5.0), 0.42 / (1.0 + 0.32 * min(lod * 0.5, 8.0)), aInfo.y);
  vUvY = vec3((f + q.x) / ${FR}.0, (aInfo.y + q.y) * 0.5, q.y);
  // stín mraků a krajiny je na celém stromě stejný, světlo oblohy se mění jen zvolna
  float sun = cloudShade(c) * landShade(c + vec3(uSunDir.x, 0.0, uSunDir.z) * 14.0);
  vG = vec4(sun, 0.3 * pow(max(0.0, -dot(to, uSunDir)), 3.0), snowAt(b.y + h * 0.5, 1.0, 0.5), side);
  vL = vec3(dot(uSunDir, r), dot(uSunDir, up), dot(uSunDir, to));
  vAmb = textureCubeUV(envMap, normalize(r * position.x * 0.45 + up * position.y * 0.45 + to * 0.8 + vec3(0.0, 0.3, 0.0)), 1.0).rgb * envMapIntensity;
  vTint = vec4(aTint.rgb * ${RT} * (aInfo.y > 0.5 ? vec3(${HUE[1]}) : vec3(${HUE[0]})) * (1.0 + mix(0.5, 0.2, aInfo.y) * (1.0 - kind) * (1.0 - 0.8 * vG.z)), to.y); // v řidší výsadbě je víc vidět na tmavé spodky
}`
const farFragment = /* glsl */`
#include <common>
struct DirectionalLight { vec3 direction; vec3 color; };
uniform DirectionalLight directionalLights[NUM_DIR_LIGHTS];
uniform sampler2D uAtlas;
flat varying vec3 vL; flat varying vec4 vTint, vF, vG; varying vec3 vAmb, vUvY;
void main() {
  vec4 t = textureLod(uAtlas, vUvY.xy, vF.y);
  if (vF.x > 0.0) t = mix(t, textureLod(uAtlas, vUvY.xy + vec2(${(1 / FR).toFixed(2)}, 0.0), vF.y), vF.x);
  if (t.a < vF.z) discard;
  t.rgb /= max(t.a, 0.05);
  vec3 alb = vTint.rgb * t.r;
  alb = mix(alb, vec3(0.115, 0.095, 0.08) * (0.4 + 2.2 * t.r), vG.z * vF.w); // v zimě listnáče bez listí
  alb = mix(alb, vec3(0.56, 0.60, 0.66), vG.z * (0.05 + 0.5 * smoothstep(0.35, 0.95, vUvY.z) * smoothstep(0.06, 0.3, t.r)) * (1.0 - 0.55 * vF.w));
  // listí není hladká koule: okraj koruny nesmí zčernat
  vec2 n = t.gb * 2.0 - 1.0; n.x *= vG.w;
  vec3 N = vec3(n * 0.62, sqrt(max(0.0, 1.0 - dot(n, n))) * 0.6 + 0.4);
  N = normalize(N + 0.3 * vec3(0.0, sqrt(max(0.0, 1.0 - vTint.w * vTint.w)), vTint.w));
  float ndl = max(0.0, dot(N, vL)) * RECIPROCAL_PI;
  // 0,018 = odlesk drsného povrchu; dohromady vyjde totéž co MeshStandardMaterial, jen bez pěti čtení textur
  vec3 amb = vAmb * alb;
  amb = mix(dot(amb, vec3(0.3, 0.6, 0.1)) * vec3(1.06, 1.0, 0.9), amb, 0.4) + vAmb * 0.018;
  gl_FragColor = vec4(directionalLights[0].color * vG.x * (alb * (ndl + vG.y) + ndl * 0.018) + amb, 1.0);
}`

/** Matný povrch: odlesk nahradí stálé 1,8 %. Vyjde totéž, jen o čtyři čtení textur na bod levněji. */
const matte = s => s
  .replace('#include <lights_physical_pars_fragment>', /* glsl */`#include <lights_physical_pars_fragment>
    #undef RE_Direct
    #undef RE_IndirectSpecular
    #define RE_Direct(light, p, n, v, c, m, r) { vec3 e = saturate(dot(n, light.direction)) * light.color * RECIPROCAL_PI; r.directDiffuse += e * m.diffuseContribution; r.directSpecular += e * 0.018; }`)
  .replace('#include <lights_fragment_end>', 'irradiance += iblIrradiance; reflectedLight.indirectSpecular += iblIrradiance * RECIPROCAL_PI * 0.018;\n#include <lights_fragment_end>')

export class Trees {
  constructor(scene, world, renderer) { // world = Land
    this.world = world; this.renderer = renderer; this.radius = 2400; this.nearR = 130
    this.chunks = new Map(); this.todo = []; this.job = null
    this.at = new THREE.Vector3(1e9, 0, 0) // odkud se naposled hledalo, které bloky chybí
    scene.add(this.group = new THREE.Group(), this.nearGroup = new THREE.Group())
    this.near = [this.nearGroup]
    const map = foliageTexture()
    this.geos = [treeGeometry(0), treeGeometry(1)]
    this.uNear = { value: new THREE.Vector4(0, 0, 0, 0) }; this.uFar = { value: 2400 }; this.uThin = { value: 500 }; this.uPx = { value: 0.002 }

    // ── vzdálené stromy ── z MeshStandardMaterial zbylo jen napojení na slunce a oblohu
    this.quad = new THREE.PlaneGeometry(2, 2)
    this.farMat = new THREE.MeshStandardMaterial()
    const uniforms = { uAtlas: { value: bakeImpostors(renderer, this.geos, map) }, uBox: { value: boxes(this.geos) }, uNear: this.uNear, uFar: this.uFar, uThin: this.uThin, uPx: this.uPx }
    this.farMat.onBeforeCompile = sh => { Object.assign(sh.uniforms, U, uniforms); sh.vertexShader = farVertex(sh); sh.fragmentShader = farFragment }
    this.farMat.customProgramCacheKey = () => 'treefar'

    // ── blízké stromy ──
    const stand = sh => { // posadit strom na místo, otočit a dát mu šířku
      sh.uniforms.uNear = this.uNear
      sh.vertexShader = PLACE + '\n' + sh.vertexShader
        .replace('void main() {', 'void main() {\n vec3 tb = treeBase(); float th = treeH(), ta = aInfo.w * 6.2832; mat2 tr = mat2(cos(ta), -sin(ta), sin(ta), cos(ta));')
        .replace('#include <begin_vertex>', /* glsl */`
          vec3 transformed = position * th; transformed.xz = tr * transformed.xz * (0.88 + 0.25 * fract(aInfo.w * 7.3));
          transformed = tb - modelMatrix[3].xyz + (isNear(tb, th) ? transformed : vec3(0.0));`)
        .replace('#include <defaultnormal_vertex>', 'objectNormal.xz = tr * objectNormal.xz;\n#include <defaultnormal_vertex>')
        .replace('#include <color_vertex>', `#include <color_vertex>\n vBare = vec3(aInfo.y, color.g, position.y); vColor.rgb *= aTint.rgb * ${RT};`)
    }
    this.nearMat = lit(new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }), {
      key: 'treenear', vertHead: 'varying vec3 vBare;', head: 'varying vec3 vBare;', back: 0.3, land: 'landShade(vWorldP + vec3(uSunDir.x, 0.0, uSunDir.z) * 8.0)',
      patch(sh) { // plochy listí mají světlo podle tvaru koruny, ne podle natočení
        stand(sh)
        sh.fragmentShader = matte(sh.fragmentShader).replace('#include <normal_fragment_begin>', /* glsl */`vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;
          // v zimě totéž co farFragment, ať strom na přechodu nezmění barvu: listnáče bez listí, na smrcích sníh hlavně nahoře
          float sn = snowAt(vWorldP.y, 1.0, 0.5), br = sampledDiffuseColor.g * vBare.y;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.115, 0.095, 0.08) * (0.4 + 2.2 * br), sn * vBare.x);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.60, 0.66), sn * (0.05 + 0.5 * smoothstep(0.35, 0.95, vBare.z) * smoothstep(0.06, 0.3, br)) * (1.0 - 0.55 * vBare.x));`)
      },
    })
    this.castMat = new THREE.MeshDepthMaterial({ map, alphaTest: 0.4 })
    this.castMat.onBeforeCompile = stand; this.castMat.customProgramCacheKey = () => 'treecast'
    this.block = [] // místa bez stromů (dráha): {x, z, dx, dz, a, b}
  }

  setQuality(radius, nearR) { this.radius = this.uFar.value = radius; this.uThin.value = radius * 0.22; this.nearR = nearR; this.at.x = 1e9 }

  /** Vysadit blok; po každém řádku se vrátí, ať se práce dá rozložit do víc snímků. */
  *_make(i0, j0) {
    const w = this.world, X0 = i0 * CH, Z0 = j0 * CH, W = N + 2 * M, c = [0, 0, 0]
    // napřed výška zvednutého povrchu i kousek za okrajem bloku
    const top = new Float32Array(W * W).fill(-1e9), px = new Float32Array(W * W), pz = new Float32Array(W * W), py = new Float32Array(W * W), pt = new Float32Array(W * W)
    const order = []; let lo = Infinity, hi = -Infinity, n = 0
    for (let j = 0; j < W; j++) {
      for (let i = 0; i < W; i++) {
        const a = i0 * N + i - M, b = j0 * N + j - M, q = j * W + i
        const x = px[q] = X0 + (i - M + 0.12 + 0.76 * rnd(a, b, 1)) * ST, z = pz[q] = Z0 + (j - M + 0.12 + 0.76 * rnd(a, b, 2)) * ST, t = w.trees(x, z)
        if (t < 2.6) continue
        const y = py[q] = w.ground(x, z) - 0.2
        top[q] = y + t * CANOPY_LIFT * smooth01((t - 3) / 7)
        if (i < M || j < M || i >= N + M || j >= N + M) continue
        if (this.block.some(k => { const u = x - k.x, v = z - k.z; return Math.abs(u * k.dx + v * k.dz) < k.a && Math.abs(u * k.dz - v * k.dx) < k.b })) continue
        pt[q] = t; n++; lo = Math.min(lo, y); hi = Math.max(hi, y)
        const f = a * 0.7548776662 + b * 0.569840291, leaf = rnd(a, b, 3) > w.conifer(x, z) * 1.25 - 0.08
        // pořadí, v jakém stromy s dálkou mizí: rovnoměrně po ploše, ať nevznikají díry
        order.push(Math.floor(((f - Math.floor(f)) * 0.8 + 0.2 * rnd(a, b, 6)) * (leaf ? 1 : SPRUCE) * 1e6) * 8192 + q * 2 + leaf)
      }
      yield
    }
    if (!n) return { mesh: null }
    order.sort((a, b) => a - b)
    const pos = new Uint16Array(n * 4), tint = new Uint8Array(n * 4), info = new Uint8Array(n * 4)
    for (let k = 0; k < n; k++) {
      if (k % 64 === 63) yield
      const leaf = order[k] % 2, q = (order[k] % 8192) >> 1, i = q % W, j = q / W | 0, a = i0 * N + i - M, b = j0 * N + j - M, x = px[q], z = pz[q], t = pt[q], o = k * 4
      const h = Math.min(38, t * (0.98 + 0.34 * rnd(a, b, 4))) + 0.8
      w.tint(x, z, c)
      { const g = (c[0] + 2 * c[1] + c[2]) / 4; for (let q = 0; q < 3; q++) c[q] = g + (c[q] - g) * 0.7 }
      const l = (c[0] + c[1] * 2 + c[2]) / 4 + 1, v = 0.82 + 0.4 * rnd(a, b, 5), lum = Math.min(1.6, Math.max(0.75, l / 62)) * v
      // z fotky jen odstín a trochu jasu; jehličnany do modra, listnáče do žluta
      const m = lum * (leaf ? 0.37 : 0.53) * 255 / RT, C = u => m * (0.55 + 0.45 * u / l)
      tint[o] = Math.min(255, C(c[0]) * 0.86); tint[o + 1] = Math.min(255, C(c[1]) * (leaf ? 0.82 : 0.9)); tint[o + 2] = Math.min(255, C(c[2]) * (leaf ? 1.2 : 0.76))
      let s = Infinity
      for (let v = -M; v <= M; v++) for (let u = -M; u <= M; u++) s = Math.min(s, top[q + v * W + u])
      pos[o] = (x - X0) / CH * 65535; pos[o + 1] = (py[q] - lo) / RY * 65535; pos[o + 2] = (z - Z0) / CH * 65535; pos[o + 3] = h / RH * 65535
      info[o] = Math.floor(order[k] / 8192) / 1e6 * 255; info[o + 1] = leaf * 255; info[o + 2] = Math.max(0, Math.min(1, (s - 1 - py[q]) / h)) * 255; info[o + 3] = rnd(a, b, 7) * 255
    }
    const c0 = { i: i0, j: j0, n, lo, hi: hi + 40, pos, tint, info, cells: null }
    c0.box = new THREE.Box3(new THREE.Vector3(X0 - 10, lo, Z0 - 10), new THREE.Vector3(X0 + CH + 10, hi + 40, Z0 + CH + 10))
    c0.mesh = this._mesh(c0, this.quad, pos, tint, info, new THREE.Sphere(new THREE.Vector3(0, (hi - lo) / 2 + 12, 0), Math.hypot(CH * 0.72, (hi - lo) / 2 + 24)), this.farMat)
    c0.mesh.frustumCulled = false // hlídá si to update() přesnějším kvádrem
    this.group.add(c0.mesh)
    return c0
  }

  /** Tvar + data stromů. Počátek je uprostřed bloku: podle něj three.js řadí odpředu dozadu. */
  _mesh(c, shape, pos, tint, info, sphere, mat) {
    const g = new THREE.InstancedBufferGeometry()
    g.index = shape.index; Object.assign(g.attributes, shape.attributes)
    g.setAttribute('aPos', new THREE.InstancedBufferAttribute(pos, 4, true)); g.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 4, true)); g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4, true))
    g.instanceCount = pos.length / 4; g.boundingSphere = sphere
    const m = new THREE.Mesh(g, mat)
    m.position.set((c.i + 0.5) * CH, c.lo, (c.j + 0.5) * CH); m.updateMatrix(); m.matrixAutoUpdate = false
    return m
  }

  /** Uvolnit jen vlastní data; tvar stromu je společný všem blokům. */
  _drop(m) {
    m.removeFromParent()
    for (const k in m.geometry.attributes) if (k[0] !== 'a') delete m.geometry.attributes[k]
    m.geometry.index = null; m.geometry.dispose()
  }

  _remove(c) { if (c.mesh) this._drop(c.mesh); this._clear(c) }
  _clear(c) { c.cells?.forEach(q => q.meshes?.forEach(m => this._drop(m))); c.cells = null }

  /** Rozdělit stromy bloku do čtverců (pořadí v datech je kvůli ubývání s dálkou promíchané). */
  _split(c) {
    const s = SUB / 65536
    c.cells = Array.from({ length: SUB * SUB }, () => ({ lists: [[], []], meshes: null }))
    for (let k = 0; k < c.n * 4; k += 4) c.cells[(c.pos[k + 2] * s | 0) * SUB + (c.pos[k] * s | 0)].lists[c.info[k + 1] ? 1 : 0].push(k)
  }

  /** Prostorové stromy čtverce q: postaví se, až když jsou poprvé potřeba, a pak se už jen zapínají. */
  _cell(c, q) {
    return c.cells[q].lists.map((L, t) => {
      if (!L.length) return null
      const pick = a => { const o = new a.constructor(L.length * 4); L.forEach((k, i) => { for (let u = 0; u < 4; u++) o[i * 4 + u] = a[k + u] }); return o }
      const pos = pick(c.pos); let lo = Infinity, hi = 0
      for (let k = 0; k < pos.length; k += 4) { const y = pos[k + 1] / 65535 * RY; lo = Math.min(lo, y); hi = Math.max(hi, y + pos[k + 3] / 65535 * RH) }
      const m = this._mesh(c, this.geos[t], pos, pick(c.tint), pick(c.info), new THREE.Sphere(new THREE.Vector3(((q % SUB) + 0.5) * CELL - CH / 2, (lo + hi) / 2, ((q / SUB | 0) + 0.5) * CELL - CH / 2), Math.hypot(CELL * 0.71 + 5, (hi - lo) / 2)), this.nearMat)
      m.receiveShadow = true; m.customDepthMaterial = this.castMat
      m.userData.box = new THREE.Box3(new THREE.Vector3(c.i * CH + (q % SUB) * CELL - 5, lo + c.lo, c.j * CH + (q / SUB | 0) * CELL - 5), new THREE.Vector3(c.i * CH + (q % SUB + 1) * CELL + 5, hi + c.lo, c.j * CH + ((q / SUB | 0) + 1) * CELL + 5))
      m.onBeforeShadow = () => { m.geometry.drawRange.count = this.geos[t].userData.cast }
      m.onAfterShadow = () => { m.geometry.drawRange.count = Infinity }
      this.nearGroup.add(m)
      return m
    }).filter(Boolean)
  }

  /** Které bloky chybí nebo jsou zastaralé, od nejbližšího; vzdálené zahodit. */
  _plan(cam) {
    this.at.copy(cam); this.todo.length = 0
    const ci = Math.floor(cam.x / CH), cj = Math.floor(cam.z / CH), R = Math.ceil(this.radius / CH) + 1
    const agl = cam.y - this.world.ground(cam.x, cam.z), reach = Math.sqrt(Math.max(0, this.radius ** 2 - Math.max(0, agl - 200) ** 2)) // z výšky se kruh zmenší
    if (reach > 0) for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
      const d = Math.hypot((i + 0.5) * CH - cam.x, (j + 0.5) * CH - cam.z)
      if (d > reach + CH * 0.85) continue
      const c = this.chunks.get(key(i, j))
      if (!c || c.stale) this.todo.push([c ? d + 300 : d, i, j]) // chybějící mají přednost před přesazením
    }
    this.todo.sort((a, b) => b[0] - a[0])
    for (const [k, c] of this.chunks) if (Math.hypot((c.i + 0.5) * CH - cam.x, (c.j + 0.5) * CH - cam.z) > this.radius + CH * 3) { this._remove(c); this.chunks.delete(k) }
  }

  /** @param budget 2 = za letu (nejvýš pár milisekund na snímek), víc = za menu; view = záběr (Frustum) */
  update(cam, budget = 2, view = null) {
    if (this.at.distanceToSquared(cam) > 1600) this._plan(cam)
    const t0 = performance.now(), lim = budget < 5 ? 1.5 : 25
    while ((this.job || this.todo.length) && performance.now() - t0 < lim) {
      if (!this.job) { const [, i, j] = this.todo.pop(); this.job = { i, j, run: this._make(i, j) } }
      const r = this.job.run.next()
      if (!r.done) continue
      const { i, j } = this.job, k = key(i, j), old = this.chunks.get(k); if (old) this._remove(old)
      this.chunks.set(k, { ...r.value, i, j }); this.job = null
    }

    this.uPx.value = 2 / this.renderer.domElement.height; this.uNear.value.set(cam.x, cam.y, cam.z, this.nearR)
    const far = this.radius, thin = this.uThin.value
    for (const c of this.chunks.values()) {
      if (!c.mesh) continue
      const x = cam.x - c.i * CH, z = cam.z - c.j * CH, d = Math.hypot(out(x, 0, CH), out(cam.y, c.lo, c.hi), out(z, 0, CH))
      if (c.mesh.visible = d < far && (!view || view.intersectsBox(c.box))) c.mesh.geometry.instanceCount = below(c.info, c.n, keepAt(d, thin, far) * (1 + FADE) * 255)
      if (d < this.nearR && !c.cells) this._split(c)
      if (d > this.nearR + CH) this._clear(c)
      for (let q = 0; c.cells && q < SUB * SUB; q++) {
        const a = (q % SUB) * CELL, b = (q / SUB | 0) * CELL, e = c.cells[q]
        const on = d < this.nearR && Math.hypot(out(x, a, a + CELL), out(cam.y, c.lo, c.hi), out(z, b, b + CELL)) < this.nearR
        if (on) e.meshes ??= this._cell(c, q)
        e.meshes?.forEach(m => { m.visible = on })
      }
    }
    return !this.job && !this.todo.length
  }

  /** Do mapy stínů jen čtverce, které do ní sahají. @param hit(box) */
  castNear(hit) { for (const m of this.nearGroup.children) m.castShadow = m.visible && hit(m.userData.box) }

  /** Krajina se v obdélníku změnila (null = všude) → stromy se tam přesadí. */
  changed(r, keep) {
    const hit = (i, j) => touched(r, keep, i * CH, j * CH, (i + 1) * CH, (j + 1) * CH)
    for (const c of this.chunks.values()) if (hit(c.i, c.j)) c.stale = true
    if (this.job && hit(this.job.i, this.job.j)) this.job = null
    this.at.x = 1e9
  }
}

const key = (i, j) => (i + 4096) * 8192 + j + 4096
/** Kolik stromů (seřazených podle pořadí) má pořadí pod v. */
const below = (info, n, v) => { let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (info[m * 4] < v) a = m + 1; else b = m } return a }
/** O kolik je v mimo rozsah a–b. */
const out = (v, a, b) => Math.max(0, a - v, v - b)
