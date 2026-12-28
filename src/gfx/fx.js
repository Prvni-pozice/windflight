// fx.js — skladba obrazu z průchodů a průhledné věci (brány, částice stoupáků,
// stopy, déšť, duha…). Mraky a vzduch se počítají až po scéně, takže by je
// překryly; kreslí se proto zvlášť do hotového obrazu, s hloubkou scény, a barvy
// mají přesně takové, jaké jsou zadané (neprojdou tónovým mapováním).
import * as THREE from 'three'
import { Pass } from 'postprocessing'

// „mlha“ v téhle scéně znamená: s dálkou zprůhlednět
THREE.ShaderChunk.fog_fragment = '#ifdef USE_FOG\n gl_FragColor.a *= exp( - fogDensity * vFogDepth );\n#endif'

/**
 * Skladba obrazu: scéna (HDR + hloubka) → vzduch a mraky (HDR) → tón (8 bitů)
 * a do něj průhledné věci → plátno. EffectComposer z knihovny má vyhlazované
 * (MSAA) oba střídané cíle, takže každý celoobrazovkový průchod psal čtyřikrát víc
 * bodů a znovu je slučoval i s hloubkou. Tady se vyhlazuje jen scéna.
 */
export class Chain {
  constructor(renderer, samples) {
    this.renderer = renderer; this.passes = []
    const depthTexture = this.depth = new THREE.DepthTexture(1, 1, THREE.FloatType), o = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }
    this.inputBuffer = new THREE.WebGLRenderTarget(1, 1, { ...o, type: THREE.HalfFloatType, samples, depthTexture })
    this.hdr = new THREE.WebGLRenderTarget(1, 1, { ...o, type: THREE.HalfFloatType, depthBuffer: false })
    this.ldr = new THREE.WebGLRenderTarget(1, 1, { ...o, colorSpace: THREE.SRGBColorSpace, depthTexture }) // tatáž hloubka jako scéna
    renderer.autoClear = false
    this.setSize()
  }

  get multisampling() { return this.inputBuffer.samples }
  set multisampling(n) { if (n !== this.inputBuffer.samples) { this.inputBuffer.samples = n; this.inputBuffer.dispose() } }

  /** Průchod čte cíl from a píše do to (null = plátno). */
  add(pass, from, to) {
    pass.from = from; pass.to = to; pass.renderToScreen = !to
    pass.initialize(this.renderer, false, THREE.HalfFloatType)
    pass.setDepthTexture(this.depth)
    pass.setSize(this.inputBuffer.width, this.inputBuffer.height)
    this.passes.push(pass)
    return pass
  }

  setSize() {
    const { x, y } = this.renderer.getDrawingBufferSize(new THREE.Vector2())
    for (const t of [this.inputBuffer, this.hdr, this.ldr]) t.setSize(x, y)
    for (const p of this.passes) p.setSize(x, y)
  }

  /** @param only které průchody (jinak všechny zapnuté) */
  render(dt, only = () => true) {
    const r = this.renderer, gl = r.getContext()
    for (const p of this.passes) {
      if (!p.enabled || !only(p)) continue
      // cíl se celý přepíše → mobilní grafika nemusí načítat, co v něm bylo
      if (p.to && p.to !== p.from) { r.setRenderTarget(p.to); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]) }
      p.render(r, p.from, p.to, dt)
    }
  }
}

/** Průhledné věci do hotového obrazu. */
export class FxPass extends Pass {
  constructor(scene, camera) {
    super('FxPass', scene, camera)
    scene.fog = new THREE.FogExp2(0xffffff, 1 / 14000)
  }

  render(renderer, buffer) {
    renderer.setRenderTarget(buffer)
    renderer.render(this.scene, this.camera)
  }
}
