// airlut.js — levný opar pro slabší stupně. Přesný výpočet čte pro každý bod
// krajiny osmkrát prostorové tabulky rozptylu. Se vzdáleností i směrem se ale
// mění pomalu: stačí ho spočítat pro mřížku směrů v záběru a pět vzdáleností
// a v obraze jen prolínat. Neukládá se přímo světlo, ale „barva vzduchu“
// a útlum na kilometr — ty jsou skoro stálé, takže hrubá mřížka není vidět
// a blízko u kamery výsledek ani nezrní. Nebe samo se počítá dál přesně.
import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { common, definitions, runtime } from '@takram/three-atmosphere/shaders/bruneton'

const X = 24, Y = 16, N = 5, NEAR = 2, STEP = 2.5 // mřížka směrů, počet vzdáleností: 2, 5, 12,5, 31 a 78 km

export class AirLut {
  /** @param air AerialPerspectiveEffect — bere z něj tabulky, slunce i kameru */
  constructor(air) {
    this.on = false
    this.rt = new THREE.WebGLRenderTarget(X * N, Y, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    const uniforms = Object.fromEntries(air.uniforms)
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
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
        layout(location = 0) out vec4 oColor; layout(location = 1) out vec4 oLoss;
        void main() {
          vec2 c = floor(gl_FragCoord.xy), g = vec2(mod(c.x, ${X}.0), c.y) / vec2(${X - 1}.0, ${Y - 1}.0);
          float d = ${NEAR.toFixed(1)} * pow(${STEP.toFixed(1)}, floor(c.x / ${X}.0));
          vec3 v = normalize((worldToECEFMatrix * inverseViewMatrix * vec4((inverseProjectionMatrix * vec4(g * 2.0 - 1.0, 0.0, 1.0)).xyz, 0.0)).xyz);
          vec3 p = ((worldToECEFMatrix * vec4(cameraPos, 1.0)).xyz + altitudeCorrection) * METER_TO_LENGTH_UNIT, t;
          float b = dot(p, v), q = b * b - dot(p, p) + ATMOSPHERE.bottom_radius * ATMOSPHERE.bottom_radius; // dál než k zemi vzduch není
          if (b < 0.0 && q > 0.0) d = min(d, max(0.2, -b - sqrt(q)));
          vec3 L = GetSkyRadianceToPoint(p, p + v * d, 0.0, sunDirection, t);
          t = clamp(t, vec3(1.0e-4), vec3(0.99999));
          oColor = vec4(L / (1.0 - t), 1.0); oLoss = vec4(-log(t) / d, 1.0);
        }`,
    }))
    uniforms.cameraPos = air.uniforms.get('cameraPosition') // three.js si cameraPosition přepisuje vlastní kamerou
    air.uniforms.set('uAirC', new THREE.Uniform(this.rt.textures[0])); air.uniforms.set('uAirL', new THREE.Uniform(this.rt.textures[1]))
    const src = air.getFragmentShader(), call = 'applyTransmittanceInscatter(positionECEF, shadowLength, radiance);'
    if (!src.includes(call)) throw new Error('vzduch: shader se změnil, oprava nesedí')
    air.setFragmentShader('uniform highp sampler2D uAirC, uAirL;\n' + src.replace(call, `
  #ifdef AIR_LUT
    float airD = length(viewPosition) * METER_TO_LENGTH_UNIT, airS = clamp(log2(airD / ${NEAR.toFixed(1)}) / log2(${STEP.toFixed(1)}), 0.0, ${N - 1}.0), airI = min(floor(airS), ${N - 2}.0);
    vec2 airP = vec2((uv.x * ${X - 1}.0 + 0.5 + airI * ${X}.0) / ${X * N}.0, (uv.y * ${Y - 1}.0 + 0.5) / ${Y}.0), airQ = airP + vec2(${(1 / N).toFixed(6)}, 0.0);
    vec3 airT = exp(-airD * mix(texture(uAirL, airP).rgb, texture(uAirL, airQ).rgb, airS - airI));
    radiance = radiance * airT + mix(texture(uAirC, airP).rgb, texture(uAirC, airQ).rgb, airS - airI) * (1.0 - airT);
  #else
    ${call}
  #endif`))
    const update = air.update
    air.update = (r, ...a) => {
      update.call(air, r, ...a)
      if (!this.on) return
      r.setRenderTarget(this.rt); this.quad.render(r)
    }
    this.air = air
  }

  /** Zapnout místo přesného výpočtu (paprsky mezi mraky pak nejdou). */
  set(on) {
    if (on === this.on) return
    this.on = on
    if (on) this.air.defines.set('AIR_LUT', '1'); else this.air.defines.delete('AIR_LUT')
    this.air.setChanged()
  }
}
