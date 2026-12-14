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
  // povrch: zapečený satelitní snímek celé mapy + ostré výřezy IGN za letu
  // (francouzská strana; jinde zůstane satelit)
  imagery: { base: 's2', patch: 'ign', gain: 1.55, sat: 1.25, lift: 0.7 },
  fine: { source: 'terrarium', size: 6144 }, // jemný reliéf kolem kluzáku (fine-terrain.js)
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
  // povrch: Ortofoto ČR — základ celé mapy (předvolby zapečené) + ostré výřezy za letu
  imagery: { base: 'cuzk', patch: 'cuzk', gain: 1.6, sat: 1.45, lift: 0.85 },
  fine: { source: 'dmr5g', size: 4096 },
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
  // velká města — budovy jsou jen na snímku, ale Hrad a Vltavu pozná každý
  cz('praha', 'Praha', 'nad Prahou', { lat: 50.075, lon: 14.43 }, [
    [50.0975, 14.4217, 'Letná'], [50.0908, 14.4017, 'Pražský hrad'], [50.0835, 14.3951, 'Petřínská rozhledna'],
    [50.0810, 14.4511, 'Žižkovská věž'], [50.0642, 14.4198, 'Vyšehrad'], [50.1164, 14.4129, 'zámek Troja'],
    [50.0834, 14.3262, 'letohrádek Hvězda'], [50.0803, 14.3876, 'Strahov'], [50.1316, 14.5258, 'letiště Letňany'],
  ]),
  cz('brno', 'Brno', 'nad Brnem', { lat: 49.21, lon: 16.60 }, [
    [49.2375, 16.5561, 'letiště Medlánky'], [49.1945, 16.5994, 'Špilberk'], [49.1911, 16.6074, 'Petrov'],
    [49.2306, 16.5170, 'Brněnská přehrada'], [49.2566, 16.4620, 'hrad Veveří'], [49.3051, 16.5761, 'Babí lom'],
    [49.2192, 16.6764, 'Hády'],
  ]),
  cz('ostrava', 'Ostrava', 'nad Ostravou', { lat: 49.84, lon: 18.26 }, [
    [49.8194, 18.2800, 'Dolní Vítkovice'], [49.8305, 18.2994, 'Slezskoostravský hrad'], [49.8417, 18.2917, 'Nová radnice'],
    [49.8677, 18.2728, 'Landek'], [49.8392, 18.3142, 'halda Ema'], [49.8444, 18.2113, 'Hošťálkovice'],
    [49.8965, 18.1853, 'zámek Hlučín'],
  ]),
  cz('plzen', 'Plzeň', 'nad Plzní', { lat: 49.745, lon: 13.40 }, [
    [49.7234, 13.4528, 'letiště Letkov'], [49.7475, 13.3776, 'katedrála sv. Bartoloměje'], [49.7469, 13.3878, 'Prazdroj'],
    [49.6810, 13.4651, 'Radyně'], [49.8028, 13.3415, 'Krkavec'], [49.7673, 13.4305, 'rozhledna Chlum'],
    [49.7780, 13.3980, 'Bolevecké rybníky'],
  ]),
]

/**
 * Mapa kolem obce („leť nad svou obcí“). Klíčem je id obce z GeoNames —
 * všichni z téže obce tak sdílejí trať, rekordy i žebříček.
 * @param place { id, name, lat, lon }
 * @param marks zajímavá místa z places.js — blízká se stanou body tratí
 *   (brána „hrad Roštejn“ je lepší než „Vrch 612 m“)
 */
export function placeRegion(place, marks = []) {
  const nm = String(place.name || 'Obec').slice(0, 40)
  const near = marks
    .filter(m => 'HZRV'.includes(m.type))
    .map(m => ({ m, d: Math.hypot((m.lon - place.lon) * 71.5, (m.lat - place.lat) * 110.6) }))
    .filter(o => o.d > 1.2 && o.d < 11)
    .sort((a, b) => a.d - b.d).slice(0, 16)
    .map(o => [o.m.lat, o.m.lon, o.m.name])
  return {
    ...cz(`o${place.id}`, nm, `nad obcí ${nm}`, { lat: place.lat, lon: place.lon }, [[place.lat, place.lon, nm], ...near]),
    custom: true, // výšky i snímek se skládají z dlaždic, nic zapečeného
    place: { id: place.id, name: nm, lat: place.lat, lon: place.lon },
  }
}

export const regionById = id => REGIONS.find(r => r.id === id) || null

/** Co oblast potřebuje k opětovnému načtení (nastavení, odkaz na výzvu). */
export function regionRef(region) {
  return region.place ? { o: region.place.id, lat: region.place.lat, lon: region.place.lon, name: region.place.name }
    : { id: region.id }
}

/**
 * Odkaz na oblast pro tenhle běh: adresa (?mapa=rana / ?obec=3064316 /
 * ?lat=&lon=) > uložená volba > Mont Blanc. Obce se dohledávají v datech
 * (places.js), proto se tu vrací jen odkaz a oblast z něj staví main.js.
 */
export function currentRef() {
  const q = new URLSearchParams(location.search)
  if (q.has('mapa') && regionById(q.get('mapa'))) return { id: q.get('mapa') }
  if (q.has('obec')) return { o: +q.get('obec') }
  if (q.has('lat')) return { lat: +q.get('lat'), lon: +q.get('lon'), name: q.get('misto') }
  return settings.get('region') || { id: CHAMONIX.id }
}

/** Přepnout oblast = uložit volbu a načíst hru znovu (svět se staví jednou). */
export function switchRegion(region, query = '') {
  settings.set('region', regionRef(region))
  location.href = location.pathname + query // bez ?mapa= / ?vyzva= z původního odkazu
}
