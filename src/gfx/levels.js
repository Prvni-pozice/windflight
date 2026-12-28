// levels.js — stupně kvality obrazu. pr = hustota bodů na monitoru, mp = kolik
// milionů bodů se kreslí na malém displeji (telefon pak smí být hustší), fine = jemný
// reliéf kolem letadla (body na stranu × krok v m), surf = mapa lesů a vody,
// reach = do jaké dálky se dotahují přesné lesy, far = zoom snímku obzoru,
// tiles = kolik leteckých snímků se drží v grafice (256 = 89 MB), aniso = ostrost
// povrchu při šikmém pohledu, zoom = nejostřejší snímek.
export const LEVELS = {
  low: { pr: 0.8, mp: 0.55, msaa: 0, clouds: 'low', cloudScale: 0.75, cloudFar: 9e4, flare: false, detail: 2, trees: 900, near: 0, houses: 2600, sharp: false, mask: 1024, shadow: 1024, fine: [768, 6], surf: 2048, reach: 6000, far: 9, tiles: 256, aniso: 2, zoom: 18 },
  med: { pr: 1, mp: 0.75, msaa: 2, clouds: 'medium', cloudScale: 0.8, cloudFar: 1.2e5, flare: true, detail: 2.3, trees: 1600, near: 90, houses: 4000, sharp: false, mask: 2048, shadow: 2048, fine: [768, 6], surf: 4096, reach: 9000, far: 9, tiles: 320, aniso: 4, zoom: 19 },
  high: { pr: 1.5, mp: 1, msaa: 4, clouds: 'high', cloudScale: 0.8, cloudFar: 1.2e5, flare: true, detail: 2.6, trees: 2600, near: 140, houses: 5500, sharp: true, mask: 4096, shadow: 2048, fine: [1024, 4], surf: 4096, reach: 13000, far: 10, tiles: 512, aniso: 8, zoom: 19 },
  ultra: { pr: 2, mp: 1.4, msaa: 4, clouds: 'ultra', cloudScale: 1, cloudFar: 1.2e5, flare: true, detail: 3.4, trees: 3600, near: 170, houses: 7500, sharp: true, mask: 4096, shadow: 4096, fine: [2048, 2.5], surf: 4096, reach: 40000, far: 10, tiles: 1024, aniso: 8, zoom: 19 },
}
export const ORDER = ['low', 'med', 'high', 'ultra']
