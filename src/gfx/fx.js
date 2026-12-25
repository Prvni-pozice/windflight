// fx.js — průhledné věci (brány, částice stoupáků, stopy, déšť, duha…). Mraky
// a vzduch se počítají až po scéně, takže by je překryly; kreslí se proto
// zvlášť do hotového obrazu, s hloubkou scény, a barvy mají přesně takové,
// jaké jsou zadané (neprojdou tónovým mapováním).
import * as THREE from 'three'
import { Pass } from 'postprocessing'

// „mlha“ v téhle scéně znamená: s dálkou zprůhlednět
THREE.ShaderChunk.fog_fragment = '#ifdef USE_FOG\n gl_FragColor.a *= exp( - fogDensity * vFogDepth );\n#endif'

export class FxPass extends Pass {
  constructor(scene, camera) {
    super('FxPass')
    this.needsSwap = false; this.needsDepthTexture = true
    this.fx = scene; this.cam = camera
    scene.fog = new THREE.FogExp2(0xffffff, 1 / 14000)
    this.uDepth = { value: null }
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { d: this.uDepth }, colorWrite: false, depthFunc: THREE.AlwaysDepth,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform highp sampler2D d; void main(){ gl_FragDepth = texture2D(d, vUv).r; gl_FragColor = vec4(0.0); }',
    }))
    this.quad.frustumCulled = false
    this.qs = new THREE.Scene(); this.qs.add(this.quad)
  }

  setDepthTexture(t) { this.uDepth.value = t }

  render(renderer, inputBuffer) {
    const ac = renderer.autoClear
    renderer.autoClear = false
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer)
    renderer.render(this.qs, this.cam)
    renderer.render(this.fx, this.cam)
    renderer.autoClear = ac
  }
}
