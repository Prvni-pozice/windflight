// rescue.js — pojistky pro telefony, kde hra skončí jinak než zavřením:
//  - stránka spadla (došla paměť): při běhu leží v úložišti značka se stupněm
//    kvality, a když tam je i při dalším startu, začne se o stupeň níž
//  - telefon vzal hře grafiku (dlouho na pozadí): data textur už v paměti nejsou,
//    obraz by zůstal černý → stránku načíst znovu, jakmile je zase vidět
// Čistá logika kromě guard(); testuje se v Node (tests/pace.test.mjs).
import * as settings from './settings.js'

const MARK = 'windflight-bezi'
const put = v => { try { v ? localStorage.setItem(MARK, v) : localStorage.removeItem(MARK) } catch { /* private mode */ } }

/** Volat před volbou stupně. Vlastní volbu hráče nemění. @returns stupeň, na kterém hra minule spadla | null */
export function afterCrash(order, today) {
  let mark = null
  try { mark = localStorage.getItem(MARK) } catch { /* private mode */ }
  put(null)
  if (!order.includes(mark)) return null
  if (!order.includes(settings.get('quality'))) {
    const i = Math.max(0, order.indexOf(mark) - 1)
    settings.set('auto', { level: order[i], scale: 1, cap: i, day: today }) // výš až zítra
  }
  return mark
}

/**
 * Hlídat hru od začátku načítání (tam paměť dochází nejspíš).
 * @param level() právě nastavený stupeň, giveUp() grafika mizí pořád dokola, další načtení nemá smysl
 */
export function guard(level, giveUp) {
  const mark = () => put(document.hidden ? null : level()) // na pozadí smí telefon stránku zavřít, to není pád
  let lost = 0 // 1 = grafiku vzal na pozadí, 2 = před očima (nejspíš moc práce → příště níž)
  const again = () => {
    if (!lost || document.hidden) return
    if (lost === 1) { put(null); return location.reload() } // návrat z pozadí je běžný, i několikrát po sobě
    mark()
    const last = +sessionStorage.getItem(MARK) || 0; sessionStorage.setItem(MARK, Date.now())
    if (Date.now() - last < 60000) giveUp(); else location.reload()
  }
  mark(); setInterval(() => lost || mark(), 5000)
  addEventListener('pagehide', () => { if (lost !== 2) put(null) })
  document.addEventListener('visibilitychange', () => { if (!lost) mark(); again() })
  document.addEventListener('webglcontextlost', () => { lost = document.hidden ? 1 : 2; setTimeout(again, 300) }, true)
}
