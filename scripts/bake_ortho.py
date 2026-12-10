#!/usr/bin/env python3
"""Zapeče letecký snímek celé mapy do public/terrain/<mapa>-ortho.jpg.

Hra pak základní snímek předvoleb bere z vlastního hostingu (jeden soubor
místo 120 dlaždic) — rychlejší start a ČÚZK se nezatěžuje při každém načtení.
Za letu se z živé služby dotahují už jen ostré výřezy kolem kluzáku.

  Česko      Ortofoto ČR © ČÚZK (CC BY 4.0), zoom 13 ≈ 12 m/px; úprava:
             mozaika dlaždic oříznutá na mapu, mimo území ČR bílá
  Mont Blanc Sentinel-2 cloudless 2016 © EOX (CC BY 4.0, Copernicus Sentinel
             data 2016), zoom 13 — jednotný snímek přes tři státy

Výřez přesně odpovídá mapě v public/terrain/<mapa>.json (Web Mercator).
Použití: python3 scripts/bake_ortho.py [mapa …]   (bez argumentů všechny)
"""
import glob, io, json, math, os, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

Z = 13
SRC = {
    'cuzk': 'https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer/tile/{z}/{y}/{x}',
    's2': 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
}
UA = {'User-Agent': 'windflight-data-bake/1.0'}


def lon_px(lon): return (lon + 180) / 360 * 256 * 2 ** Z
def lat_px(lat):
    r = math.radians(lat)
    return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 256 * 2 ** Z


def tile(src, x, y):
    for attempt in range(3):
        try:
            req = urllib.request.Request(SRC[src].format(z=Z, x=x, y=y), headers=UA)
            with urllib.request.urlopen(req, timeout=30) as r:
                return Image.open(io.BytesIO(r.read())).convert('RGB')
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None  # mimo území — zůstane bílá
        except Exception:
            pass
        time.sleep(1 + attempt)
    return None


def bake(meta_path):
    name = os.path.basename(meta_path)[:-5]
    m = json.load(open(meta_path))
    src = 's2' if name == 'chamonix' else 'cuzk'
    px0, px1 = lon_px(m['lon0']), lon_px(m['lon1'])
    py0, py1 = lat_px(m['lat1']), lat_px(m['lat0'])
    w, h = round(px1 - px0), round(py1 - py0)
    out = Image.new('RGB', (w, h), (255, 255, 255))
    xs = range(int(px0 // 256), int(px1 // 256) + 1)
    ys = range(int(py0 // 256), int(py1 // 256) + 1)
    jobs = [(x, y) for y in ys for x in xs]
    with ThreadPoolExecutor(6) as ex:  # ohleduplně: pár souběžných spojení
        tiles = list(ex.map(lambda xy: tile(src, *xy), jobs))
    ok = 0
    for (x, y), img in zip(jobs, tiles):
        if img is None:
            continue
        out.paste(img, (round(x * 256 - px0), round(y * 256 - py0)))
        ok += 1
    path = f'public/terrain/{name}-ortho.jpg'
    out.save(path, quality=84, optimize=True, progressive=True)
    print(f'OK {name}: {src}, {ok}/{len(jobs)} dlaždic, {w}×{h} px, {os.path.getsize(path) // 1024} kB')


only = sys.argv[1:]
for meta in sorted(glob.glob('public/terrain/*.json')):
    name = os.path.basename(meta)[:-5]
    if name == 'alps-far' or (only and name not in only and name.replace('cz-', '') not in only):
        continue
    bake(meta)
