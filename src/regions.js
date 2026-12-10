// regions.js — oblasti, nad kterými se létá. Mont Blanc je zapečený v repu
// (ruční trať, WorldCover, daleké Alpy); česká místa se skládají z online
// dlaždic (výšky Terrarium, ortofoto ČÚZK) — viz online-terrain.js.
//
// Všechno, co dřív bylo natvrdo „Chamonix“ (start, trať, počasí, vesnice,
// hladina mlhy, pásma termiky a lesa), je tady jako data oblasti.
import * as settings from './settings.js'

const ALPS = {
  thermal: { hMin: 900, hMax: 3100, hOpt: 1900, hSpan: 2400, minSlope: 0.08, flat: 0 },
  ridge: { hMin: 1100, hMax: 3400 },
  forest: { hMin: 720, hMax: 2200, coverOnly: false },
  cloud: { base0: 2900, min: 2600, max: 4100 },
  fogTop: 1400,
}
// Česko: nížiny i hory do 1600 m. Termika se bere i z roviny (plachtí se
// tu hlavně v termice nad poli), les jen tam, kde ho ukazuje letecký snímek.
const CZ = {
  thermal: { hMin: 0, hMax: 9999, hOpt: 0, hSpan: 0, minSlope: 0, flat: 0.05 },
  ridge: { hMin: 0, hMax: 9999 },
  // tint: stromy stojí na fotce lesa, která je tmavší než malovaný terén
  forest: { hMin: 0, hMax: 1350, coverOnly: true, tint: 0x8fa08c },
  cloud: { base0: 1500, min: 1700, max: 2600 },
  fogTop: null, // dopočítá se z nejnižšího místa mapy
}

export const CHAMONIX = {
  id: 'chamonix', name: 'Mont Blanc', title: 'nad Mont Blankem', source: 'baked',
  center: { lat: 45.9237, lon: 6.8694 },
  start: { lat: 45.9290, lon: 6.8560, alt: 2600, headingDeg: 20 }, // nad Chamonix, čelem k Bréventu
  // [lat, lon, výška brány m n. m., popisek]
  race: [
    [45.9360, 6.8520, 2350, 'Brévent'],
    [45.9530, 6.8720, 2400, 'La Flégère'],
    [45.9620, 6.9200, 2300, 'Argentière'],
    [45.9080, 6.8760, 2350, 'Plan de l\'Aiguille'],
    [45.9225, 6.8705, 1550, 'cíl — Chamonix'],
  ],
  // Sprint: tři brány v jednom plynulém sestupu — výšku ze startu stačí
  // dobře rozměnit za rychlost, kroužit se nemusí. (Cíl je proto výš než
  // u velkého úkolu: z Flégère by se 700 m na 3 km nedalo sklesat rovně.)
  sprint: [
    [45.9360, 6.8520, 2350, 'Brévent'],
    [45.9530, 6.8720, 2250, 'La Flégère'],
    [45.9225, 6.8705, 1900, 'cíl — nad Chamonix'],
  ],
  // Zásobník bodů pro denní úkol (každý den jiná kombinace, stejná pro všechny).
  pool: [
    [45.9360, 6.8520, 2350, 'Brévent'],
    [45.9530, 6.8720, 2400, 'La Flégère'],
    [45.9620, 6.9200, 2300, 'Argentière'],
    [45.9080, 6.8760, 2350, 'Plan de l\'Aiguille'],
    [45.9820, 6.8920, 2450, 'Lac Blanc'],
    [45.9270, 6.7970, 2400, 'Aiguillette des Houches'],
    [45.9310, 6.9180, 2200, 'Montenvers'],
    [45.8900, 6.8550, 2300, 'Glacier des Bossons'],
    [45.8740, 6.7770, 2050, 'Bellevue'],
    [45.9450, 6.8880, 2000, 'Les Praz'],
  ],
  finish: [45.9225, 6.8705, 1550, 'cíl — Chamonix'],
  // [lat, lon, počet domů, poloměr m]
  towns: [
    [45.9237, 6.8694, 160, 900, 'Chamonix'],
    [45.9790, 6.9260, 60, 500, 'Argentière'],
    [45.8905, 6.7990, 70, 550, 'Les Houches'],
    [45.9450, 6.8880, 30, 300, 'Les Praz'],
  ],
  runway: { lat: 45.9286, lon: 6.8622, rot: 0.5 },
  menuLook: { lat: 45.8326, lon: 6.8652, alt: 3400 }, // masiv Mont Blancu
  ...ALPS,
}

// České předvolby: střed mapy + pojmenované body (souřadnice ověřené
// v GeoNames). První bod je „domov“ — nad ním se startuje a končí.
const cz = (id, name, title, center, pois) => ({
  id, name, title, source: 'online', center, pois, towns: [], ...CZ,
})

export const REGIONS = [
  CHAMONIX,
  cz('rana', 'Raná · České středohoří', 'nad Českým středohořím', { lat: 50.46, lon: 13.88 }, [
    [50.4030, 13.7538, 'letiště Raná'], [50.4071, 13.7716, 'Raná'], [50.4113, 13.8082, 'Oblík'],
    [50.4300, 13.7516, 'Milá'], [50.5277, 13.7639, 'Bořeň'], [50.5552, 13.9316, 'Milešovka'],
    [50.5279, 14.0183, 'Lovoš'], [50.4342, 14.0150, 'Hazmburk'], [50.3570, 13.7967, 'Louny'],
  ]),
  cz('snezka', 'Sněžka · Krkonoše', 'nad Krkonošemi', { lat: 50.70, lon: 15.68 }, [
    // domov těsně pod Sněžkou, ať sprint přes vrchol nezabere čtvrt hodiny
    [50.7178, 15.7439, 'Růžohorky'], [50.7361, 15.7398, 'Sněžka'], [50.7278, 15.7062, 'Studniční hora'],
    [50.6934, 15.7331, 'Pec pod Sněžkou'],
    [50.6525, 15.7417, 'Černá hora'], [50.7261, 15.6094, 'Špindlerův Mlýn'], [50.7410, 15.5829, 'Medvědín'],
    [50.6311, 15.7818, 'Janské Lázně'], [50.6242, 15.6464, 'letiště Vrchlabí'],
  ]),
  cz('lysa', 'Lysá hora · Beskydy', 'nad Beskydami', { lat: 49.53, lon: 18.40 }, [
    [49.5351, 18.3916, 'Ostravice'], [49.5459, 18.4483, 'Lysá hora'], [49.5081, 18.3718, 'Smrk'],
    [49.4959, 18.3136, 'Kněhyně'], [49.4912, 18.2231, 'Radhošť'], [49.5611, 18.5069, 'Travný'],
    [49.5928, 18.3597, 'Frýdlant nad Ostravicí'],
  ]),
  cz('praded', 'Praděd · Jeseníky', 'nad Jeseníky', { lat: 50.10, lon: 17.20 }, [
    [50.0731, 17.3069, 'Karlova Studánka'], [50.0831, 17.2308, 'Praděd'], [50.0581, 17.2303, 'Vysoká hole'],
    [50.1248, 17.1546, 'Červenohorské sedlo'], [50.1709, 17.1165, 'Keprník'], [50.1863, 17.1066, 'Šerák'],
    [50.0152, 17.3148, 'Malá Morávka'],
  ]),
  cz('palava', 'Pálava', 'nad Pálavou', { lat: 48.83, lon: 16.72 }, [
    [48.8742, 16.6722, 'Pavlov'], [48.8693, 16.6502, 'Děvín'], [48.8872, 16.6439, 'Dolní Věstonice'],
    [48.8056, 16.6378, 'Mikulov'], [48.7999, 16.8034, 'Lednice'], [48.7407, 16.7550, 'Valtice'],
  ]),
  cz('kremesnik', 'Křemešník · Vysočina', 'nad Vysočinou', { lat: 49.45, lon: 15.31 }, [
    [49.4313, 15.2234, 'Pelhřimov'], [49.4078, 15.3256, 'Křemešník'], [49.3835, 15.3662, 'Nový Rychnov'],
    [49.4282, 15.3655, 'Vyskytná'], [49.5415, 15.3593, 'Humpolec'], [49.5298, 15.2218, 'Želiv'],
    [49.5112, 15.1784, 'Červená Řečice'], [49.3896, 15.2347, 'Rynárec'], [49.4119, 15.2413, 'Skrýšov'],
  ]),
]

/** Vlastní místo („leť nad svou obcí“): mapa kolem bodu, tratě přes okolní vrchy. */
export function customRegion(lat, lon, name) {
  const la = Math.round(lat * 1000) / 1000, lo = Math.round(lon * 1000) / 1000
  const nm = String(name || 'Vlastní místo').slice(0, 40)
  return {
    ...cz(`c${la}_${lo}`, nm, `nad místem ${nm}`, { lat: la, lon: lo }, [[la, lo, nm]]),
    custom: true,
  }
}

export const regionById = id => REGIONS.find(r => r.id === id) || null

/** Co oblast potřebuje k opětovnému načtení (nastavení, odkaz na výzvu). */
export function regionRef(region) {
  return region.custom
    ? { lat: region.center.lat, lon: region.center.lon, name: region.name }
    : { id: region.id }
}

export function regionFromRef(ref) {
  if (!ref) return null
  if (ref.id) return regionById(ref.id)
  const lat = +ref.lat, lon = +ref.lon
  if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) < 80 && Math.abs(lon) <= 180) {
    return customRegion(lat, lon, ref.name)
  }
  return null
}

/** Oblast pro tenhle běh: odkaz (?mapa=rana / ?lat=&lon=&misto=) > uložená volba > Mont Blanc. */
export function currentRegion() {
  const q = new URLSearchParams(location.search)
  const fromUrl = q.has('mapa')
    ? regionFromRef({ id: q.get('mapa') })
    : (q.has('lat') ? regionFromRef({ lat: q.get('lat'), lon: q.get('lon'), name: q.get('misto') }) : null)
  return fromUrl || regionFromRef(settings.get('region')) || CHAMONIX
}

/** Přepnout oblast = uložit volbu a načíst hru znovu (svět se staví jednou). */
export function switchRegion(region) {
  settings.set('region', regionRef(region))
  location.href = location.pathname // bez ?mapa= / ?vyzva= z původního odkazu
}
