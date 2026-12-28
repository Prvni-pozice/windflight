// airlut.js — levný opar. Přesný výpočet čte pro každý bod krajiny osmkrát až
// šestnáctkrát prostorové tabulky rozptylu. Se vzdáleností i směrem se ale
// mění pomalu: stačí ho spočítat pro mřížku směrů v záběru a pár vzdáleností
// a v obraze jen prolínat. Neukládá se přímo světlo, ale „barva vzduchu“
// a útlum na kilometr — ty jsou skoro stálé, takže hrubá mřížka není vidět
// a blízko u kamery výsledek ani nezrní. Nebe samo se počítá dál přesně.
//
// Paprsky mezi mraky: poslední kus cesty s je ve stínu a chybí z něj světlo
// rozptýlené jednou, vícenásobný rozptyl H tam zůstává. Do vzdálenosti d pak vyjde
// L(d − s) − H(d − s) + H(d), takže stačí mít v tabulce navíc H.
import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { common, definitions, runtime } from '@takram/three-atmosphere/shaders/bruneton'

const X = 32, Y = 20, N = 7, NEAR = 1.5, STEP = 2 // mřížka směrů, počet vzdáleností: 1,5, 3, 6 … 96 km

export class AirLut {
  /** @param air AerialPerspectiveEffect — bere z něj tabulky, slunce i kameru */
  constructor(air) {
    this.rt = new THREE.WebGLRenderTarget(X * N, Y, { count: 3, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    const uniforms = Object.fromEntries(air.uniforms)
    const mat = this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms, depthTest: false, depthWrite: false,
      defines: Object.fromEntries([...air.defines].filter(([k]) => /TEXTURE_|LENGTH_UNIT/.test(k))),
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float; precision highp sampler3D;
        #include <common>
        ${definitions}
        uniform AtmosphereParameters ATMOSPHERE; uniform vec3 SUN_SPECTRAL_RADIANCE_TO_LUMINANCE, SKY_SPECTRAL_RADIANCE_TO_LUMINANCE;
        uniform sampler2D transmittance_texture, irradiance_texture; uniform sampler3D scattering_texture, single_mie_scattering_texture, higher_order_scattering_texture;
        ${common}
        ${runtime}
        uniform mat4 inverseProjectionMatrix, inverseViewMatrix, worldToECEFMatrix; uniform vec3 cameraPos, altitudeCorrection, sunDirection;
        layout(location = 0) out vec4 oColor; layout(location = 1) out vec4 oLoss; layout(location = 2) out vec4 oHigh;
        void main() {
          vec2 c = floor(gl_FragCoord.xy), g = vec2(mod(c.x, ${X}.0), c.y) / vec2(${X - 1}.0, ${Y - 1}.0);
          float d = ${NEAR.toFixed(1)} * pow(${STEP.toFixed(1)}, floor(c.x / ${X}.0));
          vec3 v = normalize((worldToECEFMatrix * inverseViewMatrix * vec4((inverseProjectionMatrix * vec4(g * 2.0 - 1.0, 0.0, 1.0)).xyz, 0.0)).xyz);
          vec3 p = ((worldToECEFMatrix * vec4(cameraPos, 1.0)).xyz + altitudeCorrection) * METER_TO_LENGTH_UNIT, t;
          float b = dot(p, v), q = b * b - dot(p, p) + ATMOSPHERE.bottom_radius * ATMOSPHERE.bottom_radius; // dál než k zemi vzduch není
          if (b < 0.0 && q > 0.0) d = min(d, max(0.2, -b - sqrt(q)));
          vec3 L = GetSkyRadianceToPoint(p, p + v * d, 0.0, sunDirection, t);
          t = clamp(t, vec3(1.0e-4), vec3(0.99999));
          oColor = vec4(L / (1.0 - t), 1.0); oLoss = vec4(-log(t) / d, 1.0); oHigh = vec4(0.0);
          #ifdef HAS_HIGHER_ORDER_SCATTERING_TEXTURE
            vec3 o; oHigh = vec4(GetSkyRadianceToPoint(p, p + v * d, 2.0 * d, sunDirection, o) / (1.0 - t), 1.0); // celá cesta ve stínu = jen H
          #endif
        }`,
    })
    const quad = new FullScreenQuad(mat)
    uniforms.cameraPos = air.uniforms.get('cameraPosition') // three.js si cameraPosition přepisuje vlastní kamerou
    air.uniforms.set('uAirC', new THREE.Uniform(this.rt.textures[0])); air.uniforms.set('uAirL', new THREE.Uniform(this.rt.textures[1])); air.uniforms.set('uAirH', new THREE.Uniform(this.rt.textures[2]))
    const src = air.getFragmentShader(), call = 'applyTransmittanceInscatter(positionECEF, shadowLength, radiance);'
    if (!src.includes(call)) throw new Error('vzduch: shader se změnil, oprava nesedí')
    air.setFragmentShader(`uniform highp sampler2D uAirC, uAirL, uAirH;
vec3 airAt(vec2 uv, float d) { // kde v tabulce leží směr uv a vzdálenost d: dvě sousední místa a podíl druhého
  float s = clamp(log2(d / ${NEAR.toFixed(1)}) / log2(${STEP.toFixed(1)}), 0.0, ${N - 1}.0), i = min(floor(s), ${N - 2}.0);
  return vec3((uv.x * ${X - 1}.0 + 0.5 + i * ${X}.0) / ${X * N}.0, (uv.y * ${Y - 1}.0 + 0.5) / ${Y}.0, s - i);
}
vec3 airGet(sampler2D t, vec3 a) { return mix(textureLod(t, a.xy, 0.0).rgb, textureLod(t, a.xy + vec2(${(1 / N).toFixed(6)}, 0.0), 0.0).rgb, a.z); }
` + src.replace(call, `
  float airD = length(viewPosition) * METER_TO_LENGTH_UNIT; vec3 airA = airAt(uv, airD), airT = exp(-airD * airGet(uAirL, airA)), airL;
  #ifdef HAS_SHADOW_LENGTH
  if (shadowLength > 0.0) {
    float airE = max(airD - shadowLength, 1.0e-4); vec3 airB = airAt(uv, airE);
    airL = (airGet(uAirC, airB) - airGet(uAirH, airB)) * (1.0 - exp(-airE * airGet(uAirL, airB))) + airGet(uAirH, airA) * (1.0 - airT);
  } else
  #endif
  airL = airGet(uAirC, airA) * (1.0 - airT);
  radiance = radiance * airT + airL;`))
    const update = air.update
    air.update = (r, ...a) => { update.call(air, r, ...a); r.setRenderTarget(this.rt); quad.render(r) }
  }

  /** @param on jsou v mracích paprsky světla (tabulka pak potřebuje i vícenásobný rozptyl zvlášť) */
  shafts(on) {
    if (on) this.mat.defines.HAS_HIGHER_ORDER_SCATTERING_TEXTURE = '1'; else delete this.mat.defines.HAS_HIGHER_ORDER_SCATTERING_TEXTURE
    this.mat.needsUpdate = true
  }
}
