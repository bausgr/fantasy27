// Direction A: Courtside. Phase 6 pages (2026-12-12): Rankings (Global League) and the read-only team view.
// Mock data only: team names, managers and scores are generated; the app reads userteam_rounds / userteams.
(() => {
  const FIRST = ['Nikos', 'Maria', 'Giorgos', 'Eleni', 'Kostas', 'Sofia', 'Dimitris', 'Anna', 'Yannis', 'Katerina', 'Marko', 'Ana', 'Luka', 'Elena', 'Javier', 'Lucia', 'Mehmet', 'Ayse', 'Tomas', 'Ruta', 'Noam', 'Maya', 'Paolo', 'Giulia', 'Lukas', 'Mia'];
  const LAST = ['Papadopoulos', 'Georgiou', 'Nikolaidis', 'Petrovic', 'Jovanovic', 'Garcia', 'Fernandez', 'Yilmaz', 'Kaya', 'Kazlauskas', 'Levi', 'Rossi', 'Bianchi', 'Muller', 'Schmidt', 'Dimitriou', 'Antoniou', 'Ivanovic', 'Lopez', 'Demir', 'Cohen', 'Romano', 'Becker', 'Vlachos'];
  const A1 = ['Downtown', 'Fast Break', 'Paint', 'Triple', 'Baseline', 'Corner', 'Full Court', 'Alley', 'Pick and', 'Midrange', 'Hardwood', 'Buzzer', 'Glass', 'Zone', 'Rim', 'Night'];
  const A2 = ['Kings', 'Wolves', 'Snipers', 'Bigs', 'Ballers', 'Hoopers', 'Raiders', 'Eagles', 'Roll', 'Masters', 'Legends', 'Beaters', 'Cleaners', 'Breakers', 'Runners', 'Owls'];
  // ?country=GR or ?club=PAN: the same page for one league, opened from the team overview (2026-12-24).
  const LQ = new URLSearchParams(location.search);
  const LEAGUE = LQ.get('country') ? { name: 'Greece', kind: 'Country league' } : LQ.get('club') ? { name: 'Panathinaikos', kind: 'Club league', club: LQ.get('club') } : null;
  const TOTAL = LEAGUE?.club ? 19204 : LEAGUE ? 31870 : 128431;
  const ME = { id: 1, rank: LEAGUE?.club ? 9386 : LEAGUE ? 14210 : 61594, roundRank: LEAGUE?.club ? 644 : LEAGUE ? 1031 : 4212 };
  const hash = (n) => { let x = Math.imul(n, 2654435761) >>> 0; x = (x ^ (x >>> 15)) >>> 0; return x; };

  /** Deterministic mock team for a given overall position (1-based). */
  function mockTeam(F, pos, scope) {
    const h = hash(pos + (scope === 'round' ? 7919 : 0));
    const clubs = [...F.teams.keys()];
    const first = FIRST[h % FIRST.length], last = LAST[(h >>> 5) % LAST.length];
    const total = scope === 'round' ? Math.max(0, 212.4 - pos * 0.37 - (h % 3) / 10) : Math.max(0, 2048.6 - pos * 1.9 - (h % 9) / 10);
    return {
      id: 1000 + pos, pos,
      name: `${A1[(h >>> 11) % A1.length]} ${A2[(h >>> 19) % A2.length]}${pos % 3 === 0 ? ` ${(h % 90) + 10}` : ''}`,
      manager: `${first} ${last}`,
      club: LEAGUE?.club || clubs[(h >>> 3) % clubs.length],
      score: Math.round(total * 10) / 10,
      last: Math.round((150 + (h % 900) / 10) * 10) / 10,
      move: pos <= 3 ? (h % 3) - 1 : (h % 9) - 4,
    };
  }

  Object.assign(window.CxPages, {
    /* ---------- Rankings: Season (Global League) and Round, provisional after each Turn ---------- */
    rankings(H) {
      const { F, $, esc, fmt1, href } = H;
      const S = F.status;
      const qs = new URLSearchParams(location.search);
      let tab = qs.get('tab') === 'round' ? 'round' : 'season';
      // The current Round has a provisional ranking once its first Turn is completed (subs open, or after the last Turn).
      const provisional = S.key === 'subs';
      const currentRound = provisional ? S.round : F.lastRound;
      let round = currentRound;
      let page = 1;
      let q = '';
      const myName = F.state().name;

      function rowsFor() {
        const list = Array.from({ length: 50 }, (_, i) => mockTeam(F, (page - 1) * 50 + i + 1, tab));
        // Forced tie (mock): positions 6 and 7 share a score; team value then bank decide the order.
        if (page === 1) list[6].score = list[5].score;
        return q ? list.filter((r) => r.name.toLowerCase().includes(q) || r.manager.toLowerCase().includes(q)) : list;
      }
      const medal = (n) => (n <= 3 ? `medal-${n}` : 'text-(--muted)');
      const move = (m) => (tab !== 'season' || !m ? '<span class="sr-only">no change</span>' : m > 0
        ? `<span class="text-(--good) text-xs font-semibold" title="Up ${m} places">▲${m}<span class="sr-only"> up ${m}</span></span>`
        : `<span class="text-(--bad) text-xs font-semibold" title="Down ${-m} places">▼${-m}<span class="sr-only"> down ${-m}</span></span>`);
      const teamCell = (r, mine = false) => `
        <a href="${href(`team-view.html?team=${r.id}`)}" class="flex items-center gap-2 sm:gap-3 min-w-0 group min-h-11">
          ${F.crest(r.club, 'w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0')}
          <span class="min-w-0 flex-1">
            <span class="block display font-bold text-lg leading-tight truncate group-hover:text-(--orange)">${esc(r.name)}</span>
            <span class="block text-xs text-(--muted) truncate">${mine ? '<span class="font-semibold text-(--orange)">You</span> · ' : ''}${esc(r.manager)}</span>
          </span>
        </a>`;
      const row = (r, mine = false) => `
        <tr class="border-t border-(--line) ${mine ? 'rank-me' : 'hover:bg-(--panel-2)/60'}">
          <td class="pl-3 sm:pl-4 pr-1 sm:pr-2 py-2 w-[4.6rem] sm:w-24"><span class="num ${mine && r.pos > 9999 ? 'text-base sm:text-2xl' : 'text-xl sm:text-2xl'} ${mine ? 'text-(--orange)' : medal(r.pos)}">${r.pos.toLocaleString('en-GB')}</span></td>
          <td class="px-2 py-1 min-w-0 sm:max-w-0 sm:w-full">${teamCell(r, mine)}</td>
          <td class="px-2 py-2 sm:w-12 text-center hidden sm:table-cell">${move(r.move)}</td>
          ${tab === 'season' ? `<td class="px-3 py-2 text-right tabular-nums text-(--muted) hidden md:table-cell md:w-28">${fmt1(r.last)}</td>` : ''}
          <td class="pl-1 sm:pl-2 pr-3 sm:pr-4 py-2 text-right num text-xl sm:text-2xl w-[5.4rem] sm:w-28">${r.score.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</td>
        </tr>`;
      const me = () => ({ ...mockTeam(F, ME.rank, tab), id: ME.id, name: myName, manager: 'Chris Vasdaris', pos: tab === 'season' ? ME.rank : ME.roundRank, club: 'PAN', score: tab === 'season' ? 1284.5 : 96.4, last: 96.4, move: 212 });

      function draw() {
        const list = rowsFor();
        const roundLabel = round === currentRound && provisional ? `Round ${round} · provisional after Turn ${S.turn - 1} of ${S.turns}` : `Round ${round} · final`;
        $('#rk-table').innerHTML = `
          <table class="w-full text-sm table-fixed sm:table-auto">
            <caption class="sr-only">${tab === 'season' ? 'Global League, season ranking' : `${roundLabel} ranking`}. Ties: higher team value, then more credits left, then the older team.</caption>
            <thead><tr class="text-left text-(--muted) text-xs uppercase tracking-wider">
              <th scope="col" class="pl-3 sm:pl-4 pr-1 sm:pr-2 py-2 w-[4.6rem] sm:w-24">Rank</th>
              <th scope="col" class="px-2 py-2">Team</th>
              <th scope="col" class="px-2 py-2 w-12 hidden sm:table-cell"><span class="sr-only">Change</span></th>
              ${tab === 'season' ? `<th scope="col" class="px-3 py-2 text-right hidden md:table-cell md:w-28 whitespace-nowrap">Round ${F.lastRound}</th>` : ''}
              <th scope="col" class="pl-1 sm:pl-2 pr-3 sm:pr-4 py-2 text-right w-[5.4rem] sm:w-28">${tab === 'season' ? 'Total' : 'Points'}</th>
            </tr></thead>
            <tbody>${list.length ? list.map((r) => row(r)).join('') : '<tr><td colspan="5" class="px-4 py-8 text-(--muted)">No team on this page matches. Try another name.</td></tr>'}</tbody>
          </table>`;
        const m = me();
        $('#rk-pin').innerHTML = `<div class="rank-me flex items-center gap-2 sm:gap-3 pl-3 sm:pl-4 pr-3 sm:pr-4 py-1" role="group" aria-label="Your team">
          <span class="num text-base sm:text-2xl text-(--orange) shrink-0 w-[4.1rem] sm:w-20">${m.pos.toLocaleString('en-GB')}</span>
          <span class="flex-1 min-w-0">${teamCell(m, true)}</span>
          <span class="hidden md:block tabular-nums text-(--muted) w-24 text-right">${fmt1(m.last)}</span>
          <span class="num text-xl sm:text-2xl text-right shrink-0">${m.score.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>
        </div>`;
        $('#rk-sub').textContent = tab === 'season' ? `${LEAGUE ? `${LEAGUE.kind} · ` : ''}After Round ${F.lastRound} · ${TOTAL.toLocaleString('en-GB')} teams` : `${roundLabel} · ${(TOTAL - 2310).toLocaleString('en-GB')} teams`;
        $('#rk-page').textContent = `${((page - 1) * 50 + 1).toLocaleString('en-GB')}–${(page * 50).toLocaleString('en-GB')} of ${TOTAL.toLocaleString('en-GB')}`;
        $('#rk-prev').disabled = page === 1;
        $('#round-pick').hidden = tab !== 'round';
        document.querySelectorAll('[role=tab]').forEach((b) => { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
      }

      const rounds = F.roundNumbers.filter((r) => r <= currentRound).reverse();
      $('#main').innerHTML = `
        <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
          <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
            <div>${LEAGUE ? `<a href="${href('rankings.html')}" class="inline-flex items-center gap-1 text-sm text-(--muted) hover:text-(--text) min-h-11">${H.svg('M15 6l-6 6 6 6', 16)}Global League</a>` : ''}<h1 class="display font-bold text-4xl md:text-5xl leading-none">${LEAGUE ? esc(LEAGUE.name) : 'Global League'}</h1>
              <p id="rk-sub" class="text-(--muted) mt-2"></p></div>
            ${S.readOnly ? `<p class="text-sm bg-(--panel-2) px-3 py-2 border-l-4 ${S.live ? 'border-[#ff5c5c]' : 'border-[#f2b53c]'}">${S.live ? 'Games are on. Ranks update when Turn ' + S.turn + ' is completed.' : 'Final scores are being checked. Ranks update when the Turn is completed.'}</p>` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-3 mb-4">
            <div role="tablist" aria-label="Ranking" class="flex gap-1">
              <button role="tab" id="t-season" data-tab="season" aria-controls="rk-panel" class="chip tag px-5 !min-h-11 display text-lg">Season</button>
              <button role="tab" id="t-round" data-tab="round" aria-controls="rk-panel" class="chip tag px-5 !min-h-11 display text-lg">Round</button>
            </div>
            <div id="round-pick" hidden><label class="sr-only" for="rk-round">Round</label>
              <select id="rk-round" class="field !w-auto !min-h-11 display font-bold">${rounds.map((r) => `<option value="${r}">Round ${r}${r === currentRound && provisional ? ' (provisional)' : ''}</option>`).join('')}</select></div>
            <div class="ml-auto w-full sm:w-72"><label class="sr-only" for="rk-q">Search teams or managers</label>
              <input id="rk-q" type="search" class="field" placeholder="Search teams or managers" maxlength="24" autocomplete="off"></div>
          </div>
          <div id="rk-panel" role="tabpanel" aria-labelledby="t-season" class="grid gap-3">
            <section aria-label="Your teams" class="slab"><h2 class="sr-only">Your teams</h2><div id="rk-pin"></div></section>
            <section aria-label="Ranking" class="slab overflow-hidden"><div id="rk-table"></div></section>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-3 mt-4">
            <p class="text-sm text-(--muted)">Ties: higher team value, then more credits left, then the older team.</p>
            <nav aria-label="Pages" class="flex items-center gap-2">
              <button id="rk-prev" class="btn btn-ghost !min-h-11" aria-label="Previous 50 teams">${H.svg('M15 6l-6 6 6 6', 18)}</button>
              <span id="rk-page" class="text-sm tabular-nums min-w-40 text-center" aria-live="polite"></span>
              <button id="rk-next" class="btn btn-ghost !min-h-11" aria-label="Next 50 teams">${H.svg('M9 6l6 6-6 6', 18)}</button>
            </nav>
          </div>
        </div>`;
      document.querySelectorAll('[role=tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; page = 1; $('#rk-panel').setAttribute('aria-labelledby', b.id); draw(); }));
      $('[role=tablist]').addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        tab = tab === 'season' ? 'round' : 'season'; page = 1; draw(); document.querySelector(`[data-tab=${tab}]`).focus();
      });
      $('#rk-round').addEventListener('change', (e) => { round = +e.target.value; draw(); });
      $('#rk-q').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
      $('#rk-prev').addEventListener('click', () => { page = Math.max(1, page - 1); draw(); });
      $('#rk-next').addEventListener('click', () => { page++; draw(); });
      draw();
    },

    /* ---------- Another team, read-only, as at its latest lock ---------- */
    teamview(H) {
      const { F, $, esc, fmt1, href, courtLines, venue, hotBadge } = H;
      const S = F.status;
      const id = +(new URLSearchParams(location.search).get('team') || 1007);
      const meta = mockTeam(F, Math.max(1, id - 1000), 'season');
      // Mock lineup: a plausible squad picked by the team id (the app reads userteam_turns.lineup).
      const seed = hash(id);
      const pick = (pos, n, skip) => F.players.filter((p) => p.posLetter === pos && p.gp > 0).sort((a, b) => b.pir - a.pir).filter((_, i) => (i + skip) % 3 === seed % 3).slice(0, n);
      const g = pick('G', 4, 0), fw = pick('F', 4, 1), c = pick('C', 2, 2);
      const coach = F.coaches[seed % F.coaches.length];
      const starters = [[g[0], 'G'], [g[1], 'G'], [fw[0], 'F'], [fw[1], 'F'], [c[0], 'C']];
      const captain = fw[0];
      const reserves = [[g[2], '6th man', 'S'], [g[3], 'Bench', 'B'], [fw[2], 'Bench', 'B'], [fw[3], 'Bench', 'B'], [c[1], 'Bench', 'B']];
      // A player whose game is in a later Turn has not played yet: no points and no DNP.
      const later = (p) => (S.live || S.check || S.key === 'subs') && (F.turnOf(p.team, S.round) ?? 0) > (S.key === 'subs' ? S.turn - 1 : S.turn);
      const pts = (p, role) => (later(p) ? null : F.playerScore(p, F.lastRound, role));
      const shown = (p, sc) => (later(p) ? `<span class="text-(--muted)" title="Plays in Turn ${F.turnOf(p.team, S.round)}">–</span><span class="sr-only">plays in Turn ${F.turnOf(p.team, S.round)}</span>` : sc == null ? 'DNP' : fmt1(sc));
      const total = [...starters.map(([p]) => pts(p, p === captain ? 'C' : 'S')), ...reserves.map(([p, , r]) => pts(p, r)), F.coachScore(coach, F.lastRound)]
        .reduce((s, v) => s + (v ?? 0), 0);
      const when = {
        trades: `Lineup at the end of Round ${F.lastRound}. Changes for Round ${S.round} stay hidden until Turn 1 locks.`,
        locked: `Lineup at the Turn ${S.turn} lock of Round ${S.round}. Points are live.`,
        check: `Lineup at the Turn ${S.turn} lock of Round ${S.round}. Final scores are being checked.`,
        subs: `Lineup at the Turn ${S.turn - 1} lock of Round ${S.round}. Changes for Turn ${S.turn} stay hidden until it locks.`,
      }[S.key];
      const xs = { 1: [50], 2: [28, 72] };
      const ys = { G: 83, F: 53, C: 22 };
      const tokens = ['G', 'F', 'C'].flatMap((pos) => {
        const list = starters.filter(([, p]) => p === pos);
        return list.map(([p], i) => {
          const sc = pts(p, p === captain ? 'C' : 'S');
          return `
          <div class="absolute left-[${xs[list.length][i]}%] top-[${ys[pos]}%] -translate-x-1/2 -translate-y-1/2 flex flex-col items-center w-[112px] sm:w-[150px]">
            <div class="relative">
              <button data-player="${esc(p.code)}" class="block rounded-full overflow-hidden ring-2 ${p === captain ? 'ring-(--orange)' : 'ring-(--text)/40'} bg-(--panel-2) cursor-pointer" aria-label="Open ${esc(p.first)} ${esc(p.last)} player card">${F.headshot(p, 'w-12 h-12 sm:w-16 sm:h-16 object-cover object-top')}</button>
              ${p === captain ? '<span class="absolute -top-1 -left-1 bg-(--orange) text-(--on-orange) text-xs font-extrabold w-6 h-6 grid place-items-center rounded-full" aria-label="Captain">C</span>' : ''}
              ${F.hot(p) ? `<span class="absolute -bottom-1 -left-2">${hotBadge(p)}</span>` : ''}
              <span class="absolute -bottom-1 -right-3 num text-lg bg-(--ink) border border-(--line) px-1.5" ><span class="sr-only">Points: </span>${shown(p, sc)}</span>
            </div>
            <div class="mt-1 w-full bg-(--ink) tag">
              <p class="display font-bold text-sm sm:text-base leading-tight px-2 pt-0.5 truncate"><span class="text-(--orange)">${pos}</span> ${esc(p.last)}</p>
              <p class="flex justify-between gap-1 px-2 pb-0.5 text-[11px] sm:text-xs text-(--muted)"><span class="whitespace-nowrap text-(--text) font-semibold">${fmt1(p.price)} cr</span><span class="truncate">${venue(p)}</span></p>
            </div>
          </div>`;
        });
      }).join('');
      const resRow = (p, label, role, isCoach = false) => {
        const sc = isCoach ? F.coachScore(p, F.lastRound) : pts(p, role);
        return `
        <li class="flex items-center gap-3 bg-(--panel) px-3 py-2 min-h-16">
          <button data-player="${esc(p.code)}" class="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer">
            ${F.headshot(p, 'w-10 h-10 rounded-full object-cover object-top bg-(--panel-2) shrink-0')}
            <span class="min-w-0"><span class="flex items-center gap-1.5 font-semibold min-w-0"><span class="text-(--orange) display">${isCoach ? 'HC' : p.posLetter}</span> <span class="truncate">${esc(p.last)}</span>${hotBadge(p, true)}</span>
            <span class="flex items-center gap-2 text-xs text-(--muted)"><span class="text-(--text) font-semibold">${fmt1(p.price)} cr</span> ${venue(p)}</span></span>
          </button>
          <span class="num text-xl w-14 text-right">${isCoach ? (sc == null ? '–' : fmt1(sc)) : shown(p, sc)}</span>
        </li>`;
      };
      $('#main').innerHTML = `
        <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-6">
          <a href="${href('rankings.html')}" class="inline-flex items-center gap-1 text-sm text-(--muted) hover:text-(--text) min-h-11">${H.svg('M15 6l-6 6 6 6', 16)}Global League</a>
          <div class="flex flex-wrap items-center gap-4 mb-4">
            ${F.crest(meta.club, 'w-14 h-14 object-contain')}
            <div class="min-w-0 mr-auto"><h1 class="display font-bold text-4xl leading-none truncate">${esc(meta.name)}</h1>
              <p class="text-(--muted) mt-1">${esc(meta.manager)}</p></div>
            <span class="text-sm text-(--muted) bg-(--panel-2) px-3 py-1.5">Read-only</span>
          </div>
          <dl class="grid grid-cols-2 md:grid-cols-4 gap-px bg-(--line) border border-(--line) mb-4">
            ${[['Global rank', meta.pos.toLocaleString('en-GB')], ['Season total', fmt1(meta.score).replace(/\B(?=(\d{3})+(?!\d))/, ',')], [S.live ? `Turn ${S.turn} live` : S.check ? `Turn ${S.turn}, checking` : `Round ${F.lastRound}`, fmt1(total)], ['Team value', '103.4']]
              .map(([k, v]) => `<div class="bg-(--panel) px-4 py-3"><dt class="text-xs text-(--muted)">${k}</dt><dd class="num text-3xl leading-tight">${v}</dd></div>`).join('')}
          </dl>
          <p class="mb-4 text-sm bg-(--panel-2) border-l-4 border-(--line) px-4 py-2">${when}</p>
          <div class="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <section aria-labelledby="tv-court" class="min-w-0">
              <h2 id="tv-court" class="display font-bold text-2xl mb-2">Starting five</h2>
              <div class="court border border-(--line) aspect-[4/5] sm:aspect-square relative">${courtLines()}${tokens}</div>
            </section>
            <section aria-labelledby="tv-res" class="min-w-0 grid content-start gap-4">
              <h2 id="tv-res" class="sr-only">6th man, bench and head coach</h2>
              <div><h3 class="display font-bold text-xl mb-2">6th man <span class="text-sm font-normal text-(--muted) font-[Barlow]">full points</span></h3><ul class="grid gap-2">${resRow(reserves[0][0], '6th man', 'S')}</ul></div>
              <div><h3 class="display font-bold text-xl mb-2">Bench <span class="text-sm font-normal text-(--muted) font-[Barlow]">half points</span></h3><ul class="grid gap-2">${reserves.slice(1).map(([p, l, r]) => resRow(p, l, r)).join('')}</ul></div>
              <div><h3 class="display font-bold text-xl mb-2">Head coach</h3><ul class="grid gap-2">${resRow(coach, 'Coach', 'S', true)}</ul></div>
            </section>
          </div>
        </div>`;
    },
  });
})();
