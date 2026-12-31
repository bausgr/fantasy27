// Suggestions tab of the Stats centre (player site), with Round 21's real players and reasons (data.js).
const $ = (s) => document.querySelector(s);
const HOME = 'M6.5 14.5v-3.505c0-.245.25-.495.5-.495h2c.25 0 .5.25.5.5v3.5a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 .5-.5v-7a.5.5 0 0 0-.146-.354L13 5.793V2.5a.5.5 0 0 0-.5-.5h-1a.5.5 0 0 0-.5.5v1.293L8.354 1.146a.5.5 0 0 0-.708 0l-6 6A.5.5 0 0 0 1.5 7.5v7a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 .5-.5';
const AWAY = 'M6.428 1.151C6.708.591 7.213 0 8 0s1.292.592 1.572 1.151C9.861 1.73 10 2.431 10 3v3.691l5.17 2.585a1.5 1.5 0 0 1 .83 1.342V12a.5.5 0 0 1-.582.493l-5.507-.918-.375 2.253 1.318 1.318A.5.5 0 0 1 10.5 16h-5a.5.5 0 0 1-.354-.854l1.319-1.318-.376-2.253-5.507.918A.5.5 0 0 1 0 12v-1.382a1.5 1.5 0 0 1 .83-1.342L6 6.691V3c0-.568.14-1.271.428-1.849';
const NAV = { home: 'M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z', stats: 'M5 20V11M11 20V5M17 20v-6M3 20h18', lineups: 'M4 4h7v16H4zM13 4h7v16h-7M7 8h1M7 12h1M16 8h1M16 12h1', injuries: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z', news: 'M4 5h13v14H5a1 1 0 0 1-1-1zM17 9h3v9a1 1 0 0 1-2 0M7 9h7M7 13h7M7 16h4', schedule: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4', standings: 'M4 20V10h4v10M10 20V4h4v16M16 20v-7h4v7', rankings: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3', leagues: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c.4-3.6 3-5.5 6.5-5.5s6.1 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.8c2 .7 3.2 2.5 3.5 5.2', prizes: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8 21h8M9 17h6', team: 'M7 3l-4 4 3 2v12h12V9l3-2-4-4h-3a2 2 0 0 1-4 0z', more: 'M4 7h16M4 12h16M4 17h16' };
const icon = (n) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${NAV[n]}"/></svg>`;

// ---- The shell ----
$('#nav').innerHTML = [[null, [['home', 'Home']]], ['Fantasy', [['rankings', 'Rankings'], ['leagues', 'Leagues'], ['prizes', 'Prizes']]], ['EuroLeague', [['lineups', 'Lineups'], ['injuries', 'Injuries'], ['stats', 'Stats centre'], ['schedule', 'Schedule'], ['standings', 'Standings'], ['news', 'News']]]]
  .map(([t, items]) => `${t ? `<p class="px-4 pt-4 pb-1 text-xs font-bold uppercase tracking-wider text-(--muted)">${t}</p>` : ''}<ul class="grid gap-0.5">${items.map(([i, l]) => `<li><a href="#" class="nav-link flex items-center gap-3 px-4 min-h-11 font-semibold ${i === 'stats' ? '' : 'text-(--muted)'}" ${i === 'stats' ? 'aria-current="page"' : ''}>${icon(i)}${l}</a></li>`).join('')}</ul>`).join('');
$('#phone').innerHTML = [['home', 'Home'], ['team', 'My team'], ['lineups', 'Lineups'], ['stats', 'Stats'], ['more', 'More']].map(([i, l]) => `<a href="#" class="flex flex-col items-center justify-center gap-0.5 h-16 text-xs font-semibold ${i === 'stats' ? 'text-(--orange)' : 'text-(--muted)'}">${icon(i)}${l}</a>`).join('');
$('#tabs').innerHTML = ['Players', 'Teams', 'Difficulty', 'Suggestions'].map((l) => `<button type="button" role="tab" id="tab-${l.toLowerCase()}" aria-controls="panel" aria-selected="${l === 'Suggestions'}" tabindex="${l === 'Suggestions' ? 0 : -1}" class="chip tag shrink-0 px-2.5 sm:px-5 !min-h-11 display text-base sm:text-lg">${l}</button>`).join('');
$('#defs').innerHTML = `<clipPath id="jb"><path d="${JERSEY_BODY}"/></clipPath><clipPath id="jc"><path d="${COACH_SHIRT}"/></clipPath>
  <linearGradient id="js"><stop offset=".1" stop-color="#000" stop-opacity=".16"/><stop offset=".32" stop-color="#fff" stop-opacity=".1"/><stop offset=".62" stop-color="#fff" stop-opacity="0"/><stop offset=".9" stop-color="#000" stop-opacity=".18"/></linearGradient>
  ${Object.entries(KITS).filter(([, k]) => k.pattern === 'fade').map(([c, k]) => `<linearGradient id="jf-${c}" x2="0" y2="1"><stop offset=".45" stop-color="${k.alt}" stop-opacity="0"/><stop offset="1" stop-color="${k.alt}"/></linearGradient>`).join('')}`;

// ---- Jersey, as ClubJersey.vue ----
function jersey(p) {
  const k = KITS[p.club];
  const open = '<svg viewBox="0 0 64 60" class="display font-bold block shrink-0 select-none w-[52px] h-[49px] sm:w-14 sm:h-[52px]" text-anchor="middle" aria-hidden="true">';
  if (p.pos === 'HC') return `${open}<g clip-path="url(#jc)"><path d="${COACH_SHIRT}" fill="#eef1f3"/><path d="M12 24L10.5 60M52 24L53.5 60" fill="none" stroke="#c3cbd1" stroke-width="1.4"/><path d="M27 9h10l-2.6 6 4.6 34L32 58l-7-9 4.6-34z" fill="${k.tie ?? k.main}"/>${k.tieStripe ? `<path d="M27.2 33L38 26v4.4L26.7 37.6zM26 43l13-8.4v4.4l-13.5 8.6z" fill="${k.tieStripe}" opacity=".85"/>` : ''}<path d="${COACH_SHIRT}" fill="url(#js)" opacity=".55"/></g><path d="M24 4L20 9l8.5 9L32 9.5 35.5 18l8.5-9-4-5-8 5z" fill="#fff" stroke="#c3cbd1" stroke-width=".9"/><text x="15.8" y="32" font-size="8.4" fill="#2a3036">${p.tag}</text></svg>`;
  const inside = 'M24.5 1C28 4.5 36 4.5 39.5 1L38 13H26Z';
  const pattern = { stripes: [7.5, 15, 44.5, 52].map((x) => `<rect x="${x}" width="4.5" height="60" fill="${k.alt}"/>`).join(''), piping: `<path d="M9 24h2.6L13 60h-2.8zM55 24h-2.6L51 60h2.8z" fill="${k.alt}"/>`, halves: `<rect x="32" width="32" height="60" fill="${k.alt}"/>`, fade: `<rect x="6" width="52" height="60" fill="url(#jf-${p.club})"/>`, plain: '' }[k.pattern];
  return `${open}<path d="${inside}" fill="${k.main}"/><path d="${inside}" opacity=".45"/><g clip-path="url(#jb)"><path d="${JERSEY_BODY}" fill="${k.main}"/>${pattern}<path d="M17 2C18 12 16 20 8.5 25M47 2C46 12 48 20 55.5 25M24.5 1C25 9.5 27.5 14 32 14S39 9.5 39.5 1" fill="none" stroke="${k.trim}" stroke-width="4.4"/><path d="${JERSEY_BODY}" fill="url(#js)"/></g><path d="${JERSEY_BODY}" fill="none" stroke="#fff" stroke-opacity=".38" stroke-width=".9"/><g fill="${k.ink}" ${k.pattern === 'stripes' ? `stroke="${k.main}"` : ''} stroke-linejoin="round" paint-order="stroke">${p.no ? `<text x="32" y="27" font-size="12" stroke-width="3">${p.tag}</text><text x="32" y="49" font-size="21" stroke-width="4">${p.no}</text>` : `<text x="32" y="41" font-size="17" stroke-width="4.5">${p.tag}</text>`}</g></svg>`;
}

// ---- The lists ----
const LISTS = [
  { key: 'top', title: 'Top picks', sub: 'Who should score the most this Round.', pool: 10, show: 5 },
  { key: 'value', title: 'Best value', sub: 'Good players for a low price.', pool: 10, show: 5 },
  { key: 'gems', title: 'Hidden gems', sub: 'Good players that few teams have.', pool: 10, show: 5 },
  { key: 'coaches', title: 'Head coaches', sub: 'Whose team should win.', pool: 6, show: 3 },
];
const POSITIONS = [['ALL', 'All'], ['G', 'Guards'], ['F', 'Forwards'], ['C', 'Centers'], ['HC', 'Coaches']];
const POS_NAME = { G: 'Guard', F: 'Forward', C: 'Center', HC: 'Head coach' };
let pos = 'ALL';
const open = new Set();

/** The best players of each list: nobody twice, at most 2 of a club in a list. */
function pools() {
  const used = new Set();
  const take = (sorted, n) => {
    const clubs = {}, out = [];
    for (const p of sorted) {
      if (out.length === n) break;
      if (used.has(p.id) || (clubs[p.club] ?? 0) === 2) continue;
      clubs[p.club] = (clubs[p.club] ?? 0) + 1;
      used.add(p.id);
      out.push(p);
    }
    return out;
  };
  const field = CANDIDATES.filter((p) => p.pos !== 'HC' && (pos === 'ALL' || p.pos === pos)).sort((a, b) => b.v - a.v);
  const good = field.slice(0, pos === 'ALL' ? 60 : 30);
  const n = pos === 'ALL' ? 10 : 6;
  return pos === 'HC'
    ? { top: [], value: [], gems: [], coaches: coaches() }
    : { top: take(field, n), value: take(field.filter((p) => p.v >= 10).sort((a, b) => b.v / b.price - a.v / a.price), n), gems: take([...good].sort((a, b) => a.held - b.held || b.v - a.v), n), coaches: pos === 'ALL' ? coaches() : [] };
  function coaches() { return CANDIDATES.filter((p) => p.pos === 'HC' && p.v > 0).sort((a, b) => b.v - a.v).slice(0, 6); }
}
/** The same user sees the same players all Round; better ones are drawn more often. */
function draw(pool, n, seed) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const random = () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const left = pool.map((p, i) => ({ p, w: pool.length - i }));
  const out = [];
  while (out.length < n && left.length) {
    let r = random() * left.reduce((s, x) => s + x.w, 0);
    const i = left.findIndex((x) => (r -= x.w) < 0);
    out.push(left.splice(i < 0 ? 0 : i, 1)[0].p);
  }
  return pool.filter((p) => out.includes(p));
}

const title = (s) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(Ii|Iii|Iv)\b/g, (x) => x.toUpperCase());
const row = (p) => `
  <li class="relative bg-(--panel) hover:bg-(--panel-2) rounded-[10px] px-3 sm:px-4 py-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 sm:gap-x-4">
    ${jersey(p)}
    <div class="min-w-0">
      <div class="flex items-start justify-between gap-3">
        <button type="button" data-open="${title(p.first)} ${title(p.last)}" class="min-w-0 text-left cursor-pointer display text-xl leading-tight uppercase after:absolute after:inset-0 after:rounded-[10px]"><span class="font-bold">${title(p.last)}</span> ${title(p.first)}</button>
        <span class="shrink-0 whitespace-nowrap display font-bold text-xl leading-tight">${p.price.toFixed(1)} <span class="text-xs font-semibold text-(--muted)">CR</span></span>
      </div>
      <p class="mt-0.5 text-sm text-(--muted) flex flex-wrap gap-x-1.5"><span>${POS_NAME[p.pos]}, ${p.clubName}</span><span class="venue text-(--text)"><svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" class="overflow-visible" aria-hidden="true"><path d="${p.home ? HOME : AWAY}" ${p.home ? '' : 'transform="rotate(45 8 8)"'}/></svg>${p.home ? 'home to' : 'away at'} ${p.opp}</span></p>
      <ul class="mt-2 grid gap-0.5 leading-snug" aria-label="Why">${p.why.slice(0, 3).map((w, i) => `<li class="${i ? 'text-(--muted)' : 'font-semibold'}">${w}</li>`).join('')}</ul>
      ${p.st === 'READY' ? '' : `<p class="mt-2 text-sm flex items-start gap-2"><span class="w-4 h-4 mt-0.5 shrink-0 rounded-sm grid place-items-center text-white ${p.st === 'DOUBTFUL' ? 'bg-[#ff9466]' : p.st === 'EXPECTED' ? 'bg-[#c2e57f]' : 'bg-[#ffb347]'}"><svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/></svg></span><span><strong>${p.stl}</strong>${p.note ? `: ${p.note}` : ''}</span></p>`}
    </div>
  </li>`;

function render() {
  const all = pools(), who = $('#who').value;
  const lists = LISTS.filter((l) => all[l.key].length);
  $('#panel').innerHTML = `
    <div class="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 mb-6">
      <div class="max-w-[65ch]">
        <h2 class="display font-bold text-3xl leading-tight">Suggestions for Round ${ROUND}</h2>
        <p class="mt-1 text-(--muted)">Players worth a place in your team, and why. ${who ? 'Not everyone sees the same ones: this is your selection.' : 'Sign in to get a selection of your own.'} Any game can turn out differently.</p>
      </div>
      <div class="flex flex-wrap gap-1" role="group" aria-label="Position">${POSITIONS.map(([k, l]) => `<button type="button" class="chip tag px-4" data-pos="${k}" aria-pressed="${pos === k}" aria-label="${l}"><span class="sm:hidden">${k === 'ALL' ? l : k}</span><span class="max-sm:hidden">${l}</span></button>`).join('')}</div>
    </div>
    <div class="grid ${lists.length > 1 ? 'xl:grid-cols-2' : 'max-w-[680px]'} gap-x-6 gap-y-8 items-start">
      ${lists.map((l) => {
        const pool = all[l.key], isOpen = open.has(l.key);
        let shown = isOpen ? pool : draw(pool, l.show, `${who}:${ROUND}:${l.key}`);
        // Only to show the warning: no uncertain player is good enough for a list this Round.
        if ($('#hurt').checked && l.key === 'gems' && (pos === 'ALL' || pos === 'G')) shown = [CANDIDATES.find((p) => p.last === 'CAMPAZZO'), ...shown.slice(0, -1)];
        return `<section aria-labelledby="h-${l.key}" class="min-w-0">
          <div class="flex items-end justify-between gap-4 mb-2.5">
            <div class="min-w-0"><h3 id="h-${l.key}" class="display font-bold text-2xl leading-tight">${l.title}</h3><p class="text-sm text-(--muted)">${l.sub}</p></div>
            ${pool.length > l.show ? `<button type="button" data-all="${l.key}" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Show fewer' : `Show all ${pool.length}`}: ${l.title}" class="btn btn-ghost rounded-md !px-3 !text-base shrink-0 whitespace-nowrap">${isOpen ? 'Show fewer' : `Show all ${pool.length}`}</button>` : ''}
          </div>
          <ul class="grid gap-1.5">${shown.map(row).join('')}</ul>
        </section>`;
      }).join('')}
    </div>`;
}
let timer;
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.pos) { pos = b.dataset.pos; open.clear(); render(); $(`[data-pos="${pos}"]`).focus(); }
  if (b.dataset.all) { const k = b.dataset.all; open.has(k) ? open.delete(k) : open.add(k); render(); $(`[data-all="${k}"]`).focus(); }
  if (b.dataset.open) { $('#toast').innerHTML = `<p class="bg-(--text) text-(--ink) font-semibold px-4 py-3 rounded-md whitespace-nowrap">Opens the pop-up of ${b.dataset.open}</p>`; clearTimeout(timer); timer = setTimeout(() => ($('#toast').innerHTML = ''), 2500); }
});
$('#who').addEventListener('change', render);
$('#hurt').addEventListener('change', render);
render();
$('#tab-suggestions').scrollIntoView({ block: 'nearest', inline: 'end' });
