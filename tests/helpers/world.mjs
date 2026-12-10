// Společný základ testů bez prohlížeče: stub DOM (three.js si kreslí textury
// do canvasu) a skutečný Terrain nad zapečenými výškami z public/terrain/.
import { readFileSync } from 'node:fs'

const ctxStub = new Proxy({}, { get: (t, p) => (p === 'canvas' ? {} : () => ctxStub), set: () => true })
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }) }
globalThis.performance ??= { now: () => 0 }
const store = new Map()
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
  key: i => [...store.keys()][i] ?? null,
  get length() { return store.size },
  clear: () => store.clear(),
}
globalThis.location ??= { search: '', pathname: '/' }

export const THREE = await import('../../node_modules/three/build/three.module.js')
const { Terrain } = await import('../../src/terrain.js')
export const { REGIONS, regionById, customRegion } = await import('../../src/regions.js')

const root = new URL('../../public/terrain/', import.meta.url)

/** Skutečný terén oblasti (Chamonix i česká předvolba) ze zapečených dat. */
export function loadTerrain(region) {
  const base = region.id === 'chamonix' ? 'chamonix' : `cz-${region.id}`
  const meta = JSON.parse(readFileSync(new URL(`${base}.json`, root), 'utf8'))
  const buf = readFileSync(new URL(`${base}.bin`, root))
  const heights = new Uint16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2)
  return new Terrain(meta, heights)
}
