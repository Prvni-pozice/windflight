// sky.js — obloha, slunce, mraky a závěrečné zpracování obrazu.
// Atmosféra je fyzikální (rozptyl světla ve vzduchu), mraky objemové: dá se
// jimi proletět, vrhají stíny a mezi nimi jdou vidět paprsky. Obojí
// z knihoven @takram/three-atmosphere a three-clouds (MIT).
import * as THREE from 'three'
import { Effect, EffectAttribute, EffectPass, RenderPass, SMAAEffect, ToneMappingEffect, ToneMappingMode } from 'postprocessing'
import { AerialPerspectiveEffect, SkyMaterial, SunDirectionalLight } from '@takram/three-atmosphere'
import { CloudsEffect } from '@takram/three-clouds'
import { DataTextureLoader, STBNLoader, parseUint8Array } from '@takram/three-geospatial'
import { DitheringEffect, LensFlareEffect } from '@takram/three-geospatial-effects'
import { U } from './shading.js'
import { WeatherMap, SIZE } from './weathermap.js'
import { Chain, FxPass } from './fx.js'
import { AirLut } from './airlut.js'
import { inflate, un8, un16 } from './codec.js'

const RAD = Math.PI / 180, MAX_COLS = 3

/** Závěrečné doladění: kontrast, sytost, teplá světla, vinětace. */
class GradeEffect extends Effect {
  constructor(shared) {
    super('GradeEffect', /* glsl */`
      uniform float sat, con, vig, warm;
      void mainImage(const in vec4 c, const in vec2 uv, out vec4 o) {
        vec3 x = c.rgb;
        float l = dot(x, vec3(0.2126, 0.7152, 0.0722));
        x = mix(vec3(l), x, sat);
        x = mix(x, x * x * (3.0 - 2.0 * x), con);
        x += warm * vec3(0.028, 0.006, -0.03) * smoothstep(0.25, 0.95, l) + warm * vec3(-0.004, 0.0, 0.006) * (1.0 - smoothstep(0.0, 0.35, l));
        // rozsah: tmavší stíny, plná bílá s měkkým ramenem
        x = pow(max(x, 0.0), vec3(1.3)) * 1.2; vec3 x3 = x * x * x; x = x * 1.03 / pow(1.0 + x3 * x3, vec3(1.0 / 6.0));
        l = dot(x, vec3(0.2126, 0.7152, 0.0722)); x = mix(vec3(l), x, 1.06);
        vec2 d = uv - 0.5; x *= 1.0 - vig * dot(d, d) * 1.6;
        o = vec4(max(x, 0.0), c.a);
      }`, { uniforms: shared })
  }
}
const gradeUniforms = () => new Map([['sat', new THREE.Uniform(1.22)], ['con', new THREE.Uniform(0.5)], ['vig', new THREE.Uniform(0.3)], ['warm', new THREE.Uniform(1)]])

/** Chvění horkého vzduchu nad svahem, ze kterého startuje termika. */
class HeatEffect extends Effect {
  constructor() {
    super('HeatEffect', /* glsl */`
      uniform float uT; uniform int uCount; uniform vec4 uCols[${MAX_COLS}]; uniform float uStr[${MAX_COLS}];
      void mainUv(inout vec2 uv) {
        for (int i = 0; i < ${MAX_COLS}; i++) {
          if (i >= uCount) break;
          vec4 c = uCols[i];
          float dx = (uv.x - c.x) * aspect, dy = uv.y - c.y, r = max(c.z, 0.004), h = max(c.w, 0.004); // + = nad svahem
          float m = exp(-(dx * dx) / (r * r)) * (dy >= 0.0 ? max(0.0, 1.0 - dy / h) : max(0.0, 1.0 + dy / (h * 0.3))) * uStr[i];
          if (m < 0.004) continue;
          float w1 = sin(uv.y * 210.0 - uT * 3.1 + uv.x * 40.0), w2 = sin(uv.y * 470.0 - uT * 5.3 + c.x * 60.0);
          uv += vec2(w1 * 0.0040 + w2 * 0.0018, w1 * 0.0016) * m;
        }
      }
      void mainImage(const in vec4 c, const in vec2 uv, out vec4 o) { o = c; }`, {
      uniforms: new Map([['uT', new THREE.Uniform(0)], ['uCount', new THREE.Uniform(0)],
        ['uCols', new THREE.Uniform(Array.from({ length: MAX_COLS }, () => new THREE.Vector4()))], ['uStr', new THREE.Uniform(new Float32Array(MAX_COLS))]]),
    })
  }
}

const STRIPS = 8, KEEP = 0.85 // po kolika snímcích je hotová mapa stínu mraků; kolik zůstává z předchozí
const HALF = { 2: [1e4, 6e4], 3: [8500, 2e4, 6.5e4] } // m, poloviční strany výřezů podle jejich počtu

/**
 * Stín mraků (na krajinu, na mraky samé i pro paprsky světla). Knihovna ho počítá
 * každý snímek celý, protože její výřezy jezdí s pohledem kamery — na vyšších
 * stupních to byla víc než polovina ceny oblohy. Mraky se ale za vteřinu skoro
 * nehnou: tady výřezy stojí kolem kamery bez ohledu na to, kam se dívá, mapa se
 * počítá po pruzích a teprve hotová se vymění. Zrnění se ztratí prolnutím
 * s předchozí mapou, dřív na to byl další průchod se šesti cíli.
 */
class CloudShade {
  constructor(clouds, patch) {
    this.clouds = clouds; this.p = clouds.shadowPass; this.m = clouds.shadowMaps
    this.x = new THREE.Vector3(); this.y = new THREE.Vector3(); this.z = new THREE.Vector3(); this.cam = new THREE.Vector3(); this.v = new THREE.Vector3()
    this.next = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, half: 1, matrix: new THREE.Matrix4() }))
    this.strip = 0; this.age = 0 // age = kolik map už je prolnutých; 0 = začít znovu
    clouds.shadow.temporalPass = false
    const mat = this.p.currentMaterial, u = this.u = { uOld: { value: null }, uOff: { value: this.next.map(() => new THREE.Vector2()) }, uKeep: { value: 0 } }
    Object.assign(mat.uniforms, u)
    patch(mat, 'uniform mat4 inverseShadowMatrices[CASCADE_COUNT];', 'uniform mat4 inverseShadowMatrices[CASCADE_COUNT];\nuniform highp sampler2DArray uOld; uniform vec2 uOff[4]; uniform float uKeep;')
    patch(mat, 'outputColor = color;', `if (uKeep > 0.0) { vec2 h = vUv + uOff[cascadeIndex]; if (h == clamp(h, 0.0, 1.0)) color = mix(color, texture(uOld, vec3(h, float(cascadeIndex))), uKeep); }
  outputColor = color;`)
    // výřez vybrat podle toho, do kterého místo padne, ne podle hloubky v záběru
    const paint = clouds.cloudsPass.currentMaterial
    patch(paint, 'float readShadowOpticalDepth(', `int shadeBox(vec3 w, float jitter) {
  for (int i = 0; i < SHADOW_CASCADE_COUNT; ++i) { vec2 d = abs(getShadowUv(w, i) - 0.5); if (max(d.x, d.y) < 0.49 - 0.04 * jitter) return i; }
  return -1;
}
float readShadowOpticalDepth(`)
    const own = paint.fragmentShader.split(/getFadedCascadeIndex\(\s*viewMatrix,\s*worldPosition,[^;]*\);/)
    if (own.length !== 3) throw new Error('mraky: shader se změnil, oprava nesedí') // ladicí barvy a skutečné čtení
    paint.fragmentShader = own.join('shadeBox(worldPosition, jitter);')
    this.m.update = cam => cam.getWorldPosition(this.cam)
    this.p.update = r => this.update(r)
  }

  /** Slunce nebo počasí se změnily → starou mapu zahodit. */
  reset() { this.age = 0 }

  _begin(sun) { // kam postavit příští výřezy
    const { x, y, z, cam, m, v } = this, size = m.mapSize.x, inv = this.p.currentMaterial.uniforms.inverseShadowMatrices.value
    z.copy(sun); x.set(z.z, 0, -z.x).normalize(); y.crossVectors(z, x)
    const jump = this.age && Math.hypot(cam.dot(x) - this.next[0].x, cam.dot(y) - this.next[0].y) > this.next[0].half * 0.2
    if (jump) this.age = 0
    for (let i = 0; i < m.cascadeCount; i++) {
      const n = this.next[i], half = n.half = HALF[m.cascadeCount][i], texel = 2 * half / size, ox = n.x, oy = n.y
      n.x = Math.round(cam.dot(x) / texel) * texel; n.y = Math.round(cam.dot(y) / texel) * texel // celé body, ať se prolnutím nerozmaže
      this.u.uOff.value[i].set(n.x - ox, n.y - oy).divideScalar(2 * half)
      n.matrix.set(x.x / half, x.y / half, x.z / half, -n.x / half, y.x / half, y.y / half, y.z / half, -n.y / half, 0, 0, 0, 0, 0, 0, 0, 1)
      // paprsky vycházejí z roviny, která je i spodním okrajem nad nejvyššími mraky
      const far = (12000 + half * Math.hypot(z.x, z.z)) / Math.max(0.05, z.y)
      v.copy(x).multiplyScalar(n.x).addScaledVector(y, n.y).addScaledVector(z, cam.dot(z) + far)
      inv[i].makeBasis(x.clone().multiplyScalar(half), y.clone().multiplyScalar(half), z.clone().negate()).setPosition(v.addScaledVector(z, -1))
    }
    this.u.uKeep.value = this.age ? Math.min(KEEP, this.age / (this.age + 1)) : 0
    this.u.uOld.value = this.p.currentRenderTarget.texture
    this.p.currentMaterial.uniforms.frame.value++
  }

  update(renderer) {
    const { p, m } = this, now = p.currentRenderTarget, { width: w, height: h, depth: d } = now
    if (!this.back) this.back = now.clone()
    if (this.back.width !== w || this.back.depth !== d) { this.back.setSize(w, h, d); renderer.initRenderTarget(now); renderer.initRenderTarget(this.back); this.age = 0 }
    if (!this.age) this.strip = 0
    if (!this.strip) this._begin(this.sun)
    const all = this.age < 8, k = h / STRIPS, b = this.back // prvních pár map (start, nový den) celé, ať se zrnění hned vyhladí
    b.scissorTest = true; b.scissor.set(0, all ? 0 : this.strip * k, w, all ? h : k)
    p.currentPass.render(renderer, null, b)
    this.strip = all ? 0 : (this.strip + 1) % STRIPS
    if (this.strip) return
    this.age++
    p.currentRenderTarget = b; this.back = now
    for (let i = 0; i < d; i++) m.cascades[i].matrix.copy(this.next[i].matrix)
  }
}

const cumulus = (o = {}) => ({ channel: 'r', altitude: 1500, height: 750, densityScale: 0.2, shapeAmount: 1, shapeDetailAmount: 1, weatherExponent: 1, shapeAlteringBias: 0.35, coverageFilterWidth: 0.6, shadow: true, ...o })
const none = channel => ({ channel, height: 0, densityScale: 0 })

/** Stáhne tabulky světla a tvary mraků. Na mapě ani na grafice nezávisí → volá se hned při startu. */
export async function skyFiles() {
  const lib = '/lib/'
  const L = (Cls, url, o) => new DataTextureLoader(Cls, parseUint8Array, o).loadAsync(lib + url)
  const vol = n => ({ width: n, height: n, depth: n, format: THREE.RedFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, colorSpace: THREE.NoColorSpace })
  const flat = async url => {
    const t = await new THREE.TextureLoader().loadAsync(lib + url)
    Object.assign(t, { minFilter: THREE.LinearMipMapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: THREE.NoColorSpace, needsUpdate: true })
    return t
  }
  // tabulky rozptylu světla (scripts/bake_sky.mjs): kanály leží v souboru za sebou
  const table = async (name, w, h, d) => {
    const n = w * h * (d || 1), q = un16(await inflate(`${lib}${name}.bin`), w, n / w * 4), a = new Uint16Array(n * 4)
    for (let c = 0; c < 4; c++) for (let i = 0, o = c * n; i < n; i++) a[i * 4 + c] = q[o + i]
    const t = d ? new THREE.Data3DTexture(a, w, h, d) : new THREE.DataTexture(a, w, h)
    Object.assign(t, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true })
    return t
  }
  const tables = async () => {
    const [transmittanceTexture, irradianceTexture, scatteringTexture, singleMieScatteringTexture, higherOrderScatteringTexture] = await Promise.all([table('transmittance', 256, 64), table('irradiance', 64, 16), ...['scattering', 'mie', 'higher'].map(f => table(f, 256, 128, 32))])
    return { transmittanceTexture, irradianceTexture, scatteringTexture, singleMieScatteringTexture, higherOrderScatteringTexture }
  }
  const shape3d = async () => { const { width, height, depth, ...o } = vol(128); return Object.assign(new THREE.Data3DTexture(un8(await inflate(lib + 'shape.bin'), width, height * depth), width, height, depth), o, { needsUpdate: true }) }
  const [atm, weather, turb, shape, detail, stbn] = await Promise.all([
    tables(), flat('local_weather.png'), flat('turbulence.png'), shape3d(), L(THREE.Data3DTexture, 'shape_detail.bin', vol(32)), new STBNLoader().loadAsync(lib + 'stbn.bin'),
  ])
  return { atm, weather, turb, shape, detail, stbn }
}

export class Sky {
  /** @param frame viz frame.js; opt = úroveň kvality (levels.js) */
  constructor(renderer, scene, fxScene, camera, frame, opt) {
    this.renderer = renderer; this.scene = scene; this.fxScene = fxScene; this.camera = camera; this.frame = frame; this.opt = opt
    this.toECEF = frame.ecef()
    this.rot = new THREE.Matrix3().setFromMatrix4(this.toECEF)
    this.sunECEF = new THREE.Vector3(); this.sun = new THREE.Vector3(0, 1, 0)
    U.uMap.value.set(frame.cx, frame.cz, 1 / frame.sx, 1 / frame.sz)

    const light = this.light = new SunDirectionalLight({ distance: 900 })
    light.worldToECEFMatrix.copy(this.toECEF)
    light.castShadow = true
    light.shadow.mapSize.setScalar(opt.shadow)
    Object.assign(light.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 2600 })
    light.shadow.bias = -0.0006; light.shadow.normalBias = 0.05
    scene.add(light, light.target)

    this.skyMat = new SkyMaterial({ sun: false, moon: false, ground: true, groundAlbedo: new THREE.Color(0.1, 0.12, 0.07) })
    this.skyMat.worldToECEFMatrix.copy(this.toECEF)
    this.envScene = new THREE.Scene()
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.skyMat); quad.frustumCulled = false
    this.envScene.add(quad)
    // světlo odražené od mraků: bez něj je stín pod oblačností moc tmavý a modrý
    this.bounce = new THREE.Mesh(quad.geometry, new THREE.ShaderMaterial({
      uniforms: { c: { value: new THREE.Color() } }, blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false,
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 1.0, 1.0); }', fragmentShader: 'uniform vec3 c; void main(){ gl_FragColor = vec4(c, 1.0); }',
    }))
    this.bounce.frustumCulled = false; this.bounce.renderOrder = 2; this.envScene.add(this.bounce)
    this.pmrem = new THREE.PMREMGenerator(renderer)
    this.envDir = new THREE.Vector3(); this.look = new THREE.Vector3(); this.envPower = 1.1
  }

  /** @param files výsledek skyFiles() */
  build({ atm, weather, ...tex }) {
    Object.assign(this.skyMat, atm, { higherOrderScatteringTexture: null }) // je jen pro paprsky světla, ty odrazy z oblohy nemají
    this.light.transmittanceTexture = atm.transmittanceTexture
    this.map = new WeatherMap(this.renderer, this.frame, weather)
    this._compose(atm, tex)
    this._warm()
  }

  /**
   * Zadat překlad shaderů oblohy hned. Běží v grafickém procesu souběžně, zatímco se staví
   * krajina; jinak by na každý zvlášť čekal první snímek (a na záři ten, kdy slunce poprvé
   * vyjde do záběru). Skladba se projde naprázdno, jen místo kreslení se překládá.
   */
  _warm() {
    const r = this.renderer, draw = r.render
    r.render = (scene, cam) => {
      scene.traverse(o => { if (o.material?.isRawShaderMaterial) o.material.onBeforeRender(r) }) // mraky si tu dozapínají volby
      r.compile(scene, cam)
    }
    this.flare.intensity = 1
    try { this.composer.render(0, p => p instanceof EffectPass) } finally { r.render = draw; this.shade.reset() }
  }

  _compose(atm, t) {
    const { renderer, scene, camera, opt } = this
    const chain = this.composer = new Chain(renderer, opt.msaa), { inputBuffer: raw, hdr, ldr } = chain
    chain.add(new RenderPass(scene, camera), raw, raw)

    this.higher = atm.higherOrderScatteringTexture
    const clouds = this.clouds = new CloudsEffect(camera)
    Object.assign(clouds, atm)
    clouds.worldToECEFMatrix.copy(this.toECEF)
    clouds.localWeatherTexture = this.map.rt.texture; clouds.turbulenceTexture = t.turb
    clouds.shapeTexture = t.shape; clouds.shapeDetailTexture = t.detail; clouds.stbnTexture = t.stbn
    clouds.localWeatherRepeat.set(1, 1); clouds.localWeatherOffset.set(0, 0); clouds.turbulenceRepeat.set(10, 10)

    const patch = (m, from, to) => { if (!m.fragmentShader.includes(from)) throw new Error('mraky: shader se změnil, oprava nesedí'); m.fragmentShader = m.fragmentShader.replaceAll(from, to); m.needsUpdate = true }
    // Mapa počasí leží na naší herní mapě, ne na celé zeměkouli.
    const e = new THREE.Vector3(), up = new THREE.Vector3(), s = new THREE.Vector3(); this.toECEF.extractBasis(e, up, s)
    const v = a => `vec3(${a.x.toFixed(9)}, ${a.y.toFixed(9)}, ${a.z.toFixed(9)})`
    for (const m of [clouds.shadowPass.currentMaterial, clouds.cloudsPass.currentMaterial]) {
      patch(m, 'return getCubeSphereUv(position);', `vec3 n = normalize(position); return vec2(dot(n, ${v(e)}), dot(n, ${v(s)})) * ${(6378137 / SIZE).toFixed(6)} + 0.5;`)
    }
    // Knihovna ukládá vzdálenost k mraku v metrech do poloviční přesnosti (strop
    // 65 504). Při nízkém slunci přeteče, z nekonečna vznikne NaN a historie
    // snímků ho už nepustí — nebe zčerná. Oříznout u zdroje, pojistit v historii.
    // Test přes bity: isnan() může překladač s rychlou matematikou (Metal) vypustit.
    const bad = v => `if (any(equal(floatBitsToUint(${v}) & uvec4(0x7f800000u), uvec4(0x7f800000u)))) ${v} = `
    patch(clouds.shadowPass.currentMaterial, 'outputColor = color;', `${bad('color')} vec4(6.0e4, 0.0, 0.0, 0.0);\n  if (color.x < 0.0) color = vec4(6.0e4, 0.0, 0.0, 0.0);\n  color = min(color, vec4(6.0e4)); outputColor = color;`)
    patch(clouds.cloudsPass.currentMaterial, 'outputColor = color;', `${bad('color')} vec4(0.0);\n  outputColor = color;`)
    patch(clouds.cloudsPass.resolveMaterial, 'vec4 clippedColor =', `${bad('historyColor')} currentColor;\n  vec4 clippedColor =`)

    // Mezi vrstvami mraků (nad kumuly pod cirry) knihovna krokuje po desítkách metrů prázdnem.
    // Skočit rovnou na okraj další vrstvy; rozptyl začátku kroku zůstává, ať nevzniknou pruhy.
    const paint = clouds.cloudsPass.currentMaterial
    patch(paint, `    if (insideLayerIntervals(height)) {
      stepSize *= perspectiveStepScale;
      rayDistance += mix(stepSize, maxStepSize, min(1.0, mipLevel));`, `    if (insideLayerIntervals(height)) {
      float up = dot(position, rayDirection) / (height + bottomRadius), edge = up > 0.0 ? 1.0e6 : -1.0e6;
      for (int k = 0; k < 3; ++k) if (height > minIntervalHeights[k] && height < maxIntervalHeights[k]) edge = up > 0.0 ? maxIntervalHeights[k] : minIntervalHeights[k];
      float go = mix(stepSize, maxStepSize, min(1.0, mipLevel)), leap = max(go, min(0.98 * (edge - height) / (abs(up) > 1.0e-4 ? up : 1.0e-4), 3.0e4) + stepSize * (jitter - 0.5));
      stepSize *= 1.0 + (perspectiveStepScale - 1.0) * leap / go; rayDistance += leap;`)
    this.shade = new CloudShade(clouds, patch); this.shade.sun = this.sun

    const air = this.air = new AerialPerspectiveEffect(camera, { sky: true, sun: true, moon: false, ...atm })
    air.worldToECEFMatrix.copy(this.toECEF)
    air.stbnTexture = t.stbn
    this.lut = new AirLut(air)
    // mraky už jsou v atmosféře započtené, jen se přikryjí přes obraz
    const link = () => { air.overlay = clouds.atmosphereOverlay; air.shadowLength = clouds.atmosphereShadowLength }
    clouds.events.addEventListener('change', link); link()
    chain.add(new EffectPass(camera, clouds, air), raw, hdr)

    this.grade = gradeUniforms(); this.heat = new HeatEffect()
    const tone = () => [this.heat, new ToneMappingEffect({ mode: ToneMappingMode.AGX }), new GradeEffect(this.grade), new DitheringEffect()]
    this.flare = new LensFlareEffect(); this.flare.thresholdLevel = 6; this.flare.thresholdRange = 3
    this.flare.setAttributes(EffectAttribute.NONE) // čte jen vlastní zmenšeniny, takže se snese s chvěním vzduchu v jednom průchodu
    const glow = this.flare.update; this.flare.update = (...a) => { if (this.flare.intensity) glow.apply(this.flare, a) }
    this.toneFlare = chain.add(new EffectPass(camera, this.flare, ...tone()), hdr, ldr)
    this.tonePlain = chain.add(new EffectPass(camera, ...tone()), hdr, ldr)
    chain.add(new FxPass(this.fxScene, camera), ldr, ldr)
    // Hrany obrazu hlídá SMAA na všech stupních. MSAA scény samo nestačí: vzduch a nebe se
    // přidávají až po sloučení vzorků podle jediné hloubky, takže obrysy proti obloze, výřezy
    // stromů ani brány nevyhladí; pomáhá jen drobným domům, ať za letu nejiskří.
    this.lastAA = chain.add(new EffectPass(camera, new SMAAEffect()), ldr, null)
    this.applyQuality(opt)
  }

  applyQuality(o) {
    this.opt = o
    const c = this.clouds
    c.qualityPreset = o.clouds
    c.resolutionScale = o.cloudScale
    c.temporalUpscale = true
    c.clouds.maxRayDistance = o.cloudFar
    c.clouds.maxShadowLengthRayDistance = 6e4
    // rozptyl vyšších řádů se čte zvlášť jen kvůli paprskům mezi mraky; bez nich se ve vzorci
    // přesně vyruší a stál by třetinu čtení tabulek
    c.higherOrderScatteringTexture = this.air.higherOrderScatteringTexture = c.lightShafts ? this.higher : null
    this.lut.set(!c.lightShafts)
    this.composer.multisampling = o.msaa
    this.toneFlare.enabled = o.flare; this.tonePlain.enabled = !o.flare
    if (this.light.shadow.mapSize.x !== o.shadow) { this.light.shadow.mapSize.setScalar(o.shadow); this.light.shadow.map?.dispose(); this.light.shadow.map = null }
    if (this.w) this.setWeather(this.w)
    this.shade.reset()
  }

  /** @param w { base: spodek kumulů, high: 0–1 vysoká oblačnost, rain: 0–1, fog: null | { from, top, strength }, haze } */
  setWeather(w) {
    const c = this.clouds
    this.w = w; this.shade.reset()
    c.coverage = 0.33
    c.cloudLayers.set([
      cumulus({ altitude: w.base, height: 720 }),
      w.rain ? cumulus({ channel: 'g', altitude: w.base - 160, height: 1900, densityScale: 0.32, shapeAmount: 0.8 }) : none('g'),
      w.high > 0.02 ? { channel: 'b', altitude: 7500, height: 500, densityScale: 0.0016 + 0.0052 * w.high, shapeAmount: 0.4, shapeDetailAmount: 0, weatherExponent: 1, shapeAlteringBias: 0.35, coverageFilterWidth: 0.35 + 0.4 * w.high } : none('b'),
      w.fog ? {
        channel: 'a', altitude: w.fog.from, height: w.fog.top - w.fog.from, densityScale: 0.05 + 0.2 * w.fog.strength, shapeAmount: 0.18, shapeDetailAmount: 0, weatherExponent: 0,
        shapeAlteringBias: 0.5, coverageFilterWidth: 1, densityProfile: { expTerm: 0, exponent: 0, linearTerm: -0.8, constantTerm: 1 },
      } : none('a'),
    ])
    c.localWeatherVelocity.set(0, 0)
    c.shapeVelocity.set(0, 0.0006, 0)
    c.clouds.hazeDensityScale = w.haze ?? 3e-5
    c.clouds.hazeExponent = 1e-3
  }

  /** @param dir směr ke slunci ve světě (jednotkový) */
  setSun(dir) {
    this.sun.copy(dir); this.sunECEF.copy(dir).applyMatrix3(this.rot).normalize()
    for (const m of [this.skyMat, this.clouds, this.air, this.light]) m.sunDirection.copy(this.sunECEF)
    U.uSunDir.value.copy(dir); this.shade.reset()
    const e = this.elevation = Math.asin(dir.y) / RAD
    // expozice: oko si na šero zvykne
    this.exposure = e > 25 ? 4.9 : e > 8 ? 4.9 + (25 - e) / 17 * 5.6 : e > 0 ? 10.5 + (8 - e) / 8 * 6 : 16.5 + Math.min(6, -e) * 9
    this.grade.get('warm').value = Math.max(0, Math.min(1, (22 - e) / 14))
  }

  /** Zataženo (0–1): míň přímého slunce, víc rozptýleného světla. */
  setOvercast(k) { this.light.intensity = 1 - 0.72 * k; this.scene.environmentIntensity = this.envPower = 1.1 + 0.8 * k }

  /** Chvění nad zdroji termiky: cols [{x, y, r, h, s}] v souřadnicích obrazu. */
  setThermals(cols, time) {
    const n = Math.min(cols.length, MAX_COLS), g = this.heat.uniforms
    g.get('uT').value = time; g.get('uCount').value = n
    for (let i = 0; i < n; i++) { g.get('uCols').value[i].set(cols[i].x, cols[i].y, cols[i].r, cols[i].h); g.get('uStr').value[i] = cols[i].s }
  }

  _env() { // odlesky a rozptýlené světlo z oblohy; stačí, když se slunce pohne
    if (this.envDir.distanceTo(this.sun) < 0.006) return
    this.envDir.copy(this.sun)
    const c = this.light.color, w = Math.max(0.05, Math.min(1, (this.elevation + 3) / 12)), l = c.r * 0.3 + c.g * 0.6 + c.b * 0.1
    this.bounce.material.uniforms.c.value.setRGB(l * 0.35 + c.r * 0.65, l * 0.35 + c.g * 0.65, l * 0.35 + c.b * 0.65).multiplyScalar(0.03 * w)
    const old = this.env
    this.env = this.pmrem.fromScene(this.envScene, 0, 0.1, 100, { size: 128, position: new THREE.Vector3(this.frame.cx, 1200, this.frame.cz) })
    this.scene.environment = this.env.texture; this.scene.environmentIntensity = this.envPower
    old?.dispose()
  }

  /** @param focus bod, kolem kterého se počítají ostré stíny (letadlo) */
  render(dt, focus) {
    const L = this.light
    L.target.position.copy(focus); L.target.updateMatrixWorld()
    L.update()
    this._env()
    const s = this.clouds.atmosphereShadow
    if (s?.map) {
      U.uCloudMap.value = s.map; U.uCloudN.value = Math.min(4, s.cascadeCount); U.uCloudTop.value = s.topHeight
      for (let i = 0; i < U.uCloudN.value; i++) U.uCloudMat.value[i].copy(s.matrices[i])
    }
    // záře vzniká jen ze slunečního kotouče (práh 6): bez něj v záběru se dvacet zmenšenin nepočítá
    const cam = this.camera, t = Math.tan(cam.fov * RAD / 2) * Math.hypot(1, cam.aspect)
    this.flare.intensity = cam.getWorldDirection(this.look).dot(this.sun) > Math.cos(Math.atan(t) + 0.03) ? 0.0022 : 0
    this.renderer.toneMappingExposure = this.exposure
    this.composer.render(dt)
  }

  setSize() { this.composer?.setSize() }
}
