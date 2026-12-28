// ghost.js — duch: záznam letu a jeho přehrání průsvitným kluzákem.
// Letíš proti svému rekordu (nebo proti kamarádovi, který tě vyzval) a
// vidíš, kde na něj ztrácíš — nejsilnější důvod dát si to „ještě jednou“.
//
// Záznam: 4 vzorky za sekundu × 5 čísel (x, y, z, kurz, náklon) v Uint16,
// přenáší se jako base64 (tříminutový sprint ≈ 10 kB).
import * as THREE from 'three'
import { GLIDERS, buildModel } from './glider.js'

export const GHOST_STEP_MS = 250
const MAX_SAMPLES = 4 * 60 * 45 // 45 minut — delší let se prostě dozáznamenávat nebude
const TAU = Math.PI * 2
const u16 = v => Math.max(0, Math.min(65535, Math.round(v)))
const angToU16 = a => u16((((a % TAU) + TAU) % TAU) / TAU * 65535)
const u16ToAng = v => v / 65535 * TAU

export class GhostRecorder {
  constructor() { this.reset() }

  reset() { this.buf = []; this.n = 0 }

  /** Volat každý krok simulace; sám si hlídá, kdy je čas na další vzorek. */
  sample(ms, g) {
    while (this.n < MAX_SAMPLES && ms >= this.n * GHOST_STEP_MS) {
      this.buf.push(u16(g.pos.x), u16(g.pos.y), u16(g.pos.z), angToU16(g.heading), angToU16(g.bank + Math.PI))
      this.n++
    }
  }

  encode() { return encodeGhost(Uint16Array.from(this.buf)) }
}

export function encodeGhost(arr) {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

export function decodeGhost(b64) {
  try {
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length - (bin.length % 10))
    for (let i = 0; i < bytes.length; i++) bytes[i] = bin.charCodeAt(i)
    const arr = new Uint16Array(bytes.buffer)
    return arr.length >= 10 ? arr : null
  } catch { return null }
}

/** Stav ducha v čase `ms` (lineárně mezi vzorky); null = záznam už skončil. */
export function ghostStateAt(arr, ms, out = {}) {
  const n = arr.length / 5
  const f = ms / GHOST_STEP_MS
  if (f >= n - 1) return null
  const i = Math.floor(f), t = f - i, a = i * 5, b = a + 5
  out.x = arr[a] + (arr[b] - arr[a]) * t
  out.y = arr[a + 1] + (arr[b + 1] - arr[a + 1]) * t
  out.z = arr[a + 2] + (arr[b + 2] - arr[a + 2]) * t
  // kurz nejkratší cestou přes sever (359° → 1° nesmí otočit dokola)
  const h0 = u16ToAng(arr[a + 3])
  let dh = u16ToAng(arr[b + 3]) - h0
  if (dh > Math.PI) dh -= TAU
  if (dh < -Math.PI) dh += TAU
  out.heading = h0 + dh * t
  const k0 = u16ToAng(arr[a + 4]) - Math.PI, k1 = u16ToAng(arr[b + 4]) - Math.PI
  out.bank = k0 + (k1 - k0) * t
  return out
}

export class GhostPlayer {
  constructor(scene) {
    this.scene = scene
    this._wear(GLIDERS.standard)
    this.data = null
    this.label = ''
  }

  /** Duch letí v témže druhu letadla jako záznam: větroň, nebo motorové. */
  _wear(spec) {
    if (this.model) { this.scene.remove(this.model); this.model.traverse(m => { m.geometry?.dispose(); m.material?.dispose() }) }
    this.spec = spec
    this.model = buildModel({ ...spec, look: { type: spec.look.type, body: 0xbfe2ff, accent: 0x4aa3e8, ghost: true } })
    this.model.visible = false
    this.scene.add(this.model)
  }

  /** @param data Uint16Array záznamu nebo null (bez ducha), spec = motorové letadlo, ve kterém záznam vznikl */
  set(data, label = '', spec = GLIDERS.standard) {
    if (data && spec !== this.spec) this._wear(spec)
    this.data = data
    this.label = label
    this.model.visible = false
  }

  update(ms) {
    const s = this.data && ghostStateAt(this.data, ms, _s)
    this.model.visible = !!s
    if (!s) return
    this.model.position.set(s.x, s.y, s.z)
    this.model.rotation.set(0, 0, 0)
    this.model.rotateY(-s.heading)
    this.model.rotateZ(-s.bank)
  }

  hide() { this.model.visible = false }
}

const _s = {}
