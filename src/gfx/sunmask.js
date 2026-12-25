// sunmask.js — stíny krajiny: kopce a kraje lesů vrhají za nízkého slunce
// dlouhé stíny. Pro celou mapu se spočítají na grafice (paprsek ke slunci nad
// povrchem) a pak se jen čtou z textury. Přepočítává se po kouscích, když se
// slunce pohne nebo když dorazí přesnější data krajiny.
import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { U, GLSL_HEIGHT } from './shading.js'

export class SunMask {
  constructor(renderer, land, size = 2048) {
    this.r = renderer; this.size = size; this.land = land
    const rt = () => new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    this.a = rt(); this.b = rt() // hotová mapa a rozpracovaná
    this.dir = new THREE.Vector3(0, -2, 0); this.tile = -1; this.n = Math.max(8, size / 256) // čtverec za snímek stojí všude stejně
    this.stale = false
    // v horách dohlédne stín z hřebene i 20 km daleko
    const alps = land.game.meta.hmax - land.game.meta.hmin > 1500
    this.mat = new THREE.ShaderMaterial({
      uniforms: { ...land.U, uMap: U.uMap, uL: { value: new THREE.Vector3() }, uTop: { value: land.game.meta.hmax + 60 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`varying vec2 vUv; uniform vec3 uL; uniform vec4 uMap; uniform float uTop; ${GLSL_HEIGHT}
        float top(vec2 p) { return landH(p) + (inMap(p) ? textureLod(uSurf, (p - uMap.xy) * uMap.zw + 0.5, 0.0).r * 51.0 : 0.0); }
        void main() {
          vec2 p = (vUv - 0.5) / uMap.zw + uMap.xy;
          if (uL.y < -0.01) { gl_FragColor = vec4(0.0); return; }
          vec2 d = normalize(uL.xz); float s = max(uL.y, 0.004) / max(1e-3, length(uL.xz));
          float y = top(p) + 0.6, t = 7.0, open = 1.0;
          for (int i = 0; i < 72; i++) {
            float r = y + t * s;
            open = min(open, 0.5 + (r - top(p + d * t)) / (0.6 + t * 0.012)); // polostín: slunce má 0,5°
            if (open <= 0.0 || r > uTop) break;
            t += 7.0 + t * ${alps ? '0.082' : '0.05'};
          }
          gl_FragColor = vec4(smoothstep(0.0, 1.0, open));
        }`,
      depthTest: false, depthWrite: false,
    })
    this.quad = new FullScreenQuad(this.mat)
    U.uSunMask.value = this.a.texture
  }

  dispose() { this.a.dispose(); this.b.dispose(); this.mat.dispose(); this.quad.dispose() }

  /** Data krajiny se změnila → spočítat znovu (až doběhne rozdělaná mapa). */
  refresh() { this.stale = true }

  /** @param all spočítat hned celé (start hry), jinak jeden čtverec za snímek */
  update(dir, all = false) {
    if (this.tile < 0) {
      if (!this.stale && !all && dir.distanceTo(this.dir) < 0.004) return
      this.stale = false
      this.dir.copy(dir); this.mat.uniforms.uL.value.copy(dir); this.tile = 0
    }
    const { r, n } = this, k = this.size / n, old = r.getRenderTarget(), ac = r.autoClear
    r.autoClear = false
    do {
      const i = this.tile % n, j = Math.floor(this.tile / n)
      this.b.scissorTest = true; this.b.scissor.set(i * k, j * k, k, k)
      r.setRenderTarget(this.b); this.quad.render(r)
      if (++this.tile === n * n) {
        [this.a, this.b] = [this.b, this.a]
        U.uSunMask.value = this.a.texture; U.uSunMaskOn.value = 1
        this.tile = -1
      }
    } while (all && this.tile >= 0)
    r.setRenderTarget(old); r.autoClear = ac
  }
}
