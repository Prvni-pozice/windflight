// gates.js — úkolová trať: sekvence bran (prstenců) nad reálnými místy.
// Rozmístěné tak, že bez termiky/svahového proudění nedoletíš — mezi
// branami je třeba nabírat výšku. Trať se dá za běhu vyměnit (setRoute):
// sprint, velký úkol a denní úkol sdílejí jeden svět.
import * as THREE from 'three'

export const GATE_R = 125 // poloměr průletu (m)

export class Gates {
  /** @param maxAlt strop bran (kus pod základnou mraků — výš termika nevynese) */
  constructor(scene, terrain, maxAlt = Infinity) {
    this.terrain = terrain
    this.maxAlt = maxAlt
    this.list = []
    this.current = 0
    this.group = new THREE.Group()

    this.ringGeo = new THREE.TorusGeometry(GATE_R, 8, 10, 36)
    this.matNext = new THREE.MeshBasicMaterial({ color: 0x37d67a, transparent: true, opacity: 0.95 })
    this.matFar = new THREE.MeshBasicMaterial({ color: 0x9fb4c8, transparent: true, opacity: 0.28 })
    this.matDone = new THREE.MeshBasicMaterial({ color: 0x37d67a, transparent: true, opacity: 0.1 })

    // světelný sloup nad AKTUÁLNÍ bránou — vidět zdaleka
    // užší a průsvitnější než dřív — sloup má bránu najít, ne přebít krajinu
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(16, 16, 2600, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x37d67a, transparent: true, opacity: 0.1,
        side: THREE.DoubleSide, depthWrite: false,
        // jinak three.js průhledný plášť kreslí nadvakrát a pokaždé znovu hledá shader
        forceSinglePass: true,
      }),
    )
    this.group.add(this.beam)
    scene.add(this.group)
  }

  /**
   * Postaví brány trati. @param gates [{x, z, alt, name}] @param from {x, z, alt} start
   * Větroň neumí prudce klesat (naplno potlačený ztratí jen asi 5 m na 100 m),
   * takže brána hluboko pod předchozí by se musela vykroužit. Nikdy proto
   * neleží níž, než kam se od předchozí doletí rovně a rychle.
   */
  setRoute(gates, from) {
    for (const g of this.list) this.group.remove(g.mesh)
    this.list = []
    this.current = 0
    let prev = { x: from.x, y: from.alt, z: from.z }
    for (const { x, z, alt, name } of gates) {
      // brána nikdy pod terénem (min 150 m nad zemí) ani nad dostupem termiky
      const y = Math.max(Math.min(alt, this.maxAlt), this.terrain.heightAt(x, z) + 150,
        prev.y - 30 - 0.04 * Math.hypot(x - prev.x, z - prev.z))
      prev = { x, y, z }
      const mesh = new THREE.Mesh(this.ringGeo, this.matFar)
      mesh.position.set(x, y, z)
      this.group.add(mesh)
      this.list.push({ x, y, z, name, mesh, done: false })
    }
    // prstence natočit kolmo na směr příletu (od předchozí brány / startu)
    for (let i = 0; i < this.list.length; i++) {
      const g = this.list[i]
      const prev = i === 0 ? from : this.list[i - 1]
      if (prev) g.mesh.lookAt(prev.x, g.y, prev.z)
    }
    this._refreshMats()
  }

  get total() { return this.list.length }
  get next() { return this.list[this.current] || null }

  _refreshMats() {
    this.list.forEach((g, i) => {
      g.mesh.material = g.done ? this.matDone : (i === this.current ? this.matNext : this.matFar)
    })
    const n = this.next
    if (this.beam) {
      this.beam.visible = !!n
      if (n) this.beam.position.set(n.x, n.y + 1300, n.z)
    }
  }

  /** Vrátí true, pokud byla právě proletěna další brána. */
  check(pos) {
    const g = this.next
    if (!g) return false
    const d = Math.sqrt((pos.x - g.x) ** 2 + (pos.y - g.y) ** 2 + (pos.z - g.z) ** 2)
    if (d < GATE_R) {
      g.done = true
      this.current++
      this._refreshMats()
      return true
    }
    return false
  }

  reset() {
    this.current = 0
    for (const g of this.list) g.done = false
    this._refreshMats()
  }

  update(t) {
    const g = this.next
    if (g) {
      const s = 1 + Math.sin(t * 3.5) * 0.04
      g.mesh.scale.set(s, s, s)
      this.beam.material.opacity = 0.055 + Math.sin(t * 2.2) * 0.03
    }
  }
}
