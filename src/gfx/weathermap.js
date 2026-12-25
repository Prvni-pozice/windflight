// weathermap.js — kde na obloze stojí mraky. Knihovna mraků čte mapu počasí
// (textura shora); místo náhodného šumu ji kreslíme sami, aby každý kumulus
// stál přesně nad svou termikou — podle nich se ve hře hledá stoupání.
//   R kumuly nad termikami + ozdobné za okrajem mapy   G tmavé dešťové mraky
//   B vysoká oblačnost   A mlha v údolích
import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

export const SIZE = 51200 // m, strana mapy počasí; dál se opakuje

export class WeatherMap {
  constructor(renderer, frame, noise, px = 1024) {
    this.r = renderer; this.f = frame; this.px = px; this.t = 1e9
    this.rt = new THREE.WebGLRenderTarget(px, px, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping })
    this.back = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { n: { value: noise } }, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform sampler2D n; void main(){ gl_FragColor = vec4(0.0, 0.0, texture2D(n, vUv).b, 1.0); }',
    }))
    this.max = 420
    this.pos = new Float32Array(this.max * 3); this.par = new Float32Array(this.max * 4)
    const g = this.geo = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('aPar', new THREE.BufferAttribute(this.par, 4))
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { n: { value: noise }, uPx: { value: px } }, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: 'attribute vec4 aPar; uniform float uPx; varying vec4 vP; varying vec2 vC; void main(){ vP = aPar; vC = position.xy; gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0); gl_PointSize = 2.0 * position.z * uPx; }',
      fragmentShader: /* glsl */`uniform sampler2D n; varying vec4 vP; varying vec2 vC; void main(){
        vec2 q = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) * 2.0 - 1.0;
        // okraj rozervat šumem, ať kumulus není koláč
        vec2 s = q * 0.055 + vC * 7.0 + vP.z;
        float e = texture2D(n, s).r * 0.65 + texture2D(n, s * 2.7 + 0.37).r * 0.35;
        float d = length(q) + (0.5 - e) * 0.62;
        float w = clamp(1.0 - d, 0.0, 1.0); w = clamp(w * 1.55, 0.0, 1.0) * vP.x;
        gl_FragColor = vP.y > 0.5 ? vec4(0.0, w, 0.0, 0.0) : vec4(w, 0.0, 0.0, 0.0); }`,
    }))
    this.points.frustumCulled = false
    this.scene = new THREE.Scene(); this.scene.add(this.points)
    this.cam = new THREE.Camera()
    // za okrajem mapy se nelétá, ale obloha tam prázdná být nemá
    let s = 12345; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
    this.deco = []
    for (let i = 0; i < 400 && this.deco.length < 60; i++) {
      const x = (rnd() - 0.5) * (SIZE - 4000), z = (rnd() - 0.5) * (SIZE - 4000)
      if (Math.abs(x) < frame.sx / 2 + 900 && Math.abs(z) < frame.sz / 2 + 900) continue
      this.deco.push({ x: x + frame.cx, z: z + frame.cz, r: 700 + rnd() * 900, k: 0.55 + rnd() * 0.45, seed: rnd() })
    }
  }

  /** @param clouds [{x, z, r, k, seed}] kumuly; rain totéž pro dešťové mraky */
  draw(clouds, rain = []) {
    let n = 0
    const put = (c, kind) => {
      if (n >= this.max) return
      this.pos[n * 3] = (c.x - this.f.cx) / SIZE + 0.5; this.pos[n * 3 + 1] = (c.z - this.f.cz) / SIZE + 0.5; this.pos[n * 3 + 2] = c.r / SIZE
      this.par[n * 4] = c.k; this.par[n * 4 + 1] = kind; this.par[n * 4 + 2] = c.seed; n++
    }
    for (const c of clouds) put(c, 0)
    for (const c of this.deco) put(c, 0)
    for (const c of rain) put(c, 1)
    this.geo.setDrawRange(0, n); this.geo.attributes.position.needsUpdate = this.geo.attributes.aPar.needsUpdate = true
    const r = this.r, old = r.getRenderTarget(), ac = r.autoClear
    r.autoClear = false; r.setRenderTarget(this.rt); this.back.render(r); r.render(this.scene, this.cam)
    r.setRenderTarget(old); r.autoClear = ac
  }
}
