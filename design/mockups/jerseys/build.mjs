// Builds index.html (the team page) and teams.html (every club's icons): node design/mockups/jerseys/build.mjs <folder with market.json and people.json>
// The app's own stylesheet and court picture; players, prices and games as on 2026-12-27.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '@tailwindcss/node';
import { DEFS, KITS, coach, jersey } from './jersey.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, '../../../app/assets');
const read = (f) => JSON.parse(fs.readFileSync(path.join(process.argv[2], f), 'utf8'));
const market = read('market.json');
const numbers = new Map(read('people.json').data.map((e) => [e.person.code + e.club.code, /^\d{1,2}$/.test(e.dorsal ?? '') ? e.dorsal : '']));

const cap = (s) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(Ii|Iii|Iv)\b/g, (r) => r.toUpperCase());
const players = market.players.map((p) => ({ ...p, no: numbers.get(p.code + p.teamCode) ?? '' }));
const find = (surname, team) => players.find((p) => p.surname === surname && p.teamCode === team) ?? (() => { throw new Error(surname); })();
const headCoach = (team) => players.find((p) => p.teamCode === team && p.position === 'HC');
const small = (u) => (u ? `${u}?width=128&format=webp` : '');

const HOME = 'M3 11.5 12 4l9 7.5M5.5 9.8V20h13V9.8';
const AWAY = 'M2.5 13.5 21 7.5l-1.5-2.4-6 2L7 3.5 5.2 4.6l4.4 4.4-4.4 1.5-2-1.6-1.4.6 1.8 3.2zM3 20h18';
const LINE = { READY: '#7fd88f', EXPECTED: '#c2e57f', GAME_TIME: '#f2d16b', QUESTIONABLE: '#ffb347', UNCERTAIN: '#ffb347', DOUBTFUL: '#ff9466', OUT: '#ff7b7b' };
const hurt = (p) => p.position !== 'HC' && p.availabilityStatus !== 'READY';
const cross = (p) => (hurt(p) ? `<span class="w-4 h-4 rounded-sm grid place-items-center text-white" style="background:${p.availabilityStatus === 'OUT' ? '#e5484d' : LINE[p.availabilityStatus]}" title="${p.availability}"><svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/></svg></span>` : '');
const fire = (p, sm) => (p.hot ? `<span class="hot${sm ? ' sm' : ''}" title="Hot"><svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="M12.6 2.5c.4 3-1.6 4.5-3 6.3C8.2 10.6 7 12.4 7 15a5 5 0 0 0 10 0c0-2.3-1-4-2.2-5.2.1 1.6-.5 2.8-1.6 3.4.5-3.6-.4-7.8-.6-10.7zM12 21a3 3 0 0 1-3-3c0-1.6 1.2-2.6 2-3.6.1 1.4 1.2 2.1 2.2 2.1.5.6.8 1.3.8 1.9a3 3 0 0 1-2 2.6z"/></svg></span>` : '');
const kit = (p, cls) => (p.position === 'HC' ? coach(p.teamCode, p.teamTag, cls) : jersey(p.teamCode, p.teamTag, p.no, cls));
const photo = (p, size) => (p.position === 'HC' ? `<img src="${small(p.crestUrl)}" alt="" class="${size} rounded-full object-contain p-1 bg-(--text)">` : `<img src="${small(p.headshotUrl)}" alt="" class="${size} rounded-full object-cover object-top bg-(--panel-2)">`);

function token(p, captain = false) {
  const g = market.fixtures[p.teamCode]?.[0];
  const C = (at) => (captain ? `<span class="absolute ${at} w-[18px] h-[18px] text-[11px] bg-(--orange) text-(--on-orange) font-extrabold grid place-items-center rounded-full ring-2 ring-(--ink)">C</span>` : '');
  return `<div class="token flex flex-col items-center w-[92px] sm:w-[112px]">
  <div class="relative">
    <button type="button" class="kit block cursor-pointer rounded-t-lg" aria-label="Open ${cap(p.surname)} player card">${kit(p, 'jersey-court')}</button>
    <button type="button" class="pic block rounded-full overflow-hidden ring-2 cursor-pointer ${captain ? 'ring-(--orange)' : 'ring-(--text)/40'}" aria-label="Open ${cap(p.surname)} player card">${photo(p, 'w-10 h-10 sm:w-11 sm:h-11')}</button>
    ${C('left-full ml-1 bottom-1')}
    <span class="absolute top-0 -left-3 flex flex-col gap-0.5">${cross(p)}${fire(p)}</span>
    <button type="button" class="sell-x absolute -top-1 -right-4 w-6 h-6 grid place-items-center cursor-pointer" aria-label="Sell ${cap(p.surname)}"><span class="sell-x-mark"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></span></button>
  </div>
  <div class="token-plate w-full rounded-md overflow-hidden bg-(--ink) grid grid-cols-[minmax(0,1fr)] grid-rows-[1fr_auto_1fr]">
    <p class="display font-bold leading-tight px-1 truncate text-center self-center text-xs sm:text-sm"><span class="text-(--orange)">${p.position}</span> ${cap(p.surname)}</p>
    <span class="block h-[3px]" style="background:${p.position === 'HC' ? LINE.READY : LINE[p.availabilityStatus]}"></span>
    <div class="token-details grid grid-cols-2 items-center text-center leading-tight py-0.5">
      <span class="flex flex-col items-center"><span class="num !font-medium !not-italic text-[15px] !leading-4 sm:text-base sm:!leading-[17px]">${p.price.toFixed(1)}</span><span class="text-[10px] !leading-3 font-bold tracking-wider text-(--muted)">CR</span></span>
      <span class="flex flex-col items-center justify-center border-l border-(--line) text-[10px] text-(--muted)"><span class="num !font-medium !not-italic text-[15px] !leading-4 sm:text-base sm:!leading-[17px] text-(--text)">T${g.turn}</span><span class="venue !leading-3"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${g.home ? HOME : AWAY}"/></svg> ${g.opponentTag}</span></span>
    </div>
  </div></div>`;
}

function row(p, mine) {
  const g = market.fixtures[p.teamCode]?.[0];
  return `<li class="flex items-center gap-3 px-4 py-2.5${mine ? ' bg-(--panel-2)' : ''}">
  <button type="button" class="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"><span class="kit shrink-0">${kit(p, 'jersey-list')}</span><span class="pic shrink-0">${photo(p, 'w-11 h-11')}</span>
  <span class="min-w-0 flex-1"><span class="flex items-center gap-1.5 font-semibold min-w-0"><span class="text-(--orange) display font-bold">${p.position}</span> <span class="truncate text-sm uppercase">${cap(p.firstName)} ${cap(p.surname)}</span>${fire(p, true)}<span class="ml-auto shrink-0">${cross(p)}</span></span>
  <span class="block h-[3px] my-[3px]" style="background:${p.position === 'HC' ? LINE.READY : LINE[p.availabilityStatus]}"></span>
  <span class="flex justify-between gap-x-2 text-xs text-(--muted)"><span>${p.teamTag} ${g.home ? 'vs' : '@'} ${g.opponentTag}</span><span>AVG <b class="font-semibold text-(--text) tabular-nums">${p.avgScore?.toFixed(1) ?? '–'}</b></span><span>POP <b class="font-semibold text-(--text) tabular-nums">${p.pickedPct}%</b></span></span></span></button>
  <button type="button" class="btn ${mine ? 'btn-ghost' : 'btn-orange tag'} !min-h-11 w-20">${mine ? 'Sell' : p.price.toFixed(1)}</button></li>`;
}

const court = [
  [find('VALANCIUNAS', 'ZAL'), 'spot spot-c'],
  [find('VEZENKOV', 'OLY'), 'spot spot-f spot-left', true],
  [find('MONEKE', 'RED'), 'spot spot-f spot-right'],
  [find('HIFI', 'PRS'), 'spot spot-g spot-left'],
  [find('BALDWIN IV', 'ULK'), 'spot spot-g spot-right'],
];
const sixth = find('PUNTER', 'BAR');
const hc = headCoach('MUN');
const bench = [find('CARR', 'VIR'), find('LESSORT', 'PAN'), find('BEAUCHAMP', 'MUN'), find('SARIC', 'IST')];
const mine = new Set([...court.map(([p]) => p.id), sixth.id, hc.id, ...bench.map((p) => p.id)]);
const byPrice = players.filter((p) => p.active && p.price !== null).sort((a, b) => b.price - a.price);
const noNumber = players.find((p) => p.position !== 'HC' && !p.no);
const list = [...byPrice.slice(0, 26), ...['MAD', 'PAN', 'TEL'].map(headCoach), noNumber];

const clubs = Object.values(Object.fromEntries(players.map((p) => [p.teamCode, p]))).sort((a, b) => a.teamName.localeCompare(b.teamName)).map((c) => {
  const star = byPrice.find((p) => p.teamCode === c.teamCode && p.position !== 'HC');
  return `<li class="club rounded-xl px-3 pt-4 pb-3 text-center"><div class="flex justify-center items-end gap-3">${jersey(c.teamCode, c.teamTag, star.no, 'jersey-big')}${coach(c.teamCode, c.teamTag, 'jersey-mid')}</div><p class="display font-bold leading-tight mt-3">${c.teamName}</p><p class="text-xs text-(--muted)">${c.teamTag}</p></li>`;
}).join('');

const body = `${DEFS}
<div class="note sticky top-0 z-30 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 md:px-6 py-2 bg-(--panel) border-b border-(--line)"><b>Jersey mockup</b>
<div class="flex gap-1" role="group" aria-label="Show"><button type="button" class="chip rounded-lg px-3" data-mode="jerseys" aria-pressed="true">Jerseys</button><button type="button" class="chip rounded-lg px-3" data-mode="photos" aria-pressed="false">Photos (today)</button></div></div>
<main class="mx-auto max-w-[1360px] px-4 md:px-6 pt-4 pb-10">
<div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_25rem]"><div class="min-w-0">
<h1 class="display font-bold text-2xl sm:text-3xl leading-none text-center mb-5">Your team</h1>
<div class="court-stage relative"><div class="court-maple">${court.map(([p, spot, c]) => `<div class="${spot}">${token(p, c)}</div>`).join('')}</div></div>
<div class="mt-4 grid justify-center gap-x-10 lg:gap-x-16 xl:gap-x-9 2xl:gap-x-20 gap-y-8 sm:grid-cols-[auto_auto]">
<div><h2 class="display font-bold text-lg leading-tight mb-5 uppercase text-center">6th <span class="text-sm font-semibold text-(--muted)">(100% FPT)</span></h2><ul class="reserve-grid grid-cols-2 sm:grid-cols-1"><li class="pale-slot">${token(sixth)}</li><li class="pale-slot pale-slot-dim">${token(hc)}</li></ul></div>
<div><h2 class="display font-bold text-lg leading-tight mb-5 uppercase text-center">Bench <span class="text-sm font-semibold text-(--muted)">(50% FPT)</span></h2><ul class="reserve-grid grid-cols-2 pale-slot">${bench.map((p) => `<li>${token(p)}</li>`).join('')}</ul></div>
</div></div>
<section class="slab rounded-xl overflow-hidden flex flex-col xl:h-[860px]" aria-label="Players"><ul class="relative overflow-y-auto max-h-[70dvh] xl:max-h-none divide-y divide-(--line)">${list.map((p) => row(p, mine.has(p.id))).join('')}</ul></section></div>
<h2 class="display font-bold text-2xl mt-12 mb-4">All 20 clubs</h2>
<ul class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">${clubs}</ul>
</main>`;

const extra = `
.jersey-pick, .jersey-court, .jersey-list, .jersey-big, .jersey-mid { display: block; font-family: var(--font-display); font-weight: 700; letter-spacing: -0.02em; }
.jersey-court { width: 52px; height: 49px; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.45)); }
.jersey-list { width: 46px; height: 43px; }
.jersey-big { width: 104px; height: 97px; }
.jersey-mid { width: 60px; height: 56px; }
/* A faint light edge: dark shirts stay visible on the dark page. */
.edge { stroke: rgba(255, 255, 255, 0.38); stroke-width: 0.9; }
.jersey-pick { width: 112px; height: 105px; }
.club { background: var(--panel); border: 1px solid var(--line); }
.pic { display: none; }
.photos .kit { display: none; }
.photos .pic { display: block; }
.photos .token-plate { margin-top: 4px; }
@media (min-width: 640px) { .jersey-court { width: 56px; height: 52px; } }
`;
const cards = Object.keys(KITS).map((code) => ({ code, star: byPrice.find((p) => p.teamCode === code && p.position !== 'HC') })).sort((a, b) => a.star.teamName.localeCompare(b.star.teamName)).map(({ code, star }) => {
  const { teamTag: tag, teamName, no } = star;
  return `<li class="club rounded-xl p-4"><div class="flex items-center justify-between gap-3 mb-4"><h2 class="display font-bold text-lg leading-tight"><span class="text-(--orange)">${tag}</span> ${teamName}</h2><img src="${small(star.headshotUrl)}" alt="${tag} shirt as worn" class="w-14 h-14 rounded-lg object-cover object-top bg-(--raise) shrink-0"></div><div class="flex justify-center items-end gap-5">${jersey(code, tag, no, 'jersey-pick')}${jersey(code, tag, no, 'jersey-court')}${coach(code, tag, 'jersey-mid')}</div></li>`;
}).join('');
const teams = `${DEFS}<main class="mx-auto max-w-[1360px] px-4 md:px-6 py-6"><h1 class="display font-bold text-3xl leading-none mb-2">Club icons</h1><p class="text-(--muted) mb-6">The chosen icon per club: large, as on the court, and the coach.</p><ul class="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">${cards}</ul></main>`;

const css = fs.readFileSync(path.join(app, 'css/main.css'), 'utf8').replace("url('~/assets/court/maple.webp')", 'url("../../../app/assets/court/maple.webp")').replace("@source '../..';", '');
async function page(file, title, html, script = '') {
  const compiler = await compile(css + extra, { base: path.join(app, 'css'), onDependency() {}, shouldRewriteUrls: false });
  const words = [...new Set(html.split(/[\s"'`<>=]+/))];
  fs.writeFileSync(path.join(here, file), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} | Fantasy Land</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Condensed:ital,wght@0,400;0,500;0,600;0,700;1,700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${compiler.build(words)}</style></head><body>${html}${script}</body></html>`);
}
await page('index.html', 'Jersey mockup', body, `<script>for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => { document.body.classList.toggle('photos', b.dataset.mode === 'photos'); for (const x of document.querySelectorAll('[data-mode]')) x.setAttribute('aria-pressed', String(x === b)); });
if (location.hash === '#photos') document.querySelector('[data-mode=photos]').click();</script>`);
await page('teams.html', 'Club icons', teams);
