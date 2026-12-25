// levels.js — stupně kvality obrazu. pr = strop hustoty pixelů, fine = jemný
// reliéf kolem letadla (body na stranu × krok v m), surf = mapa lesů a vody,
// reach = do jaké dálky se dotahují přesné lesy, far = zoom snímku obzoru.
export const LEVELS = {
  low: { pr: 0.8, msaa: 0, clouds: 'low', cloudScale: 0.75, cloudFar: 9e4, flare: false, detail: 1.5, trees: 900, near: 0, houses: 2600, sharp: false, mask: 1024, shadow: 1024, fine: [0, 0], surf: 2048, reach: 6000, far: 9 },
  med: { pr: 1, msaa: 2, clouds: 'medium', cloudScale: 0.8, cloudFar: 1.2e5, flare: true, detail: 2, trees: 1600, near: 90, houses: 4000, sharp: false, mask: 2048, shadow: 2048, fine: [768, 6], surf: 4096, reach: 9000, far: 9 },
  high: { pr: 1.5, msaa: 4, clouds: 'high', cloudScale: 0.8, cloudFar: 1.2e5, flare: true, detail: 2.6, trees: 2600, near: 140, houses: 5500, sharp: true, mask: 4096, shadow: 2048, fine: [1024, 4], surf: 4096, reach: 13000, far: 10 },
  ultra: { pr: 2, msaa: 4, clouds: 'ultra', cloudScale: 1, cloudFar: 1.2e5, flare: true, detail: 3.4, trees: 3600, near: 170, houses: 7500, sharp: true, mask: 4096, shadow: 4096, fine: [2048, 2.5], surf: 4096, reach: 40000, far: 10 },
}
export const ORDER = ['low', 'med', 'high', 'ultra']
