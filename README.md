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
  Mapa Česka se zaplňuje, čtyři sady (Koruna hor Česka, Slavné hrady, Zámky,
  Český ráj) dávají odznaky, 10 razítek odemyká Orlíka.
- **🌾 Přistání do pole**: měkké dosednutí na rovinu (ne do lesa, ne
  v náklonu) není náraz — „přistál jsi u obce X, vozík už jede“. Ve volném
  letu připíše rozehrané body za odvahu.
- **🪝 Start navijákem**: volný let nad Českem začíná na zemi, lano tě za
  22 s vytáhne do 380 m.
- **České kluzáky**: L-13 Blaník, VT-116 Orlík, VSO-10 Gradient, závodní 18 m.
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
  (ověřeno 14. 12. 2026). Mimo Česko dlaždice Terrarium v zoomu 13.
- **Budovy a voda**: vektorové dlaždice OpenFreeMap (bez klíče a bez
  limitů, schéma OpenMapTiles), data © přispěvatelé OpenStreetMap (ODbL).
  Požadované znění „OpenFreeMap © OpenMapTiles Data from OpenStreetMap“ je
  v menu. Podmínky služby: zdarma, „jak je“, bez záruky — když vypadne,
  hra běží dál bez domů.
- Pásma termiky, lesa, základny mraků a zdroje snímků jsou data oblasti
  (`ALPS` / `CZ` v `src/regions.js`); v Česku stoupá i z roviny.
- Google Maps a Mapy.cz jsme zavrhli: Google 3D dlaždice jsou placené a
  nedají výškovou mřížku pro fyziku, Mapy.cz chtějí klíč a logo.

## Fotorealistický povrch (10. 12. 2026)
Cíl: aby krajina vypadala jako v leteckém simulátoru, ne jako malovaná mapa.
- **Základ** = skutečný snímek celé mapy natažený na terén: v Česku ortofoto
  ČÚZK, nad Mont Blankem **Sentinel-2 cloudless 2016 © EOX** (CC BY 4.0,
  jednotně přes tři státy, zapečeno v `public/terrain/chamonix-ortho.jpg`).
  Když se snímek nenačte, zůstane původní malovaný terén.
- **Ostré výřezy kolem kluzáku** (`src/photo-patch.js`): do plátna 2048² se
  průběžně dotahují jemnější dlaždice — A ≈ 3 m/px (6 km), B ≈ 0,75 m/px
  (1,5 km, jen pod 900 m nad zemí). Shader je míchá přes základ; bílá =
  bez dat (za hranicí). Česko z ČÚZK, Mont Blanc z IGN (jen Francie).
  Nízká kvalita žádné, střední jen A, vysoká oba.
- **Procedurální detail** (`src/detail-tex.js`): zblízka se přes fotku
  násobí struktura podle druhu povrchu, který shader pozná z barvy snímku
  (tmavá zeleň = koruny stromů, šedá = skála, zbytek tráva a pole).
- **Stromy v barvě snímku**: šedá textura × barva fotky pod stromem
  (`Terrain.photoAt`), nad sněhovou čarou ojíněné.
- **Sníh** se kreslí v shaderu nad sněhovou čarou (roztřepený okraj, méně
  na stěnách a pod korunami).
- Ladění vzhledu fotky po oblastech: `imagery: { gain, sat, lift }`
  v `src/regions.js` (jas ve vrcholech, sytost, prosvětlení stínů).
- POUČENÍ: (1) barva z fotky je sRGB — do `Color` přes
  `setRGB(…, SRGBColorSpace)`, jinak stromy vyjdou bledé; (2) ranní mlha
  s hladinou „nejnižší bod + 260 m“ zatopila celou nížinu kvůli jedné
  jámě lomu → bere se desetina nejnižšího terénu (`heightPercentile`);
  (3) CSS pravidlo pro nízký displej musí být až za základními.

## Detail kolem kluzáku (14. 12. 2026)
Všechno, co se drží kolem letadla a dotahuje se za letu. Na snímek to musí
sedět, proto se umisťuje přes `mercFrame` (`src/geo.js`) — stejným převodem,
jakým je na terén natažená fotka — ne přes zeměpisnou šířku.
- **Jemný reliéf** (`src/fine-terrain.js`): výřez 4 km s krokem 8 m
  (Česko, DMR 5G) / 6 km s krokem 12 m (Mont Blanc, Terrarium). Hrubá síť
  se pod ním nekreslí (`uFineRect`), k okraji a tam, kde data chybí (za
  hranicí), se jemné výšky plynule vracejí k hrubým. Jeden dotaz ~200 kB,
  nový zhruba po kilometru letu.
- **`Terrain.surfaceAt`** = povrch, který je vidět (jemný, je-li načtený):
  na něm se přistává a naráží, stojí stromy, domy a popisky. **`heightAt`**
  zůstává hrubá síť — termika, svahové proudění, tratě a AI pilot s ní
  počítají stejně pro každého, ať má jakoukoli kvalitu.
- **Budovy** (`src/buildings.js`, `src/osm-tiles.js`): půdorysy a výšky
  z OpenStreetMap v dlaždicích 1,6 km (3×3 střední / 4×4 vysoká kvalita).
  Střechu kreslí letecký snímek promítnutý shora, zdi mají omítku a řady
  oken; za soumraku se v nich svítí (`uDusk`). Kde mapa výšku nezná, dům má
  5,5–8,5 m. Po výměně reliéfu se domy i stromy přesadí (`reseat`).
  Náhradní domky u Chamonix (`scenery.js`) zůstaly jen pro nízkou kvalitu.
- **Voda** (`src/water-mask.js`): vodní plochy z téže mapy jako maska;
  shader hladinu srovná, přimíchá odraz oblohy (Fresnel) a nechá na ní
  třpytit slunce s vlnkami.
- **Opar podle výšky** (`src/haze.js`): přepisuje sdílený kus shaderu
  mlhy — hustota klesá s výškou, takže údolí jsou zastřená a hřebeny ostré.
- **Mraky**: plochá základna, drobné chuchvalce po obvodu, světlo od slunce.
- **Zvuk** (`src/vario.js`): k variu a hukotu větru přibyl svist kolem
  kabiny (stoupá s rychlostí), naviják (motor + cvaknutí háku) a dosednutí.
- **Kvalita**: nízká nic z toho, střední menší okruh. Při „automaticky“
  hra sama sleze o stupeň, když ani v nejnižším rozlišení 8 s nedrží
  27 snímků, a zapamatuje si to (`autoQ` v nastavení).
- Ladění: `?cas=11:00` (UTC) a `?den=6-21` přebijí čas a den pro slunce.
- NEOVĚŘENO na skutečné grafické kartě ani telefonu — jen v softwarovém
  vykreslování. Centrum Prahy má ve 4×4 dlaždicích ~34 000 domů
  (přes milion trojúhelníků a několik MB dlaždic); jestli to telefony
  utáhnou, ukážou počítadla plynulosti ve statistikách.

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
  (knipl) nebo gamepad, R restart, TAB minimapa, ESC pauza, C kokpit.
- Mobil: **náklon telefonu** (dvojklep = rekalibrace) nebo **knipl prstem** —
  přepíná se za letu tlačítkem vpravo dole, stejně jako směr výšky (⇅),
  pohled (👁) a pauza (⏸). Dvouprstý tap = minimapa.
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

## Grafika (přestavba 8. 8. 2026, ověřená screenshoty)
- **Světlo**: stínuje jen skutečné slunce. Dřív se stínovalo dvakrát
  (zapečený hillshade × Lambert) a scéna byla přepálená do sytě zelené.
- **Barvy terénu**: alpská hypsometrie — sněžná čára i horní hranice lesa
  jdou výš na jižních svazích (`nz` normály), mezi holemi a skálou je suť.
- **Okluze oblohy** zapečená z heightmapy (8 směrů do 2,6 km): údolí ztmavne,
  hřebeny vystoupí. Na sněhu se tlumí — bílý povrch nemá černé stíny.
- **Vzdušná perspektiva**: FogExp2 v barvě, kterou má i obzor na obloze
  (uniforma `uHorizon`), takže mezi horami a nebem není šev.
- **Daleký horizont**: skutečné Alpy do ~120 km, viz `src/far-terrain.js`.
- **Kumuly** mají plochou základnu a květákový vršek, vlastní shader
  (vršek svítí, základna šedomodrá) místo průsvitného Lambertu.
- **Vržené stíny** hřebenů podle skutečné polohy slunce (paprsek nad
  heightmapou, zapečený do atributu vrcholu) + **stíny kumulů** promítnuté
  pod slunečním úhlem. Násobí se jen do přímého světla, takže stín zůstává
  modrý a prokreslený. Stíny mraků zároveň prozrazují, kde je termika.
- **Post-processing** (jen vysoká kvalita): záře, barevné doladění, FXAA.
  Pořadí průchodů je zásadní — `OutputPass` za září a před doladěním.
  Vlastní shadery (obloha, mraky) musí projít stejným tónovým mapováním
  jako zbytek scény, jinak s efekty vyblednou.
- **Skutečné pokrytí** (ESA WorldCover 10 m): les roste tam, kde roste,
  ledovce jsou ledovce, Arve je v údolí vidět. Řídí barvu terénu i to,
  kam se sázejí stromy. Ledovce mají modravé příčné pruhy trhlin tam,
  kde tečou (mírný sklon).
- **Nálada dne** (`src/atmosphere.js`, vše jen vizuální, fyziku nemění):
  - ranní **inverze** — moře mlhy v údolích (dopoledne, nízké slunce,
    slabý vítr), dvě šumové hladiny s driftem po větru;
  - **cirry** podle skutečné vysoké oblačnosti (`cloud_cover_high`);
  - **dešťové clony** od základny mraků k zemi, když v Chamonix prší
    (`precipitation`), opřené do větru, s tmavým mrakem nahoře;
  - **sněžné vlajky** z hřebenů nad ~3750 m při větru ≥ 5 m/s (GPU částice);
  - **sluneční glare** s ručním zákrytem terénem (za hřebenem zhasne).
- **Stříbrné lemování mraků**: přes mrak proti slunci prosvítá obrys
  (rim + protisvětlo ve shaderu mraku, bloom si ho rozzáří).
- **Pohyblivé stíny mraků**: mapa stínů kumulů se každé ~4 s přepéká,
  takže stíny plují krajinou s mraky (drift mezi snímky je pod desetinou
  poloměru stínu — skok není vidět).
- **Třpyt vody**: sluneční odlesk na Arve a jezerech (třída voda
  z WorldCoveru, spec ve vlastní větvi Lambert shaderu terénu).
- **Lens flare duchové**: barevné kotoučky na ose slunce—střed obrazu,
  svázané s glarem (za hřebenem zhasnou).
- **Duha**: když prší a slunce je pod ~40°, na protisluneční straně
  (42° kruh, hory ji zakrývají). Normální průhlednost, ne additive —
  na syté modré obloze aditivní míchání červenou nevyrobí.
- **Šťavnatá krajina** (kolo 2 palety): sytější vegetace, velké laloky
  svěží vs. sušší louky (~1,5 km šum), jižní svahy do teplé žluti a
  severní chladnější, vřesové fleky nad hranicí lesa, barevná variace
  stromů per instance (instanceColor), světlejší detailní šum (tmavý
  špinil barvy), mírně teplejší slunce + vibrance v grade shaderu.
- **Objem v kumulech** (kolo 3): silueta se odhryzává 3D šumem ve světových
  metrech (`uErode` v `cloudMaterial`) — jen na obrysu, uvnitř by mrak
  prosvítal. Stejný šum jde i do barvy, takže chuchvalce mají vlastní
  světlo a stín.
- **Tepelné chvění** nad stoupákem (jen vysoká kvalita, `ShimmerShader`
  v `src/postfx.js`): sloupce dodává `_shimmerCols()` v `main.js` v uv
  souřadnicích. Vidět je z pár set metrů — uvnitř termiky není proti čemu
  ho poměřit, z dálky splyne s oparem.
- **Světla Chamonix** za soumraku (`src/scenery.js`): okna se rozsvítí pod
  7° výšky slunce, barva je nad jedničkou, aby přetekla do záře.
- **Kondenzační pás** letadla v hladině (`_buildContrail`): stuha se kreslí
  celá dopředu a odkrývá ji `uProg`, stáří jí řídí šířku i rozpad.
- **Zvířený sníh** při průletu pod 26 m nad ledovcem (`src/spray.js`),
  spouští ho třída pokrytí 70 (trvalý led) nebo výška nad 3 050 m.
- Ladění bez čekání na počasí (URL): `?cas=8:00` (UTC),
  `?mraky=70&cirry=80&dest=2&vitr=9&inverze=0.9`, `?debug` → `window.__wf`.

## Stack a data
- Vite + Three.js, WebAudio (vario + šum větru). Port dev serveru **5185**.
- Terén: `scripts/fetch_terrain.mjs` (Copernicus GLO-30 z AWS Open Data →
  `public/terrain/chamonix.bin`, Uint16 metry, 640×576).
- Pokrytí: `scripts/fetch_landcover.mjs` (ESA WorldCover 10 m 2021 →
  `public/terrain/chamonix-cover.bin`, Uint8 třídy na mřížce terénu, 360 kB;
  zmenšuje se většinovým hlasováním, ne průměrem — průměr čísel tříd nedává
  smysl). Chamonix: 35 % tráva, 34 % les, 14 % trvalý sníh a led, 12 % skála.
- Horizont: `scripts/fetch_far_terrain.mjs` (Copernicus GLO-90, 12 dlaždic →
  `public/terrain/alps-far.bin`, 384×352, ≈650 m/buňku, 264 kB). Používá
  stejný přepočet stupňů na metry jako blízká mapa, takže na ni navazuje;
  uvnitř mapy se zanořuje pod ni, aby nikde neprobleskla.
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
(`tests/detail.test.mjs`). Stub prohlížeče, žádné závislosti navíc.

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
na lokálním dev serveru na portu 5185 naskočí knipl prstem.

Žebříček i statistiky potřebují Storage → Upstash Redis (env
`KV_REST_API_URL/TOKEN`) — lze sdílet stejnou DB jako ostatní hry (vlastní
klíč `windflight-store`). Do té doby `/api/*` vrací 501.
