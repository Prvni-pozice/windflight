# Windflight 🪂 — větroněm nad Mont Blankem i nad Českem

Browserová 3D hra: plachtění nad **reálným terénem Chamonix / Mont Blanc**
(Copernicus GLO-30 DEM, 35×31 km, 507–4805 m) nebo **nad Českem** (letecké
snímky ČÚZK natažené na skutečné výšky) se **skutečným dnešním počasím**
(Open-Meteo) a viditelným prouděním vzduchu. Úkol: proletět brány nad
skutečnými místy. Bez termiky a svahového proudění to nejde — měří se čas.

## Tratě a důvody se vracet (10. 12. 2026)
- **⚡ Sprint** — 3 brány, 3–5 minut, startuje se vysoko a letí hlavně na
  rychlost. **R = okamžitý restart**, i z výsledkovky a po nárazu.
- **📅 Denní úkol** (jen Mont Blanc) — každý den jiná trať ze zásobníku 10
  bodů, stejná pro všechny (semínko = datum v Praze). Vlastní denní žebříček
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

## Česko (10. 12. 2026)
Přepínač mapy v menu: šest předvoleb (Raná, Sněžka, Lysá hora, Praděd, Pálava,
Křemešník) nebo **hledání obce/hory** či **📍 moje poloha** — mapa 35×31 km se
postaví kolem zvoleného bodu. Změna mapy = uložit volbu a znovu načíst stránku
(`switchRegion` v `src/regions.js`); odkazem jde i `?mapa=rana` nebo
`?lat=49.21&lon=15.88&misto=Třebíč`.
- **Výšky**: dlaždice Terrarium (Mapzen / AWS Open Data, zoom 11 ≈ 49 m/px,
  bez klíče). Předvolby je mají pro jistotu zapečené v `public/terrain/cz-*.bin`
  (`node scripts/bake_cz.mjs`), vlastní místa se stahují za běhu.
- **Povrch**: Ortofoto ČR **© ČÚZK** (otevřená data CC BY 4.0, zoom 13, na
  slabších zařízeních 12) jako textura terénu; z její barvy se odhaduje les
  (kam sázet 3D stromy). Za hranicí snímek není — terén se tam barví podle
  výšky. Uvedení zdroje je v menu i v rohu obrazovky za letu.
- **Hledání míst**: Open-Meteo geocoding (GeoNames), jen ČR.
- **Tratě**: předvolby mají pojmenované body (souřadnice ověřené v GeoNames),
  generátor z nich a z okolních vrchů skládá sprint (~8 km) a velký úkol
  (~20 km). Vlastní místa letí přes „Vrch 612 m“ — a nemají serverový
  žebříček (rekord a duch se ukládají v prohlížeči).
- Pásma termiky, lesa, základny mraků a hladina mlhy jsou data oblasti
  (`ALPS` / `CZ` v `src/regions.js`); v Česku stoupá i z roviny.
- Google Maps a Mapy.cz jsme zavrhli: Google 3D dlaždice jsou placené a
  nedají výškovou mřížku pro fyziku, Mapy.cz chtějí klíč a logo. Stav
  10. 12. 2026: licenci dlaždicové služby ČÚZK ještě ověřit u ČÚZK (data
  jsou CC BY 4.0, u samotné služby to jedna diskuse na OSM zpochybňuje).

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
- Žebříček: `api/scores.js` (Vercel KV/Upstash, klíč `windflight-store`),
  anti-cheat HMAC token, jen jméno (bez e-mailu), **zvlášť pro každou trať**
  (`task` = `oblast:typ`, např. `chamonix:sprint`; výsledky bez `task` patří
  původnímu velkému úkolu). Duchové výzev: `api/ghost.js`, klíče
  `windflight-store-ghost:<id>` s expirací 60 dní, uložit jde jen s platným
  tokenem kola. Logika obou je v `api/_lib.js` (`handleScores`,
  `handleGhost`) a volá ji i lokální middleware ve `vite.config.js`
  (store `data/scores.json`, `data/ghosts/`).

## Testy (bez prohlížeče)
`npm test` — směr a režimy ovládání (`tests/controls.test.mjs`, i portrét),
soulad vstup ↔ fyzika ↔ kresba modelu (`tests/pitch-consistency.test.mjs`),
generátor tratí nad skutečným terénem všech map (`tests/tasks.test.mjs`)
a postup pilota, duch a API (`tests/progress.test.mjs`).
Stub prohlížeče, žádné závislosti navíc.

`npm run test:fly` — **doletitelnost**: jednoduchý AI pilot letí každou trať
každé oblasti nad reálným kódem hry (terén + pole termik + fyzika + brány),
ve dvou počasích a denní úkol týden dopředu — 42 letů za ~15 s. Když trať
nedoletí on, je chyba v generátoru tratí nebo v termice. Sprinty mu vycházejí
na 3–5 min, velké úkoly na 12–27 min. (`DBG=1` vypisuje průběh letu.)

## Deploy (Vercel)
Živě na **https://windflight.vercel.app** — Vercel projekt (preset Vite) je
napojený na GitHub `Prvni-pozice/windflight`, push do `master` = deploy.
Ovládání náklonem funguje jen tady (DeviceOrientation vyžaduje HTTPS),
na lokálním dev serveru na portu 5185 naskočí knipl prstem.

Žebříček potřebuje Storage → Upstash Redis (env `KV_REST_API_URL/TOKEN`) —
lze sdílet stejnou DB jako ostatní hry (vlastní klíč `windflight-store`).
