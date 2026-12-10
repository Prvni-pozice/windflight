// leaderboard.js — klient API: žebříček po tratích (/api/scores) a duchové
// pro výzvy kamarádům (/api/ghost). Jméno hráče v localStorage. Server je
// lokální Vite middleware (VPS) nebo Vercel funkce — stejné relativní URL.
const NAME_KEY = 'windflight-name'

export function getSavedName() {
  return localStorage.getItem(NAME_KEY) || ''
}
export function saveName(name) {
  localStorage.setItem(NAME_KEY, name)
}

async function api(url, opts) {
  const r = await fetch(url, opts)
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
  return data
}

const post = body => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** @param task klíč tratě „oblast:typ“ (např. chamonix:sprint) */
export function fetchBoard(task) {
  return api(`/api/scores?task=${encodeURIComponent(task)}`)
}

// Podepsaný token na začátku kola — server jím ověří platnost času.
export async function requestSession() {
  return (await api('/api/scores?session=1')).token || null
}

// ms = čas letu; server jej ověří proti tokenu.
// place = jméno obce (jen u tratí nad obcí — do tabulky obcí)
export function submitScore(name, ms, token, task, place) {
  return api('/api/scores', post({ name, ms, token, task, place }))
}

/** Tabulka obcí: kde se nalétalo nejvíc a kdo je králem. */
export function fetchObce() {
  return api('/api/scores?obce=1')
}

/** Uloží ducha doletěného kola, vrátí id výzvy. */
export async function uploadGhost(payload) {
  return (await api('/api/ghost', post(payload))).id
}

export function fetchGhost(id) {
  return api(`/api/ghost?id=${encodeURIComponent(id)}`)
}
