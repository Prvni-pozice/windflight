// photos.js — letecké snímky dlaždic v jedné vrstvené textuře. Terén díky tomu
// kreslí celou krajinu jedním voláním a paměť grafiky má pevný strop
// (256 vrstev = 89 MB); koho vytlačit, když dojde místo, vybírá Ground._evict.
import * as THREE from 'three'

const PX = 256, LEVELS = 9

export class Photos {
  constructor(renderer) {
    this.r = renderer; this.n = 0; this.free = []; this.tex = null
    // každý snímek projde touhle texturou: grafika ho v ní zmenší a stupně se zkopírují do vrstvy
    const s = this.stage = new THREE.Texture()
    s.colorSpace = THREE.SRGBColorSpace; s.flipY = false; s.minFilter = THREE.LinearMipmapLinearFilter
  }

  /** Počet vrstev a ostrost při šikmém pohledu. Z dlaždic keep (nejdůležitější první) se přenese, co se vejde; ostatním zbude layer −1. */
  resize(n, aniso, keep) {
    const old = this.tex, gl = this.r.getContext()
    n = Math.min(n, gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)) // starší telefony jen 256
    if (n !== this.n) {
      const t = this.tex = new THREE.DataArrayTexture(null, PX, PX, n)
      t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter
      t.mipmaps = Array(LEVELS).fill(null); t.generateMipmaps = false; t.source.dataReady = false // jen zabrat místo
      t.anisotropy = aniso; t.needsUpdate = true; this.r.initTexture(t)
      this.n = n; this.free = Array.from({ length: n }, (_, i) => i)
      for (const k of keep) {
        const i = k.layer, from = this.r.properties.get(old).__webglTexture
        k.layer = this.free.length ? this._store(l => gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, from, l, i)) : -1
      }
      old?.dispose()
    } else if (old.anisotropy !== aniso) { old.anisotropy = aniso; old.needsUpdate = true }
  }

  /** Nahraje snímek (ImageBitmap 256×256) do volné vrstvy a vrátí ji. */
  put(im) {
    const s = this.stage, gl = this.r.getContext()
    s.image = im; s.needsUpdate = true; this.r.initTexture(s)
    return this._store(l => gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.r.properties.get(s).__webglTexture, l))
  }

  /** Zkopíruje všechny stupně do volné vrstvy; from(l) připojí zdroj stupně l. Totéž co renderer.copyTextureToTexture, ale s desetinou volání grafiky (za letu jde až 27 stupňů na snímek). */
  _store(from) {
    const { state, properties } = this.r, gl = this.r.getContext(), i = this.free.pop()
    this.fb ||= gl.createFramebuffer()
    state.bindTexture(gl.TEXTURE_2D_ARRAY, properties.get(this.tex).__webglTexture)
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fb)
    for (let l = 0; l < LEVELS; l++) { from(l); gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, i, 0, 0, PX >> l, PX >> l) }
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null); state.unbindTexture()
    return i
  }
}
