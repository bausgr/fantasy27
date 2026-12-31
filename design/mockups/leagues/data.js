// Made-up teams and managers. The Head-to-Head table is worked out from the matches, with the plan's rules.
const CDN = 'https://media-cdn.incrowdsports.com/';
const CREST = {
  PAO: CDN + 'e3dff28a-9ec6-4faf-9d96-ecbc68f75780.png', OLY: CDN + '789423ac-3cdf-4b89-b11c-b458aa5f59a6.png', RMB: CDN + '371b0d9b-9250-4c09-bda7-0686cf024657.png',
  BAR: CDN + '35dfa503-e417-481f-963a-bdf6f013763e.png', ZAL: CDN + '0aa09358-3847-4c4e-b228-3582ee4e536d.png', CZV: CDN + 'd2eef4a8-62df-4fdd-9076-276004268515.png',
  PAR: CDN + '2681304e-77dd-4331-88b1-683078c0fb49.png', BAY: CDN + '817b0e58-d595-4b09-ab0b-1e7cc26249ff.png',
};
// Season score before Round 18, then the scores of Rounds 18 to 20, then the points so far in Round 21.
const TEAMS = [
  { name: 'Court Kings', owner: 'Alex Kostas', club: 'PAO', before: 2051.3, r: [171.2, 171.0, 179.9], live: 92.4, me: true },
  { name: 'Buzzer Beaters', owner: 'Maria L.', club: 'OLY', before: 2098.7, r: [158.8, 171.0, 149.6], live: 88.1 },
  { name: 'Triple Doubles', owner: 'Jonas P.', club: 'ZAL', before: 1987.4, r: [182.3, 164.5, 155.2], live: 101.7 },
  { name: 'Baseline Bandits', owner: 'Elena R.', club: 'RMB', before: 2010.9, r: [140.1, 152.7, 168.4], live: 64.0 },
  { name: 'Glass Cleaners', owner: 'Marko S.', club: 'PAR', before: 1902.6, r: [166.6, 139.9, 173.8], live: 95.3 },
  { name: 'Downtown Shooters', owner: 'Pau G.', club: 'BAR', before: 1955.0, r: [149.4, 160.2, 151.1], live: 79.9 },
  { name: 'Sixth Man Club', owner: 'Tom B.', club: 'BAY', before: 1874.2, r: [133.5, 147.8, 162.0], live: 71.6 },
].map((t, id) => ({ ...t, id }));
const sum = (a) => a.reduce((x, y) => x + y, 0), r1 = (n) => Math.round(n * 10) / 10;
const AVG = { id: 7, avg: true, name: 'Fantasy Land Team', owner: "Average of the league's teams" };
AVG.r = [0, 1, 2].map((i) => r1(sum(TEAMS.map((t) => t.r[i])) / TEAMS.length));
AVG.live = r1(sum(TEAMS.map((t) => t.live)) / TEAMS.length);
const SLOTS = [...TEAMS, AVG];
/** Circle method: 8 places, 7 Rounds until everyone has met, then again. */
function pairs(round) {
  const k = (round - 18) % 7, rest = [1, 2, 3, 4, 5, 6, 7], turned = rest.map((_, i) => rest[(i + k) % 7]), c = [0, ...turned];
  return [0, 1, 2, 3].map((i) => (k % 2 ? [c[7 - i], c[i]] : [c[i], c[7 - i]])).map(([a, b]) => [SLOTS[a], SLOTS[b]]);
}
const seasonAt = (t, round) => r1(t.before + sum(t.r.slice(0, round - 17)));
function matches(round, live) {
  return pairs(round).map(([a, b]) => {
    if (round > 20) return { a, b, sa: live && round === 21 ? a.live : null, sb: live && round === 21 ? b.live : null, live: live && round === 21 };
    const sa = a.r[round - 18], sb = b.r[round - 18];
    if (sa !== sb) return { a, b, sa, sb, win: sa > sb ? a : b };
    const win = a.avg ? b : b.avg ? a : seasonAt(a, round) > seasonAt(b, round) ? a : b;
    return { a, b, sa, sb, win, note: `Level on points: ${win.name} wins on season score` };
  });
}
const H2H = TEAMS.map((t) => {
  const own = [18, 19, 20].map((r) => matches(r).find((m) => m.a === t || m.b === t));
  return { ...t, w: own.filter((m) => m.win === t).length, l: own.filter((m) => m.win !== t).length, total: seasonAt(t, 20) };
}).sort((x, y) => y.w - x.w || y.total - x.total);
const FRIENDS = [...TEAMS, { id: 8, name: 'Ankle Breakers', owner: 'Sofia D.', club: 'CZV', before: 0, r: [0, 144.3, 158.7] }, { id: 9, name: 'Zone Defence', owner: 'Luka V.', club: null, before: 0, r: [152.2, 131.0, 140.5] }];
const PUBLIC = [
  { name: 'Greek Hoops', mode: 'c', first: 1, teams: 14991, max: null, joined: true },
  { name: 'Friday Night EuroLeague', mode: 'c', first: 5, teams: 3208, max: 5000 },
  { name: 'Road to the Final Four', mode: 'c', first: 21, teams: 412, max: null },
  { name: 'Duels at Dawn', mode: 'h', first: 22, teams: 11, max: 18 },
  { name: 'Office League Open', mode: 'c', first: 14, teams: 100, max: 100 },
  { name: 'One on One Masters', mode: 'h', first: 21, teams: 18, max: 18 },
  { name: 'Balkan Ballers', mode: 'c', first: 10, teams: 867, max: 1000 },
  { name: 'Last Shot Wins', mode: 'h', first: 24, teams: 6, max: 12 },
];
