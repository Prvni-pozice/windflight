// crew.js — protějšek workeru (worker.js) na stránce: otázka → slib odpovědi.
// Zakládá se jako první věc při startu, ať se data krajiny stahují souběžně
// se vším ostatním, a ne až když je postavený svět.
export class Crew {
  /** @param o { meta: obdélník mapy, src: 'dmr5g' | 'alps', NS: mapa lesů na stranu, file: název zapečených dat | null } */
  constructor(o) {
    this.src = o.src; this.file = o.file
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    this.jobs = new Map(); this.id = 0
    this.worker.onmessage = ({ data }) => { const j = this.jobs.get(data.id); this.jobs.delete(data.id); data.error ? j.bad(new Error(data.error)) : j.ok(data.res) }
    this.worker.onerror = e => { for (const j of this.jobs.values()) j.bad(new Error('worker: ' + e.message)); this.jobs.clear() }
    this.worker.postMessage({ type: 'init', ...o })
  }

  ask(type, o = {}, transfer = []) { return new Promise((ok, bad) => { const id = ++this.id; this.jobs.set(id, { ok, bad }); this.worker.postMessage({ type, id, ...o }, transfer) }) }
}
