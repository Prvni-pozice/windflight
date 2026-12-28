// photos.js — letecké snímky dlaždic v jedné vrstvené textuře. Terén díky tomu
// kreslí celou krajinu jedním voláním a paměť grafiky má pevný strop
// (256 vrstev = 89 MB); co se nevejde, vytlačí nejdéle nepoužitý snímek.
import * as THREE from 'three'

const PX = 256, LEVELS = 9

export class Photos {
  constructor(renderer) {
    this.r = renderer; this.n = 0; this.free = []; this.tex = null; this.at = new THREE.Vector3()
    // každý snímek projde touhle texturou: grafika ho v ní zmenší a stupně se zkopírují do vrstvy
    const s = this.stage = new THREE.Texture()
    s.colorSpace = THREE.SRGBColorSpace; s.flipY = false; s.minFilter = THREE.LinearMipmapLinearFilter
  }

  /** Počet vrstev a ostrost při šikmém pohledu. Vrstvy od n výš zaniknou. */
  resize(n, aniso) {
    const old = this.tex, gl = this.r.getContext()
    n = Math.min(n, gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)) // starší telefony jen 256
    if (n !== this.n) {
      const t = this.tex = new THREE.DataArrayTexture(null, PX, PX, n)
      t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter
      t.mipmaps = Array(LEVELS).fill(null); t.generateMipmaps = false; t.source.dataReady = false // jen zabrat místo
      t.anisotropy = aniso; t.needsUpdate = true
      if (old) {
        const box = new THREE.Box3(), k = Math.min(n, this.n)
        for (let l = 0; l < LEVELS; l++) this.r.copyTextureToTexture(old, t, box.set(this.at.set(0, 0, 0), new THREE.Vector3(PX >> l, PX >> l, k)), null, l, l)
        old.dispose()
      }
      this.free = this.free.filter(i => i < n); for (let i = this.n; i < n; i++) this.free.push(i)
      this.n = n
    } else if (old.anisotropy !== aniso) { old.anisotropy = aniso; old.needsUpdate = true }
  }

  /** Nahraje snímek (ImageBitmap 256×256) do volné vrstvy a vrátí ji. */
  put(im) {
    const i = this.free.pop(), s = this.stage
    s.image = im; s.needsUpdate = true; this.r.initTexture(s); this.at.set(0, 0, i)
    for (let l = 0; l < LEVELS; l++) this.r.copyTextureToTexture(s, this.tex, null, this.at, l, l)
    return i
  }
}
