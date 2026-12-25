// fullscreen.js — hra přes celou obrazovku, bez lišt prohlížeče.
// Počítač, Android a iPad to umějí na klepnutí. Safari na iPhonu to stránkám
// nedovolí, tam zbývají dvě cesty:
//   • přejet prstem nahoru: lišta se schová, ale jen když se posouvá celá
//     stránka → dokument je tam vyšší než displej (třída ios-bar v index.html)
//   • ikona na ploše: hra se z ní spouští úplně bez lišt (manifest.webmanifest)
const root = document.documentElement, $ = id => document.getElementById(id)
const ask = root.requestFullscreen || root.webkitRequestFullscreen
const leave = document.exitFullscreen || document.webkitExitFullscreen
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement)
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
const iPhone = /iPhone|iPod/.test(navigator.userAgent)

/** @param flying () => boolean; za letu se návod nikdy sám neukáže */
export function initFullscreen(flying) {
  const btns = document.querySelectorAll('.full-btn')
  if (installed || !(ask || iPhone)) { for (const b of btns) b.style.display = 'none'; return }

  if (ask) {
    const label = () => { for (const b of btns) b.textContent = isFull() ? '⛶ Zpět do okna' : '⛶ Celá obrazovka' }
    for (const b of btns) {
      b.addEventListener('click', () => Promise.resolve(isFull() ? leave.call(document) : ask.call(root, { navigationUI: 'hide' })).catch(() => {}))
    }
    for (const e of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(e, label)
    return
  }

  // iPhone v Safari: sonda měří displej bez lišt, innerHeight to, co zbývá
  root.classList.add('ios-bar')
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;top:0;width:0;height:100lvh;visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  let off = false, open = false
  const show = () => {
    const bar = probe.offsetHeight - innerHeight > 10, wide = innerWidth > innerHeight
    if (!bar) open = false
    const on = bar && (open || (wide && !off && !flying()))
    if (on && !root.classList.contains('bar-hint')) scrollTo(0, 0) // ať je kam posouvat
    root.classList.toggle('bar-hint', on)
  }
  for (const b of btns) b.addEventListener('click', () => { open = true; scrollTo(0, 0); root.classList.add('bar-hint') })
  $('bar-dismiss').addEventListener('click', () => { off = true; open = false; root.classList.remove('bar-hint') })
  addEventListener('resize', show)
  show()
}
