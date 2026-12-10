#!/usr/bin/env python3
"""Zapeče seznam českých obcí a zajímavých míst do public/data/cz.json.

  obce   — GeoNames (CC BY 4.0), třída P: „Letíš nad: Louny“, hledání domova,
           žebříčky obcí (klíč = geonameid, stejné id vrací i Open-Meteo geocoding)
  místa  — OpenStreetMap (ODbL, © přispěvatelé OpenStreetMap): hrady, zámky,
           rozhledny, vrcholy a sportovní letiště pro Letecký deník a popisky
           v krajině. Berou se jen místa s heslem na Wikipedii / Wikidatech
           (rozhledny všechny), ať v deníku nejsou bezejmenné kóty.
  sady   — ručně sestavené sbírky (Koruna hor, slavné hrady…) — dohledají se
           v datech podle jména a polohy; co se nenajde, vloží se ručně.

Použití: python3 scripts/bake_places.py [adresář_s_mezipamětí]
  (do mezipaměti se ukládá CZ.zip a osm.json, ať se při ladění nestahují znovu)
"""
import io, json, math, os, sys, urllib.parse, urllib.request, zipfile

CACHE = sys.argv[1] if len(sys.argv) > 1 else '/tmp/windflight-bake'
os.makedirs(CACHE, exist_ok=True)
UA = {'User-Agent': 'windflight-data-bake/1.0'}

OVERPASS = '''[out:json][timeout:170];
area["ISO3166-1"="CZ"][admin_level=2]->.cz;
(
  nwr["historic"="castle"]["name"](area.cz);
  nwr["man_made"="tower"]["tower:type"="observation"]["name"](area.cz);
  node["natural"="peak"]["name"]["ele"](area.cz);
  nwr["aeroway"="aerodrome"]["name"](area.cz);
);
out center tags;'''


def cached(name, fetch):
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        with open(path, 'wb') as f:
            f.write(fetch())
    return open(path, 'rb').read()


def get(url, data=None):
    req = urllib.request.Request(url, data=data, headers=UA)
    with urllib.request.urlopen(req, timeout=240) as r:
        return r.read()


def km(a, b):
    """Vzdálenost dvou bodů (lat, lon) v km — na Česko stačí rovinný odhad."""
    dx = (a[1] - b[1]) * 111.32 * math.cos(math.radians(a[0]))
    dy = (a[0] - b[0]) * 110.57
    return math.hypot(dx, dy)


r4 = lambda v: round(float(v), 4)

# ── obce (GeoNames) ──────────────────────────────────────────────────
raw = cached('CZ.zip', lambda: get('https://download.geonames.org/export/dump/CZ.zip'))
rows = [l.split('\t') for l in zipfile.ZipFile(io.BytesIO(raw)).read('CZ.txt').decode('utf8').splitlines()]
EXONYMS = {'Prague': 'Praha', 'Pilsen': 'Plzeň'}  # GeoNames má u dvou měst anglické jméno
places = []
for r in rows:
    # PPLQ = zaniklá sídla, PPLX = části měst bez vlastního jména v mapě
    if r[6] != 'P' or r[7] in ('PPLQ', 'PPLH', 'PPLW'):
        continue
    places.append([int(r[0]), EXONYMS.get(r[1], r[1]), r4(r[4]), r4(r[5]), int(r[14] or 0)])
places.sort(key=lambda p: -p[4])

# ── místa (OpenStreetMap) ────────────────────────────────────────────
osm = json.loads(cached('osm.json', lambda: get(
    'https://overpass-api.de/api/interpreter', urllib.parse.urlencode({'data': OVERPASS}).encode())))['elements']

marks = []  # [id, typ, jméno, lat, lon, výška]
for e in osm:
    t = e['tags']
    lat = e.get('lat') or e.get('center', {}).get('lat')
    lon = e.get('lon') or e.get('center', {}).get('lon')
    if lat is None:
        continue
    wiki = 'wikipedia' in t or 'wikidata' in t
    name = t['name'].strip()
    oid = e['type'][0] + str(e['id'])
    ele = 0
    try:
        ele = round(float(t.get('ele', '0').replace(',', '.').split()[0]))
    except ValueError:
        pass
    if t.get('historic') == 'castle':
        if not wiki:
            continue
        ct = t.get('castle_type', '')
        low = name.lower()
        hrad = ('defensive' in ct or ct == 'fortress' or low.startswith(('hrad ', 'zřícenina', 'hrádek'))
                or ' hrad' in low) and not low.startswith('zámek')
        marks.append([oid, 'H' if hrad else 'Z', name, r4(lat), r4(lon), 0])
    elif t.get('man_made') == 'tower':
        marks.append([oid, 'R', name, r4(lat), r4(lon), ele])
    elif t.get('natural') == 'peak':
        if wiki and ele >= 450:
            marks.append([oid, 'V', name, r4(lat), r4(lon), ele])
    elif t.get('aeroway') == 'aerodrome':
        if t.get('icao', '').startswith('LK'):
            marks.append([oid, 'L', name, r4(lat), r4(lon), ele])

# ── sady: ruční výběr; (jméno v deníku, hledaný kus jména, typ, lat, lon, výška) ──
SETS = {
    'koruna': ('Koruna hor Česka', 'Nejvyšší vrcholy čtrnácti pohoří', [
        ('Sněžka', 'Sněžka', 'V', 50.7361, 15.7398, 1603), ('Praděd', 'Praděd', 'V', 50.0831, 17.2308, 1491),
        ('Králický Sněžník', 'Králický Sněžník', 'V', 50.2075, 16.8472, 1424), ('Plechý', 'Plechý', 'V', 48.7714, 13.8572, 1378),
        ('Lysá hora', 'Lysá hora', 'V', 49.5459, 18.4483, 1323), ('Klínovec', 'Klínovec', 'V', 50.3961, 12.9678, 1244),
        ('Smrk', 'Smrk', 'V', 50.8889, 15.2731, 1124), ('Velká Deštná', 'Velká Deštná', 'V', 50.3019, 16.3972, 1116),
        ('Čerchov', 'Čerchov', 'V', 49.3831, 12.7839, 1042), ('Ještěd', 'Ještěd', 'V', 50.7328, 14.9847, 1012),
        ('Velká Javořina', 'Velká Javořina', 'V', 48.8583, 17.6750, 970), ('Milešovka', 'Milešovka', 'V', 50.5552, 13.9316, 837),
        ('Javořice', 'Javořice', 'V', 49.2211, 15.3397, 837), ('Tok', 'Tok', 'V', 49.7036, 13.8767, 865),
    ]),
    'hrady': ('Slavné hrady', 'Dvanáct hradů, které zná každý', [
        ('Karlštejn', 'Karlštejn', 'H', 49.9394, 14.1883, 0), ('Křivoklát', 'Křivoklát', 'H', 50.0378, 13.8722, 0),
        ('Trosky', 'Trosky', 'H', 50.5167, 15.2306, 0), ('Bezděz', 'Bezděz', 'H', 50.5392, 14.7208, 0),
        ('Kost', 'Kost', 'H', 50.4903, 15.1353, 0), ('Bouzov', 'Bouzov', 'H', 49.7044, 16.8903, 0),
        ('Pernštejn', 'Pernštejn', 'H', 49.4508, 16.3183, 0), ('Loket', 'Loket', 'H', 50.1867, 12.7542, 0),
        ('Zvíkov', 'Zvíkov', 'H', 49.4392, 14.1922, 0), ('Rabí', 'Rabí', 'H', 49.2792, 13.6172, 0),
        ('Kokořín', 'Kokořín', 'H', 50.4403, 14.5792, 0), ('Hazmburk', 'Hazmburk', 'H', 50.4342, 14.0147, 0),
    ]),
    'zamky': ('Zámky a rezidence', 'Osm nejnavštěvovanějších', [
        ('Hluboká', 'Hluboká', 'Z', 49.0511, 14.4417, 0), ('Lednice', 'Lednice', 'Z', 48.8014, 16.8056, 0),
        ('Český Krumlov', 'Český Krumlov', 'Z', 48.8128, 14.3153, 0), ('Pražský hrad', 'Pražský hrad', 'H', 50.0909, 14.4005, 0),
        ('Konopiště', 'Konopiště', 'Z', 49.7794, 14.6567, 0), ('Sychrov', 'Sychrov', 'Z', 50.6267, 15.0872, 0),
        ('Kroměříž', 'Kroměříž', 'Z', 49.3003, 17.3933, 0), ('Telč', 'Telč', 'Z', 49.1842, 15.4517, 0),
    ]),
    'raj': ('Český ráj', 'Hrady a vyhlídky mezi Turnovem a Jičínem', [
        ('Trosky', 'Trosky', 'H', 50.5167, 15.2306, 0), ('Kost', 'Kost', 'H', 50.4903, 15.1353, 0),
        ('Valdštejn', 'Valdštejn', 'H', 50.5622, 15.1678, 0), ('Hrubý Rohozec', 'Hrubý Rohozec', 'Z', 50.5997, 15.1750, 0),
        ('Hrubá Skála', 'Hrubá Skála', 'Z', 50.5439, 15.2019, 0), ('Kozákov', 'Kozákov', 'V', 50.5919, 15.2639, 744),
    ]),
}

by_id = {m[0]: m for m in marks}
sets_out = {}
for key, (title, desc, items) in SETS.items():
    ids = []
    for show, needle, typ, lat, lon, ele in items:
        # stejné místo v datech = jméno obsahuje hledaný kus a leží do 2,5 km;
        # přednost má shoda typu (hrad Trosky, ne vrch Trosky)
        fam = 'HZ' if typ in 'HZ' else typ  # hrad a zámek se zaměňují, vrch za letiště ne
        cand = [m for m in marks if m[1] in fam and needle.lower() in m[2].lower()
                and km((lat, lon), (m[3], m[4])) < 2.5]
        cand.sort(key=lambda m: (m[1] != typ, km((lat, lon), (m[3], m[4]))))
        if cand:
            m = cand[0]
            m[2] = show if typ == m[1] else m[2]
        else:
            m = ['x' + key + str(len(ids)), typ, show, lat, lon, ele]
            marks.append(m)
            by_id[m[0]] = m
            print(f'  ručně vloženo: {show} ({key})')
        if m[0] not in ids:
            ids.append(m[0])
    sets_out[key] = {'title': title, 'desc': desc, 'ids': ids}

# stejné místo dvakrát (uzel i plocha téhož hradu) → nechat jedno
marks.sort(key=lambda m: (m[1], m[2]))
seen, uniq = [], []
set_ids = {i for s in sets_out.values() for i in s['ids']}
for m in sorted(marks, key=lambda m: m[0] not in set_ids):
    if any(s[1] == m[1] and s[2].lower() == m[2].lower() and km((s[3], s[4]), (m[3], m[4])) < 1 for s in seen):
        continue
    seen.append(m)
    uniq.append(m)
uniq.sort(key=lambda m: (m[1], m[2]))

out = {
    'source': 'Obce: GeoNames (CC BY 4.0). Místa: © přispěvatelé OpenStreetMap (ODbL).',
    'places': places, 'marks': uniq, 'sets': sets_out,
}
os.makedirs('public/data', exist_ok=True)
with open('public/data/cz.json', 'w', encoding='utf8') as f:
    json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
from collections import Counter
print('obcí', len(places), '| míst', len(uniq), dict(Counter(m[1] for m in uniq)),
      '|', round(os.path.getsize('public/data/cz.json') / 1024), 'kB')
