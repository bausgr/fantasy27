// Direction B: Night Session. Renders the page named in <body data-page>.
(function () {
  const F = window.Fx;
  const { esc } = F;
  const page = document.body.dataset.page;
  const $ = (s, r = document) => r.querySelector(s);
  const fmt1 = (n) => Number(n).toFixed(1);
  const team = (c) => F.teams.get(c);
  const icon = (d, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const I = {
    home: 'M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
    team: 'M7 3l-4 4 3 2v12h12V9l3-2-4-4h-3a2 2 0 0 1-4 0z',
    schedule: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4',
    close: 'M6 6l12 12M18 6L6 18',
    plus: 'M12 5v14M5 12h14',
    star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  };

  /* ---------- shell: sidebar on desktop, bottom bar on phones ---------- */
  function shell() {
    const nav = [['index.html', 'home', 'Home'], ['team.html', 'team', 'My team'], ['schedule.html', 'schedule', 'Schedule']];
    $('#shell').innerHTML = `
      <aside class="hidden lg:flex fixed inset-y-0 left-0 w-64 flex-col bg-(--deep) border-r border-(--line) p-5 z-30">
        <a href="../index.html" class="flex items-center gap-3 mb-8" aria-label="Fantasy27 mockups overview">
          <span class="band w-11 h-11 rounded-2xl grid place-items-center display font-extrabold text-lg">27</span>
          <span class="leading-tight"><span class="block display font-bold text-lg">Fantasy27</span><span class="block text-xs text-(--muted)">EuroLeague fantasy</span></span>
        </a>
        <div class="tile flex items-center gap-3 p-3 mb-6">
          <span class="w-10 h-10 rounded-full bg-(--card-2) grid place-items-center font-bold">CV</span>
          <span class="text-sm leading-tight"><span class="block font-bold">Chris V</span><span class="text-(--muted)">2 teams</span></span>
        </div>
        <nav aria-label="Main" class="grid gap-1">
          ${nav.map(([href, key, label]) => `
            <a href="${href}" ${key === page ? 'aria-current="page"' : ''} class="flex items-center gap-3 px-4 h-12 rounded-xl font-semibold ${key === page ? 'bg-(--card-2) text-(--text)' : 'text-(--muted) hover:text-(--text) hover:bg-(--card)'}">
              <span class="${key === page ? 'text-(--amber)' : ''}">${icon(I[key])}</span>${label}</a>`).join('')}
          <span class="flex items-center gap-3 px-4 h-12 rounded-xl text-(--muted)/60 font-semibold" aria-disabled="true">${icon('M8 21h8M12 17v4M6 3h12v5a6 6 0 0 1-12 0z')}Leagues <span class="ml-auto text-[11px] font-bold rounded-full px-2 py-0.5 bg-(--card)">Later</span></span>
        </nav>
        <p class="mt-auto text-xs text-(--muted)">Data: EuroLeague ${esc(F.D.season)}, synced ${F.fmtDate(F.D.generatedAt.slice(0, 10), { day: 'numeric', month: 'short' })}. Prices are mock values.</p>
      </aside>
      <header class="lg:hidden sticky top-0 z-30 bg-(--night)/90 backdrop-blur border-b border-(--line) h-14 px-4 flex items-center gap-3">
        <a href="../index.html" class="band w-9 h-9 rounded-xl grid place-items-center display font-extrabold" aria-label="Fantasy27 mockups overview">27</a>
        <span class="display font-bold">Fantasy27</span>
      </header>
      <nav aria-label="Main" class="lg:hidden fixed bottom-3 inset-x-3 z-30 bg-(--deep)/95 backdrop-blur border border-(--line) rounded-2xl grid grid-cols-3 h-16">
        ${nav.map(([href, key, label]) => `
          <a href="${href}" ${key === page ? 'aria-current="page"' : ''} class="flex flex-col items-center justify-center gap-0.5 text-xs font-bold ${key === page ? 'text-(--amber)' : 'text-(--muted)'}">${icon(I[key], 22)}${label}</a>`).join('')}
      </nav>`;
  }

  function statusPill() {
    const cd = F.countdown();
    return `<span class="inline-flex items-center gap-2 rounded-full bg-(--night)/85 text-(--text) text-sm font-bold pl-1.5 pr-4 h-9">
      <span class="rounded-full bg-(--good) text-(--night) px-2.5 h-6 inline-flex items-center text-xs">Trades open</span>
      Round ${F.nextRound}, turn 1 of 2, ${cd.d}d ${cd.h}h left</span>`;
  }

  /* ---------- player card ---------- */
  function playerCard(code) {
    const p = F.byCode.get(code);
    if (!p) return;
    const t = team(p.team);
    const next = F.nextGames(p.team, 5);
    const max = Math.max(10, ...p.log.map((l) => l.pir));
    const last5 = p.log.length ? p.log.reduce((s, l) => s + l.pir, 0) / p.log.length : 0;
    const mine = F.inSquad(code);
    let dlg = $('#card');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'card';
      dlg.setAttribute('aria-labelledby', 'card-name');
      document.body.append(dlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    }
    dlg.innerHTML = `
      <div class="bg-(--deep) border border-(--line) rounded-3xl overflow-hidden">
        <div class="band relative px-5 pt-5 pb-16">
          <button data-close class="absolute top-3 right-3 w-11 h-11 rounded-full bg-(--night)/80 text-(--text) grid place-items-center cursor-pointer" aria-label="Close player card">${icon(I.close)}</button>
          <div class="flex items-center gap-4">
            <span class="rounded-2xl bg-(--night)/15 overflow-hidden shrink-0">${F.headshot(p, 'w-24 h-24 object-cover object-top')}</span>
            <div class="min-w-0">
              <p class="text-sm font-semibold opacity-80">${esc(F.POS_NAME[p.posLetter])}, ${esc(t?.name || p.team)}</p>
              <h2 id="card-name" class="display font-extrabold text-3xl leading-[1.05]">${esc(p.first)} ${esc(p.last)}</h2>
            </div>
          </div>
        </div>
        <dl class="relative -mt-11 mx-5 grid grid-cols-4 bg-(--night) rounded-2xl border border-(--line) text-center">
          ${[['Price', fmt1(p.price)], ['Avg PIR', fmt1(p.pir)], ['Gain', `${p.gain > 0 ? '+' : ''}${fmt1(p.gain || 0)}`], ['Picked', `${fmt1(p.pop || 0)}%`]]
            .map(([k, v]) => `<div class="py-3"><dt class="text-[11px] text-(--muted) font-semibold">${k}</dt><dd class="num text-xl">${v}</dd></div>`).join('')}
        </dl>
        <section class="px-5 pt-6" aria-labelledby="b-next">
          <h3 id="b-next" class="display font-bold text-lg mb-3">Next 5 games</h3>
          <ol class="grid grid-cols-5 gap-2">
            ${next.map((g) => `
              <li class="tile text-center py-3 px-1">
                <p class="text-xs font-bold">${F.fmtDate(g.date, { day: 'numeric', month: 'short' })}</p>
                <p class="text-[11px] text-(--muted)">${esc(g.time || '')}</p>
                <div class="my-1.5 flex justify-center">${F.crest(g.opp, 'w-8 h-8 object-contain')}</div>
                <p class="text-[11px] font-semibold text-(--muted)">${g.isHome ? 'Home' : 'Away'}</p>
              </li>`).join('')}
          </ol>
        </section>
        <section class="px-5 pt-6" aria-labelledby="b-trend">
          <div class="flex items-center justify-between mb-3">
            <h3 id="b-trend" class="display font-bold text-lg">Trend</h3>
            <span class="text-sm text-(--muted)">Last 5 average <strong class="text-(--text) num text-base ml-1">${fmt1(last5)}</strong></span>
          </div>
          ${p.log.length ? `
          <div class="tile p-4 flex items-end gap-3 h-40" role="img" aria-label="PIR in the last games: ${p.log.map((l) => `round ${l.gd} ${l.pir}`).join(', ')}">
            ${p.log.map((l) => `
              <div class="flex-1 h-full flex flex-col justify-end items-center gap-1">
                <span class="num text-sm">${l.pir}</span>
                <span class="w-full max-w-10 rounded-t-lg ${l.pir >= p.pir ? 'band' : 'bg-(--line)'}" style="height:${Math.max(6, (Math.max(0, l.pir) / max) * 90)}px"></span>
                <span class="text-[11px] text-(--muted) font-semibold">R${l.gd}</span>
              </div>`).join('')}
          </div>` : '<p class="tile p-4 text-(--muted)">No games played yet this season.</p>'}
        </section>
        <div class="p-5 flex flex-wrap items-center gap-3">
          ${p.isCoach ? '' : `<p class="text-sm text-(--muted) mr-auto">${fmt1(p.pts)} pts, ${fmt1(p.reb)} reb, ${fmt1(p.ast)} ast per game</p>`}
          <button data-toggle class="btn ${mine ? 'btn-line' : 'btn-band'}">${mine ? 'Remove from my team' : `Add for ${fmt1(p.price)} credits`}</button>
        </div>
      </div>`;
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-toggle]').addEventListener('click', () => {
      const err = F.inSquad(code) ? (F.removePlayer(code), null) : F.addPlayer(code);
      toast(err || (F.inSquad(code) ? `${p.short} added to your team.` : `${p.short} removed from your team.`));
      dlg.close();
    });
    if (!dlg.open) dlg.showModal();
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-player]'); if (b) playerCard(b.dataset.player); });
  function toast(msg) {
    const el = $('#live');
    el.textContent = msg;
    el.classList.remove('opacity-0');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.add('opacity-0'), 3500);
  }

  /* ---------- home ---------- */
  function home() {
    const score = F.roundScore(F.lastRound);
    const first = [...F.rounds.get(F.nextRound)].sort((a, b) => F.kickoff(a) - F.kickoff(b))[0];
    const byPos = ['G', 'F', 'C'].map((pos) => ({
      pos, list: F.leaders(F.lastRound, 60).filter((x) => x.p.posLetter === pos).slice(0, 3),
    }));
    $('#main').innerHTML = `
      <section class="band rounded-b-[32px] lg:rounded-bl-[40px] px-4 md:px-8 pt-6 pb-28">
        <div class="max-w-[1100px] mx-auto flex flex-wrap items-center gap-3 justify-between">
          ${statusPill()}
          <span class="text-sm font-semibold">Next game ${F.fmtDate(first.date)} at ${esc(first.time)}</span>
        </div>
        <h1 class="max-w-[1100px] mx-auto display font-extrabold text-4xl md:text-6xl mt-8 leading-[1]">Good evening, Chris.</h1>
        <p class="max-w-[1100px] mx-auto mt-3 text-lg font-semibold opacity-85">Round ${F.nextRound} starts ${F.fmtDate(first.date, { weekday: 'long' })}. You have ${F.RULES.trades} trades and ${fmt1(F.left())} credits to use.</p>
      </section>

      <div class="max-w-[1164px] mx-auto px-4 md:px-8 -mt-20 grid gap-6 lg:grid-cols-[1.25fr_1fr] items-start">
        <article class="panel p-4 md:p-6 rise" aria-labelledby="t1">
          <div class="flex items-start justify-between gap-4">
            <div>
              <p class="text-sm text-(--muted) font-semibold">Classic team</p>
              <h2 id="t1" class="display font-extrabold text-3xl">Night Shift</h2>
            </div>
            <a href="team.html" class="btn btn-band whitespace-nowrap shrink-0">Manage team</a>
          </div>
          <dl class="grid grid-cols-3 gap-3 mt-6">
            ${[[`Round ${F.lastRound}`, fmt1(score.total), true], ['Season', '1,284.5'], ['Rank', '61,594']].map(([k, v, hi]) => `
              <div class="tile p-3 md:p-4 min-w-0"><dt class="text-xs text-(--muted) font-semibold">${k}</dt><dd class="num text-xl sm:text-3xl md:text-4xl ${hi ? 'band-text' : ''}">${v}</dd></div>`).join('')}
          </dl>
          <h3 class="display font-bold text-lg mt-6 mb-2">Round ${F.lastRound} breakdown</h3>
          <ul class="grid sm:grid-cols-2 gap-2">
            ${score.lines.map((l) => `
              <li><button data-player="${esc(l.p.code)}" class="w-full tile flex items-center gap-3 px-3 py-2 text-left hover:bg-(--card-2) cursor-pointer">
                ${F.headshot(l.p, 'w-9 h-9 rounded-full object-cover object-top bg-(--card-2) shrink-0')}
                <span class="flex-1 min-w-0"><span class="block font-bold text-sm truncate">${esc(l.p.short)}</span><span class="block text-xs text-(--muted)">${l.role}</span></span>
                <span class="num text-lg">${l.pir == null ? '<span class="text-sm text-(--muted)">DNP</span>' : fmt1(l.pts)}</span>
              </button></li>`).join('')}
          </ul>
        </article>

        <div class="grid gap-6">
          <section class="panel p-6" aria-labelledby="up">
            <div class="flex items-center justify-between mb-4"><h2 id="up" class="display font-bold text-xl">Round ${F.nextRound}</h2><a href="schedule.html" class="text-sm font-bold text-(--amber) hover:underline">Full schedule</a></div>
            <ul class="grid gap-2">${F.rounds.get(F.nextRound).slice(0, 6).map(fixtureRow).join('')}</ul>
          </section>
          <a href="#" class="panel p-5 flex items-center gap-4 opacity-70 pointer-events-none" aria-disabled="true">
            <span class="w-12 h-12 rounded-2xl bg-(--card-2) grid place-items-center text-(--amber)">${icon(I.star, 24)}</span>
            <span><span class="block font-bold">Leagues</span><span class="text-sm text-(--muted)">Private leagues come in a later mockup.</span></span>
          </a>
        </div>
      </div>

      <section class="max-w-[1164px] mx-auto px-4 md:px-8 py-10" aria-labelledby="ld">
        <h2 id="ld" class="display font-extrabold text-3xl mb-1">Round ${F.lastRound} leaders</h2>
        <p class="text-(--muted) mb-5">Highest PIR by position.</p>
        <div class="grid gap-4 md:grid-cols-3">
          ${byPos.map(({ pos, list }) => `
            <div class="panel p-4">
              <h3 class="font-bold mb-3">${F.POS_NAME[pos]}s</h3>
              <ol class="grid gap-2">${list.map(({ p, line }, i) => `
                <li><button data-player="${esc(p.code)}" class="w-full flex items-center gap-3 tile px-3 py-2 text-left hover:bg-(--card-2) cursor-pointer">
                  <span class="num w-5 text-(--muted)">${i + 1}</span>
                  ${F.headshot(p, 'w-11 h-11 rounded-full object-cover object-top bg-(--card-2) shrink-0')}
                  <span class="flex-1 min-w-0"><span class="block font-bold truncate">${esc(p.short)}</span><span class="block text-xs text-(--muted)">${esc(team(p.team)?.name)}</span></span>
                  <span class="num text-2xl ${i === 0 ? 'band-text' : ''}">${line.pir}</span>
                </button></li>`).join('')}</ol>
            </div>`).join('')}
        </div>
      </section>`;
  }

  function fixtureRow(g) {
    const h = team(g.home), a = team(g.away);
    const mid = g.played
      ? `<span class="num text-lg">${g.hs} : ${g.as}</span>`
      : `<span class="block text-sm font-bold">${F.fmtDate(g.date, { day: 'numeric', month: 'short' })}</span><span class="block text-xs text-(--muted)">${esc(g.time || 'TBC')}</span>`;
    return `
      <li class="tile grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-2.5">
        <span class="flex items-center gap-2 min-w-0">${F.crest(g.home, 'w-8 h-8 object-contain shrink-0')}<span class="truncate text-sm font-semibold">${esc(h?.name)}</span></span>
        <span class="text-center px-2">${mid}</span>
        <span class="flex items-center gap-2 min-w-0 flex-row-reverse text-right">${F.crest(g.away, 'w-8 h-8 object-contain shrink-0')}<span class="truncate text-sm font-semibold">${esc(a?.name)}</span></span>
      </li>`;
  }

  /* ---------- team builder ---------- */
  const filt = { q: '', pos: 'ALL', team: '', sort: 'pir' };
  function teamPage() {
    $('#main').innerHTML = `
      <section class="band rounded-b-[32px] px-4 md:px-8 pt-6 pb-24">
        <div class="max-w-[1240px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div><p class="text-sm font-bold opacity-80">Classic team</p><h1 class="display font-extrabold text-4xl">Night Shift</h1></div>
          ${statusPill()}
        </div>
      </section>
      <div class="max-w-[1304px] mx-auto px-4 md:px-8 -mt-16 grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px] items-start">
        <section class="panel p-4 md:p-6 min-w-0" aria-labelledby="sq">
          <div class="flex flex-wrap items-center gap-3 mb-4">
            <h2 id="sq" class="display font-bold text-2xl mr-auto">Your lineup</h2>
            <div id="meters" class="flex gap-2"></div>
          </div>
          <div id="court" class="court-b aspect-[4/5] md:aspect-[16/11.5]"></div>
          <div id="reserves" class="grid gap-3 mt-4 sm:grid-cols-5"></div>
          <div class="flex flex-wrap gap-3 mt-4 justify-between items-center">
            <p class="text-sm text-(--muted)">Captain scores double. 6th man full points, bench and coach half points.</p>
            <button id="reset" class="btn btn-line">Use suggested team</button>
          </div>
        </section>
        <section class="panel min-w-0 xl:sticky xl:top-4" aria-labelledby="mk">
          <div class="p-4 grid gap-3 border-b border-(--line)">
            <h2 id="mk" class="display font-bold text-2xl">Add players</h2>
            <label class="sr-only" for="q">Search players</label>
            <input id="q" class="field" type="search" placeholder="Search players" autocomplete="off">
            <div class="flex flex-wrap gap-2" role="group" aria-label="Position">
              ${['ALL', 'G', 'F', 'C', 'HC'].map((x) => `<button class="pill" data-pos="${x}" aria-pressed="${x === filt.pos}">${x === 'ALL' ? 'All' : x}</button>`).join('')}
            </div>
            <div class="grid grid-cols-2 gap-2">
              <label class="sr-only" for="tf">Team</label>
              <select id="tf" class="field"><option value="">All teams</option>${[...F.teams.values()].map((t) => `<option value="${esc(t.code)}">${esc(t.name)}</option>`).join('')}</select>
              <label class="sr-only" for="so">Sort by</label>
              <select id="so" class="field"><option value="pir">Best PIR</option><option value="value">Best value</option><option value="cheap">Cheapest</option><option value="pop">Most picked</option></select>
            </div>
          </div>
          <ul id="market" class="p-3 grid grid-cols-2 gap-2 max-h-[720px] overflow-y-auto" aria-label="Players"></ul>
        </section>
      </div>`;
    $('#q').addEventListener('input', (e) => { filt.q = e.target.value.toLowerCase(); market(); });
    $('#tf').addEventListener('change', (e) => { filt.team = e.target.value; market(); });
    $('#so').addEventListener('change', (e) => { filt.sort = e.target.value; market(); });
    document.querySelectorAll('[data-pos]').forEach((b) => b.addEventListener('click', () => {
      filt.pos = b.dataset.pos;
      document.querySelectorAll('[data-pos]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      market();
    }));
    $('#reset').addEventListener('click', () => { F.reset(); toast('Suggested team restored.'); });
    $('#main').addEventListener('click', (e) => {
      const r = e.target.closest('[data-remove]'); const c = e.target.closest('[data-captain]'); const a = e.target.closest('[data-add]');
      if (r) { const p = F.byCode.get(r.dataset.remove); F.removePlayer(p.code); toast(`${p.short} removed. ${fmt1(F.left())} credits left.`); }
      if (c) { F.setCaptain(c.dataset.captain); toast(`${F.byCode.get(c.dataset.captain).short} is now captain.`); }
      if (a) { const err = F.addPlayer(a.dataset.add); toast(err || `${F.byCode.get(a.dataset.add).short} added. ${fmt1(F.left())} credits left.`); }
    });
    F.onChange(draw);
    draw();
  }
  const opp = (p) => { const g = F.gameOf(p.team, F.nextRound); return g ? (g.home === p.team ? `vs ${g.away}` : `at ${g.home}`) : 'No game'; };

  function slot(code, label, cls = '') {
    const p = code && F.byCode.get(code);
    const cap = p && F.squad().captain === code;
    if (!p) return `<div class="${cls} flex flex-col items-center justify-center gap-2 text-(--muted)"><span class="w-16 h-16 rounded-full border-2 border-dashed border-(--line) grid place-items-center">${icon(I.plus)}</span><span class="text-xs font-bold">${label}</span></div>`;
    return `
      <div class="${cls} flex flex-col items-center text-center">
        <div class="relative">
          <button data-player="${esc(code)}" class="block rounded-full p-[3px] ${cap ? 'band' : 'bg-(--line)'} cursor-pointer" aria-label="Open ${esc(p.first)} ${esc(p.last)} player card">
            <span class="block rounded-full overflow-hidden bg-(--night)">${F.headshot(p, 'w-16 h-16 md:w-[76px] md:h-[76px] object-cover object-top')}</span>
          </button>
          <button data-remove="${esc(code)}" class="absolute -top-1 -right-1 w-7 h-7 rounded-full bg-(--night) border border-(--line) grid place-items-center cursor-pointer hover:border-(--amber)" aria-label="Remove ${esc(p.short)}">${icon(I.close, 14)}</button>
          ${cap ? '<span class="absolute -bottom-1 left-1/2 -translate-x-1/2 band rounded-full text-[11px] font-extrabold px-2" aria-label="Captain">CAP</span>' : ''}
        </div>
        <p class="mt-2 font-bold text-sm leading-tight max-w-32 truncate">${esc(p.short)}</p>
        <p class="text-[11px] sm:text-xs text-(--muted) whitespace-nowrap">${fmt1(p.price)} cr${p.isCoach ? '' : `, ${esc(opp(p))}`}</p>
        ${!cap && F.squad().starters.includes(code) ? `<button data-captain="${esc(code)}" class="text-xs font-bold text-(--amber) hover:underline mt-0.5 min-h-6 cursor-pointer">Make captain</button>` : ''}
      </div>`;
  }

  function draw() {
    const s = F.squad();
    const left = F.left();
    $('#meters').innerHTML = `
      <span class="tile px-4 py-1.5 text-sm"><span class="text-(--muted)">Credits</span> <strong class="num text-base ${left < 0 ? 'text-(--bad)' : ''}">${fmt1(left)}</strong><span class="text-(--muted)"> / ${fmt1(F.RULES.budget)}</span></span>
      <span class="tile px-4 py-1.5 text-sm"><span class="text-(--muted)">Trades</span> <strong class="num text-base">${Math.floor(F.RULES.trades - s.tradesUsed)}</strong><span class="text-(--muted)"> / ${F.RULES.trades}</span></span>`;
    const spots = ['left-[30%] top-[81%]', 'left-[70%] top-[81%]', 'left-[18%] top-[49%]', 'left-[82%] top-[49%]', 'left-1/2 top-[18%]'];
    $('#court').innerHTML = `
      <svg viewBox="0 0 800 500" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="rgba(244,241,255,.16)" stroke-width="2.5">
        <rect x="290" y="0" width="220" height="190" rx="2"/><circle cx="400" cy="190" r="70"/><path d="M90 0v90a310 310 0 0 0 620 0V0"/><circle cx="400" cy="500" r="80"/></g></svg>
      ${spots.map((spot, i) => `<div class="absolute ${spot} -translate-x-1/2 -translate-y-1/2">${slot(s.starters[i], 'Add starter')}</div>`).join('')}`;
    $('#reserves').innerHTML = [[s.sixth, '6th man'], [s.bench[0], 'Bench'], [s.bench[1], 'Bench'], [s.bench[2], 'Bench'], [s.hc, 'Coach']]
      .map(([c, l]) => `<div class="tile p-3"><p class="text-[11px] font-bold text-(--muted) mb-2">${l}</p>${slot(c, `Add ${l.toLowerCase()}`)}</div>`).join('');
    market();
  }

  function market() {
    const el = $('#market');
    if (!el) return;
    const pool = filt.pos === 'HC' ? F.coaches : F.players;
    const sorters = { pir: (a, b) => b.pir - a.pir, value: (a, b) => b.pir / b.price - a.pir / a.price, cheap: (a, b) => a.price - b.price, pop: (a, b) => (b.pop || 0) - (a.pop || 0) };
    const list = pool
      .filter((p) => (filt.pos === 'ALL' || filt.pos === 'HC' || p.posLetter === filt.pos) && (!filt.team || p.team === filt.team) && (!filt.q || `${p.first} ${p.last}`.toLowerCase().includes(filt.q)))
      .sort(sorters[filt.sort]).slice(0, 40);
    if (!list.length) { el.innerHTML = '<li class="col-span-2 p-6 text-center text-(--muted)">No players match. Try another name or clear the filters.</li>'; return; }
    el.innerHTML = list.map((p) => {
      const mine = F.inSquad(p.code);
      return `
      <li class="tile overflow-hidden flex flex-col ${mine ? 'ring-2 ring-(--amber)' : ''}">
        <button data-player="${esc(p.code)}" class="relative text-left cursor-pointer bg-gradient-to-b from-(--card-2) to-(--card) pt-2">
          <span class="absolute top-2 left-2 text-[11px] font-extrabold rounded-full bg-(--night)/80 px-2 py-0.5">${p.posLetter}</span>
          <span class="absolute top-2 right-2">${F.crest(p.team, 'w-6 h-6 object-contain')}</span>
          <span class="flex justify-center">${F.headshot(p, 'w-20 h-20 object-cover object-top')}</span>
        </button>
        <div class="p-2.5 flex-1 flex flex-col">
          <p class="font-bold text-sm leading-tight truncate">${esc(p.short)}</p>
          <p class="text-xs text-(--muted) truncate">${p.isCoach ? 'Head coach' : `${fmt1(p.pir)} PIR, ${esc(opp(p))}`}</p>
          ${mine
            ? `<button data-remove="${esc(p.code)}" class="btn btn-line !min-h-10 mt-2 text-sm" aria-label="Remove ${esc(p.short)}">In your team</button>`
            : `<button data-add="${esc(p.code)}" class="btn btn-band !min-h-10 mt-2 text-sm" aria-label="Add ${esc(p.short)} for ${fmt1(p.price)} credits">${icon(I.plus, 16)} ${fmt1(p.price)}</button>`}
        </div>
      </li>`;
    }).join('');
  }

  /* ---------- schedule ---------- */
  let round = F.nextRound;
  function schedulePage() {
    $('#main').innerHTML = `
      <section class="band rounded-b-[32px] px-4 md:px-8 pt-6 pb-20">
        <div class="max-w-[900px] mx-auto"><h1 class="display font-extrabold text-4xl md:text-5xl">Schedule</h1><p class="font-semibold opacity-85 mt-1">Pick a round. Open a game to see its key players.</p></div>
      </section>
      <div class="max-w-[964px] mx-auto px-4 md:px-8 -mt-12">
        <nav aria-label="Rounds" class="panel p-2 flex gap-1 overflow-x-auto scroll-x" id="rounds">
          ${F.roundNumbers.map((r) => `<button class="pill shrink-0 !border-transparent ${r < F.nextRound ? 'text-(--muted)' : ''}" data-round="${r}" aria-pressed="${r === round}" aria-label="Round ${r}">${r}</button>`).join('')}
        </nav>
        <div id="fx" class="py-6 grid gap-6"></div>
      </div>`;
    document.querySelectorAll('[data-round]').forEach((b) => b.addEventListener('click', () => { round = +b.dataset.round; drawRound(); }));
    const cur = $('[data-round][aria-pressed="true"]');
    cur.parentElement.scrollLeft = cur.offsetLeft - cur.parentElement.clientWidth / 2;
    drawRound();
  }
  function drawRound() {
    document.querySelectorAll('[data-round]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.round === round)));
    const games = F.rounds.get(round);
    $('#fx').innerHTML = [1, 2].map((t) => games.filter((g) => g.turn === t)).filter((l) => l.length).map((list, i) => `
      <section class="panel overflow-hidden" aria-labelledby="tn${i}">
        <h2 id="tn${i}" class="px-5 py-4 border-b border-(--line) flex flex-wrap items-baseline gap-x-3"><span class="display font-bold text-xl">Turn ${i + 1}</span><span class="text-sm text-(--muted)">${F.fmtDate(list[0].date, { weekday: 'long', day: 'numeric', month: 'long' })}</span></h2>
        <ul class="divide-y divide-(--line)">${list.map((g) => `
          <li>
            <details class="group">
              <summary class="list-none cursor-pointer px-3 md:px-5 py-3 hover:bg-(--card) grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                <span class="flex items-center gap-3 min-w-0">${F.crest(g.home, 'w-9 h-9 object-contain shrink-0')}<span class="truncate font-semibold">${esc(team(g.home)?.name)}</span></span>
                <span class="text-center min-w-20">${g.played ? `<span class="num text-xl">${g.hs} : ${g.as}</span><span class="block text-[11px] text-(--muted)">Final</span>` : `<span class="block font-bold">${esc(g.time || 'TBC')}</span><span class="block text-[11px] text-(--muted)">${esc(g.arena || '')}</span>`}</span>
                <span class="flex items-center gap-3 min-w-0 flex-row-reverse text-right">${F.crest(g.away, 'w-9 h-9 object-contain shrink-0')}<span class="truncate font-semibold">${esc(team(g.away)?.name)}</span></span>
              </summary>
              <div class="grid sm:grid-cols-2 gap-3 px-3 md:px-5 pb-4">${[g.home, g.away].map((c) => keyPlayers(c, g)).join('')}</div>
            </details>
          </li>`).join('')}</ul>
      </section>`).join('');
  }
  function keyPlayers(code, g) {
    return `<div class="tile p-3"><p class="text-xs font-bold text-(--muted) mb-2">${esc(team(code)?.name)}: top players</p><ul class="grid gap-1">${F.players.filter((p) => p.team === code).sort((a, b) => b.pir - a.pir).slice(0, 4).map((p) => {
      const pir = g.played ? F.pirIn(p, g.gd) : null;
      return `<li><button data-player="${esc(p.code)}" class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-(--card-2) text-left cursor-pointer">
        ${F.headshot(p, 'w-8 h-8 rounded-full object-cover object-top bg-(--card-2) shrink-0')}<span class="flex-1 truncate text-sm font-semibold">${esc(p.short)}</span>
        <span class="num">${pir ?? fmt1(p.pir)}</span><span class="text-[11px] text-(--muted) w-10">${pir == null ? 'avg' : 'game'}</span></button></li>`;
    }).join('')}</ul></div>`;
  }

  shell();
  ({ home, team: teamPage, schedule: schedulePage })[page]();
})();
