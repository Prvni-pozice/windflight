// geo.js — čistá geometrie mapových dlaždic (Web Mercator), bez DOM a bez
// three.js: stejný kód běží v prohlížeči (online načítání Česka) i v Node
// (scripts/bake_cz.mjs peče výšky předvoleb do public/terrain/).

export const MAP_KM = { w: 35, h: 31 }      // herní mapa — stejná jako Chamonix
export const GRID = { gw: 640, gh: 576 }    // mřížka výšek (≈ 55 m na buňku)

/** Obdélník mapy kolem středu. Metry na stupeň stejně jako fetch_terrain.mjs. */
export function bboxAround(lat, lon, wKm = MAP_KM.w, hKm = MAP_KM.h) {
  const mPerLon = 111320 * Math.cos(lat * Math.PI / 180)
  const dLon = wKm * 1000 / mPerLon / 2
  const dLat = hKm * 1000 / 110574 / 2
  return {
    lon0: lon - dLon, lon1: lon + dLon, lat0: lat - dLat, lat1: lat + dLat,
    widthM: Math.round(wKm * 1000), heightM: Math.round(hKm * 1000),
  }
}

/** Zeměpisná poloha → globální pixel Web Mercatoru v daném zoomu (dlaždice 256 px). */
export function lonToPx(lon, z) { return (lon + 180) / 360 * 256 * 2 ** z }
export function latToPx(lat, z) {
  const r = lat * Math.PI / 180
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 256 * 2 ** z
}

/** Které dlaždice pokrývají obdélník (včetně okraje pro bilineární vzorkování). */
export function tileRange(bbox, z) {
  return {
    x0: Math.floor(lonToPx(bbox.lon0, z) / 256), x1: Math.floor(lonToPx(bbox.lon1, z) / 256),
    y0: Math.floor(latToPx(bbox.lat1, z) / 256), y1: Math.floor(latToPx(bbox.lat0, z) / 256),
  }
}

/** Terrarium: výška v metrech z barvy pixelu. */
export function terrariumHeight(r, g, b) { return r * 256 + g + b / 256 - 32768 }

/**
 * Převzorkuje mozaiku dlaždic na herní mřížku (řádek 0 = sever).
 * @param mosaic { x0, y0, w, h, data: Float32Array výšek } — x0/y0 jsou
 *   globální pixely levého horního rohu mozaiky
 */
export function resampleHeights(mosaic, bbox, z, gw = GRID.gw, gh = GRID.gh) {
  const out = new Uint16Array(gw * gh)
  let hmin = Infinity, hmax = -Infinity
  const { w, h, data } = mosaic
  for (let gy = 0; gy < gh; gy++) {
    const lat = bbox.lat1 - gy / (gh - 1) * (bbox.lat1 - bbox.lat0)
    const fy = Math.max(0, Math.min(h - 1.001, latToPx(lat, z) - mosaic.y0 - 0.5))
    const y0 = Math.floor(fy), ty = fy - y0
    for (let gx = 0; gx < gw; gx++) {
      const lon = bbox.lon0 + gx / (gw - 1) * (bbox.lon1 - bbox.lon0)
      const fx = Math.max(0, Math.min(w - 1.001, lonToPx(lon, z) - mosaic.x0 - 0.5))
      const x0 = Math.floor(fx), tx = fx - x0
      const i = y0 * w + x0
      const v = data[i] * (1 - tx) * (1 - ty) + data[i + 1] * tx * (1 - ty) +
        data[i + w] * (1 - tx) * ty + data[i + w + 1] * tx * ty
      const m = Math.max(0, Math.round(v))
      out[gy * gw + gx] = m
      if (m < hmin) hmin = m
      if (m > hmax) hmax = m
    }
  }
  return { heights: out, hmin, hmax }
}

export const TERRARIUM_URL = (z, x, y) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`

// Zdroje leteckých snímků (všechny bez klíče, s povoleným čtením z prohlížeče).
// `note` = povinné uvedení zdroje, `link` = podmínky užití.
export const IMAGERY = {
  // Ortofoto ČR — otevřená data (CC BY 4.0), jen území ČR, mimo něj 404.
  cuzk: {
    url: (z, x, y) => `https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer/tile/${z}/${y}/${x}`,
    note: 'Ortofoto ČR © ČÚZK – on-line (CC BY 4.0)',
    link: 'https://www.cuzk.gov.cz/Predpisy/Podminky-poskytovani-prostor-dat-a-sitovych-sluzeb/Podminky-poskytovani-sitovych-sluzeb-CUZK.aspx',
  },
  // BD ORTHO — Licence Ouverte 2.0, jen Francie (za hranicí prázdná dlaždice).
  ign: {
    url: (z, x, y) => 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS' +
      `&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`,
    note: 'Ortofoto © IGN-F / Géoplateforme',
    link: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/',
  },
  // SWISSIMAGE — otevřená data swisstopo, jen Švýcarsko.
  swiss: {
    url: (z, x, y) => `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/${z}/${x}/${y}.jpeg`,
    note: '© swisstopo',
    link: 'https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices',
  },
  // Sentinel-2 cloudless 2016 — CC BY 4.0, celý svět, ~10 m/px.
  s2: {
    url: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`,
    note: 'Sentinel-2 cloudless © EOX (Copernicus Sentinel 2016)',
    link: 'https://s2maps.eu',
  },
}
export const ORTHO_URL = IMAGERY.cuzk.url

// ── světové metry mapy ↔ Web Mercator ────────────────────────────────
const R_MERC = 6378137

/**
 * Převod mezi metry herní mapy a globálními pixely Web Mercatoru v zoomu z.
 * Mapa je malá, takže lineárně — stejně je na terén natažený i letecký
 * snímek. Všechno, co má na snímek sedět (budovy, voda, jemný reliéf),
 * se proto umisťuje tímhle převodem, ne přes zeměpisnou šířku.
 * @param meta { lon0, lon1, lat0, lat1, widthM, heightM }
 */
export function mercFrame(meta, z) {
  const px0 = lonToPx(meta.lon0, z), py0 = latToPx(meta.lat1, z)
  const mx = meta.widthM / (lonToPx(meta.lon1, z) - px0)
  const mz = meta.heightM / (latToPx(meta.lat0, z) - py0)
  const span = 256 * 2 ** z
  return {
    z, px0, py0, mx, mz,
    toPx: (x, zz) => [px0 + x / mx, py0 + zz / mz],
    toWorld: (px, py) => [(px - px0) * mx, (py - py0) * mz],
    /** světové metry → metry EPSG:3857 (pro služby, které chtějí bbox) */
    toMerc: (x, zz) => [
      (px0 + x / mx) / span * 2 * Math.PI * R_MERC - Math.PI * R_MERC,
      Math.PI * R_MERC - (py0 + zz / mz) / span * 2 * Math.PI * R_MERC,
    ],
  }
}

// ── zdroje pro detail kolem kluzáku ──────────────────────────────────
/** Vektorové dlaždice OpenStreetMap (OpenFreeMap, schéma OpenMapTiles) — budovy a voda. */
export const OSM_TILEJSON = 'https://tiles.openfreemap.org/planet'
export const OSM_NOTE = '© OpenStreetMap, OpenFreeMap'

/** Výšky ČR z ČÚZK (otevřená data) jako LERC, bbox v EPSG:3857: 'dmr5g' holý terén, 'dmp' povrch i s lesy a domy. */
export const elevationUrl = (service, x0, y0, x1, y1, n, tolerance = 0.1) =>
  `https://ags.cuzk.gov.cz/arcgis2/rest/services/${service}/ImageServer/exportImage` +
  `?bbox=${x0.toFixed(2)},${y0.toFixed(2)},${x1.toFixed(2)},${y1.toFixed(2)}&bboxSR=3857&imageSR=3857` +
  `&size=${n},${n}&interpolation=RSP_BilinearInterpolation&format=lerc&pixelType=F32` +
  `&compressionTolerance=${tolerance}&adjustAspectRatio=false&f=image` // jinak si server výřez natáhne na čtvercové pixely

/** Výšky terénu ve Francii (IGN RGE ALTI) jako holá 32bitová čísla. */
export const IGN_DTM_URL = (x0, y0, x1, y1, n) =>
  'https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES' +
  `&STYLES=&CRS=EPSG:3857&BBOX=${x0.toFixed(2)},${y0.toFixed(2)},${x1.toFixed(2)},${y1.toFixed(2)}&WIDTH=${n}&HEIGHT=${n}` +
  '&FORMAT=image/x-bil;bits=32'
