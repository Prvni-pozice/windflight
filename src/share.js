// share.js — výsledková karta (obrázek z letu + čas) a sdílení výzvy.
// Kamarád dostane odkaz, hra mu načte stejnou trať a tvého ducha.

/**
 * Karta 1200×630 (formát náhledu odkazu): snímek ze hry, přes něj čas.
 * @param shot plátno se snímkem scény (nebo null → jen barevné pozadí)
 */
export function buildCard(shot, { title, time, sub }) {
  const W = 1200, H = 630
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const x = c.getContext('2d')
  x.fillStyle = '#0c1622'
  x.fillRect(0, 0, W, H)
  if (shot && shot.width) {
    // vyplnit kartu (ořez na střed)
    const k = Math.max(W / shot.width, H / shot.height)
    const w = shot.width * k, h = shot.height * k
    x.drawImage(shot, (W - w) / 2, (H - h) / 2, w, h)
  }
  const g = x.createLinearGradient(0, H * 0.35, 0, H)
  g.addColorStop(0, 'rgba(8,18,30,0)')
  g.addColorStop(1, 'rgba(8,18,30,0.88)')
  x.fillStyle = g
  x.fillRect(0, 0, W, H)
  x.textBaseline = 'alphabetic'
  x.fillStyle = '#cfe8ff'
  x.font = '800 44px system-ui, sans-serif'
  x.fillText('WINDFLIGHT', 56, 84)
  x.fillStyle = '#ffffff'
  x.font = '800 150px system-ui, sans-serif'
  x.fillText(time, 52, H - 150)
  x.font = '700 46px system-ui, sans-serif'
  x.fillText(title, 56, H - 88)
  x.fillStyle = '#9fd0f5'
  x.font = '500 30px system-ui, sans-serif'
  x.fillText(sub, 56, H - 40)
  return c
}

const toBlob = canvas => new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.86))

/**
 * Sdílí výzvu: na mobilu systémové sdílení (s kartou, když to prohlížeč
 * umí), jinde zkopíruje odkaz do schránky.
 * @returns 'shared' | 'copied' | 'manual' (nic z toho nešlo — ukaž odkaz)
 */
export async function shareChallenge({ url, text, card }) {
  if (navigator.share) {
    try {
      const blob = card && await toBlob(card)
      const file = blob && new File([blob], 'windflight.jpg', { type: 'image/jpeg' })
      const withFile = file && navigator.canShare && navigator.canShare({ files: [file] })
      await navigator.share(withFile ? { text, url, files: [file] } : { text, url })
      return 'shared'
    } catch (e) {
      if (e && e.name === 'AbortError') return 'shared' // hráč sdílení zavřel sám
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`)
    return 'copied'
  } catch { return 'manual' }
}
