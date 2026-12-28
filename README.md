# Windflight 🪂 — větroněm nad Mont Blankem i nad Českem

Browserová 3D hra: plachtění nad **reálným terénem Chamonix / Mont Blanc**
(Copernicus GLO-30 DEM, 35×31 km, 507–4805 m) nebo **nad Českem** (letecké
snímky ČÚZK natažené na skutečné výšky) se **skutečným dnešním počasím**
(Open-Meteo) a viditelným prouděním vzduchu. Úkol: proletět brány nad
skutečnými místy. Bez termiky a svahového proudění to nejde — měří se čas.

## Tratě a důvody se vracet (10. 12. 2026)
- **⚡ Sprint** — 3 brány, 3–5 minut, startuje se vysoko a letí hlavně na
  rychlost. **R = okamžitý restart**, i z výsledkovky a po nárazu.
- **📅 Denní úkol** — každý den jiná trať nad jinou mapou (11 předvoleb se
  střídá podle data v Praze, `dailyRegionId` v `src/tasks.js`), stejná pro
  všechny. Karta v menu na správnou mapu přepne. Jeden denní žebříček
  (dnes / včera) a **série dní** 🔥.
- **🏔 Velký úkol** — původních 5 bran (Brévent → La Flégère → Argentière →
  Plan de l'Aiguille → Chamonix), ~15–20 minut. Drží původní žebříček.
- **👻 Duch a mezičasy** — nejlepší let na každé trati se nahrává (4 vzorky/s,
  `src/ghost.js`) a příště letí vedle tebe jako průsvitný kluzák. U každé
  brány se ukáže rozdíl (−1,4 s zeleně / +2,3 s červeně).
- **⚔ Výzva kamarádovi** — po doletu jde ducha nahrát (`/api/ghost`) a poslat
  odkaz `?vyzva=<id>` s výsledkovou kartou (`src/share.js`). Kamarádovi se
  načte stejná oblast i trať a letí proti tvému duchovi.
- **🎖 Pilotní průkaz** (`src/profile.js`, vše v localStorage) — 11 odznaků
  podle skutečných plachtařských výkonů (stříbrné/zlaté C, diamantový cíl),
  hodnost a **odemykání kluzáků**: L-13 Blaník (pomalý, král termiky) za první
  dolet, závodní 18 m (rychlý, hůř krouží) za kompletní stříbrné C. Každý
  kluzák má vlastní poláru (`GLIDERS` v `src/glider.js`).
- **🦅 Body za odvahu** (volný let) — sbírají se pod 100 m nad terénem,
  násobič roste, dokud se držíš dole; připíšou se až po vystoupání, náraz
  rozehrané body smaže.
- **První minuta** — 750 m před nosem po startu stojí vždy „uvítací“ stoupák
  a první tři lety hra napovídá (stoupák → kroužit → doklouzat na bránu).

Termika se cílovým branám vyhýbá (do cíle se klesá) a všechny tratě oblasti
sdílejí jedno pole termik (`liftSetup` v `src/tasks.js`).

Větroň neumí prudce klesat (naplno potlačený ztratí jen asi 5 m na 100 m).
Brána proto nikdy neleží níž, než kam se od předchozí doletí rovně
(`Gates.setRoute`); hlídá to test v `tests/tasks.test.mjs`.

## Česko a „moje obec“ (10. 12. 2026)
Úvodní obrazovka se ptá **„Nad kterou obcí chceš letět?“** — hledá se v 16 626
obcích a částech měst (bez háčků, stejnojmenné vsi rozliší nejbližší město),
nebo **📍 moje poloha**. Mapa 35×31 km se postaví kolem obce. Pod polem jsou
štítky předvoleb: Raná, Sněžka, Lysá hora, Praděd, Pálava, Křemešník, **Praha,
Brno, Ostrava, Plzeň** a až na konci Mont Blanc. Změna mapy = uložit volbu
a znovu načíst stránku (`switchRegion` v `src/regions.js`); odkazem jde
`?mapa=rana` i `?obec=<id>`.
- **Obec = id z GeoNames** (`placeRegion`): všichni z téže obce sdílejí trať,
  rekordy i **žebříček obce** (`o<id>:sprint`). Nejlepší sprint všech dob je
  **👑 král obce**; v žebříčku je záložka **🏘 Obce** (kde se nalétalo nejvíc).
  Body tratí jsou okolní hrady, rozhledny a vrchy z dat, zbytek doplní
  vrchy nalezené v terénu.
- **Názvy pod křídlem**: „📍 Louny“ (obec, nad kterou letíš) a popisky
  hradů, rozhleden a vrcholů v krajině (`src/places.js`).
- **📒 Letecký deník**: 3 132 míst (200 hradů, 993 zámků, 463 rozhleden,
  1 380 vrcholů, 96 letišť). Přelet do 350 m = razítko, v jakémkoli letu.
  S motorem jen díl podle průměrné rychlosti proti větroni (Edge 1/4, F-15 1/9,
  `per` v `src/profile.js`); větroň ho doplní na celé, do sad platí jen celá.
  Mapa Česka se zaplňuje, čtyři sady (Koruna hor Česka, Slavné hrady, Zámky,
  Český ráj) dávají odznaky, 10 razítek odemyká Orlíka.
- **🌾 Přistání do pole**: měkké dosednutí na rovinu (ne do lesa, ne
  v náklonu) není náraz — „přistál jsi u obce X, vozík už jede“. Ve volném
  letu připíše rozehrané body za odvahu.
- **🪝 Start navijákem**: volný let nad Českem začíná na zemi, lano tě za
  22 s vytáhne do 380 m.
- **České kluzáky**: L-13 Blaník, VT-116 Orlík, VSO-10 Gradient, závodní 18 m.
- **S motorem** (28. 12. 2026): závodní **Edge 540** (420 km/h, přemety,
  výkrut za vteřinu) a stíhačka **F-15** (u země Mach 1,3, v 11 km Mach 2,2;
  zvuk překoná jen s forsáží). Volné hned, bez navijáku. Každé má vlastní
  rekordy a duchy na tratích, do žebříčku, výzev a odznaků za plachtění se
  nepočítají. Krajina je jen do 100 km, proto se 30 km za hranicí mapy
  letadlo samo otočí zpátky.
- **Odkazy s náhledem**: výzva `/v/<id>` a obec `/o/<id>` vedou přes
  `api/share.js` — stránka s titulkem a obrázkem pro Facebook / WhatsApp,
  která hned přesměruje do hry. Náhledem výzvy je výsledková karta ze hry.
- **Sezóna**: sníh podle skutečné sněhové čáry z Open-Meteo (`snowLine`
  ve `src/weather.js`); akce 🎄 Vánoční let (20.–26. 12.) a 🔥 Čarodějnice
  (30. 4.–1. 5.), viz `src/events.js`. Zkouška: `?snih=900`, `?akce=vanoce`.

### Data a licence
- **Výšky**: dlaždice Terrarium (Mapzen / AWS Open Data, zoom 11 ≈ 49 m/px,
  bez klíče). Předvolby je mají zapečené (`node scripts/bake_cz.mjs`).
- **Ortofoto ČR © ČÚZK** (otevřená data, CC BY 4.0). Základ celé mapy
  (zoom 13) mají předvolby zapečený v `public/terrain/cz-*-ortho.jpg`
  (`python3 scripts/bake_ortho.py`; úprava: mozaika dlaždic oříznutá na
  mapu), obce si ho skládají z živé služby. Podmínky ověřeny 10. 12. 2026:
  služba „lze užívat bez omezení komerčně i nekomerčně, pokud rozsah užití
  není na újmu poskytovatele“, uvádí se „ČÚZK – on-line“ a odkaz na
  podmínky (je v menu). Výslovné prohlášení, že CC BY 4.0 platí i pro
  dlaždice služby (a ne jen pro stažená data), ČÚZK nikde nemá — plyne to
  nepřímo; kdyby vadilo, zapečené snímky jdou znovu sestavit ze služby ATOM.
- **Obce**: GeoNames (CC BY 4.0). **Místa deníku**: © přispěvatelé
  OpenStreetMap (ODbL) — hrady a zámky s heslem na Wikipedii, rozhledny,
  vrcholy nad 450 m, letiště s kódem LK. Vše v `public/data/cz.json`
  (`python3 scripts/bake_places.py`).
- **Jemný reliéf**: DMR 5G © ČÚZK (lidar, 2 m) z veřejné služby
  `ags.cuzk.gov.cz/…/dmr5g/ImageServer` — výřez kolem kluzáku jako LERC.
  DMR 5G je otevřená data (CC BY 4.0, součást ZABAGED – výškopisu); pro
  samotnou službu to ČÚZK výslovně neuvádí, platí totéž co u ortofota
  (ověřeno 14. 12. 2026). Lesy z modelu povrchu DMP téže služby.
- **Alpy**: výšky a výška porostu © IGN-F (Licence Ouverte 2.0), snímky IGN
  a © swisstopo, druh porostu ESA WorldCover, obzor Terrarium a EOX.
- **Obloha a mraky**: @takram/three-atmosphere, three-clouds (MIT).
- **Budovy a voda**: vektorové dlaždice OpenFreeMap (bez klíče a bez
  limitů, schéma OpenMapTiles), data © přispěvatelé OpenStreetMap (ODbL).
  Požadované znění „OpenFreeMap © OpenMapTiles Data from OpenStreetMap“ je
  v menu. Podmínky služby: zdarma, „jak je“, bez záruky — když vypadne,
  hra běží dál bez domů.
- Pásma termiky, lesa, základny mraků a zdroje snímků jsou data oblasti
  (`ALPS` / `CZ` v `src/regions.js`); v Česku stoupá i z roviny.
- Google Maps a Mapy.cz jsme zavrhli: Google 3D dlaždice jsou placené a
  nedají výškovou mřížku pro fyziku, Mapy.cz chtějí klíč a logo.

## Obraz ve verzi 2 (25. 12. 2026)
Celá grafika je v `src/gfx/`, hra o ní ví jen přes `World` (`world.js`):
`setDay` (slunce, počasí), `update` (kde je letadlo), `render`. Vznikla
v ukázce „Nebe nad Pelhřimovem“ (`/data/bot/nebe`) a převzala se sem celá.
- **Obloha a mraky** (`sky.js`, `weathermap.js`): fyzikální rozptyl světla
  a objemové mraky z knihoven Takram (MIT). **Mraky = termika hry**: mapa
  počasí se kreslí z `LiftField.clouds`, takže pod každým kumulem opravdu
  stoupá. Déšť, cirry a ranní inverze jsou další kanály téže mapy.
- **Povrch** (`ground.js`): strom dlaždic od z10 do z19, blíž ke kameře
  ostřejší snímek (ČÚZK / IGN / swisstopo), mimo ně základní snímek mapy
  a za okrajem obzor 200 km. Když blízké snímky chybí, stáhne se napřed
  jeden hrubší pro 16 dlaždic, ať popředí nezůstane rozmazané.
  Celá krajina jsou 3 volání: dlaždice jsou instance seřazené odpředu a
  snímky vrstvy jedné textury (`photos.js`, strop paměti = `tiles`
  v `levels.js`). Mřížka má 8, 16 nebo 32 dílků podle toho, o kolik bodů
  obrazu by se řidší spletla.
- **Výšky** (`land.js`, `worker.js`): 2048² na celou mapu + jemný výřez
  kolem letadla (4–6 m). `Terrain.surfaceAt` = tahle viditelná výška, na ní
  se přistává a naráží; `heightAt` zůstává hrubá mřížka pro termiku, tratě
  a AI, aby měli všichni stejné podmínky. Sklon pro osvětlení je
  předpočítaný v textuře (`_slope`), v shaderu stojí jedno čtení. Drahá
  filtrace podle směru se zapíná jen v dálce a naplocho (`slope`).
- **Shader terénu** čte jen to, co na místě opravdu je (les, voda, sníh, šum
  zblízka). Ve větvích vždy `textureLod`/`textureGrad`: obyčejné čtení
  překladač pro Windows vytáhne ven a platí se všude.
- **Lesy** (`trees.js`): stojí tam, kde je vidí model povrchu ČÚZK (v Alpách
  LiDAR IGN), ve skutečné výšce; barva a druh ze snímku. Blízko 3D, dál
  obrázky ze čtyř úhlů, nejdál zvednutý terén. Do korun i střech se naráží.
  Obrázků s dálkou plynule ubývá (stromy v bloku jsou seřazené, kreslí se jen
  začátek) a zbylé se rozšíří; spodek stromu schovaný pod zvednutým lesem se
  nekreslí. Sahá-li se na `CANOPY_LIFT` nebo na `lift()` v `ground.js`, musí
  s tím souhlasit `top` v `Trees._make`, jinak stromy visí ve vzduchu.
- **Domy** (`houses.js`, tvary `house-build.js`): půdorysy z OpenStreetMap,
  výška z modelu povrchu. **24 kreseb fasád** (vila, šambrány, brizolit,
  cihla, roubenka, secese, činžák, panelák, lodžie, sklo, hala, garáž…),
  3 štíty a 6 krytin se kreslí při startu ve workeru (`facades.js`, žádné
  obrázky ke stažení). Typ se volí podle výšky, plochy a střechy, barvu,
  šambrány a doplňky má každý dům vlastní. Zblízka přibudou komíny, vikýře
  a šachty.
- **Domy podle snímku** (`roof-photo.js`): po čtvercích 200 m se na střechy
  natáhne skutečný výřez z letecké fotky. Snímek není přesně kolmý, u vyšších
  domů je na něm vidět proužek zdi: z něj se vezme barva fasády, a kde vidět
  není, půjčí si ji dům od sousedů v ulici. Kde je snímek kolmý (menší města),
  zůstane barva z palety, nic se nehádá.
- **Stíny**: mraky (`shading.js`), hřebeny a kraje lesů (`sunmask.js`), domy
  v širokém okolí (`cityshadow.js`; mapa se překreslí jen po kusu cesty).
- **Kreslí se jen to, co je vidět**: domy se vybírají po čtvercích 200 m
  (`Houses._pick`), každý s podrobností podle své vzdálenosti, sousední jdou
  jedním voláním. Stíny vrhají přes dvojníky se stejnými body
  (`Houses.casters`): do ostré mapy (140 m kolem letadla) jdou jen čtverce
  a stromy, které do ní sahají (`World._shadows`). Pořadí: letadlo, domy,
  stromy a drahý povrch země až nakonec, tam, kde ho nic nezakrývá.
- **Vzduch** (`airlut.js`): opar mezi kamerou a krajinou se počítá do malé
  tabulky (směr × vzdálenost) a v obraze se jen prolíná, i s paprsky mezi
  mraky. Od přesného výpočtu z knihovny ho nejde rozeznat.
- **Větroně** (`glider-model.js`): pět typů z profilů, kormidla se hýbou
  podle řízení, v kabině živé budíky.
- **Motorová letadla** (`plane-model.js`, `plane-fx.js`): Edge 540 a F-15
  ze stejné stavebnice jako větroně (`model-kit.js`), bez cizích značek.
  Kotouč vrtule, kouř, plamen forsáže a oblak u rychlosti zvuku.
- **Kvalita** (`levels.js`): nízká / střední / vysoká / nejvyšší. Při prvním
  spuštění ji vybere krátká zkouška grafiky (`probe.js`), dál ji hlídá
  `pace.js`: za letu jen ubírá (nejdřív ostrost, pak stupeň), přidává v menu
  a v pauze. Co se naučil, platí i příště; strop, nad kterým to nešlo, jen do
  druhého dne. Telefon končí na vysoké, počítač na nejvyšší. Každý krok si
  ověří — když rozmazání nezrychlí (úsporný režim iPhonu má strop
  30 snímků/s), vrátí ho.
- **Pojistky** (`src/rescue.js`): když stránka spadne na paměť, příště začne
  o stupeň níž; když telefon vezme hře grafiku, načte se sama znovu.
- **Celá obrazovka** (`fullscreen.js`): počítač, Android a iPad tlačítkem ⛶.
  Safari na iPhonu to stránkám nedovolí → na šířku se lišta schová přejetím
  prstu nahoru (proto je tam dokument vyšší než displej), úplně bez lišt je
  hra z ikony na ploše (`manifest.webmanifest`). Ikona má vlastní uložené
  rekordy, se Safari je nesdílí. Kresba ikony: `scripts/icon.svg`.
- Efekty hry (brány, stuhy stoupáků, vlečky, duha) se kreslí až přes hotový
  obraz (`fx.js`), aby je nepřebarvila atmosféra.

Poučení:
- ArcGIS (`exportImage`) si výřez **sám roztáhne na čtvercové pixely** →
  vždy `adjustAspectRatio=false`, jinak je krajina o stovky metrů vedle.
- IGN zmenšuje výšky bez vyhlazení, každý čtvrtý řádek je posunutý a jižně
  od Mont Blancu jsou jámy hluboké 1,7 km → `calm()` v `codec.js` a pečení
  z trojnásobné hustoty.
- V horách je bílý i sníh, takže „bílá = chybí snímek“ se musí posuzovat
  z rozmazaného okolí.
- Vzdálenost mraku v poloviční přesnosti při nízkém slunci přeteče a nebe
  zčerná (oprava v `sky.js`, `bad`).

Start: všechno se stahuje najednou (`boot` v `main.js`), worker (`crew.js`)
začíná dřív, než je z čeho stavět svět. Menu se ukáže ještě před prvním
snímkem, okolí se doplňuje za ním. Předvolby mají krajinu zapečenou v
`public/terrain`: `*-height.bin` přesné výšky, `*-far.{bin,jpg}` obzor,
`*-surf/0–63.bin` lesy a voda (u českých map bez okrajového pruhu). Když
soubor chybí, počítá se totéž živě z ČÚZK, AWS a EOX jako nad obcemi.
Poprvé se do menu stáhne asi 14 MB, další mapa přidá 5–6 MB.

Zapečená data: `node scripts/bake_maps.mjs [mapa …]` (vše kromě výšek a lesů
Alp, potřebuje běžící `npm run dev` a `PLAYWRIGHT_FROM`, asi minuta na mapu),
`node scripts/bake_alps.mjs` (výšky, lesy a voda Alp, `SHARP_FROM`),
`node scripts/bake_sky.mjs` (tabulky oblohy).

Počasí v menu: dnešní, nebo pěkný den v létě či v zimě (`SEASONS` ve
`weather.js`). Mění i termiku a slunce; drží se denních hodin, ať není tma.
Přepíná se bez načítání: vše, co ke dni patří, staví `_setupDay` v `main.js`.
Přepínač je v menu, v pauze i za letu (tlačítko 🌤/☀️/❄️ nahoře, klávesa L).
**Za letu se mění jen vzhled**: stoupáky, vítr i strop zůstávají, aby čas na
trati platil; celé období začne platit s dalším startem.

Ladění (URL): `?kvalita=low|med|high|ultra`, `?cas=8:00` (UTC), `?den=6-21`,
`?mraky=70&cirry=80&dest=2&vitr=9&inverze=0.9&snih=900`, `?akce=ne`,
`?debug` → `window.__wf`, `?dev` = hra se krokuje ručně (`__wf.tick(dt)`).

## Statistiky (14. 12. 2026)
Anonymní počítadla bez cookies: `src/stats.js` pošle název události,
`/api/stat` (`handleStat` v `api/_lib.js`) přičte jedničku k dnešnímu dni.
Jen pevný seznam událostí (`STAT_EVENTS`): návštěva, nový hráč, mobil,
první vzlet, vzlety po tratích, první brána, cíl, náraz, přistání do pole,
sdílení, pozvánka, snížení kvality a plynulost po 30 s letu ve čtyřech
koších. Přehled: **`/statistiky`** (tabulka), `/api/stat?days=30` (JSON).
Ukládá se do Upstash (hash `stat:<datum>`, vyprší za 400 dní) — bez
připojeného úložiště se nepočítá nic.

## Čtení vzduchu (jádro hry)
- **Termika**: sloupce částic + kroužící ptáci + kumulus nad vrcholem stoupáku;
  komíny se s výškou naklánějí po větru, "domovské" termiky jsou vždy podél trati.
- **Svahové proudění**: vítr opřený do svahu zvedá (HUD šipka větru), závětří sráží.
- **Variometr**: pípá ve stoupání, houká v silném klesání; HUD má 20s průměr.

## Ovládání
- Desktop: šipky (**↓ přitáhnout = stoupat**, ↑ potlačit) NEBO tažení myší
  (knipl) nebo gamepad, R restart, TAB minimapa, ESC pauza, C kokpit, L léto/zima.
- Motorová letadla: plyn **W / S**, na ovladači spouště, na mobilu páka vpravo.
  Klávesy otáčejí letadlem, výchylka telefonu nebo prstu znamená náklon a teprve
  nadoraz je z ní výkrut. S kniplem v klidu letadlo drží sklon dráhy.
- Mobil: **náklon telefonu** (dvojklep = rekalibrace) nebo **knipl prstem** —
  přepíná se za letu tlačítkem vpravo dole, stejně jako směr výšky (⇅),
  pohled (👁) a pauza (⏸). Dvouprstý tap = minimapa.
- Léto / zima / dnešní počasí: klávesa **L** nebo tlačítko v horní liště.
- Směr výšky: výchozí je **přitažení = nos nahoru, stoupám**
  (`invertY = false` v `src/settings.js`), tedy klasika jako knipl.
  Přitažení znamená: telefon/prst k sobě, myš dolů, páčka k sobě, šipka ↓.
  Řídí to JEDNO znaménko (`s` v `getInput`) pro všechny vstupy a přepínač ⇅
  je od 27. 8. 2026 i na desktopu (⚙ Nastavení). Dřív měla klávesnice směr
  opačný než zbytek hry a přepínač na ni nesahal.
  Že to dřív působilo obráceně, nezpůsobilo mapování vstupu, ale **opačné
  znaménko při kreslení sklonu modelu** (nos modelu míří na −z, takže
  `rotateX(+theta)` ho zvedal, přestože `theta > 0` je nos dolů). Vizuál
  a fyzika si tak odporovaly. Hlídají to testy — hlavně
  `tests/pitch-consistency.test.mjs`, který kontroluje vstup, fyziku
  i natočení modelu najednou.
- Volby (režim, směr, citlivost náklonu, kvalita grafiky, kamera) se ukládají
  do localStorage — panel ⚙ na úvodní obrazovce i v pauze.

## Co hráči pomáhá
- **Doklouzání** u brány: ▲ +180 m = doletím s rezervou, ▼ = tolik chybí
  (⛰ = limituje hřeben po trase, ne brána samotná). Počítá se s polárou
  i se složkou větru do směru letu.
- **Varování před terénem** (GPWS): sonda 8 s po dráze letu, houkání a vibrace.
- **Pauza**: ESC / ⏸ a automaticky při odchodu z okna; čas letu se sčítá
  z kroků simulace, takže pauza se do výsledku nezapočítá.
- **Volný let** (trénink bez bran) a po nárazu **pokračování od poslední
  brány** — takový let je označený jako mimo žebříček.

## Fyzika
Polára (L/D ~42, min. opadání 0,58 m/s), výměna energie rychlost↔výška,
zatáčení náklonem (opadání roste), přetažení pod ~60 km/h, snos větrem.

Motorová letadla (`src/planes.js`) potřebují přemet a výkrut, proto mají
polohu jako kvaternion a rychlost jako vektor: tah po nose, odpor po dráze,
vztlak podle úhlu náběhu nejvýš tolik, kolik křídlo při dané rychlosti
a hustotě vzduchu unese. U F-15 má odpor hrb kolem rychlosti zvuku.

## Stack a data
- Vite + Three.js, WebAudio (vario + šum větru). Port dev serveru **5189** (verze 1: 5185).
- Terén: `scripts/fetch_terrain.mjs` (Copernicus GLO-30 z AWS Open Data →
  `public/terrain/chamonix.bin`, Uint16 metry, 640×576).
- Pokrytí: `scripts/fetch_landcover.mjs` (ESA WorldCover 10 m 2021 →
  `public/terrain/chamonix-cover.bin`, Uint8 třídy na mřížce terénu, 360 kB;
  zmenšuje se většinovým hlasováním, ne průměrem — průměr čísel tříd nedává
  smysl). Chamonix: 35 % tráva, 34 % les, 14 % trvalý sníh a led, 12 % skála.
- Počasí: Open-Meteo (vítr 850 hPa, oblačnost, teplota), fallback bez API.
- Slunce dle reálného času (solární výpočet) → termika na osluněných svazích.
- Žebříček: `api/scores.js` (Vercel KV/Upstash), anti-cheat HMAC token, jen
  jméno (bez e-mailu). Každá věc má vlastní klíč s předponou
  `windflight-store:` — `board:<trať>` (`chamonix:sprint`, `o<id>:sprint`,
  `daily`; drží posledních 500 výsledků), `obce` (tabulka obcí a králové),
  `ghost:<id>` a `card:<id>` (výzva a její karta, expirace 60 dní). Starý
  společný klíč `windflight-store` se jen čte jako velký úkol nad Mont
  Blankem. Logika je v `api/_lib.js` (`handleScores`, `handleGhost`,
  `handleShare`) a volá ji i lokální middleware ve `vite.config.js`
  (soubory v `data/`). **Bez připojeného Upstash vrací API 501** — hra
  běží, jen bez žebříčků a výzev.

## Testy (bez prohlížeče)
`npm test` — směr a režimy ovládání (`tests/controls.test.mjs`, i portrét),
soulad vstup ↔ fyzika ↔ kresba modelu (`tests/pitch-consistency.test.mjs`),
generátor tratí nad skutečným terénem všech map (`tests/tasks.test.mjs`)
postup pilota, duch a API (`tests/progress.test.mjs`) a svět kolem letu —
hledání obcí, sněhová čára, přistání do pole, poláry kluzáků
(`tests/world.test.mjs`) a detail kolem kluzáku — míchání jemného reliéfu
s hrubou sítí, rozklad budov z dlaždic, převod na Mercator, počítadla
(`tests/detail.test.mjs`), domy: geometrie, kresby a čtení střech a zdí ze
snímku (`tests/houses.test.mjs`), plynulost a pojistky (`tests/pace.test.mjs`)
a motorová letadla: výkony, obratnost, přetažení, přistání (`tests/planes.test.mjs`). Stub prohlížeče, žádné závislosti navíc.

`npm run test:fly` — **doletitelnost**: jednoduchý AI pilot letí každou trať
každé oblasti nad reálným kódem hry (terén + pole termik + fyzika + brány),
na všech 11 mapách ve dvou počasích a denní úkol ve třech nejbližších
kolech — 110 letů za ~40 s. Když trať nedoletí on, je chyba v generátoru
tratí nebo v termice. Sprinty mu vycházejí na 3–5 min, velké úkoly na
12–27 min. (`DBG=1` vypisuje průběh letu.)

## Deploy (Vercel)
Živě na **https://windflight.vercel.app** — Vercel projekt (preset Vite) je
napojený na GitHub `Prvni-pozice/windflight`, push do `master` = deploy.
Ovládání náklonem funguje jen tady (DeviceOrientation vyžaduje HTTPS),
na lokálním dev serveru naskočí knipl prstem.

Žebříček i statistiky potřebují Storage → Upstash Redis (env
`KV_REST_API_URL/TOKEN`) — lze sdílet stejnou DB jako ostatní hry (vlastní
klíč `windflight-store`). Do té doby `/api/*` vrací 501.
