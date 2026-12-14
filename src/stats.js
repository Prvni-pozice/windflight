// stats.js — anonymní počítadla: kolik lidí přišlo, kolik vzlétlo, doletělo
// a sdílelo, a jak hra běží na jejich zařízení. Žádné cookies ani údaje
// o člověku — na server jde jen název události a ten si přičte jedničku
// k dnešnímu dni (api/_lib.js handleStat). Přehled: /statistiky.
const FIRST = 'windflight-first'

export function track(ev) {
  try {
    const body = JSON.stringify({ ev })
    if (navigator.sendBeacon) navigator.sendBeacon('/api/stat', new Blob([body], { type: 'application/json' }))
    else fetch('/api/stat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
  } catch { /* měření nesmí hru nikdy shodit */ }
}

/** Jednou za návštěvu (panel prohlížeče); `fresh` = úplně první návštěva. */
export function trackVisit(touch, kind) {
  try {
    if (sessionStorage.getItem('wf-visit')) return
    sessionStorage.setItem('wf-visit', '1')
  } catch { /* soukromý režim: počítat každé načtení */ }
  track('visit')
  track(touch ? 'visit_touch' : 'visit_desktop')
  track('map_' + kind) // obec | cz | alps
  if (once('seen')) track('new')
}

/** true jen poprvé v tomhle prohlížeči (první vzlet, první cíl…). */
export function once(what) {
  try {
    const seen = JSON.parse(localStorage.getItem(FIRST) || '{}')
    if (seen[what]) return false
    seen[what] = 1
    localStorage.setItem(FIRST, JSON.stringify(seen))
    return true
  } catch { return false }
}

/** Průměrná plynulost po půl minutě letu → do jednoho ze čtyř košů. */
export function fpsBucket(fps) {
  return fps < 20 ? 'fps_lt20' : fps < 30 ? 'fps_20_30' : fps < 45 ? 'fps_30_45' : 'fps_45plus'
}
