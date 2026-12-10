// Direction C: Stat Desk. Renders the page named in <body data-page>.
(function () {
  const F = window.Fx;
  const { esc } = F;
  const page = document.body.dataset.page;
  const $ = (s, r = document) => r.querySelector(s);
  const fmt1 = (n) => Number(n).toFixed(1);
  const team = (c) => F.teams.get(c);

  // Team strength = average PIR of its best 8 players; rank 1 = strongest opponent.
  const strength = new Map();
  for (const t of F.teams.keys()) {
    const top = F.players.filter((p) => p.team === t && p.gp > 0).sort((a, b) => b.pir - a.pir).slice(0, 8);
    strength.set(t, top.reduce((s, p) => s + p.pir, 0) / Math.max(1, top.length));
  }
  const rank = new Map([...strength.entries()].sort((a, b) => b[1] - a[1]).map(([t], i) => [t, i + 1]));
  // Difficulty colour: strong opponents red, weak ones green (text label always included).
  const diff = (opp) => {
    const r = rank.get(opp) || 10;
    if (r <= 5) return { cls: 'bg-[#3a1f22] text-[#ffb4ae]', label: 'hard' };
    if (r <= 12) return { cls: 'bg-(--panel-2) text-(--text)', label: 'medium' };
    return { cls: 'bg-[#16301f] text-[#8ef0b8]', label: 'easy' };
  };

  function spark(log, w = 64, h = 18) {
    if (!log.length) return '<span class="text-(--muted) text-xs">no games</span>';
    const vals = log.map((l) => l.pir);
    const max = Math.max(...vals, 1), min = Math.min(...vals, 0);
    const pts = vals.map((v, i) => `${(i / Math.max(1, vals.length - 1)) * (w - 4) + 2},${h - 2 - ((v - min) / (max - min || 1)) * (h - 4)}`).join(' ');
    const last = pts.split(' ').at(-1).split(',');
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Last ${vals.length} PIR: ${vals.join(', ')}"><polyline points="${pts}" fill="none" stroke="#93a1ae" stroke-width="1.5"/><circle cx="${last[0]}" cy="${last[1]}" r="2.5" fill="#ff8f3a"/></svg>`;
  }
  const opp = (p) => { const g = F.gameOf(p.team, F.nextRound); return g ? { code: g.home === p.team ? g.away : g.home, home: g.home === p.team } : null; };

  /* ---------- shell ---------- */
  function shell() {
    const nav = [['index.html', 'home', 'Board'], ['team.html', 'team', 'Squad'], ['schedule.html', 'schedule', 'Fixtures']];
    const cd = F.countdown();
    $('#shell').innerHTML = `
      <header class="border-b border-(--line) bg-(--panel) sticky top-0 z-30">
        <div class="px-3 md:px-5 h-12 flex items-center gap-4">
          <a href="../index.html" class="flex items-center gap-2 shrink-0" aria-label="Fantasy27 mockups overview">
            <span class="mono font-semibold text-(--on-orange) bg-(--orange) rounded-[3px] px-1.5 text-sm">F27</span>
            <span class="font-semibold hidden sm:inline">Stat Desk</span>
          </a>
          <nav aria-label="Main" class="flex h-full overflow-x-auto scroll-x">
            ${nav.map(([href, key, label]) => `<a href="${href}" ${key === page ? 'aria-current="page"' : ''} class="px-3 h-full flex items-center font-semibold border-b-2 ${key === page ? 'border-(--orange) text-(--text)' : 'border-transparent text-(--muted) hover:text-(--text)'}">${label}</a>`).join('')}
          </nav>
          <dl class="ml-auto hidden md:flex items-center gap-5 text-xs mono">
            <div class="flex gap-1.5"><dt class="text-(--muted)">round</dt><dd>${F.nextRound}/34</dd></div>
            <div class="flex gap-1.5"><dt class="text-(--muted)">turn</dt><dd>1/2</dd></div>
            <div class="flex gap-1.5"><dt class="text-(--muted)">deadline</dt><dd class="text-(--orange)">${cd.d}d ${String(cd.h).padStart(2, '0')}h ${String(cd.m).padStart(2, '0')}m</dd></div>
            <div class="flex gap-1.5"><dt class="text-(--muted)">data</dt><dd>${esc(F.D.season)}</dd></div>
          </dl>
        </div>
      </header>`;
  }

  /* ---------- player card ---------- */
  function playerCard(code) {
    const p = F.byCode.get(code);
    if (!p) return;
    const t = team(p.team);
    const mine = F.inSquad(code);
    const age = p.birth ? Math.floor((Date.now() - new Date(p.birth)) / 3.15576e10) : null;
    let dlg = $('#card');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'card';
      dlg.setAttribute('aria-labelledby', 'card-name');
      document.body.append(dlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    }
    dlg.innerHTML = `
      <div class="box">
        <div class="flex items-start gap-3 p-3 border-b border-(--line)">
          ${F.headshot(p, 'w-16 h-16 object-cover object-top rounded-[4px] bg-(--panel-2) shrink-0')}
          <div class="min-w-0 flex-1">
            <h2 id="card-name" class="text-xl font-semibold leading-tight">${esc(p.first)} ${esc(p.last)}</h2>
            <p class="text-(--muted) text-sm">${esc(F.POS_NAME[p.posLetter])}, ${esc(t?.name || p.team)}${p.dorsal ? `, #${esc(p.dorsal)}` : ''}</p>
            <p class="text-(--muted) text-xs mono mt-0.5">${[p.country, p.height ? `${p.height} cm` : null, age ? `${age} y` : null].filter(Boolean).map(esc).join('  /  ')}</p>
          </div>
          <button data-close class="btn !px-2" aria-label="Close player card"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
        <dl class="grid grid-cols-3 sm:grid-cols-6 border-b border-(--line)">
          ${[['price', fmt1(p.price)], ['avg PIR', fmt1(p.pir)], ['PIR / credit', p.price ? (p.pir / p.price).toFixed(2) : '-'], ['gain', `${(p.gain || 0) > 0 ? '+' : ''}${fmt1(p.gain || 0)}`], ['picked', `${fmt1(p.pop || 0)}%`], ['games', p.gp ?? '-']]
            .map(([k, v], i) => `<div class="px-3 py-2 border-r border-(--line) last:border-0"><dt class="text-[11px] text-(--muted)">${k}</dt><dd class="mono text-lg ${i === 1 ? 'text-(--orange)' : ''} ${k === 'gain' ? ((p.gain || 0) >= 0 ? 'text-(--up)' : 'text-(--down)') : ''}">${v}</dd></div>`).join('')}
        </dl>
        <div class="grid md:grid-cols-[1.4fr_1fr]">
          <section class="p-3 md:border-r border-(--line) overflow-x-auto" aria-labelledby="gl">
            <h3 id="gl" class="text-sm font-semibold mb-1">Game log, last 5</h3>
            ${p.log.length ? `<table class="text-sm">
              <thead><tr><th>Rd</th><th>Opp</th><th class="text-right">Min</th><th class="text-right">Pts</th><th class="text-right">Reb</th><th class="text-right">Ast</th><th class="text-right">PIR</th></tr></thead>
              <tbody>${p.log.map((l) => `<tr><td class="mono">${l.gd}</td><td>${l.home ? 'v' : '@'} ${esc(l.opp)}</td><td class="mono text-right">${l.min}</td><td class="mono text-right">${l.pts}</td><td class="mono text-right">${l.reb}</td><td class="mono text-right">${l.ast}</td><td class="mono text-right ${l.pir >= p.pir ? 'text-(--orange)' : ''}">${l.pir}</td></tr>`).join('')}</tbody>
            </table><p class="text-[11px] text-(--muted) mt-1">PIR in orange: above season average.</p>` : '<p class="text-(--muted) text-sm">No games played yet.</p>'}
          </section>
          <section class="p-3" aria-labelledby="nx">
            <h3 id="nx" class="text-sm font-semibold mb-2">Next 5, by opponent strength</h3>
            <ol class="grid gap-1">${F.nextGames(p.team, 5).map((g) => { const d = diff(g.opp); return `
              <li class="flex items-center gap-2 text-sm">
                <span class="mono text-(--muted) w-8">R${g.gd}</span>
                ${F.crest(g.opp, 'w-5 h-5 object-contain')}
                <span class="flex-1 truncate">${g.isHome ? 'v' : '@'} ${esc(team(g.opp)?.name)}</span>
                <span class="mono text-[11px] rounded-[3px] px-1.5 py-0.5 ${d.cls}">#${rank.get(g.opp)} ${d.label}</span>
              </li>`; }).join('')}</ol>
          </section>
        </div>
        <div class="p-3 border-t border-(--line) flex items-center justify-between gap-3">
          <span class="text-xs text-(--muted)">${p.isCoach ? 'Head coach' : `${fmt1(p.pts)} pts, ${fmt1(p.reb)} reb, ${fmt1(p.ast)} ast, ${fmt1(p.min)} min per game`}</span>
          <button data-toggle class="btn ${mine ? '' : 'btn-primary'}">${mine ? 'Remove from squad' : `Add to squad, ${fmt1(p.price)} cr`}</button>
        </div>
      </div>`;
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-toggle]').addEventListener('click', () => {
      const err = F.inSquad(code) ? (F.removePlayer(code), null) : F.addPlayer(code);
      note(err || (F.inSquad(code) ? `${p.short} added.` : `${p.short} removed.`), !!err);
      dlg.close();
    });
    if (!dlg.open) dlg.showModal();
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-player]'); if (b) playerCard(b.dataset.player); });
  function note(msg, isErr) {
    const el = $('#live');
    el.textContent = msg;
    el.className = el.className.replace(/opacity-0|text-\(--down\)/g, '') + (isErr ? ' text-(--down)' : '');
    clearTimeout(note.t);
    note.t = setTimeout(() => el.classList.add('opacity-0'), 3500);
  }
  const playerBtn = (p, extra = '') => `<button data-player="${esc(p.code)}" class="flex items-center gap-2 text-left hover:text-(--orange) cursor-pointer ${extra}">${F.headshot(p, 'w-6 h-6 rounded-full object-cover object-top bg-(--panel-2) shrink-0')}<span class="truncate">${esc(p.short)}</span></button>`;

  /* ---------- board (home) ---------- */
  function home() {
    const score = F.roundScore(F.lastRound);
    const leaders = F.leaders(F.lastRound, 12);
    const cd = F.countdown();
    $('#main').innerHTML = `
      <div class="p-3 md:p-5 grid gap-3 xl:grid-cols-[1fr_380px]">
        <h1 class="sr-only">Board</h1>
        <section class="box grid grid-cols-2 md:grid-cols-5 xl:col-span-2" aria-label="My team summary">
          ${[
            ['Night Desk, round ' + F.lastRound, fmt1(score.total), `<span class="text-(--up)">+${fmt1(score.total - 74.2)}</span> vs average 74.2`],
            ['Season total', '1,284.5', 'rank 61,594 of 492,132'],
            ['Credits left', fmt1(F.left()), `of ${fmt1(F.RULES.budget)}`],
            ['Trades left', `${F.RULES.trades}/${F.RULES.trades}`, 'round ' + F.nextRound],
            ['Deadline', `${cd.d}d ${String(cd.h).padStart(2, '0')}h`, F.fmtDate(F.deadline.toISOString().slice(0, 10)) + ', 18:45'],
          ].map(([k, v, s], i) => `<div class="px-4 py-3 border-(--line) ${i ? 'border-l' : ''} ${i >= 2 ? 'max-md:border-t' : ''}"><p class="text-xs text-(--muted)">${k}</p><p class="mono text-2xl ${i === 0 ? 'text-(--orange)' : ''}">${v}</p><p class="text-xs text-(--muted)">${s}</p></div>`).join('')}
        </section>

        <section class="box min-w-0" aria-labelledby="perf">
          <div class="flex items-center justify-between px-3 py-2 border-b border-(--line)"><h2 id="perf" class="font-semibold">Round ${F.lastRound} top performers</h2><span class="text-xs text-(--muted)">sorted by PIR</span></div>
          <div class="overflow-x-auto scroll-x">
            <table>
              <thead><tr><th>#</th><th>Player</th><th>Pos</th><th>Team</th><th class="text-right">PIR</th><th class="text-right">Pts</th><th class="text-right">Reb</th><th class="text-right">Ast</th><th class="text-right">Min</th><th>Last 5</th><th class="text-right">Price</th><th class="text-right">Picked</th></tr></thead>
              <tbody>${leaders.map(({ p, line }, i) => `
                <tr${F.inSquad(p.code) ? ' aria-selected="true"' : ''}>
                  <td class="mono text-(--muted)">${i + 1}</td><td>${playerBtn(p)}</td><td class="mono">${p.posLetter}</td><td class="mono">${esc(p.team)}</td>
                  <td class="mono text-right text-(--orange) font-semibold">${line.pir}</td><td class="mono text-right">${line.pts}</td><td class="mono text-right">${line.reb}</td><td class="mono text-right">${line.ast}</td><td class="mono text-right">${line.min}</td>
                  <td>${spark(p.log)}</td><td class="mono text-right">${fmt1(p.price)}</td><td class="mono text-right">${fmt1(p.pop)}%</td>
                </tr>`).join('')}</tbody>
            </table>
          </div>
          <p class="px-3 py-2 text-xs text-(--muted)">Highlighted rows are in your squad.</p>
        </section>

        <section class="box min-w-0" aria-labelledby="led">
          <div class="flex items-center justify-between px-3 py-2 border-b border-(--line)"><h2 id="led" class="font-semibold">Squad ledger, round ${F.lastRound}</h2><a href="team.html" class="text-xs text-(--orange) hover:underline">Edit squad</a></div>
          <table class="text-sm">
            <thead><tr><th>Role</th><th>Player</th><th class="text-right">PIR</th><th class="text-right">x</th><th class="text-right">Pts</th></tr></thead>
            <tbody>${score.lines.map((l) => `<tr><td class="text-(--muted)">${l.role}</td><td>${playerBtn(l.p)}</td><td class="mono text-right">${l.pir ?? 'DNP'}</td><td class="mono text-right text-(--muted)">${l.role === 'Captain' ? '2' : l.role === 'Bench' ? '0.5' : '1'}</td><td class="mono text-right">${fmt1(l.pts)}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td colspan="4" class="font-semibold">Total</td><td class="mono text-right text-(--orange) font-semibold">${fmt1(score.total)}</td></tr></tfoot>
          </table>
        </section>

        <section class="box xl:col-span-2 min-w-0" aria-labelledby="mu">
          <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-(--line)"><h2 id="mu" class="font-semibold">Round ${F.nextRound} matchups</h2><span class="text-xs text-(--muted)">bar = team strength, average PIR of its best 8 players</span></div>
          <ul class="grid md:grid-cols-2 xl:grid-cols-3">${F.rounds.get(F.nextRound).map((g) => {
            const hs = strength.get(g.home), as = strength.get(g.away), tot = hs + as;
            return `<li class="px-3 py-2 border-b border-(--line) md:odd:border-r xl:border-r">
              <div class="flex items-center justify-between text-sm">
                <span class="flex items-center gap-2 min-w-0">${F.crest(g.home, 'w-5 h-5 object-contain')}<span class="truncate">${esc(team(g.home)?.name)}</span></span>
                <span class="mono text-xs text-(--muted) px-2">${F.fmtDate(g.date, { weekday: 'short' })} ${esc(g.time)}</span>
                <span class="flex items-center gap-2 min-w-0 flex-row-reverse"><span>${F.crest(g.away, 'w-5 h-5 object-contain')}</span><span class="truncate">${esc(team(g.away)?.name)}</span></span>
              </div>
              <div class="flex h-1.5 mt-1.5 gap-0.5" role="img" aria-label="Strength ${fmt1(hs)} against ${fmt1(as)}"><span class="bg-(--orange) rounded-l-sm" style="width:${(hs / tot) * 100}%"></span><span class="bg-(--muted) rounded-r-sm" style="width:${(as / tot) * 100}%"></span></div>
              <div class="flex justify-between mono text-[11px] text-(--muted) mt-0.5"><span>${fmt1(hs)}</span><span>${fmt1(as)}</span></div>
            </li>`; }).join('')}</ul>
        </section>
      </div>`;
  }

  /* ---------- squad (team builder) ---------- */
  const st = { q: '', pos: 'ALL', team: '', key: 'pir', dir: -1, max: 25 };
  const cols = [
    ['pos', 'Pos', (p) => p.pos], ['name', 'Player', (p) => p.last], ['team', 'Team', (p) => p.team], ['opp', 'Next', () => 0],
    ['price', 'Price', (p) => p.price], ['pir', 'PIR', (p) => p.pir], ['last5', 'Last 5', (p) => p.log.at(-1)?.pir ?? 0],
    ['ppc', 'PIR/cr', (p) => p.pir / p.price], ['pop', 'Picked', (p) => p.pop || 0],
  ];
  function teamPage() {
    $('#main').innerHTML = `
      <div class="p-3 md:p-5 grid gap-3 xl:grid-cols-[minmax(0,1fr)_400px] items-start">
        <h1 class="sr-only">Squad</h1>
        <section class="box min-w-0" aria-labelledby="mk">
          <div class="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-(--line)">
            <h2 id="mk" class="font-semibold mr-2">Market</h2>
            <label class="relative flex-1 min-w-48"><span class="sr-only">Search players</span>
              <input id="q" class="field w-full pr-8" type="search" placeholder="Search players" autocomplete="off">
              <span class="kbd absolute right-2 top-1/2 -translate-y-1/2" aria-hidden="true">/</span></label>
            <div class="seg" role="group" aria-label="Position">${['ALL', 'G', 'F', 'C', 'HC'].map((x) => `<button data-pos="${x}" aria-pressed="${x === st.pos}">${x === 'ALL' ? 'All' : x}</button>`).join('')}</div>
            <label class="sr-only" for="tf">Team</label>
            <select id="tf" class="field"><option value="">All teams</option>${[...F.teams.values()].map((t) => `<option value="${esc(t.code)}">${esc(t.code)}, ${esc(t.name)}</option>`).join('')}</select>
            <label class="flex items-center gap-2 text-xs text-(--muted)">max <input id="mx" type="range" min="4" max="25" step="0.5" value="25" class="w-24 accent-(--orange)"><output id="mxo" class="mono text-(--text) w-8">25.0</output></label>
          </div>
          <div class="overflow-auto scroll-x max-h-[calc(100dvh-170px)]">
            <table>
              <thead><tr>${cols.map(([k, label]) => `<th class="${['price', 'pir', 'ppc', 'pop'].includes(k) ? 'text-right' : ''}" aria-sort="${st.key === k ? (st.dir < 0 ? 'descending' : 'ascending') : 'none'}">${k === 'opp' || k === 'last5' ? label : `<button data-sort="${k}">${label}<span class="text-(--orange)" aria-hidden="true">${st.key === k ? (st.dir < 0 ? '▼' : '▲') : ''}</span></button>`}</th>`).join('')}<th><span class="sr-only">Action</span></th></tr></thead>
              <tbody id="market"></tbody>
            </table>
          </div>
        </section>
        <aside class="grid gap-3 xl:sticky xl:top-16" aria-label="Your squad">
          <section class="box" aria-labelledby="sq">
            <div class="flex items-center justify-between px-3 py-2 border-b border-(--line)"><h2 id="sq" class="font-semibold">Squad</h2><button id="reset" class="btn !min-h-8 text-xs">Suggested squad</button></div>
            <div id="meters" class="grid grid-cols-3 border-b border-(--line)"></div>
            <div id="diagram" class="p-3 border-b border-(--line)"></div>
            <table class="text-sm"><thead><tr><th>Slot</th><th>Player</th><th class="text-right">Price</th><th class="text-right">PIR</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody id="slots"></tbody></table>
          </section>
          <p class="text-xs text-(--muted) px-1">Mock rules: captain x2, 6th man x1, bench and coach x0.5. Fantasy points use PIR.</p>
        </aside>
      </div>`;
    $('#q').addEventListener('input', (e) => { st.q = e.target.value.toLowerCase(); market(); });
    $('#tf').addEventListener('change', (e) => { st.team = e.target.value; market(); });
    $('#mx').addEventListener('input', (e) => { st.max = +e.target.value; $('#mxo').textContent = fmt1(st.max); market(); });
    document.querySelectorAll('[data-pos]').forEach((b) => b.addEventListener('click', () => {
      st.pos = b.dataset.pos; document.querySelectorAll('[data-pos]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); market();
    }));
    document.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.sort; st.dir = st.key === k ? -st.dir : -1; st.key = k;
      document.querySelectorAll('th[aria-sort]').forEach((th) => {
        const bk = th.querySelector('[data-sort]')?.dataset.sort;
        th.setAttribute('aria-sort', bk === st.key ? (st.dir < 0 ? 'descending' : 'ascending') : 'none');
        const ind = th.querySelector('[data-sort] span'); if (ind) ind.textContent = bk === st.key ? (st.dir < 0 ? '▼' : '▲') : '';
      });
      market();
    }));
    document.addEventListener('keydown', (e) => { if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); $('#q').focus(); } });
    $('#reset').addEventListener('click', () => { F.reset(); note('Suggested squad restored.'); });
    $('#main').addEventListener('click', (e) => {
      const r = e.target.closest('[data-remove]'); const c = e.target.closest('[data-captain]'); const a = e.target.closest('[data-add]');
      if (r) { const p = F.byCode.get(r.dataset.remove); F.removePlayer(p.code); note(`${p.short} removed. ${fmt1(F.left())} cr left.`); }
      if (c) { F.setCaptain(c.dataset.captain); note(`${F.byCode.get(c.dataset.captain).short} is captain.`); }
      if (a) { const err = F.addPlayer(a.dataset.add); note(err || `${F.byCode.get(a.dataset.add).short} added. ${fmt1(F.left())} cr left.`, !!err); }
    });
    F.onChange(draw);
    draw();
  }

  function draw() {
    const s = F.squad();
    const left = F.left();
    const proj = s.starters.reduce((t, c) => t + (F.byCode.get(c)?.pir || 0) * (c === s.captain ? 2 : 1), 0)
      + (F.byCode.get(s.sixth)?.pir || 0) + s.bench.reduce((t, c) => t + (F.byCode.get(c)?.pir || 0) * 0.5, 0);
    $('#meters').innerHTML = [
      ['credits left', fmt1(left), left < 0 ? 'text-(--down)' : ''],
      ['trades left', `${Math.floor(F.RULES.trades - s.tradesUsed)}/${F.RULES.trades}`, ''],
      ['projected', fmt1(proj), 'text-(--orange)'],
    ].map(([k, v, c], i) => `<div class="px-3 py-2 ${i ? 'border-l border-(--line)' : ''}"><p class="text-[11px] text-(--muted)">${k}</p><p class="mono text-xl ${c}">${v}</p></div>`).join('');
    // Schematic: positions as nodes on a half-court outline.
    const node = (code, x, y) => {
      const p = F.byCode.get(code);
      const cap = code && s.captain === code;
      return `<g transform="translate(${x},${y})">
        <circle r="17" fill="${p ? '#1b242d' : 'none'}" stroke="${cap ? '#ff8f3a' : '#3a4855'}" stroke-width="${cap ? 2.5 : 1.5}" ${p ? '' : 'stroke-dasharray="3 3"'}/>
        <text text-anchor="middle" dy="4" font-family="IBM Plex Mono" font-size="11" fill="${cap ? '#ff8f3a' : '#e6edf3'}">${p ? esc(p.posLetter) : '+'}</text>
        <text text-anchor="middle" y="31" font-family="IBM Plex Sans Condensed" font-size="11" fill="#93a1ae">${p ? esc(p.last.slice(0, 12)) : 'empty'}</text></g>`;
    };
    $('#diagram').innerHTML = `<svg viewBox="0 0 360 190" class="w-full h-auto" role="img" aria-label="Starting five on court: ${s.starters.map((c) => esc(F.byCode.get(c)?.short || 'empty')).join(', ')}">
      <g fill="none" stroke="#24303b" stroke-width="1.5"><rect x="1" y="1" width="358" height="188" rx="4"/><rect x="130" y="1" width="100" height="70"/><path d="M40 1v40a140 140 0 0 0 280 0V1"/></g>
      ${node(s.starters[4], 180, 40)}${node(s.starters[2], 70, 85)}${node(s.starters[3], 290, 85)}${node(s.starters[0], 120, 145)}${node(s.starters[1], 240, 145)}</svg>`;
    const rows = [...[0, 1, 2, 3, 4].map((i) => ['S' + (i + 1), s.starters[i]]), ['6th', s.sixth], ...[0, 1, 2].map((i) => ['B' + (i + 1), s.bench[i]]), ['HC', s.hc]];
    $('#slots').innerHTML = rows.map(([slot, code]) => {
      const p = code && F.byCode.get(code);
      if (!p) return `<tr><td class="mono text-(--muted)">${slot}</td><td colspan="4" class="text-(--muted)">empty, add from the market</td></tr>`;
      const cap = s.captain === code;
      return `<tr><td class="mono ${cap ? 'text-(--orange)' : 'text-(--muted)'}">${cap ? 'CAP' : slot}</td><td>${playerBtn(p, 'max-w-36')}</td><td class="mono text-right">${fmt1(p.price)}</td><td class="mono text-right">${p.isCoach ? '-' : fmt1(p.pir)}</td>
        <td class="text-right whitespace-nowrap">${slot.startsWith('S') && !cap ? `<button data-captain="${esc(code)}" class="btn !min-h-7 !px-1.5 text-xs" aria-label="Make ${esc(p.short)} captain">C</button>` : ''}
        <button data-remove="${esc(code)}" class="btn !min-h-7 !px-1.5 text-xs" aria-label="Remove ${esc(p.short)}">✕</button></td></tr>`;
    }).join('');
    market();
  }

  function market() {
    const el = $('#market');
    if (!el) return;
    const pool = st.pos === 'HC' ? F.coaches : F.players;
    const get = cols.find(([k]) => k === st.key)[2];
    const list = pool.filter((p) => (st.pos === 'ALL' || st.pos === 'HC' || p.posLetter === st.pos) && (!st.team || p.team === st.team) && p.price <= st.max && (!st.q || `${p.first} ${p.last}`.toLowerCase().includes(st.q)))
      .sort((a, b) => { const x = get(a), y = get(b); return (x > y ? 1 : x < y ? -1 : 0) * st.dir; }).slice(0, 120);
    if (!list.length) { el.innerHTML = `<tr><td colspan="${cols.length + 1}" class="py-6 text-center text-(--muted)">No players match. Clear the search or raise the max price.</td></tr>`; return; }
    el.innerHTML = list.map((p) => {
      const o = opp(p); const d = o && diff(o.code); const mine = F.inSquad(p.code);
      return `<tr${mine ? ' aria-selected="true"' : ''}>
        <td class="mono">${p.posLetter}</td><td>${playerBtn(p, 'max-w-44')}</td><td class="mono">${esc(p.team)}</td>
        <td>${o ? `<span class="mono text-[11px] rounded-[3px] px-1.5 py-0.5 ${d.cls}" title="Opponent strength rank ${rank.get(o.code)}">${o.home ? 'v' : '@'}${esc(o.code)}</span>` : '<span class="text-(--muted)">-</span>'}</td>
        <td class="mono text-right">${fmt1(p.price)}</td><td class="mono text-right ${p.pir >= 15 ? 'text-(--orange)' : ''}">${p.isCoach ? '-' : fmt1(p.pir)}</td>
        <td>${p.isCoach ? '' : spark(p.log)}</td><td class="mono text-right">${p.isCoach ? '-' : (p.pir / p.price).toFixed(2)}</td><td class="mono text-right">${p.isCoach ? '-' : fmt1(p.pop) + '%'}</td>
        <td class="text-right">${mine ? `<button data-remove="${esc(p.code)}" class="btn !min-h-8 text-xs w-16" aria-label="Remove ${esc(p.short)}">Drop</button>` : `<button data-add="${esc(p.code)}" class="btn btn-primary !min-h-8 text-xs w-16" aria-label="Add ${esc(p.short)} for ${fmt1(p.price)} credits">Add</button>`}</td>
      </tr>`;
    }).join('');
  }

  /* ---------- fixtures (schedule) ---------- */
  let round = F.nextRound;
  function schedulePage() {
    const ahead = F.roundNumbers.filter((r) => r >= F.nextRound).slice(0, 6);
    const teamsByStrength = [...F.teams.keys()].sort((a, b) => rank.get(a) - rank.get(b));
    $('#main').innerHTML = `
      <div class="p-3 md:p-5 grid gap-3">
        <h1 class="sr-only">Fixtures</h1>
        <section class="box min-w-0" aria-labelledby="rl">
          <div class="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-(--line)">
            <h2 id="rl" class="font-semibold mr-auto">Round <span id="rn" class="mono">${round}</span></h2>
            <button class="btn !px-2" data-step="-1" aria-label="Previous round">‹</button>
            <label class="sr-only" for="rs">Round</label>
            <select id="rs" class="field mono">${F.roundNumbers.map((r) => `<option value="${r}" ${r === round ? 'selected' : ''}>R${r}${r === F.nextRound ? ' (next)' : ''}</option>`).join('')}</select>
            <button class="btn !px-2" data-step="1" aria-label="Next round">›</button>
          </div>
          <div class="overflow-x-auto scroll-x"><table>
            <thead><tr><th>Turn</th><th>Date</th><th>Time</th><th class="text-right">Home</th><th class="text-center">Score</th><th>Away</th><th>Top home player</th><th>Top away player</th><th>Arena</th></tr></thead>
            <tbody id="fx"></tbody></table></div>
        </section>
        <section class="box min-w-0" aria-labelledby="fd">
          <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-(--line)">
            <h2 id="fd" class="font-semibold">Fixture difficulty, next 6 rounds</h2>
            <p class="text-xs text-(--muted) flex gap-3"><span><span class="inline-block w-2.5 h-2.5 bg-[#16301f] ring-1 ring-[#8ef0b8] mr-1"></span>easy</span><span><span class="inline-block w-2.5 h-2.5 bg-(--panel-2) ring-1 ring-(--muted) mr-1"></span>medium</span><span><span class="inline-block w-2.5 h-2.5 bg-[#3a1f22] ring-1 ring-[#ffb4ae] mr-1"></span>hard (top 5)</span></p>
          </div>
          <div class="overflow-x-auto scroll-x"><table class="text-sm">
            <thead><tr><th>Team</th><th class="text-right">Str</th>${ahead.map((r) => `<th class="text-center">R${r}</th>`).join('')}<th class="text-right">Avg opp rank</th></tr></thead>
            <tbody>${teamsByStrength.map((t) => {
              const cells = ahead.map((r) => { const g = F.gameOf(t, r); if (!g) return null; const o = g.home === t ? g.away : g.home; return { o, home: g.home === t }; });
              const avg = cells.filter(Boolean).reduce((s, c) => s + rank.get(c.o), 0) / Math.max(1, cells.filter(Boolean).length);
              return `<tr><td><span class="flex items-center gap-2">${F.crest(t, 'w-5 h-5 object-contain')}<span class="mono">${esc(t)}</span><span class="text-(--muted) hidden md:inline">${esc(team(t)?.name)}</span></span></td>
                <td class="mono text-right text-(--muted)">${fmt1(strength.get(t))}</td>
                ${cells.map((c) => { if (!c) return '<td class="text-center text-(--muted)">-</td>'; const d = diff(c.o); return `<td class="text-center p-1"><span class="mono text-xs block rounded-[3px] px-1 py-1 ${d.cls}" aria-label="${c.home ? 'home against' : 'away at'} ${esc(team(c.o)?.name)}, ${d.label}">${c.home ? '' : '@'}${esc(c.o)}</span></td>`; }).join('')}
                <td class="mono text-right ${avg > 12 ? 'text-(--up)' : avg < 8 ? 'text-(--down)' : ''}">${fmt1(avg)}</td></tr>`;
            }).join('')}</tbody></table></div>
          <p class="px-3 py-2 text-xs text-(--muted)">Higher average opponent rank means an easier run. @ marks away games.</p>
        </section>
      </div>`;
    $('#rs').addEventListener('change', (e) => { round = +e.target.value; drawRound(); });
    document.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
      const i = F.roundNumbers.indexOf(round) + +b.dataset.step;
      if (i >= 0 && i < F.roundNumbers.length) { round = F.roundNumbers[i]; $('#rs').value = String(round); drawRound(); }
    }));
    drawRound();
  }
  function drawRound() {
    $('#rn').textContent = round;
    const top = (t, g) => {
      const list = F.players.filter((p) => p.team === t);
      const best = g.played ? list.map((p) => ({ p, v: F.pirIn(p, g.gd) })).filter((x) => x.v != null).sort((a, b) => b.v - a.v)[0]
        : list.sort((a, b) => b.pir - a.pir).map((p) => ({ p, v: p.pir }))[0];
      return best ? `<span class="flex items-center gap-2">${playerBtn(best.p, 'max-w-36')}<span class="mono text-(--orange)">${g.played ? best.v : fmt1(best.v)}</span></span>` : '-';
    };
    $('#fx').innerHTML = [...F.rounds.get(round)].sort((a, b) => F.kickoff(a) - F.kickoff(b)).map((g) => `
      <tr>
        <td class="mono text-(--muted)">T${g.turn}</td><td class="mono">${F.fmtDate(g.date, { weekday: 'short', day: '2-digit', month: '2-digit' })}</td><td class="mono">${esc(g.time || '-')}</td>
        <td class="text-right"><span class="inline-flex items-center gap-2 flex-row-reverse">${F.crest(g.home, 'w-5 h-5 object-contain')}<span class="${g.played && g.hs > g.as ? 'font-semibold' : ''}">${esc(team(g.home)?.name)}</span></span></td>
        <td class="mono text-center">${g.played ? `${g.hs}<span class="text-(--muted)">:</span>${g.as}` : '<span class="text-(--muted)">vs</span>'}</td>
        <td><span class="inline-flex items-center gap-2">${F.crest(g.away, 'w-5 h-5 object-contain')}<span class="${g.played && g.as > g.hs ? 'font-semibold' : ''}">${esc(team(g.away)?.name)}</span></span></td>
        <td>${top(g.home, g)}</td><td>${top(g.away, g)}</td><td class="text-(--muted) text-xs">${esc(g.arena || '')}</td>
      </tr>`).join('');
  }

  shell();
  ({ home, team: teamPage, schedule: schedulePage })[page]();
})();
