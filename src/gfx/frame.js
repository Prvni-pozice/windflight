// frame.js — souřadnice světa pro grafiku. Herní mapa zůstává, jaká byla:
// metry, x = východ, y = nadmořská výška, z = jih, počátek v SZ rohu. Na mapu
// je nataženo ortofoto ve Web Mercatoru, takže dlaždice snímku jsou ve světě
// přesné obdélníky.
import * as THREE from 'three'
import { Ellipsoid, Geodetic } from '@takram/three-geospatial'
import { mercFrame } from '../geo.js'
import { FAR } from './codec.js'

export { FAR }
const RAD = Math.PI / 180

export class Frame {
  constructor(meta) {
    this.meta = meta
    this.sx = meta.widthM; this.sz = meta.heightM
    this.cx = this.sx / 2; this.cz = this.sz / 2
    this.m = mercFrame(meta, 0) // při zoomu 0 je celý svět 256 px
    this.toMerc = this.m.toMerc
    const [px, py] = this.m.toPx(this.cx, this.cz)
    this.lon = px / 256 * 360 - 180
    this.lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * py / 256))) / RAD
  }

  /** Obdélník dlaždice ve světě: { ox, oz, sx, sz }. */
  tile(z, x, y) {
    const k = 256 / 2 ** z, [ox, oz] = this.m.toWorld(x * k, y * k)
    return { ox, oz, sx: k * this.m.mx, sz: k * this.m.mz }
  }

  tileAt(z, x, zz) {
    const k = 256 / 2 ** z, [px, py] = this.m.toPx(x, zz)
    return [Math.floor(px / k), Math.floor(py / k)]
  }

  /** O kolik je povrch za okrajem mapy níž kvůli zakřivení Země. Uvnitř mapy
   *  0 — tam létá fyzika v rovném světě a obraz s ní musí souhlasit. */
  curve(x, z) {
    const dx = Math.max(0, Math.abs(x - this.cx) - this.cx), dz = Math.max(0, Math.abs(z - this.cz) - this.cz)
    return (dx * dx + dz * dz) / 12756000
  }

  /** Matice svět → střed Země (pro atmosféru a mraky). */
  ecef() {
    const pos = new Geodetic(this.lon * RAD, this.lat * RAD, 0).toECEF()
    const e = new THREE.Vector3(), n = new THREE.Vector3(), u = new THREE.Vector3()
    Ellipsoid.WGS84.getEastNorthUpVectors(pos, e, n, u)
    return new THREE.Matrix4().makeBasis(e, u, n.negate()).setPosition(pos)
      .multiply(new THREE.Matrix4().makeTranslation(-this.cx, 0, -this.cz))
  }
}
