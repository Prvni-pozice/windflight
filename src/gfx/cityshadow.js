// cityshadow.js — stíny domů v širokém okolí. Ostrá mapa stínů (sky.js) stačí
// jen na pár desítek metrů kolem kluzáku; tahle pokryje celou čtvrť. Domy ani
// slunce se nehýbou, takže se překreslí jen občas: po kusu cesty nebo když
// přibudou domy. Čte ji každý materiál přes lit() v shading.js.
import * as THREE from 'three'
import { NO_SHADE, U } from './shading.js'

export const CITY_LAYER = 5 // vrstva, do které patří všechno, co tu vrhá stín
const HALF = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)

export class CityShadow {
  constructor(renderer, scene) {
    this.renderer = renderer; this.scene = scene; this.half = 0; this.at = new THREE.Vector3(1e9, 0, 0); this.sun = new THREE.Vector3(); this.stamp = -1; this.wait = 0
    this.cam = new THREE.OrthographicCamera(); this.cam.layers.set(CITY_LAYER)
    this.mat = new THREE.MeshBasicMaterial({ colorWrite: false })
  }

  /** @param half půlka strany pokrytého čtverce v m (0 = vypnuto), px bodů na stranu */
  setQuality([half, px]) {
    this.half = half; this.stamp = -1; U.uCityOn.value = 0
    if (this.rt && this.rt.width === px && half) return
    U.uCity.value = NO_SHADE; this.rt?.depthTexture.dispose(); this.rt?.dispose(); this.rt = null
    if (!half) return
    const d = new THREE.DepthTexture(px, px, THREE.UnsignedIntType)
    d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter
    this.rt = new THREE.WebGLRenderTarget(px, px, { depthTexture: d, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  }

  /** @param p kamera, dir kam se dívá, y výška země pod ní, sun směr ke slunci, stamp mění se, když přibudou domy */
  update(p, dir, y, sun, stamp, dt) {
    if (!this.half) return
    const h = this.half, k = h * 0.45 / Math.max(0.2, Math.hypot(dir.x, dir.z)), x = p.x + dir.x * k, z = p.z + dir.z * k
    this.wait -= dt
    const moved = Math.hypot(x - this.at.x, z - this.at.z) > h * 0.16 || this.sun.distanceToSquared(sun) > 2e-5
    if (!moved && (stamp === this.stamp || this.wait > 0)) return
    this.at.set(x, y, z); this.sun.copy(sun); this.stamp = stamp; this.wait = 1.5
    const c = this.cam, r = this.renderer, s = this.scene
    Object.assign(c, { left: -h, right: h, top: h, bottom: -h, near: 10, far: 6000 }); c.updateProjectionMatrix()
    // střed po celých bodech mapy, ať se okraje stínů při překreslení nehnou
    c.position.set(0, 0, 0).add(sun); c.lookAt(0, 0, 0); c.updateMatrixWorld()
    const q = this.at.clone().applyMatrix4(c.matrixWorldInverse), t = 2 * h / this.rt.width
    q.x = Math.round(q.x / t) * t; q.y = Math.round(q.y / t) * t; q.z += 3000
    c.position.copy(q.applyMatrix4(c.matrixWorld)); c.updateMatrixWorld()
    const old = { rt: r.getRenderTarget(), auto: r.shadowMap.autoUpdate, need: r.shadowMap.needsUpdate, mat: s.overrideMaterial, mw: s.matrixWorldAutoUpdate, bg: s.background, env: s.environment }
    r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = false; s.overrideMaterial = this.mat; s.matrixWorldAutoUpdate = false; s.background = null
    U.uCity.value = NO_SHADE // ať se do mapy nekreslí a zároveň z ní nečte
    r.setRenderTarget(this.rt); r.clear(); r.render(s, c); r.setRenderTarget(old.rt)
    r.shadowMap.autoUpdate = old.auto; r.shadowMap.needsUpdate = old.need; s.overrideMaterial = old.mat; s.matrixWorldAutoUpdate = old.mw; s.background = old.bg
    U.uCity.value = this.rt.depthTexture; U.uCityOn.value = 1
    U.uCityM.value.multiplyMatrices(HALF, c.projectionMatrix).multiply(c.matrixWorldInverse)
    U.uCityT.value.set(1 / this.rt.width, t)
  }
}
