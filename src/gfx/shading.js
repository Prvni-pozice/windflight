// shading.js — světlo společné všem materiálům ve scéně. Do slunce ve
// standardních materiálech three.js se přinásobí dva stíny:
//   • stín mraků — čte se přímo mapa stínů objemových mraků (o snímek pozadu)
//   • stín krajiny — hřebeny a kraje lesů, předpočítané v sunmask.js
// Společný je i sníh (sněhová čára podle skutečného počasí).
import * as THREE from 'three'
import { FAR } from './codec.js'

const I4 = () => [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()]
const empty = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1); empty.needsUpdate = true
const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true
/** Prázdná mapa stínů domů. Nesmí to být null: shader čeká hloubkovou texturu a s jinou grafika kreslení celé zahodí. */
export const NO_SHADE = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType); NO_SHADE.compareFunction = THREE.LessEqualCompare; NO_SHADE.needsUpdate = true

/** Sdílené uniformy; kdo je dostane, vidí každou změnu hned. */
export const U = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) }, // k slunci, ve světě
  uCloudMap: { value: empty },
  uCloudMat: { value: I4() },
  uCloudN: { value: 0 },
  uCloudTop: { value: 3000 },
  uSunMask: { value: white },
  uSunMaskOn: { value: 0 },
  uCam: { value: new THREE.Vector3() },
  uMap: { value: new THREE.Vector4(0, 0, 1, 1) }, // střed mapy, 1/šířka, 1/hloubka
  uSnowLine: { value: 99999 }, uSnow: { value: 0 },
  uCity: { value: NO_SHADE }, uCityM: { value: new THREE.Matrix4() }, uCityOn: { value: 0 }, uCityT: { value: new THREE.Vector2(0, 1) }, // stíny domů, viz cityshadow.js
}

export const GLSL_LIGHT = /* glsl */`
uniform float uTime; uniform vec3 uSunDir; uniform vec3 uCam; uniform vec4 uMap; uniform float uSnowLine, uSnow;
uniform highp sampler2DArray uCloudMap; uniform mat4 uCloudMat[4]; uniform int uCloudN; uniform float uCloudTop;
uniform sampler2D uSunMask; uniform float uSunMaskOn;
float cloudShade(vec3 w) {
  if (uCloudN == 0) return 1.0;
  // vzdálenost po paprsku ke stropu mraků; koule kolem středu Země zapsaná
  // tak, aby se neodečítala dvě obrovská čísla
  const float R = 6378000.0;
  vec3 p = vec3(w.x - uMap.x, w.y, w.z - uMap.y);
  float c = dot(p.xz, p.xz) + (p.y - uCloudTop) * (p.y + uCloudTop) + 2.0 * R * (p.y - uCloudTop);
  float b = dot(p, uSunDir) + R * uSunDir.y;
  if (c >= 0.0) return 1.0;
  float top = b > 0.0 ? -c / (b + sqrt(b * b - c)) : -b + sqrt(b * b - c);
  for (int i = 0; i < 4; i++) {
    if (i >= uCloudN) break;
    vec4 q = uCloudMat[i] * vec4(w, 1.0);
    vec2 uv = q.xy / q.w * 0.5 + 0.5;
    if (min(uv.x, uv.y) > 0.01 && max(uv.x, uv.y) < 0.99) {
      vec4 s = textureLod(uCloudMap, vec3(uv, float(i)), 0.0);
      return 0.1 + 0.9 * exp(-min(s.b, s.g * max(0.0, top - s.r))); // kus světla mrakem projde
    }
  }
  return 1.0;
}
uniform mediump sampler2DShadow uCity; uniform highp mat4 uCityM; uniform float uCityOn; uniform vec2 uCityT;
float cityShade(vec3 w, float nl) { // nl = jak zpříma na plochu slunce svítí
  if (uCityOn < 0.5 || nl <= 0.0) return 1.0;
  highp vec3 q = (uCityM * vec4(w + uSunDir * uCityT.y * (0.6 + min(3.0, sqrt(max(0.0, 1.0 - nl * nl)) / nl)), 1.0)).xyz;
  vec2 e = abs(q.xy - 0.5); float edge = max(e.x, e.y);
  if (edge > 0.499) return 1.0;
  vec2 a = vec2(uCityT.x * 0.75, uCityT.x * 0.3);
  float s = 0.25 * (texture(uCity, vec3(q.xy + a, q.z)) + texture(uCity, vec3(q.xy - a, q.z)) + texture(uCity, vec3(q.xy + vec2(-a.y, a.x), q.z)) + texture(uCity, vec3(q.xy + vec2(a.y, -a.x), q.z)));
  return mix(s, 1.0, smoothstep(0.42, 0.499, edge));
}
float landShade(vec3 p) {
  vec2 uv = (p.xz - uMap.xy) * uMap.zw + 0.5;
  vec2 e = smoothstep(vec2(0.0), vec2(0.02), uv) * smoothstep(vec2(0.0), vec2(0.02), 1.0 - uv);
  return mix(1.0, textureLod(uSunMask, uv, 0.0).r, e.x * e.y * uSunMaskOn);
}
// kolik je na místě sněhu: nad sněhovou čarou, na stěnách ho ubývá (up = svislá složka normály)
float snowAt(float h, float up, float noise) {
  return uSnow * smoothstep(uSnowLine - 60.0, uSnowLine + 150.0, h + (noise - 0.5) * 280.0) * smoothstep(0.38, 0.75, up);
}`

/**
 * Napojí materiál na společné světlo.
 * @param o.land   stín krajiny: true = z mapy podle místa, řetězec = vlastní výraz GLSL
 * @param o.uniforms, o.head, o.vertHead   vlastní uniformy a hlavičky
 * @param o.patch(shader)   další úpravy
 * @param o.back   prosvítání listí proti slunci (0–1)
 */
export function lit(mat, o = {}) {
  const land = o.land === undefined || o.land === true ? 'landShade(vWorldP)' : o.land || '1.0'
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U, o.uniforms)
    sh.vertexShader = 'varying vec3 vWorldP;\n' + (o.vertHead || '') + '\n' + sh.vertexShader
    if (!o.ownPosition) {
      sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', `
        vec4 wfW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wfW = instanceMatrix * wfW;
        #endif
        vWorldP = (modelMatrix * wfW).xyz;
        #include <project_vertex>`)
    }
    sh.fragmentShader = 'varying vec3 vWorldP;\n' + GLSL_LIGHT + (o.head || '') + '\n' + sh.fragmentShader
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
        'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
        float wfNl = dot(geometryNormal, directLight.direction), wfSun = 0.0;
        if (${o.back ? 'true' : 'wfNl > 0.0'}) { wfSun = ${land}; if (wfSun > 0.0) wfSun *= cloudShade(vWorldP) * cityShade(vWorldP, wfNl); } // odvrácená strana: stíny se nečtou
        directLight.color *= wfSun; directLight.visible = directLight.visible && wfSun > 0.0;
        ${o.back ? `reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * ${o.back.toFixed(2)} * pow(max(0.0, dot(-geometryViewDir, directLight.direction)), 3.0);` : ''}`))
    // rozptýlené světlo z oblohy je čistě modré; odrazy od okolí ho doopravdy zklidní
    sh.fragmentShader = sh.fragmentShader.replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectDiffuse = mix(vec3(dot(reflectedLight.indirectDiffuse, vec3(0.3, 0.6, 0.1))) * vec3(1.06, 1.0, 0.9), reflectedLight.indirectDiffuse, 0.4);')
    o.patch?.(sh)
  }
  mat.customProgramCacheKey = () => o.key || 'lit' + land + (o.back || '')
  return mat
}

/** Čtení výšek terénu v shaderu — stejný výpočet jako land.js. Potřebuje uMap. */
export const GLSL_HEIGHT = /* glsl */`
uniform highp sampler2D uCoreH, uFarH, uFineH; uniform highp vec4 uFineR; uniform sampler2D uSurf; // uSurf: výška porostu / 51 m, voda
float spl(highp sampler2D t, highp vec2 u, float n) {
  u = clamp(u, vec2(1.0), vec2(n - 2.001));
  highp vec2 c = floor(u + 0.5), f = u - c; ivec2 i = ivec2(c);
  vec2 a = 0.5 * (0.5 - f) * (0.5 - f), b = 0.75 - f * f, d = 0.5 * (0.5 + f) * (0.5 + f);
  #define H(X, Y) texelFetch(t, i + ivec2(X, Y), 0).r
  return a.y * (a.x * H(-1,-1) + b.x * H(0,-1) + d.x * H(1,-1)) + b.y * (a.x * H(-1,0) + b.x * H(0,0) + d.x * H(1,0)) + d.y * (a.x * H(-1,1) + b.x * H(0,1) + d.x * H(1,1));
}
float landH(highp vec2 p) {
  float w = 0.0, a = 0.0;
  if (uFineR.w > 0.5) { // jemný výřez kolem letadla
    highp vec2 u = (p - uFineR.xy) * uFineR.z; vec2 e = min(u, uFineR.w - 1.0 - u) / uFineR.w;
    w = smoothstep(0.01, 0.08, min(e.x, e.y));
    if (w > 0.0) { a = spl(uFineH, u, uFineR.w); if (w >= 1.0) return a; }
  }
  highp vec2 q = p - uMap.xy; vec2 m = abs(q) * uMap.zw * 2.0;
  float c = 1.0 - smoothstep(0.96, 0.998, max(m.x, m.y)), h = 0.0;
  if (c > 0.0) h += c * spl(uCoreH, (q * uMap.zw + 0.5) * 2048.0 - 0.5, 2048.0);
  if (c < 1.0) h += (1.0 - c) * spl(uFarH, (q / ${FAR.toFixed(1)} + 0.5) * 1024.0 - 0.5, 1024.0);
  vec2 o = max(abs(q) - 0.5 / uMap.zw, 0.0); // za okrajem mapy klesá se zakřivením Země
  return mix(h, a, w) - dot(o, o) / 12756000.0;
}
float landRough(highp vec2 p) { // nejbližší bod bez prolínání: jen na odhad vzdálenosti
  highp vec2 u = (p - uMap.xy) * uMap.zw + 0.5;
  if (min(u.x, u.y) > 0.0 && max(u.x, u.y) < 1.0) return texelFetch(uCoreH, ivec2(u * 2048.0), 0).r;
  return texelFetch(uFarH, clamp(ivec2(((p - uMap.xy) / ${FAR.toFixed(1)} + 0.5) * 1024.0), ivec2(0), ivec2(1023)), 0).r;
}
// sklon terénu předpočítaný v land.js: jedno čtení místo desítek. Ze tří map se
// čte jen ta, která tu platí; dx, dy = změna p na sousední bod obrazu (uvnitř
// větve si ji grafika sama spolehlivě nespočítá).
uniform sampler2D uCoreG, uFarG, uFineG;
vec2 slope(sampler2D t, highp vec2 uv, vec2 dx, vec2 dy) {
  vec2 n = vec2(textureSize(t, 0)); float a = dot(dx * n, dx * n), b = dot(dy * n, dy * n), s = max(a, b);
  // bod obrazu menší než bod mapy nebo skoro kolmý pohled: prosté čtení dá totéž co filtrace podle směru, jen mnohem levněji
  return s < max(1.0, 1.7 * min(a, b)) ? textureLod(t, uv, 0.5 * log2(max(s, 1.0))).rg : textureGrad(t, uv, dx, dy).rg;
}
vec2 landG(highp vec2 p, vec2 dx, vec2 dy) {
  highp vec2 u = (p - uFineR.xy) * uFineR.z, q = p - uMap.xy; vec2 m = abs(q) * uMap.zw * 2.0, e = min(u, uFineR.w - 1.0 - u) / max(uFineR.w, 1.0);
  float w = uFineR.w > 0.5 ? smoothstep(0.01, 0.08, min(e.x, e.y)) : 0.0, c = 1.0 - smoothstep(0.96, 0.998, max(m.x, m.y));
  vec2 g = vec2(0.0);
  if (w > 0.0) { float k = uFineR.z / uFineR.w; g = w * slope(uFineG, (u + 0.5) / uFineR.w, dx * k, dy * k); }
  if (w < 1.0 && c > 0.0) g += (1.0 - w) * c * slope(uCoreG, q * uMap.zw + 0.5, dx * uMap.zw, dy * uMap.zw);
  if (w < 1.0 && c < 1.0) g += (1.0 - w) * (1.0 - c) * slope(uFarG, q / ${FAR.toFixed(1)} + 0.5, dx / ${FAR.toFixed(1)}, dy / ${FAR.toFixed(1)});
  return g;
}
bool inMap(vec2 p) { vec2 m = abs(p - uMap.xy) * uMap.zw; return max(m.x, m.y) < 0.4995; }`
