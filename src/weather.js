// weather.js — skutečné počasí pro střed oblasti z Open-Meteo (zdarma, bez klíče).
// Když API nejde (offline, limit), letí se záložní pěkný den — hra funguje vždy.
import * as THREE from 'three'

const FAIR = {
  live: false,
  windSpeed: 4.5,        // m/s v hladině hřebenů
  windDirDeg: 300,       // odkud fouká (meteorologicky) — SZ
  cloudCover: 0.3,
  cloudHigh: 0.25,       // vysoká oblačnost (cirry)
  precip: 0,             // srážky mm/h → dešťové clony
  temp: 18,
  snowLine: null,
}

/**
 * Volba hráče místo dnešního počasí: pěkný den v létě nebo v zimě.
 * day = [měsíc od nuly, den], hours = v kolik slunečního času se smí hrát,
 * ať krajina není večer potmě. `snow` = sníh všude.
 */
export const SEASONS = {
  leto: { day: [5, 21], hours: [9, 17], weather: { ...FAIR, temp: 24, label: 'letní den' } },
  zima: { day: [0, 20], hours: [10, 14.5], snow: true, weather: { ...FAIR, temp: -4, label: 'zimní den' } },
}

/** Datum a čas, podle kterého svítí slunce. */
export function seasonDate(season, lon, now = new Date()) {
  const s = SEASONS[season]
  if (!s) return now
  const d = new Date(now), solar = (now.getUTCHours() + now.getUTCMinutes() / 60 + lon / 15 + 24) % 24
  d.setUTCMonth(...s.day)
  d.setUTCHours(0, Math.round((Math.max(s.hours[0], Math.min(s.hours[1], solar)) - lon / 15) * 60), 0, 0)
  return d
}

export async function loadWeather(LAT, LON) {
  const fallback = { ...FAIR, label: 'záložní scénář (API nedostupné)' }
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
      '&current=temperature_2m,cloud_cover,cloud_cover_high,precipitation,wind_speed_10m,wind_direction_10m,snow_depth' +
      '&hourly=wind_speed_850hPa,wind_direction_850hPa,freezing_level_height&forecast_hours=1&wind_speed_unit=ms&timezone=auto'
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const d = await r.json()
    const cur = d.current
    // vítr ve výšce hřebenů (850 hPa ≈ 1500 m) je pro plachtění směrodatnější
    const w850s = d.hourly?.wind_speed_850hPa?.[0]
    const w850d = d.hourly?.wind_direction_850hPa?.[0]
    return applyUrlOverrides({
      live: true,
      windSpeed: Math.max(1, w850s ?? cur.wind_speed_10m * 1.6),
      windDirDeg: w850d ?? cur.wind_direction_10m,
      cloudCover: (cur.cloud_cover ?? 30) / 100,
      cloudHigh: (cur.cloud_cover_high ?? 0) / 100,
      precip: cur.precipitation ?? 0,
      temp: cur.temperature_2m ?? 15,
      snowLine: snowLine(cur.snow_depth, d.hourly?.freezing_level_height?.[0], d.elevation),
      label: `živé počasí ${new Date().toLocaleDateString('cs-CZ')}`,
    })
  } catch {
    return applyUrlOverrides(fallback)
  }
}

/**
 * Odkud výš leží sníh (m n. m.), nebo null. Model dává sněhovou pokrývku
 * jen pro výšku své buňky: leží-li tam, je čára pod ní; jinak se v zimních
 * měsících bere kus pod nulovou izotermou (výš napadlo, i když dole taje).
 */
export function snowLine(depthM, freezingM, cellElevM, month = new Date().getMonth()) {
  if (depthM > 0.03) return Math.round((cellElevM ?? 0) - 150)
  const winter = month >= 10 || month <= 3
  if (winter && Number.isFinite(freezingM)) return Math.round(Math.max((cellElevM ?? 0) + 100, freezingM - 150))
  return null
}

/** Ladicí přepisy počasí v URL (jako `?cas=`): `?mraky=70&cirry=80&dest=2&vitr=6&snih=900`.
 *  Bez nich se nic nemění — hraje se na skutečné počasí. */
export function applyUrlOverrides(w) {
  if (typeof location === 'undefined') return w
  const q = new URLSearchParams(location.search)
  const num = k => { const v = parseFloat(q.get(k)); return Number.isFinite(v) ? v : null }
  const mraky = num('mraky'); if (mraky != null) w.cloudCover = Math.min(1, mraky / 100)
  const cirry = num('cirry'); if (cirry != null) w.cloudHigh = Math.min(1, cirry / 100)
  const dest = num('dest'); if (dest != null) w.precip = dest
  const vitr = num('vitr'); if (vitr != null) w.windSpeed = vitr
  const snih = num('snih'); if (snih != null) w.snowLine = snih > 0 ? snih : null // ?snih=0 = bez sněhu
  return w
}

/** Odvozené letové parametry dne. Termika má vždy hratelné minimum. */
export function deriveConditions(w, sunElevDeg, cloud = { base0: 2900, min: 2600, max: 4100 }, hmax = 0) {
  const sunFactor = Math.max(0, Math.min(1, sunElevDeg / 38)) // slunce nízko = slabá termika
  const cloudFactor = 1 - 0.55 * w.cloudCover
  const thermalStrength = Math.max(3.5, 6.5 * sunFactor * cloudFactor) // m/s v jádru (min. hratelné)
  const cloudBase = Math.round(cloud.base0 + 900 * (1 - w.cloudCover) + (w.temp - 10) * 25)
  // základna vždy kus nad nejvyšším kopcem oblasti, jinak by brány nad
  // hřebeny (Sněžka, Praděd) byly výš, než kam termika vynese
  const baseMin = Math.max(cloud.min, hmax + 650)
  // vektor větru: meteorologický směr = ODKUD fouká; svět: x=východ, z=jih
  const rad = (w.windDirDeg + 180) * Math.PI / 180 // kam fouká
  // čepice 7 m/s: reálný orkán by hru zabil — směr zůstává reálný, síla hratelná
  const windVec = new THREE.Vector3(Math.sin(rad), 0, -Math.cos(rad)).multiplyScalar(Math.min(7, w.windSpeed))
  return { thermalStrength, cloudBase: Math.max(baseMin, Math.min(cloud.max, cloudBase)), windVec }
}

/** Poloha slunce pro daný čas a místo (přibližný solární výpočet).
 *  Pro ladění grafiky lze čas přebít v URL: `?cas=8:00` (UTC) a `?den=6-21`. */
export function sunPosition(LAT, LON, date = new Date()) {
  const rad = Math.PI / 180
  if (typeof location !== 'undefined') {
    const q = new URLSearchParams(location.search).get('cas')
    if (q && /^\d{1,2}:\d{2}$/.test(q)) {
      const [hh, mm] = q.split(':').map(Number)
      date = new Date(date)
      date.setUTCHours(hh, mm, 0, 0)
    }
    // …a den v roce: `?den=6-21` (letní slunce uprostřed zimy)
    const d = new URLSearchParams(location.search).get('den')
    if (d && /^\d{1,2}-\d{1,2}$/.test(d)) {
      const [mo, dd] = d.split('-').map(Number)
      date = new Date(date)
      date.setUTCMonth(mo - 1, dd)
    }
  }
  const days = (date - new Date(date.getFullYear(), 0, 0)) / 86400000
  const decl = -23.44 * Math.cos((360 / 365) * (days + 10) * rad) // deklinace
  const solarTime = date.getUTCHours() + date.getUTCMinutes() / 60 + LON / 15
  const hourAng = (solarTime - 12) * 15
  const elev = Math.asin(
    Math.sin(decl * rad) * Math.sin(LAT * rad) +
    Math.cos(decl * rad) * Math.cos(LAT * rad) * Math.cos(hourAng * rad),
  ) / rad
  const az = Math.atan2(
    Math.sin(hourAng * rad),
    Math.cos(hourAng * rad) * Math.sin(LAT * rad) - Math.tan(decl * rad) * Math.cos(LAT * rad),
  ) / rad + 180 // azimut od severu po směru hodin
  return { elevDeg: elev, azimuthDeg: az }
}

/** Směr KE slunci ve světových osách (x=východ, z=jih), pro světlo a termiku. */
export function sunDirVector(sun) {
  const el = Math.max(6, sun.elevDeg) * Math.PI / 180 // v noci drž nízké slunce, ať je vidět
  const az = sun.azimuthDeg * Math.PI / 180
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize()
}
