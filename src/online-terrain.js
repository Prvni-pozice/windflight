// online-terrain.js — česká mapa složená za běhu z veřejných dlaždic:
//   výšky    Terrarium (AWS Open Data, Mapzen) — celý svět, bez klíče
//   povrch   Ortofoto ČR © ČÚZK (otevřená data CC BY 4.0) — jen území ČR
// Výsledek má stejný tvar jako zapečený Chamonix (meta + Uint16 výšky +
// Uint8 pokrytí), takže zbytek hry (fyzika, termika, stíny) běží beze změny.
// Letecký snímek se natáhne na terén jako textura; kde chybí (za hranicí),
// zůstane obarvení podle výšky.
import {
  bboxAround, tileRange, lonToPx, latToPx, terrariumHeight, resampleHeights,
  GRID, TERRARIUM_URL, IMAGERY,
} from './geo.js'

const HEIGHT_Z = 11 // ≈ 49 m/px na 50° s. š. — odpovídá herní mřížce

function loadImage(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous' // jinak by canvas nešel přečíst
    const t = setTimeout(() => { img.src = ''; reject(new Error('timeout')) }, timeoutMs)
    img.onload = () => { clearTimeout(t); resolve(img) }
    img.onerror = () => { clearTimeout(t); reject(new Error('tile')) }
    img.src = url
  })
}

/** Stáhne dlaždice s omezeným souběhem; chybějící vrací null. */
async function loadTiles(urlOf, range, z, onTile, retries = 1) {
  const jobs = []
  for (let ty = range.y0; ty <= range.y1; ty++) {
    for (let tx = range.x0; tx <= range.x1; tx++) jobs.push({ tx, ty, img: null })
  }
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++]
      for (let a = 0; a <= retries && !job.img; a++) {
        try { job.img = await loadImage(urlOf(z, job.tx, job.ty)) } catch { /* zkusit znovu / vynechat */ }
      }
      if (onTile) onTile()
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return jobs
}

/** Výšky z dlaždic Terrarium převzorkované na herní mřížku. */
async function heightsFromTiles(bbox, z, gw, gh, onTile) {
  const range = tileRange(bbox, z)
  const tiles = await loadTiles(TERRARIUM_URL, range, z, onTile, 2)
  if (tiles.some(t => !t.img)) throw new Error('Výšková data se nepodařilo stáhnout')
  const w = (range.x1 - range.x0 + 1) * 256, h = (range.y1 - range.y0 + 1) * 256
  const cv = document.createElement('canvas')
  cv.width = w; cv.height = h
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  for (const t of tiles) ctx.drawImage(t.img, (t.tx - range.x0) * 256, (t.ty - range.y0) * 256)
  const px = ctx.getImageData(0, 0, w, h).data
  const data = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) data[i] = terrariumHeight(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])
  return resampleHeights({ x0: range.x0 * 256, y0: range.y0 * 256, w, h, data }, bbox, z, gw, gh)
}

/** Letecký snímek oblasti do jednoho plátna (bílá = bez dat). */
async function orthoCanvas(bbox, z, urlOf, onTile) {
  const range = tileRange(bbox, z)
  const px0 = lonToPx(bbox.lon0, z), px1 = lonToPx(bbox.lon1, z)
  const py0 = latToPx(bbox.lat1, z), py1 = latToPx(bbox.lat0, z)
  const cv = document.createElement('canvas')
  cv.width = Math.round(px1 - px0); cv.height = Math.round(py1 - py0)
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, cv.width, cv.height)
  const tiles = await loadTiles(urlOf, range, z, onTile)
  let ok = 0
  for (const t of tiles) {
    if (!t.img) continue
    ctx.drawImage(t.img, Math.round(t.tx * 256 - px0), Math.round(t.ty * 256 - py0))
    ok++
  }
  return ok ? cv : null
}

/**
 * Snímek zmenšený na mřížku terénu:
 *  cover — pokrytí odhadnuté z barvy: 0 = bez snímku (za hranicí), 10 = les
 *          (tmavá zeleň), 30 = ostatní. Les řídí, kde stojí 3D stromy.
 *  rgb   — barva snímku v každé buňce (stromy se obarví podle fotky pod sebou)
 */
function gridFromPhoto(cv, gw, gh) {
  const small = document.createElement('canvas')
  small.width = gw; small.height = gh
  const ctx = small.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(cv, 0, 0, gw, gh)
  const px = ctx.getImageData(0, 0, gw, gh).data
  const cover = new Uint8Array(gw * gh), rgb = new Uint8Array(gw * gh * 3)
  for (let i = 0; i < gw * gh; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2]
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b
    if (r > 243 && g > 243 && b > 243) { cover[i] = 0; continue }
    const lum = 0.3 * r + 0.59 * g + 0.11 * b
    cover[i] = (lum < 78 && g >= r && g > b + 4) ? 10 : 30
  }
  // Okraj snímku (státní hranice) rozšířit o dvě buňky dovnitř: barva vrcholu
  // se mezi buňkami prolíná, textura končí ostře — bez toho po hranici běžela
  // přesvícená bílá linka.
  const out = cover.slice()
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (!cover[y * gw + x]) continue
      search: for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx, ny = y + dy
          if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && !cover[ny * gw + nx]) { out[y * gw + x] = 0; break search }
        }
      }
    }
  }
  return { cover: out, rgb }
}

/**
 * Základní snímek celé mapy: zapečený soubor z vlastního hostingu
 * (předvolby, viz scripts/bake_ortho.py), jinak složený z dlaždic.
 * @returns { ortho: plátno | null, cover, rgb }
 */
export async function loadPhoto(region, meta, { onProgress = () => {}, orthoZ = 13 } = {}) {
  const im = region.imagery
  if (!im) return { ortho: null, cover: null, rgb: null }
  let ortho = null
  if (!region.custom) {
    try {
      onProgress('Načítám leteckou mapu…')
      const file = region.source === 'baked' ? region.id : `cz-${region.id}`
      const img = await loadImage(`/terrain/${file}-ortho.jpg`, 30000)
      ortho = document.createElement('canvas')
      ortho.width = img.naturalWidth; ortho.height = img.naturalHeight
      ortho.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0)
    } catch { /* soubor chybí → zkusit dlaždice */ }
  }
  if (!ortho && IMAGERY[im.base] && im.base !== 's2') {
    try {
      let n = 0
      const r = tileRange(meta, orthoZ)
      const total = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)
      ortho = await orthoCanvas(meta, orthoZ, IMAGERY[im.base].url,
        () => onProgress(`Načítám leteckou mapu… ${++n}/${total}`))
    } catch (e) { console.warn('ortofoto nenačteno:', e) }
  }
  if (!ortho) return { ortho: null, cover: null, rgb: null }
  return { ortho, ...gridFromPhoto(ortho, meta.gw, meta.gh) }
}

/**
 * Výšky české oblasti. Předvolby je mají pro jistotu zapečené v repu
 * (public/terrain/cz-<id>.bin) — když AWS nejede, předvolba se stejně načte.
 * @param onProgress (text) → průběh na načítací obrazovku
 * @returns { meta, heights }
 */
export async function loadOnlineTerrain(region, { onProgress = () => {} } = {}) {
  const { gw, gh } = GRID
  const bbox = bboxAround(region.center.lat, region.center.lon)
  let res = null
  if (!region.custom) {
    try {
      const [meta, buf] = await Promise.all([
        fetch(`/terrain/cz-${region.id}.json`).then(r => (r.ok ? r.json() : null)),
        fetch(`/terrain/cz-${region.id}.bin`).then(r => (r.ok ? r.arrayBuffer() : null)),
      ])
      if (meta && buf && buf.byteLength === meta.gw * meta.gh * 2) {
        res = { heights: new Uint16Array(buf), hmin: meta.hmin, hmax: meta.hmax }
      }
    } catch { /* nevadí, vezmou se dlaždice */ }
  }
  if (!res) {
    let n = 0
    onProgress('Načítám výšky terénu…')
    res = await heightsFromTiles(bbox, HEIGHT_Z, gw, gh, () => onProgress(`Načítám výšky terénu… ${++n}`))
  }
  const meta = {
    name: region.name, ...bbox, gw, gh, hmin: res.hmin, hmax: res.hmax,
    source: 'Terrarium (Mapzen/AWS)',
  }
  return { meta, heights: res.heights }
}

/** Daleký horizont kolem oblasti (hrubé výšky do ~100 km) — bonus, smí selhat. */
export async function loadOnlineFar(region) {
  const bbox = bboxAround(region.center.lat, region.center.lon, 210, 210)
  const gw = 256, gh = 256
  const { heights } = await heightsFromTiles(bbox, 8, gw, gh)
  return { meta: { ...bbox, gw, gh }, heights }
}
