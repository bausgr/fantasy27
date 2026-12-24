// Direction A: Courtside. Renders the page named in <body data-page>.
(function () {
  const F = window.Fx;
  const { esc } = F;
  const page = document.body.dataset.page;
  const $ = (s, r = document) => r.querySelector(s);
  const fmt1 = (n) => Number(n).toFixed(1);
  const team = (c) => F.teams.get(c);

  // Team strength = average PIR of its best 8 players; rank 1 = strongest, so the hardest opponent.
  const strength = new Map();
  for (const t of F.teams.keys()) {
    const top = F.players.filter((p) => p.team === t && p.gp > 0).sort((a, b) => b.pir - a.pir).slice(0, 8);
    strength.set(t, top.reduce((s, p) => s + p.pir, 0) / Math.max(1, top.length));
  }
  const rank = new Map([...strength.entries()].sort((a, b) => b[1] - a[1]).map(([t], i) => [t, i + 1]));
  const diff = (opp) => {
    const r = rank.get(opp) || 10;
    if (r <= 5) return { cls: 'bg-[#4a1d16] text-[#ffb8aa]', label: 'Hard' };
    if (r <= 12) return { cls: 'bg-(--panel-2) text-(--text)', label: 'Medium' };
    return { cls: 'bg-[#1c3a22] text-[#9fe8ad]', label: 'Easy' };
  };
  const nextOpp = (p) => { const g = F.gameOf(p.team, F.nextRound); return g ? { code: g.home === p.team ? g.away : g.home, home: g.home === p.team } : null; };
  function spark(log, w = 70, h = 22) {
    if (!log?.length) return '<span class="text-(--muted) text-xs">No games</span>';
    const vals = log.map((l) => l.pir);
    const max = Math.max(...vals, 1), min = Math.min(...vals, 0);
    const xy = vals.map((v, i) => [(i / Math.max(1, vals.length - 1)) * (w - 6) + 3, h - 3 - ((v - min) / (max - min || 1)) * (h - 6)]);
    const last = xy.at(-1);
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Last ${vals.length} PIR: ${vals.join(', ')}"><polyline points="${xy.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#b7a495" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${last[0]}" cy="${last[1]}" r="3" fill="#ff7a1a"/></svg>`;
  }

  /* ---------- shell ---------- */
  const ICON = {
    home: 'M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
    stats: 'M5 20V11M11 20V5M17 20v-6M3 20h18',
    lineups: 'M4 4h7v16H4zM13 4h7v16h-7M7 8h1M7 12h1M16 8h1M16 12h1',
    news: 'M4 5h13v14H5a1 1 0 0 1-1-1zM17 9h3v9a1 1 0 0 1-2 0M7 9h7M7 13h7M7 16h4',
    schedule: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4',
    standings: 'M4 20V10h4v10M10 20V4h4v16M16 20v-7h4v7',
    rules: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
    prizes: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8 21h8M9 17h6',
    contact: 'M4 6h16v12H4zM4 7l8 6 8-6',
    team: 'M7 3l-4 4 3 2v12h12V9l3-2-4-4h-3a2 2 0 0 1-4 0z',
    more: 'M4 7h16M4 12h16M4 17h16',
    rankings: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3',
  };
  const svg = (d, s = 22) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const NAV = [
    ['index.html', 'home', 'Home'], ['stats.html', 'stats', 'Stats'], ['lineups.html', 'lineups', 'Lineups'], ['news.html', 'news', 'News'],
    ['schedule.html', 'schedule', 'Schedule'], ['standings.html', 'standings', 'Standings'], ['rules.html', 'rules', 'Rules'],
    ['prizes.html', 'prizes', 'Prizes'], ['contact.html', 'contact', 'Contact us'],
  ];
  const href = (h) => F.keepParams(h);
  const S = F.status;

  /**
   * Status strip: R16 | T1/2 | status | countdown in the two open statuses. Phase 6: no countdown while locked;
   * a live banner (the only pulsing element) in Game locked, a steady amber banner in Check live scores.
   */
  const gamesOn = () => F.turnGames(S.round, S.turn).length;
  function statusStrip() {
    const cd = F.countdown();
    const tone = S.key === 'locked' ? 'bg-[#4a1d16] text-[#ffd2c9]' : S.key === 'check' ? 'bg-[#5a4011] text-[#ffe3a3]' : S.key === 'subs' ? 'bg-[#f2d16b] text-(--on-orange)' : 'bg-(--orange) text-(--on-orange)';
    return `
      <div class="flex items-stretch text-sm display font-bold uppercase tracking-wide min-w-0" aria-label="Game status">
        <span class="bg-(--panel-2) px-2.5 sm:px-3 py-1.5" title="Round ${S.round}">R${S.round}</span>
        <span class="bg-(--panel) px-2.5 sm:px-3 py-1.5" title="Turn ${S.turn} of ${S.turns}">T${S.turn}/${S.turns}</span>
        <span class="${tone} ${page === 'overview' ? '!hidden' : ''} px-2.5 sm:px-3 py-1.5 whitespace-nowrap ${S.readOnly ? 'hidden sm:inline' : ''}">${S.label}</span>
        ${S.live
          ? `<span class="banner-live px-3 py-1.5 tag whitespace-nowrap" role="status"><span class="live-dot lg pulse" aria-hidden="true"></span><span class="live !text-[#ffd2c9]">Live</span><span class="hidden md:inline font-semibold normal-case tracking-normal font-[Barlow] text-[#ffb8aa]">${gamesOn()} games on</span></span>`
          : S.check
          ? '<span class="banner-check px-3 py-1.5 tag whitespace-nowrap" role="status"><span class="dot-amber" aria-hidden="true"></span><span class="hidden md:inline">All games over</span><span class="md:hidden">Checking scores</span></span>'
          : `<span class="bg-(--panel-2) px-2.5 sm:px-3 py-1.5 tag num !font-extrabold not-italic tabular-nums" data-countdown aria-label="Locks in ${cd.words}"><span aria-hidden="true">${cd.text}</span></span>`}
      </div>`;
  }
  function tickCountdowns() {
    const cd = F.countdown();
    document.querySelectorAll('[data-countdown]').forEach((el) => {
      el.querySelector('[aria-hidden]').textContent = cd.text;
      el.setAttribute('aria-label', `Locks in ${cd.words}`);
    });
    document.querySelectorAll('[data-countdown-big]').forEach((el) => {
      const pad = (x) => String(x).padStart(2, '0');
      el.innerHTML = `${cd.d * 24 + cd.h}<span class="text-(--orange)">h</span> ${pad(cd.m)}<span class="text-(--orange)">m</span> ${pad(cd.s)}<span class="text-(--orange)">s</span>`;
    });
  }

  function shell() {
    document.body.classList.add('has-sidebar');
    const teamName = F.state().name;
    const navList = (mobile) => `
      <ul class="grid gap-0.5">
        ${NAV.map(([h, key, label]) => `
          <li><a href="${href(h)}" ${key === page ? 'aria-current="page"' : ''} class="nav-link flex items-center gap-3 px-4 min-h-11 font-semibold ${key === page ? '' : 'text-(--muted) hover:text-(--text) hover:bg-(--panel)'}">${svg(ICON[key], 20)}${label}</a></li>`).join('')}
      </ul>
      <p class="px-4 mt-6 mb-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Classic fantasy</p>
      <ul class="grid gap-0.5">
        <li><a href="${href('team-overview.html')}" ${['team', 'overview'].includes(page) ? 'aria-current="page"' : ''} class="nav-link flex items-center gap-3 px-4 min-h-11 font-semibold ${['team', 'overview'].includes(page) ? '' : 'text-(--muted) hover:text-(--text) hover:bg-(--panel)'}">${svg(ICON.team, 20)}<span class="truncate">${esc(teamName)}</span></a></li>
        <li><a href="${href('rankings.html')}" ${page === 'rankings' ? 'aria-current="page"' : ''} class="nav-link flex items-center gap-3 px-4 min-h-11 font-semibold ${page === 'rankings' ? '' : 'text-(--muted) hover:text-(--text) hover:bg-(--panel)'}">${svg(ICON.rankings, 20)}Rankings</a></li>
        <li><a href="${href('create-team.html')}" ${S.key === 'trades' ? '' : 'data-create-closed'} ${page === 'create' ? 'aria-current="page"' : ''} class="nav-link flex items-center gap-3 px-4 min-h-11 font-semibold ${page === 'create' ? '' : 'text-(--muted) hover:text-(--text) hover:bg-(--panel)'}">${svg('M12 5v14M5 12h14', 20)}Create team <span class="ml-auto text-xs font-normal">1 of 2</span></a></li>
      </ul>
      <p class="px-4 mt-6 mb-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Draft leagues</p>
      <p class="px-4 text-sm text-(--muted)">Coming later.</p>
      ${mobile ? '' : ''}`;
    const user = `
      <div class="flex items-center gap-3 px-4 py-3 border-t border-(--line)">
        <span class="w-10 h-10 rounded-full bg-(--orange) text-(--on-orange) grid place-items-center display font-extrabold" aria-hidden="true">CV</span>
        <a href="account.html" class="min-w-0 flex-1 hover:text-(--orange)" aria-label="Chris V., my account"><span class="block font-semibold truncate">Chris V.</span><span class="block text-xs text-(--muted)">Global rank 61,594</span></a>
        <a href="login.html" class="w-11 h-11 grid place-items-center text-(--muted) hover:text-(--text)" aria-label="Sign out">${svg('M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10')}</a>
      </div>`;
    const logo = `
      <a href="../index.html" class="flex items-center gap-2 shrink-0" aria-label="Fantasy27 mockups overview">
        <span class="tag bg-(--orange) text-(--on-orange) display font-extrabold text-xl leading-none px-3 py-1.5">F27</span>
        <span class="display font-bold text-xl tracking-wide">Fantasy27</span>
      </a>`;
    $('#shell').innerHTML = `
      <aside class="sidebar hidden lg:flex flex-col fixed inset-y-0 left-0 z-30 bg-(--ink) border-r border-(--line)" aria-label="Sidebar">
        <div class="h-16 flex items-center px-4 border-b border-(--line)">${logo}</div>
        <nav aria-label="Main" class="flex-1 overflow-y-auto py-3">${navList(false)}</nav>
        ${user}
      </aside>
      <header class="border-b border-(--line) bg-(--ink)/95 sticky top-0 z-20 backdrop-blur">
        <div class="mx-auto max-w-[1360px] px-4 md:px-6 h-16 flex items-center gap-4">
          <span class="lg:hidden">${logo.replace('tracking-wide', 'tracking-wide hidden sm:inline')}</span>
          <label class="sr-only" for="comp">Competition</label>
          <select id="comp" class="field !w-auto !min-h-10 hidden md:block display font-bold"><option>EuroLeague</option></select>
          ${statusStrip()}
          <p class="ml-auto hidden xl:flex items-center gap-2 text-xs text-(--muted)">Presented by <span class="border border-dashed border-(--line) px-3 py-1.5 text-(--text)">Your sponsor here</span></p>
        </div>
      </header>
      <nav aria-label="Main" class="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-(--panel) border-t border-(--line) grid grid-cols-5">
        ${[['index.html', 'home', 'Home'], ['team-overview.html', 'team', 'My team'], ['lineups.html', 'lineups', 'Lineups'], ['stats.html', 'stats', 'Stats']].map(([h, key, label]) => `
          <a href="${href(h)}" ${key === page || (key === 'team' && page === 'overview') ? 'aria-current="page"' : ''} class="flex flex-col items-center justify-center gap-0.5 h-16 text-xs font-semibold ${key === page || (key === 'team' && page === 'overview') ? 'text-(--orange)' : 'text-(--muted)'}">${svg(ICON[key])}${label}</a>`).join('')}
        <button id="more" class="flex flex-col items-center justify-center gap-0.5 h-16 text-xs font-semibold text-(--muted) cursor-pointer" aria-haspopup="dialog">${svg(ICON.more)}More</button>
      </nav>
      <dialog id="menu" aria-label="Menu" class="!m-0 !ml-auto !h-dvh !max-h-dvh !w-[min(20rem,100vw)] !max-w-none">
        <div class="h-full flex flex-col bg-(--ink) border-l border-(--line)">
          <div class="h-16 flex items-center justify-between px-4 border-b border-(--line)">${logo}
            <button class="w-11 h-11 grid place-items-center text-(--muted) hover:text-(--text) cursor-pointer" data-close-menu aria-label="Close menu">${svg('M6 6l12 12M18 6L6 18')}</button></div>
          <nav aria-label="Main" class="flex-1 overflow-y-auto py-3">${navList(true)}</nav>
          ${user}
        </div>
      </dialog>`;
    // Phase 6: teams can be created only while trades are open.
    const closed = document.createElement('dialog');
    closed.id = 'create-closed';
    closed.setAttribute('aria-labelledby', 'cc-h');
    closed.innerHTML = `
      <div class="slab p-6 grid gap-4 max-w-[460px] mx-auto">
        <div class="flex items-start gap-3">
          <span class="w-11 h-11 shrink-0 grid place-items-center bg-(--panel-2) text-(--orange)" aria-hidden="true">${svg('M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5zM12 15v2', 22)}</span>
          <div><h2 id="cc-h" class="display font-bold text-3xl leading-tight">Team creation is closed</h2>
          <p class="text-(--muted) mt-1">${S.label} now.</p></div>
        </div>
        <p>You can create a team when trades open, after Round ${S.round} is completed. Your team then plays from the next Round, starting from 0 points.</p>
        <div class="flex justify-end"><button class="btn btn-orange" data-close-closed autofocus>Got it</button></div>
      </div>`;
    document.body.append(closed);
    closed.addEventListener('click', (e) => { if (e.target === closed || e.target.closest('[data-close-closed]')) closed.close(); });
    document.addEventListener('click', (e) => {
      const a = e.target.closest('[data-create-closed]');
      if (!a) return;
      e.preventDefault();
      $('#menu').open && $('#menu').close();
      closed.showModal();
    });
    $('#more').addEventListener('click', () => $('#menu').showModal());
    $('[data-close-menu]').addEventListener('click', () => $('#menu').close());
    $('#menu').addEventListener('click', (e) => { if (e.target.id === 'menu') $('#menu').close(); });
    setInterval(tickCountdowns, 1000);
  }

  /* ---------- player card ---------- */
  function playerCard(code) {
    const p = F.byCode.get(code);
    if (!p) return;
    const t = team(p.team);
    const next = F.nextGames(p.team, 5);
    const max = Math.max(10, ...p.log.map((l) => l.pir));
    const inSquad = F.inSquad(code);
    let dlg = $('#card');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'card';
      dlg.setAttribute('aria-labelledby', 'card-name');
      document.body.append(dlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    }
    dlg.innerHTML = `
      <div class="slab">
        <div class="relative bg-(--panel-2) overflow-hidden">
          <div class="absolute inset-y-0 left-0 w-40 bg-(--orange) tag" aria-hidden="true"></div>
          <div class="relative flex items-end gap-4 px-5 pt-5">
            ${F.headshot(p, 'w-28 h-28 object-cover object-top shrink-0')}
            <div class="pb-4 pr-12 min-w-0">
              <p class="text-(--muted) text-sm">${esc(t?.name || p.team)}, ${esc(F.POS_NAME[p.posLetter])}${p.dorsal ? `, #${esc(p.dorsal)}` : ''}</p>
              <h2 id="card-name" class="display font-extrabold text-4xl leading-none">${esc(p.first)} <span class="block">${esc(p.last)}</span></h2>
              <p class="mt-2 flex flex-wrap items-center gap-3 text-sm">${F.availBar(p.avail)}${F.turnOf(p.team) ? `<span class="display font-bold bg-(--ink) px-2">T${F.turnOf(p.team)} · ${esc(oppLabel(p))}</span>` : ''}</p>
            </div>
            <button class="btn btn-ghost absolute top-3 right-3 !min-h-11 !px-3 bg-(--ink)/60" data-close aria-label="Close player card">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button>
          </div>
        </div>
        <dl class="grid grid-cols-4 border-y border-(--line) text-center">
          ${[['Price', fmt1(p.price)], ['Avg PIR', fmt1(p.pir)], ['Gain', (p.gain > 0 ? '+' : '') + fmt1(p.gain || 0)], ['Picked by', `${fmt1(p.pop || 0)}%`]]
            .map(([k, v]) => `<div class="py-3 border-r border-(--line) last:border-0"><dt class="text-xs text-(--muted)">${k}</dt><dd class="num text-2xl">${v}</dd></div>`).join('')}
        </dl>
        <div class="p-5 grid gap-6 sm:grid-cols-2">
          <section aria-labelledby="c-last">
            <h3 id="c-last" class="display font-bold text-xl mb-3">Last 5 games</h3>
            ${p.log.length ? `
            <div class="flex items-end gap-2 h-32" role="img" aria-label="PIR in the last ${p.log.length} games: ${p.log.map((l) => `round ${l.gd} ${l.pir}`).join(', ')}">
              ${p.log.map((l) => `
                <div class="flex-1 flex flex-col items-center justify-end h-full gap-1">
                  <span class="num text-sm">${l.pir}</span>
                  <span class="w-full ${l.pir >= p.pir ? 'bg-(--orange)' : 'bg-(--panel-2) border border-(--line)'}" style="height:${Math.max(4, (Math.max(0, l.pir) / max) * 88)}px"></span>
                  <span class="text-[11px] text-(--muted)">${l.home ? 'v' : '@'} ${esc(l.opp)}</span>
                </div>`).join('')}
            </div>
            <p class="text-xs text-(--muted) mt-2">Orange: above the season average of ${fmt1(p.pir)}.</p>` : '<p class="text-(--muted)">No games played yet this season.</p>'}
          </section>
          <section aria-labelledby="c-next">
            <h3 id="c-next" class="display font-bold text-xl mb-3">Next 5 games</h3>
            <ol class="grid gap-1.5">
              ${next.map((g) => `
                <li class="flex items-center gap-3 bg-(--panel-2) px-3 py-1.5">
                  <span class="display font-bold w-8 text-(--muted)">R${g.gd}</span>
                  ${F.crest(g.opp, 'w-7 h-7 object-contain')}
                  <span class="flex-1 truncate">${g.isHome ? 'vs' : 'at'} ${esc(team(g.opp)?.name || g.opp)}</span>
                  <span class="text-sm text-(--muted)">${F.fmtDate(g.date, { day: 'numeric', month: 'short' })}</span>
                </li>`).join('')}
            </ol>
          </section>
        </div>
        <div class="px-5 pb-5 flex flex-wrap gap-3 justify-end">
          ${p.isCoach ? '' : `<p class="mr-auto self-center text-sm text-(--muted)">${fmt1(p.pts)} pts, ${fmt1(p.reb)} reb, ${fmt1(p.ast)} ast in ${fmt1(p.min)} min</p>`}
          <button class="btn ${inSquad ? 'btn-ghost' : 'btn-orange'}" data-toggle="${esc(code)}">${inSquad ? `Sell for ${fmt1(p.price)}` : `Buy for ${fmt1(p.price)}`}</button>
        </div>
      </div>`;
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-toggle]').addEventListener('click', () => {
      const err = F.inSquad(code) ? F.removePlayer(code) : F.addPlayer(code);
      announce(err || (F.inSquad(code) ? `${p.short} bought. ${fmt1(F.left())} credits left.` : `${p.short} sold. ${fmt1(F.left())} credits left.`));
      dlg.close();
    });
    if (!dlg.open) dlg.showModal();
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-player]');
    if (b) playerCard(b.dataset.player);
  });
  function announce(msg) {
    const el = $('#live');
    el.textContent = msg;
    el.classList.remove('opacity-0');
    clearTimeout(announce.t);
    announce.t = setTimeout(() => el.classList.add('opacity-0'), 3500);
  }

  /* ---------- home ---------- */
  const NEWS = () => {
    const mvp = F.leaders(F.lastRound, 1)[0];
    return [
      { id: 'mvp', tag: 'Round recap', date: '2026-12-05', title: `Round ${F.lastRound} MVP: ${mvp ? `${mvp.p.first} ${mvp.p.last}` : 'to be announced'}`,
        body: mvp ? `${mvp.p.first} ${mvp.p.last} (${team(mvp.p.team)?.name}) scored ${fmt1(mvp.score)} fantasy points: ${mvp.line.pts} points, ${mvp.line.reb} rebounds and ${mvp.line.ast} assists.` : '' },
      { id: 'window', tag: 'Game news', date: '2026-12-08', title: 'Unlimited trades after Round 18',
        body: 'Between 19 and 22 December the trade market has no limit. Rebuild your team for the second half of the regular season.' },
      { id: 'injuries', tag: 'Injury report', date: '2026-12-09', title: 'Injury report before Round 16',
        body: 'Availability bars are updated from the latest injury report. Check your starters before Turn 1 locks.' },
      { id: 'prizes', tag: 'Prizes', date: '2026-12-01', title: 'Season prizes announced',
        body: 'The top three teams of the Global League win the season prizes. Round winners get a monthly prize.' },
    ];
  };
  const myTeamCard = () => {
    const live = S.live;
    const sc = F.teamScore(F.lastRound);
    return `
      <article class="slab bg-(--ink)/85" aria-labelledby="ut-1">
        <div class="flex items-center justify-between gap-3 px-5 pt-4">
          <h3 id="ut-1" class="display font-bold text-2xl truncate">${esc(F.state().name)}</h3>
          ${live ? '<span class="live text-sm"><span class="live-dot" aria-hidden="true"></span>Live</span>' : S.check ? '<span class="text-sm text-[#ffe3a3] inline-flex items-center gap-1.5"><span class="dot-amber !w-2 !h-2" aria-hidden="true"></span>Checking</span>' : `<span class="text-sm text-(--muted)">Round ${F.lastRound}</span>`}
        </div>
        <dl class="grid grid-cols-3 px-5 py-4 gap-4">
          <div><dt class="text-xs text-(--muted)">${live ? `Round ${S.round} now` : S.check ? `Round ${S.round} so far` : `Round ${F.lastRound}`}</dt><dd class="num text-5xl text-(--orange)">${fmt1(sc.total)}</dd></div>
          <div><dt class="text-xs text-(--muted)">Season total</dt><dd class="num text-3xl mt-2">1,284.5</dd></div>
          <div><dt class="text-xs text-(--muted)">Global rank</dt><dd class="num text-3xl mt-2"><a href="${href('rankings.html')}" class="hover:text-(--orange) underline-offset-4 hover:underline">61,594</a></dd></div>
        </dl>
        ${live ? `<p class="px-5 pb-3 text-xs text-(--muted)">Captain doubled. The +10% win bonus goes to the team leading now and can still change. Ranks move only when the Turn is completed.</p>` : S.check ? '<p class="px-5 pb-3 text-xs text-(--muted)">All games are over. Points and ranks are confirmed when the Turn is completed.</p>' : ''}
        <div class="flex gap-3 px-5 pb-5">
          <a href="${href('team-overview.html')}" class="btn btn-orange tag flex-1">Open team</a>
        </div>
      </article>`;
  };
  function leaderTable(id, titleText, rows) {
    return `
      <section aria-labelledby="${id}" class="slab min-w-0">
        <h3 id="${id}" class="display font-bold text-xl px-4 pt-3 pb-2">${titleText}</h3>
        <table class="w-full text-sm table-fixed">
          <colgroup><col><col class="w-20"></colgroup>
          <thead class="sr-only"><tr><th scope="col">Player</th><th scope="col">Score</th></tr></thead>
          <tbody>${rows.map(({ p, score }, i) => `
            <tr class="border-t border-(--line)">
              <td class="px-4 py-2 min-w-0"><button data-player="${esc(p.code)}" class="flex items-center gap-2 text-left cursor-pointer hover:text-(--orange) min-h-9 min-w-0 max-w-full">
                <span class="num w-5 ${i === 0 ? 'text-(--orange)' : 'text-(--muted)'}">${i + 1}</span>
                <span class="font-semibold uppercase tracking-wide truncate">${esc(p.last)} ${esc(p.first)}</span><span class="text-(--muted)">(${esc(p.team)})</span></button></td>
              <td class="px-4 py-2 text-right num text-xl">${fmt1(score)}</td>
            </tr>`).join('')}</tbody>
        </table>
      </section>`;
  }
  function home() {
    const turnList = F.turnGames(S.round, S.turn);
    const first = [...turnList].sort((a, b) => F.kickoff(a) - F.kickoff(b))[0];
    const lastDate = [...F.rounds.get(F.lastRound)].map((g) => g.date).sort().at(-1);
    const news = NEWS();
    $('#main').innerHTML = `
      <section class="court border-b border-(--line)" aria-labelledby="hero-title">
        ${courtLines()}
        <div class="relative mx-auto max-w-[1360px] px-4 md:px-6 py-10 md:py-14 grid gap-10 xl:grid-cols-[1.25fr_1fr] items-end">
          <div class="min-w-0">
            ${S.check ? `
              <h1 id="hero-title" class="display font-bold text-2xl md:text-3xl text-(--muted)">Round ${S.round}, Turn ${S.turn} of ${S.turns}</h1>
              <p class="display font-extrabold text-6xl md:text-8xl leading-[0.9] mt-2">Final scores<br><span class="text-[#f2b53c]">being checked</span></p>
              <p class="mt-4 text-lg max-w-[60ch]">All of this Turn's games are over. Teams stay read-only while the final stats are checked; then points and rankings are updated and ${S.turn < S.turns ? 'substitutions open' : 'the next Round opens for trades'}.</p>`
            : S.live ? `
              <h1 id="hero-title" class="display font-bold text-2xl md:text-3xl text-(--muted)">Round ${S.round}, Turn ${S.turn} of ${S.turns}</h1>
              <p class="display font-extrabold text-6xl md:text-8xl leading-[0.9] mt-2"><span class="live text-[0.5em] align-middle mr-3"><span class="live-dot !w-4 !h-4" aria-hidden="true"></span>Live</span>Games on</p>
              <p class="mt-4 text-lg max-w-[60ch]">The game is locked: no trades, substitutions or captain changes until this Turn's scores are checked. Live scores update by themselves.</p>`
            : `
              <h1 id="hero-title" class="display font-bold text-2xl md:text-3xl text-(--muted)">Round ${S.round}, Turn ${S.turn} of ${S.turns} locks in</h1>
              <p class="num text-[3.4rem] sm:text-[5.5rem] 2xl:text-[7rem] leading-[0.9] whitespace-nowrap tick" data-countdown-big aria-hidden="true"></p>
              <p class="sr-only">Turn ${S.turn} locks at the first tip-off.</p>
              <p class="mt-4 text-lg">First tip-off: <strong>${esc(team(first.home)?.name)}</strong> against <strong>${esc(team(first.away)?.name)}</strong>, ${F.fmtDate(first.date)} at ${esc(first.time)}. ${S.key === 'subs' ? 'Make your substitutions before then.' : 'Make your trades before then.'}</p>`}
            <div class="mt-6 flex flex-wrap gap-3">
              <a href="${href('team-overview.html')}" class="btn btn-orange tag">My team</a>
              <a href="${href('lineups.html')}" class="btn btn-ghost">Round ${S.round} lineups</a>
            </div>
          </div>
          <section aria-labelledby="classic-h" class="grid gap-3 min-w-0">
            <h2 id="classic-h" class="display font-bold text-xl uppercase tracking-wide">Classic fantasy</h2>
            ${myTeamCard()}
            <div class="grid grid-cols-2 gap-3">
              <a href="${href('create-team.html')}" ${S.key === 'trades' ? '' : 'data-create-closed'} class="slab bg-(--ink)/85 border-dashed hover:border-(--orange) px-4 py-4 flex flex-col gap-1">
                <span class="display font-bold text-xl">+ Create team</span><span class="text-sm text-(--muted)">1 of 2 teams used</span></a>
              <div class="slab bg-(--ink)/85 px-4 py-4 flex flex-col gap-1">
                <span class="display font-bold text-xl text-(--muted)">Draft leagues</span>
                <span class="text-sm text-(--muted)">Create or join: coming later</span></div>
            </div>
          </section>
        </div>
      </section>

      <div class="mx-auto max-w-[1360px] px-4 md:px-6 py-10 grid gap-10 xl:grid-cols-[1.25fr_1fr]">
        <div class="grid gap-10 min-w-0">
          <section aria-labelledby="leaders">
            <h2 id="leaders" class="display font-bold text-3xl mb-4">Leaders</h2>
            <div class="grid gap-4 md:grid-cols-2">
              ${leaderTable('l-night', `Of the night <span class="text-sm font-normal text-(--muted) font-[Barlow]">${F.fmtDate(lastDate)}</span>`, F.leaders(F.lastRound, 5, lastDate))}
              ${leaderTable('l-round', `Round ${F.lastRound}`, F.leaders(F.lastRound, 5))}
            </div>
            <p class="text-sm text-(--muted) mt-3">Fantasy score: PIR plus 10% when the player's team wins.</p>
          </section>
          <section aria-labelledby="up-next">
            <h2 id="up-next" class="display font-bold text-3xl mb-4">Round ${S.round} games</h2>
            ${Array.from({ length: S.turns }, (_, i) => i + 1).map((t) => `
              <h3 class="flex items-baseline gap-3 mb-2 mt-4"><span class="display font-bold text-xl">Turn ${t}</span><span class="text-sm text-(--muted)">${F.fmtDate(F.turnGames(S.round, t)[0].date, { weekday: 'long', day: 'numeric', month: 'long' })}</span></h3>
              <ul class="grid gap-2">${F.turnGames(S.round, t).map(scorebug).join('')}</ul>`).join('')}
          </section>
        </div>
        <section aria-labelledby="news-h" class="min-w-0">
          <div class="flex items-baseline justify-between mb-4"><h2 id="news-h" class="display font-bold text-3xl">Latest news</h2><a href="${href('news.html')}" class="text-sm font-semibold underline underline-offset-4 hover:text-(--orange)">All news</a></div>
          <ul class="grid gap-3">${news.slice(0, 3).map((n) => `
            <li><a href="${href('news.html')}#${n.id}" class="block slab hover:border-(--orange) px-4 py-3">
              <span class="text-xs font-bold uppercase tracking-wider text-(--orange)">${esc(n.tag)}</span>
              <span class="block display font-bold text-xl leading-tight mt-1">${esc(n.title)}</span>
              <span class="block text-sm text-(--muted) mt-1">${F.fmtDate(n.date, { day: 'numeric', month: 'long' })}</span></a></li>`).join('')}</ul>
          <aside class="mt-6 border border-dashed border-(--line) px-4 py-6 text-center text-sm text-(--muted)" aria-label="Sponsor">Sponsor space (edited in the admin panel)</aside>
        </section>
      </div>`;
    tickCountdowns();
  }

  function scorebug(g) {
    const h = team(g.home), a = team(g.away);
    const mid = g.played
      ? `<span class="num text-2xl">${g.hs}<span class="text-(--muted) mx-1">-</span>${g.as}</span><span class="block text-[11px] text-(--muted)">Final</span>`
      : `<span class="num text-2xl">${esc(g.time || 'TBC')}</span><span class="block text-[11px] text-(--muted)">${F.fmtDate(g.date, { weekday: 'short', day: 'numeric' })}</span>`;
    const side = (t, code, won, right) => `
      <span class="flex items-center gap-3 min-w-0 ${right ? 'flex-row-reverse text-right' : ''}">
        ${F.crest(code, 'w-9 h-9 object-contain shrink-0')}
        <span class="min-w-0"><span class="block display font-bold text-lg leading-tight truncate ${won === false ? 'text-(--muted)' : ''}">${esc(t?.name || code)}</span></span>
      </span>`;
    const hw = g.played ? g.hs > g.as : null;
    return `
      <li class="grid grid-cols-[1fr_auto_1fr] items-center gap-3 bg-(--panel) border-l-4 ${g.played ? 'border-(--line)' : 'border-(--orange)'} px-3 py-2">
        ${side(h, g.home, hw === null ? null : hw, false)}
        <span class="text-center min-w-20 bg-(--ink) px-2 py-1">${mid}</span>
        ${side(a, g.away, hw === null ? null : !hw, true)}
      </li>`;
  }

  function courtLines() {
    return `<svg class="lines" viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g fill="none" stroke="rgba(246,237,228,.22)" stroke-width="3">
        <rect x="380" y="0" width="240" height="250" fill="rgba(255,122,26,.16)"/>
        <circle cx="500" cy="250" r="80"/>
        <path d="M150 0v120a350 350 0 0 0 700 0V0"/>
        <circle cx="500" cy="600" r="90"/>
        <line x1="0" y1="600" x2="1000" y2="600"/>
      </g></svg>`;
  }

  /* ---------- team builder ---------- */
  const filt = { q: '', pos: 'ALL', team: '', avail: '', turn: 0, sort: 'pir', max: 22 };
  let capMode = false;
  let picked = null; // slot id picked for a swap
  const ROLE_NAME = { S: 'Starter', C: 'Captain', 6: '6th man', B: 'Bench', HC: 'Head coach' };
  const locked = () => S.readOnly; // Phase 6: Game locked and Check live scores are both read-only
  const tradesOpen = () => S.key === 'trades' || F.isNew();

  function teamPage() {
    const isNew = F.isNew();
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1360px] px-4 md:px-6 py-6">
        <a href="${href('team-overview.html')}" class="inline-flex items-center gap-1 text-sm text-(--muted) hover:text-(--text) min-h-11">${svg('M15 6l-6 6 6 6', 16)}Team overview</a>
        <div class="flex flex-wrap items-center gap-3 mb-4">
          <h1 class="display font-bold text-4xl leading-none mr-auto">${esc(F.state().name)}</h1>
          <span id="dirty" class="text-sm font-semibold text-[#f2d16b]" hidden>Unsaved changes</span>
          ${tradesOpen() ? '<button class="btn btn-ghost" id="random">Random team</button>' : ''}
          ${locked() ? '' : '<button class="btn btn-orange tag" id="save">Save team</button>'}
        </div>
        ${isNew ? '<p class="mb-4 bg-(--panel-2) border-l-4 border-(--orange) px-4 py-3">New team: pick 10 players (4 guards, 4 forwards, 2 centers) and a head coach for ${fmt1(F.RULES.budget)} credits (100 + 0.3 for each Round played). Your first picks do not use trades.</p>' : ''}
        ${S.live ? `<p class="mb-4 bg-[#3a1712] border-l-4 border-[#ff5c5c] px-4 py-3"><strong>Game locked.</strong> Your team is read-only while Turn ${S.turn} is played. Live scores update by themselves.</p>` : S.check ? `<p class="mb-4 bg-[#3a2a0e] border-l-4 border-[#f2b53c] px-4 py-3"><strong>Final scores being checked.</strong> Your team stays read-only until Turn ${S.turn} is completed; then points and rankings are updated.</p>` : ''}
        <div id="status" class="grid grid-cols-2 md:grid-cols-3 gap-px bg-(--line) border border-(--line) mb-6" aria-label="Team status"></div>
        <div class="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <section aria-labelledby="squad-h" class="min-w-0">
            <div class="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <h2 id="squad-h" class="display font-bold text-3xl">Starting five <span class="text-base font-normal text-(--muted) font-[Barlow]">full points</span></h2>
              <p id="swap-hint" class="text-sm text-(--muted)"></p>
            </div>
            <div class="flex flex-col sm:flex-row gap-2">
              <div class="flex sm:flex-col gap-1 shrink-0" role="toolbar" aria-label="Court tools">
                <button id="cap" class="chip w-14 !min-h-14 display text-lg" aria-pressed="false" ${locked() ? 'disabled' : ''} title="Captain mode: select a starter to make him captain">CAP</button>
                <label class="sr-only" for="formation">Formation</label>
                <select id="formation" class="chip w-14 !min-h-14 text-center display text-sm appearance-none" ${locked() ? 'disabled' : ''} title="Formation (guards-forwards-centers)">
                  ${F.RULES.formations.map((f) => `<option value="${f}">${f.replaceAll('-', '')}</option>`).join('')}
                </select>
                <button id="reset" class="chip w-14 !min-h-14 grid place-items-center disabled:opacity-50" ${!locked() && !isNew ? '' : 'disabled'} aria-label="${S.key === 'subs' ? 'Reset substitutions' : 'Reset: undo all trades this Round'}" title="${S.key === 'subs' ? 'Reset substitutions' : "Reset to last Round's team"}">
                  ${svg('M4 4v6h6M4.5 15a8 8 0 1 0 1.9-8.3L4 10', 24)}</button>
              </div>
              <div id="court" class="court border border-(--line) flex-1 min-w-0 aspect-[4/5] sm:aspect-square">${courtLines()}</div>
            </div>
            <div id="reserves" class="mt-4 grid gap-4"></div>
            <section id="live-panel" class="mt-6" aria-labelledby="score-h"></section>
          </section>
          <section aria-labelledby="market-h" class="min-w-0 slab">
            <div class="p-4 border-b border-(--line) grid gap-3">
              <div class="flex items-baseline justify-between gap-3">
                <h2 id="market-h" class="display font-bold text-3xl">Players</h2>
                ${tradesOpen() ? '' : '<p class="text-sm text-(--muted)">Market closed</p>'}
              </div>
              <label class="sr-only" for="q">Search players</label>
              <input id="q" class="field" type="search" placeholder="Search by name" autocomplete="off">
              <div class="flex flex-wrap gap-2 items-center">
                <div class="flex gap-1" role="group" aria-label="Position">
                  ${['ALL', 'G', 'F', 'C', 'HC'].map((p) => `<button class="chip tag px-3" data-pos="${p}" aria-pressed="${p === filt.pos}">${p === 'ALL' ? 'All' : p}</button>`).join('')}
                </div>
                <div class="flex gap-1" role="group" aria-label="Turn">
                  ${[0, ...Array.from({ length: S.turns }, (_, i) => i + 1)].map((t) => `<button class="chip px-3" data-turn="${t}" aria-pressed="${t === filt.turn}">${t ? `T${t}` : 'All turns'}</button>`).join('')}
                </div>
              </div>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div><label class="text-xs text-(--muted)" for="team-f">Team</label>
                  <select id="team-f" class="field"><option value="">All teams</option>${[...F.teams.values()].sort((a, b) => a.name.localeCompare(b.name)).map((t) => `<option value="${esc(t.code)}">${esc(t.name)}</option>`).join('')}</select></div>
                <div><label class="text-xs text-(--muted)" for="avail-f">Availability</label>
                  <select id="avail-f" class="field"><option value="">All statuses</option>${F.AVAIL_KEYS.map((k) => `<option value="${k}">${F.AVAIL[k].label}</option>`).join('')}</select></div>
                <div class="col-span-2 sm:col-span-1"><label class="text-xs text-(--muted)" for="sort">Sort by</label>
                  <select id="sort" class="field"><option value="pir">Best average PIR</option><option value="price">Highest price</option><option value="cheap">Lowest price</option><option value="avail">Availability</option><option value="team">Team</option><option value="pop">Most picked</option></select></div>
              </div>
              <label class="flex items-center gap-3 text-sm text-(--muted)">Max price <input id="max" type="range" min="3.5" max="22" step="0.5" value="22" class="flex-1 accent-(--orange)"> <output id="max-o" class="num text-lg text-(--text) w-10">22.0</output></label>
            </div>
            <p id="m-count" class="px-4 py-2 text-sm text-(--muted) border-b border-(--line)" aria-live="polite"></p>
            <ul id="market" class="max-h-[820px] overflow-y-auto divide-y divide-(--line)" aria-label="Player list"></ul>
          </section>
        </div>
      </div>
      <dialog id="reset-dlg" aria-labelledby="reset-h">
        <div class="slab p-6 grid gap-4 max-w-[460px] mx-auto">
          <h2 id="reset-h" class="display font-bold text-3xl">${S.key === 'subs' ? 'Reset substitutions?' : 'Reset your team?'}</h2>
          <p>${S.key === 'subs'
            ? 'Your lineup goes back to the one you last saved. Substitutions made since then are given back.'
            : `Your team goes back to the roster you saved at the end of Round ${F.lastRound}. Every buy and sale this Round is undone, and your ${F.RULES.sells} trades are given back.`}</p>
          <div class="flex justify-end gap-3"><button class="btn btn-ghost" data-reset="no">Keep my changes</button><button class="btn btn-orange" data-reset="yes">${S.key === 'subs' ? 'Reset substitutions' : 'Reset team'}</button></div>
        </div>
      </dialog>`;
    $('#formation').value = F.squad().formation;
    $('#q').addEventListener('input', (e) => { filt.q = e.target.value.toLowerCase(); market(); });
    $('#team-f').addEventListener('change', (e) => { filt.team = e.target.value; market(); });
    $('#avail-f').addEventListener('change', (e) => { filt.avail = e.target.value; market(); });
    $('#sort').addEventListener('change', (e) => { filt.sort = e.target.value; market(); });
    $('#max').addEventListener('input', (e) => { filt.max = +e.target.value; $('#max-o').textContent = fmt1(filt.max); market(); });
    const chips = (attr, key, cast) => document.querySelectorAll(`[${attr}]`).forEach((b) => b.addEventListener('click', () => {
      filt[key] = cast(b.getAttribute(attr));
      document.querySelectorAll(`[${attr}]`).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      market();
    }));
    chips('data-pos', 'pos', String);
    chips('data-turn', 'turn', Number);
    $('#cap').addEventListener('click', () => {
      capMode = !capMode;
      $('#cap').setAttribute('aria-pressed', String(capMode));
      announce(capMode ? 'Captain mode on: select a starter.' : 'Captain mode off.');
      drawSquad();
    });
    $('#formation').addEventListener('change', (e) => {
      const err = F.setFormation(e.target.value);
      announce(err || `Formation ${e.target.value}.`);
      if (err) e.target.value = F.squad().formation;
    });
    $('#reset').addEventListener('click', () => $('#reset-dlg').showModal());
    $('#reset-dlg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-reset]');
      if (e.target.id === 'reset-dlg' || b) $('#reset-dlg').close();
      if (b?.dataset.reset === 'yes') {
        if (S.key === 'subs') { F.resetSubs(); announce('Substitutions reset.'); }
        else { F.resetToBase(); announce(`Team reset to Round ${F.lastRound}. ${F.RULES.sells} trades left.`); }
        $('#formation').value = F.squad().formation;
      }
    });
    $('#random')?.addEventListener('click', () => { const err = F.randomize(); $('#formation').value = F.squad().formation; announce(err || 'Random team picked. Save it to keep it.'); });
    $('#save')?.addEventListener('click', () => { F.commit(); announce('Team saved.'); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && picked) { picked = null; drawSquad(); } });
    $('#main').addEventListener('click', (e) => {
      const r = e.target.closest('[data-remove]'); const c = e.target.closest('[data-captain]'); const a = e.target.closest('[data-add]');
      const sw = e.target.closest('[data-swap]'); const empty = e.target.closest('[data-empty]');
      if (r) { const p = F.byCode.get(r.dataset.remove); const err = F.removePlayer(p.code); announce(err || `${p.short} sold. ${fmt1(F.left())} credits left.`); }
      if (c) { const err = F.setCaptain(c.dataset.captain); announce(err || `${F.byCode.get(c.dataset.captain).short} is your captain.`); }
      if (a) { const err = F.addPlayer(a.dataset.add); announce(err || `${F.byCode.get(a.dataset.add).short} bought. ${fmt1(F.left())} credits left.`); }
      if (empty) {
        filt.pos = empty.dataset.empty;
        document.querySelectorAll('[data-pos]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.pos === filt.pos)));
        market();
        $('#q').focus();
      }
      if (sw) {
        const id = sw.dataset.swap;
        if (!picked) { picked = id; drawSquad(); announce('Now pick the player to swap with. Press Escape to cancel.'); }
        else if (picked === id) { picked = null; drawSquad(); }
        else { const err = F.swap(picked, id); picked = null; $('#formation').value = F.squad().formation; drawSquad(); announce(err || 'Players swapped.'); }
      }
      if (capMode && e.target.closest('[data-token]')) {
        const code = e.target.closest('[data-token]').dataset.token;
        const err = F.setCaptain(code);
        announce(err || `${F.byCode.get(code).short} is your captain.`);
        capMode = false; $('#cap').setAttribute('aria-pressed', 'false');
        e.stopPropagation();
      }
    }, true);
    F.onChange(drawSquad);
    drawSquad();
  }

  function oppLabel(p) {
    const g = F.gameOf(p.team, S.round);
    if (!g) return 'No game';
    return g.home === p.team ? `v ${g.away}` : `@ ${g.home}`;
  }
  const turnTag = (p) => (F.turnOf(p.team) ? `T${F.turnOf(p.team)}` : '-');
  const ICON_HOME = 'M3 11.5 12 4l9 7.5M5.5 9.8V20h13V9.8';
  const ICON_AWAY = 'M2.5 13.5 21 7.5l-1.5-2.4-6 2L7 3.5 5.2 4.6l4.4 4.4-4.4 1.5-2-1.6-1.4.6 1.8 3.2zM3 20h18';
  /** T1 + house/plane + opponent code; the words stay for screen readers. */
  function venue(p, size = 12) {
    const fx = F.fixture(p, S.round);
    if (!fx) return '<span>No game</span>';
    return `<span class="venue"><span>${turnTag(p)}</span>${svg(fx.home ? ICON_HOME : ICON_AWAY, size)}<span class="sr-only">${fx.home ? 'home against' : 'away at'}</span><span>${esc(fx.code)}</span></span>`;
  }
  const FIRE = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M12.6 2.5c.4 3-1.6 4.5-3 6.3C8.2 10.6 7 12.4 7 15a5 5 0 0 0 10 0c0-2.3-1-4-2.2-5.2.1 1.6-.5 2.8-1.6 3.4.5-3.6-.4-7.8-.6-10.7zM12 21a3 3 0 0 1-3-3c0-1.6 1.2-2.6 2-3.6.1 1.4 1.2 2.1 2.2 2.1.5.6.8 1.3.8 1.9a3 3 0 0 1-2 2.6z"/></svg>';
  const hotBadge = (p, sm = false) => (F.hot(p) ? `<span class="hot ${sm ? 'sm' : ''}" title="Hot: beat his price 3 Rounds in a row">${FIRE}<span class="sr-only">Hot: beat his price 3 Rounds in a row</span></span>` : '');
  /** Injury status only when he is not Ready; nothing otherwise. */
  const availLine = (p, cls = '') => {
    if (p.isCoach) return '';
    const a = F.AVAIL[p.avail] || F.AVAIL.READY;
    return `<span class="block h-0.5 rounded-full ${cls}" style="background:${a.color}" title="Availability: ${a.label}"><span class="sr-only">Availability: ${a.label}</span></span>`;
  };

  function token(slot, spot) {
    const p = F.byCode.get(slot.code);
    const cap = F.squad().captain === slot.code;
    const posName = F.POS_NAME[slot.pos].toLowerCase();
    if (!p) {
      return `<div class="absolute ${spot} -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1">
        <button data-empty="${slot.pos}" ${tradesOpen() ? '' : 'disabled'} class="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-2 border-dashed border-(--muted)/60 grid place-items-center display font-bold text-2xl text-(--muted) hover:border-(--orange) hover:text-(--text) cursor-pointer" aria-label="Empty ${posName} slot: find a ${posName}">${slot.pos}</button>
        <span class="text-xs text-(--muted) bg-(--ink)/80 px-2">Empty</span></div>`;
    }
    const live = S.readOnly && (F.turnOf(p.team, S.round) ?? 0) <= S.turn ? F.playerScore(p, F.lastRound, cap ? 'C' : 'S') : null;
    return `
      <div class="absolute ${spot} -translate-x-1/2 -translate-y-1/2 flex flex-col items-center w-[112px] sm:w-[150px] ${picked === slot.id ? 'picked' : ''}" data-token="${esc(slot.code)}">
        <div class="relative">
          <button data-player="${esc(slot.code)}" class="block rounded-full overflow-hidden ring-2 ${cap ? 'ring-(--orange)' : 'ring-(--text)/40'} bg-(--panel-2) cursor-pointer" aria-label="${capMode ? `Make ${esc(p.short)} captain` : `Open ${esc(p.first)} ${esc(p.last)} player card`}">
            ${F.headshot(p, 'w-12 h-12 sm:w-16 sm:h-16 object-cover object-top')}
          </button>
          ${cap ? '<span class="absolute -top-1 -left-1 bg-(--orange) text-(--on-orange) text-xs font-extrabold w-6 h-6 grid place-items-center rounded-full" aria-label="Captain">C</span>' : ''}
          ${F.hot(p) ? `<span class="absolute -bottom-1 -left-2">${hotBadge(p)}</span>` : ''}
          ${tradesOpen() ? `<button data-remove="${esc(slot.code)}" class="sell-x absolute -top-1.5 -right-2.5 w-7 h-7 rounded-full grid place-items-center cursor-pointer" aria-label="Sell ${esc(p.short)} for ${fmt1(p.price)} credits">${svg('M6 6l12 12M18 6L6 18', 14).replace('stroke-width="1.8"', 'stroke-width="2.6"')}</button>` : ''}
          ${locked() ? '' : `<button data-swap="${slot.id}" aria-pressed="${picked === slot.id}" class="absolute -bottom-1.5 -right-2.5 w-7 h-7 rounded-full bg-(--ink) border border-(--line) grid place-items-center text-(--text) hover:border-(--orange) aria-pressed:bg-(--orange) aria-pressed:text-(--on-orange) cursor-pointer" title="Swap" aria-label="Swap ${esc(p.short)}">${svg('M7 7h11l-3-3M17 17H6l3 3', 15)}</button>`}
          ${live != null ? `<span class="absolute -bottom-1 -right-7 sm:-right-3 num text-sm sm:text-lg bg-(--ink) border border-(--line) px-1 sm:px-1.5" aria-label="${fmt1(live)} points live">${fmt1(live)}</span>` : ''}
        </div>
        <div class="mt-1 w-full bg-(--ink) tag">
          <p class="display font-bold text-sm sm:text-base leading-tight px-2 pt-0.5 truncate"><span class="text-(--orange)">${slot.pos}</span> ${esc(p.last)}</p>
          ${availLine(p, 'mx-2 mt-0.5')}
          <p class="flex flex-col sm:flex-row sm:justify-between sm:gap-1 px-2 text-[11px] sm:text-xs text-(--muted) leading-tight sm:leading-normal"><span class="whitespace-nowrap text-(--text) font-semibold">${fmt1(p.price)} cr</span><span class="whitespace-nowrap">${venue(p)}</span></p>
          <span class="block h-1" aria-hidden="true"></span>
        </div>
      </div>`;
  }

  function benchRow(slot, label) {
    const isCoach = !slot.pos;
    const code = isCoach ? slot.code : slot.code;
    const p = code && F.byCode.get(code);
    const posName = isCoach ? 'head coach' : F.POS_NAME[slot.pos].toLowerCase();
    if (!p) {
      return `<li><button data-empty="${isCoach ? 'HC' : slot.pos}" ${tradesOpen() ? '' : 'disabled'} class="w-full flex items-center gap-3 bg-(--panel) px-3 py-2 border border-dashed border-(--line) text-(--muted) text-sm min-h-16 cursor-pointer hover:border-(--orange) text-left">
        <span class="w-10 h-10 rounded-full border-2 border-dashed border-(--line) grid place-items-center display font-bold">${isCoach ? 'HC' : slot.pos}</span>${label}: empty ${posName} slot</button></li>`;
    }
    const role = isCoach ? 'HC' : slot.role;
    const live = S.readOnly && (F.turnOf(p.team, S.round) ?? 0) <= S.turn ? (isCoach ? F.coachScore(p, F.lastRound) : F.playerScore(p, F.lastRound, role)) : null;
    return `
      <li class="flex items-center gap-2 bg-(--panel) px-3 py-2 min-h-16 ${!isCoach && picked === slot.id ? 'picked' : ''}">
        <button data-player="${esc(code)}" class="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer">
          ${F.headshot(p, 'w-10 h-10 rounded-full object-cover object-top bg-(--panel-2) shrink-0')}
          <span class="min-w-0"><span class="flex items-center gap-1.5 font-semibold min-w-0"><span class="text-(--orange) display">${isCoach ? 'HC' : slot.pos}</span> <span class="truncate">${esc(p.last)}</span>${hotBadge(p, true)}</span>
          ${availLine(p, 'w-full my-0.5')}
          <span class="flex items-center gap-2 text-xs text-(--muted)"><span class="text-(--text) font-semibold">${fmt1(p.price)} cr</span> ${venue(p)}</span>
</span>
        </button>
        ${live != null ? `<span class="num text-xl w-12 text-right" aria-label="${fmt1(live)} points live">${fmt1(live)}</span>` : ''}
        ${!isCoach && !locked() ? `<button data-swap="${slot.id}" aria-pressed="${picked === slot.id}" class="btn btn-ghost !min-h-10 !px-3 text-sm" aria-label="Swap ${esc(p.short)}">Swap</button>` : ''}
        ${tradesOpen() ? `<button data-remove="${esc(code)}" class="sell-x w-8 h-8 rounded-full grid place-items-center cursor-pointer shrink-0" aria-label="Sell ${esc(p.short)} for ${fmt1(p.price)} credits">${svg('M6 6l12 12M18 6L6 18', 14).replace('stroke-width="1.8"', 'stroke-width="2.6"')}</button>` : ''}
      </li>`;
  }

  function drawSquad() {
    const sq = F.squad();
    const left = F.left();
    const used = F.spent();
    const trades = F.isNew() ? 'Free' : `${F.RULES.sells - F.tradesUsed()} of ${F.RULES.sells}`;
    const subs = F.RULES.unlimitedSubs ? 'Unlimited' : `${F.subsLeft()} of ${F.RULES.subs}`;
    const sc = F.teamScore(F.lastRound);
    $('#dirty') && ($('#dirty').hidden = !F.dirty());
    $('#status').innerHTML = [
      ['Round', `R${S.round} · T${S.turn}/${S.turns}`, S.label],
      [S.readOnly ? 'Status' : `Turn ${S.turn} locks in`, S.live ? '<span class="live"><span class="live-dot" aria-hidden="true"></span>Live</span>' : S.check ? '<span class="inline-flex items-center gap-2 text-[#ffe3a3]"><span class="dot-amber" aria-hidden="true"></span>Checking</span>' : `<span data-countdown aria-label="${F.countdown().words}"><span aria-hidden="true">${F.countdown().text}</span></span>`, F.fmtDate(S.lockAt.toISOString().slice(0, 10)) + ` ${S.lockAt.toTimeString().slice(0, 5)}`],
      ['Credits left', `${fmt1(left)}<span class="text-lg text-(--muted)"> / ${F.RULES.budget}</span>`, `<span class="block h-1.5 bg-(--panel-2) mt-1" aria-hidden="true"><span class="block h-full ${left < 0 ? 'bg-(--bad)' : 'bg-(--orange)'}" style="width:${Math.min(100, (used / F.RULES.budget) * 100)}%"></span></span>`],
      ['Trades left', trades, F.isNew() ? 'First picks are free' : 'Sells this Round, coach counts'],
      [S.live ? `Turn ${S.turn} live` : S.check ? `Turn ${S.turn} (being checked)` : `Round ${F.lastRound} score`, fmt1(sc.total), S.live ? 'Captain doubled, bench halved' : S.check ? 'Confirmed when the Turn is completed' : 'Final'],
      ['Global rank', '61,594', `Round ${F.lastRound} rank 4,212`],
    ].map(([k, v, sub]) => `<div class="bg-(--panel) px-4 py-3 min-w-0"><p class="text-xs text-(--muted)">${k}</p><p class="num text-3xl leading-tight ${k === 'Credits left' && left < 0 ? 'text-(--bad)' : ''}">${v}</p><div class="text-xs text-(--muted) truncate">${sub}</div></div>`).join('');
    // Court: guards at the bottom, forwards in the middle, centers at the top, spread by count.
    const xs = { 1: [50], 2: [28, 72], 3: [16, 50, 84] };
    const ys = { G: 83, F: 53, C: 22 };
    const starters = sq.slots.filter((s) => s.role === 'S');
    const spots = [];
    for (const pos of ['G', 'F', 'C']) {
      const list = starters.filter((s) => s.pos === pos);
      list.forEach((s, i) => spots.push([s, `left-[${xs[list.length][i]}%] top-[${ys[pos]}%]`]));
    }
    $('#court').innerHTML = courtLines() + spots.map(([s, spot]) => token(s, spot)).join('');
    const sixth = sq.slots.find((s) => s.role === '6');
    const bench = sq.slots.filter((s) => s.role === 'B');
    $('#reserves').innerHTML = `
      <div><h3 class="display font-bold text-xl mb-2">6th man <span class="text-sm font-normal text-(--muted) font-[Barlow]">any position, full points</span></h3><ul class="grid gap-2">${sixth ? benchRow(sixth, '6th man') : ''}</ul></div>
      <div><h3 class="display font-bold text-xl mb-2">Bench <span class="text-sm font-normal text-(--muted) font-[Barlow]">half points</span></h3>
        <ul class="grid gap-2 sm:grid-cols-2">${bench.map((s) => benchRow(s, 'Bench')).join('')}</ul></div>
      <div><h3 class="display font-bold text-xl mb-2">Head coach <span class="text-sm font-normal text-(--muted) font-[Barlow]">scored on his team's result</span></h3><ul class="grid gap-2">${benchRow({ code: sq.hc }, 'Head coach')}</ul></div>`;
    $('#swap-hint').textContent = locked() ? '' : picked ? 'Pick the player to swap with (Escape cancels).' : capMode ? 'Captain mode: select a starter.' : 'Swap moves players between court and bench.';
    livePanel(sc);
    market();
  }

  function livePanel(sc) {
    $('#live-panel').innerHTML = `
      <div class="flex items-baseline justify-between gap-3 mb-2">
        <h2 id="score-h" class="display font-bold text-2xl">${S.live ? `Turn ${S.turn} live score` : S.check ? `Turn ${S.turn} score, being checked` : `Round ${F.lastRound} score`}</h2>
        <p class="num text-4xl text-(--orange)">${fmt1(sc.total)}</p>
      </div>
      <div class="slab relative overflow-x-auto">
        <table class="w-full text-sm">
          <caption class="sr-only">Points per player: base score, then +10% on a team win, then captain ×2 or bench ×0.5</caption>
          <thead><tr class="text-left text-(--muted)"><th scope="col" class="px-3 py-2">Player</th><th scope="col" class="px-3 py-2">Role</th><th scope="col" class="px-3 py-2 text-right">Base</th><th scope="col" class="px-3 py-2 text-right">Points</th></tr></thead>
          <tbody>${sc.lines.map((l) => `<tr class="border-t border-(--line)"><td class="px-3 py-1.5 font-semibold">${esc(l.p.short)}</td><td class="px-3 py-1.5 text-(--muted)">${ROLE_NAME[l.role]}</td>
            <td class="px-3 py-1.5 text-right tabular-nums">${l.role === 'HC' ? 'Result' : l.base ?? 'DNP'}</td><td class="px-3 py-1.5 text-right num text-lg">${l.pts == null ? '-' : fmt1(l.pts)}</td></tr>`).join('')}</tbody>
        </table>
      </div>
      <p class="text-xs text-(--muted) mt-2">${S.live ? 'Live: the +10% goes to the team leading now and can still change. Points update by themselves.' : S.check ? 'All games are over. These points are confirmed when the Turn is completed.' : 'Base = PIR. +10% of |score| when the team wins, then captain ×2 or bench ×0.5, rounded to 1 decimal.'}</p>`;
  }

  function market() {
    const el = $('#market');
    if (!el) return;
    const pool = filt.pos === 'HC' ? F.coaches : F.players;
    const order = Object.fromEntries(F.AVAIL_KEYS.map((k, i) => [k, i]));
    let list = pool.filter((p) =>
      (filt.pos === 'ALL' || filt.pos === 'HC' || p.posLetter === filt.pos) &&
      (!filt.team || p.team === filt.team) && p.price <= filt.max &&
      (!filt.avail || p.avail === filt.avail) && (!filt.turn || F.turnOf(p.team) === filt.turn) &&
      (!filt.q || `${p.first} ${p.last}`.toLowerCase().includes(filt.q)));
    const by = {
      pir: (a, b) => b.pir - a.pir, price: (a, b) => b.price - a.price, cheap: (a, b) => a.price - b.price,
      avail: (a, b) => order[a.avail] - order[b.avail] || b.pir - a.pir, team: (a, b) => a.team.localeCompare(b.team) || b.pir - a.pir,
      pop: (a, b) => (b.pop || 0) - (a.pop || 0),
    }[filt.sort];
    list = list.sort(by);
    $('#m-count').textContent = `${list.length} ${filt.pos === 'HC' ? 'coaches' : 'players'}${list.length > 60 ? ', showing 60' : ''}`;
    list = list.slice(0, 60);
    if (!list.length) { el.innerHTML = '<li class="p-6 text-(--muted)">No players match these filters. Clear the search or change a filter.</li>'; return; }
    el.innerHTML = list.map((p) => {
      const mine = F.inSquad(p.code);
      return `
      <li class="flex items-center gap-3 px-4 py-2.5 ${mine ? 'bg-(--panel-2)' : ''}">
        <button data-player="${esc(p.code)}" class="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer">
          ${F.headshot(p, 'w-11 h-11 rounded-full object-cover object-top bg-(--panel-2) shrink-0')}
          <span class="min-w-0">
            <span class="flex items-center gap-1.5 font-semibold min-w-0"><span class="text-(--orange) display font-bold">${p.posLetter}</span> <span class="truncate">${esc(p.first)} ${esc(p.last)}</span>${hotBadge(p, true)}</span>
            <span class="block text-xs text-(--muted)">${esc(p.team)} · ${turnTag(p)} ${esc(oppLabel(p))}${p.isCoach ? '' : ` · picked by ${fmt1(p.pop)}%`}</span>
            ${p.isCoach ? '' : `<span class="block">${F.availBar(p.avail, { compact: true })}</span>`}
          </span>
        </button>
        ${p.isCoach ? '' : `<span class="text-right w-12 hidden sm:block"><span class="block num text-2xl leading-none">${fmt1(p.pir)}</span><span class="text-[11px] text-(--muted)">avg PIR</span></span>`}
        ${mine
          ? `<button data-remove="${esc(p.code)}" ${tradesOpen() ? '' : 'disabled'} class="btn btn-ghost !min-h-11 w-20 disabled:opacity-60" aria-label="Sell ${esc(p.short)}">Sell</button>`
          : `<button data-add="${esc(p.code)}" ${tradesOpen() ? '' : 'disabled'} class="btn btn-orange !min-h-11 w-20 tag disabled:opacity-60 disabled:cursor-not-allowed" aria-label="Buy ${esc(p.short)} for ${fmt1(p.price)} credits">${fmt1(p.price)}</button>`}
      </li>`;
    }).join('');
  }

  /* ---------- schedule ---------- */
  let round = F.nextRound;
  function schedulePage() {
    const tabs = [['games', 'Games'], ['difficulty', 'Difficulty']];
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
        <div class="flex flex-wrap items-end justify-between gap-4 mb-5">
          <h1 class="display font-bold text-4xl md:text-5xl">Schedule</h1>
          <div role="tablist" aria-label="Schedule views" class="flex gap-1">
            ${tabs.map(([k, label]) => `<button role="tab" id="tab-${k}" aria-controls="panel-${k}" data-tab="${k}" class="chip tag px-5 !min-h-11 text-lg">${label}</button>`).join('')}
          </div>
        </div>
        <div role="tabpanel" id="panel-games" aria-labelledby="tab-games">
          <nav aria-label="Rounds" class="flex gap-1 overflow-x-auto scroll-x pb-2 mb-6" id="rounds">
            ${F.roundNumbers.map((r) => `<button class="chip shrink-0 tag px-3 ${r < F.nextRound ? 'text-(--muted)' : ''}" data-round="${r}" aria-pressed="${r === round}" aria-label="Round ${r}">R${r}</button>`).join('')}
          </nav>
          <div id="fixtures"></div>
        </div>
        <div role="tabpanel" id="panel-difficulty" aria-labelledby="tab-difficulty" hidden>${difficulty()}</div>
      </div>`;
    const show = (k, focus) => {
      tabs.forEach(([t]) => {
        const b = $(`#tab-${t}`);
        b.setAttribute('aria-selected', String(t === k));
        b.tabIndex = t === k ? 0 : -1;
        $(`#panel-${t}`).hidden = t !== k;
      });
      if (focus) $(`#tab-${k}`).focus();
      history.replaceState(null, '', k === 'games' ? location.pathname : '#difficulty');
    };
    document.querySelectorAll('[data-tab]').forEach((b) => {
      b.addEventListener('click', () => show(b.dataset.tab));
      b.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') show(b.dataset.tab === 'games' ? 'difficulty' : 'games', true);
      });
    });
    document.querySelectorAll('[data-round]').forEach((b) => b.addEventListener('click', () => { round = +b.dataset.round; drawRound(); }));
    $('[data-round][aria-pressed="true"]').scrollIntoView({ inline: 'center', block: 'nearest' });
    show(location.hash === '#difficulty' ? 'difficulty' : 'games');
    drawRound();
  }

  function difficulty() {
    const ahead = F.roundNumbers.filter((r) => r >= F.nextRound).slice(0, 6);
    const order = [...F.teams.keys()].sort((a, b) => rank.get(a) - rank.get(b));
    const rows = order.map((t) => {
      const cells = ahead.map((r) => { const g = F.gameOf(t, r); return g ? { o: g.home === t ? g.away : g.home, home: g.home === t } : null; });
      const played = cells.filter(Boolean);
      const avg = played.reduce((s, c) => s + rank.get(c.o), 0) / Math.max(1, played.length);
      return { t, cells, avg };
    });
    const easiest = [...rows].sort((a, b) => b.avg - a.avg).slice(0, 3);
    return `
      <section aria-labelledby="easy-h" class="mb-8">
        <h2 id="easy-h" class="display font-bold text-2xl mb-3">Easiest runs, rounds ${ahead[0]} to ${ahead.at(-1)}</h2>
        <ol class="grid gap-2 md:grid-cols-3">${easiest.map((r, i) => `
          <li class="flex items-center gap-3 bg-(--panel) border-l-4 border-(--orange) px-3 py-2.5">
            <span class="num text-3xl text-(--orange) w-6">${i + 1}</span>
            ${F.crest(r.t, 'w-9 h-9 object-contain')}
            <span class="min-w-0 flex-1"><span class="block display font-bold text-lg truncate">${esc(team(r.t)?.name)}</span><span class="block text-xs text-(--muted)">Average opponent rank ${fmt1(r.avg)} of 20</span></span>
          </li>`).join('')}</ol>
      </section>
      <section aria-labelledby="grid-h" class="mb-8">
        <div class="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h2 id="grid-h" class="display font-bold text-2xl">Fixture difficulty</h2>
          <p class="text-sm text-(--muted) flex flex-wrap gap-3">${['Easy', 'Medium', 'Hard'].map((l) => `<span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 ${diff(l === 'Hard' ? [...rank.keys()][0] : l === 'Easy' ? [...rank.keys()].at(-1) : [...rank.keys()][8]).cls}"></span>${l}</span>`).join('')}<span>@ = away</span></p>
        </div>
        <div class="slab relative overflow-x-auto scroll-x">
          <table class="w-full text-sm border-collapse">
            <caption class="sr-only">Opponents for each team in the next ${ahead.length} rounds, with difficulty</caption>
            <thead><tr class="text-left text-(--muted)">
              <th scope="col" class="px-3 py-2 font-semibold sticky left-0 bg-(--panel)">Team</th>
              <th scope="col" class="px-2 py-2 font-semibold text-right" title="Average PIR of the team's best 8 players">Strength</th>
              ${ahead.map((r) => `<th scope="col" class="px-1 py-2 font-semibold text-center display text-base">R${r}</th>`).join('')}
              <th scope="col" class="px-3 py-2 font-semibold text-right">Avg opp rank</th>
            </tr></thead>
            <tbody>${rows.map(({ t, cells, avg }) => `
              <tr class="border-t border-(--line)">
                <th scope="row" class="px-3 py-1.5 font-normal sticky left-0 bg-(--panel)"><span class="flex items-center gap-2 whitespace-nowrap">${F.crest(t, 'w-6 h-6 object-contain')}<span class="display font-bold text-base">${esc(team(t)?.name)}</span></span></th>
                <td class="px-2 text-right tabular-nums text-(--muted)">${fmt1(strength.get(t))}</td>
                ${cells.map((c) => {
                  if (!c) return '<td class="px-1 text-center text-(--muted)">-</td>';
                  const d = diff(c.o);
                  return `<td class="px-1 py-1"><span class="block text-center display font-bold py-1 min-w-14 ${d.cls}" aria-label="${c.home ? 'Home against' : 'Away at'} ${esc(team(c.o)?.name)}, ${d.label.toLowerCase()}">${c.home ? '' : '@'}${esc(c.o)}</span></td>`;
                }).join('')}
                <td class="px-3 text-right num text-lg ${avg > 12 ? 'text-[#9fe8ad]' : avg < 8 ? 'text-[#ffb8aa]' : ''}">${fmt1(avg)}</td>
              </tr>`).join('')}</tbody>
          </table>
        </div>
        <p class="text-sm text-(--muted) mt-2">Strength is the average PIR of a team's best 8 players. A higher average opponent rank means an easier run.</p>
      </section>
      <section aria-labelledby="mu-h">
        <h2 id="mu-h" class="display font-bold text-2xl mb-3">Round ${F.nextRound} matchups by strength</h2>
        <ul class="grid gap-2 md:grid-cols-2">${F.rounds.get(F.nextRound).map((g) => {
          const hs = strength.get(g.home), as = strength.get(g.away), tot = hs + as;
          return `<li class="bg-(--panel) px-3 py-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="flex items-center gap-2 min-w-0">${F.crest(g.home, 'w-7 h-7 object-contain')}<span class="display font-bold truncate">${esc(team(g.home)?.name)}</span></span>
              <span class="flex items-center gap-2 min-w-0 flex-row-reverse text-right">${F.crest(g.away, 'w-7 h-7 object-contain')}<span class="display font-bold truncate">${esc(team(g.away)?.name)}</span></span>
            </div>
            <div class="flex h-2 mt-2 gap-0.5" role="img" aria-label="Strength ${fmt1(hs)} against ${fmt1(as)}"><span class="bg-(--orange)" style="width:${(hs / tot) * 100}%"></span><span class="bg-(--muted)" style="width:${(as / tot) * 100}%"></span></div>
            <div class="flex justify-between text-xs text-(--muted) mt-1 tabular-nums"><span>${fmt1(hs)}</span><span>${F.fmtDate(g.date, { weekday: 'short' })} ${esc(g.time)}</span><span>${fmt1(as)}</span></div>
          </li>`; }).join('')}</ul>
      </section>`;
  }
  function drawRound() {
    document.querySelectorAll('[data-round]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.round === round)));
    const games = F.rounds.get(round);
    const turns = Array.from({ length: games.turns }, (_, i) => games.filter((g) => g.turn === i + 1)).filter((l) => l.length);
    $('#fixtures').innerHTML = turns.map((list, i) => `
      <section class="mb-8" aria-labelledby="turn-${i}">
        <h2 id="turn-${i}" class="flex items-baseline gap-3 mb-3"><span class="display font-bold text-2xl">Turn ${i + 1}</span><span class="text-(--muted)">${F.fmtDate(list[0].date, { weekday: 'long', day: 'numeric', month: 'long' })}</span></h2>
        <ul class="grid gap-2">${list.map((g) => `${scorebug(g).replace('</li>', '')}
          <details class="col-span-3 group">
            <summary class="cursor-pointer text-sm text-(--muted) hover:text-(--text) py-1 list-none flex items-center gap-1 justify-center"><span class="group-open:hidden">Show key players</span><span class="hidden group-open:inline">Hide key players</span></summary>
            <div class="grid grid-cols-2 gap-3 pt-2 pb-1">${[g.home, g.away].map((c) => keyPlayers(c, g)).join('')}</div>
          </details></li>`).join('')}</ul>
      </section>`).join('');
  }
  function keyPlayers(code, g) {
    const list = F.players.filter((p) => p.team === code).sort((a, b) => b.pir - a.pir).slice(0, 4);
    return `<ul class="grid gap-1">${list.map((p) => {
      const pir = g.played ? F.pirIn(p, g.gd) : null;
      return `<li><button data-player="${esc(p.code)}" class="w-full flex items-center gap-2 bg-(--ink) px-2 py-1.5 text-left cursor-pointer hover:bg-(--panel-2)">
        ${F.headshot(p, 'w-8 h-8 rounded-full object-cover object-top bg-(--panel-2) shrink-0')}
        <span class="flex-1 truncate text-sm">${esc(p.short)}</span>
        <span class="num text-lg">${pir ?? fmt1(p.pir)}</span><span class="sr-only">${pir == null ? 'average PIR' : 'PIR in this game'}</span></button></li>`;
    }).join('')}</ul>`;
  }

  /* ---------- stats ---------- */
  const lastRounds = [...new Set(F.players.flatMap((p) => p.log.map((l) => l.gd)))].sort((a, b) => b - a);
  const sf = { view: 'season', gd: F.lastRound, q: '', pos: 'ALL', team: '', avail: '', max: 22, minGp: true, key: 'pir', dir: -1 };
  const availOrder = (p) => F.AVAIL_KEYS.indexOf(p.avail);
  const seasonCols = [
    ['pos', 'Pos', (p) => p.pos], ['name', 'Player', (p) => p.last], ['team', 'Team', (p) => p.team], ['next', 'Next', null], ['avail', 'Availability', availOrder],
    ['price', 'Price', (p) => p.price], ['pir', 'Avg PIR', (p) => p.pir], ['trend', 'Last 5', null], ['ppc', 'PIR per credit', (p) => p.pir / p.price],
    ['pts', 'Pts', (p) => p.pts], ['reb', 'Reb', (p) => p.reb], ['ast', 'Ast', (p) => p.ast], ['min', 'Min', (p) => p.min], ['gp', 'Games', (p) => p.gp], ['pop', 'Picked', (p) => p.pop],
  ];
  const line = (p) => p.log.find((l) => l.gd === sf.gd);
  const roundCols = [
    ['pos', 'Pos', (p) => p.pos], ['name', 'Player', (p) => p.last], ['team', 'Team', (p) => p.team], ['opp', 'Opponent', null],
    ['pir', 'PIR', (p) => line(p)?.pir ?? -99], ['pts', 'Pts', (p) => line(p)?.pts ?? 0], ['reb', 'Reb', (p) => line(p)?.reb ?? 0],
    ['ast', 'Ast', (p) => line(p)?.ast ?? 0], ['min', 'Min', (p) => line(p)?.min ?? 0], ['price', 'Price', (p) => p.price], ['pop', 'Picked', (p) => p.pop],
  ];
  const numeric = new Set(['price', 'pir', 'ppc', 'pts', 'reb', 'ast', 'min', 'gp', 'pop']);

  function statsPage() {
    const value = F.players.filter((p) => p.gp >= 5 && p.price <= 10).sort((a, b) => b.pir / b.price - a.pir / a.price).slice(0, 3);
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1360px] px-4 md:px-6 py-8">
        <div class="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h1 class="display font-bold text-4xl md:text-5xl">Stats</h1>
            <p class="text-(--muted)">Every player in ${esc(F.D.season)}. Points are PIR. Select a column to sort.</p>
          </div>
          <div class="flex gap-1" role="group" aria-label="Stats view">
            <button class="chip tag px-5 !min-h-11 text-lg" data-view="season" aria-pressed="true">Season</button>
            <button class="chip tag px-5 !min-h-11 text-lg" data-view="round" aria-pressed="false">By round</button>
          </div>
        </div>

        <section aria-labelledby="value-h" class="mb-6" id="value">
          <h2 id="value-h" class="display font-bold text-2xl mb-3">Best value under 10 credits</h2>
          <ol class="grid gap-2 md:grid-cols-3">${value.map((p, i) => `
            <li><button data-player="${esc(p.code)}" class="w-full flex items-stretch text-left cursor-pointer group">
              <span class="num text-2xl w-10 grid place-items-center ${i === 0 ? 'bg-(--orange) text-(--on-orange)' : 'bg-(--panel-2) text-(--muted)'}">${i + 1}</span>
              <span class="flex-1 flex items-center gap-3 bg-(--panel) group-hover:bg-(--panel-2) px-3 py-2 tag min-w-0">
                ${F.headshot(p, 'w-10 h-10 object-cover object-top shrink-0')}
                <span class="min-w-0 flex-1"><span class="block display font-bold text-lg leading-tight truncate">${esc(p.short)}</span><span class="block text-xs text-(--muted)">${esc(p.team)}, ${fmt1(p.price)} credits, ${fmt1(p.pir)} PIR</span></span>
                <span class="text-right"><span class="block num text-2xl text-(--orange) leading-none">${(p.pir / p.price).toFixed(2)}</span><span class="text-[11px] text-(--muted)">PIR per credit</span></span>
              </span>
            </button></li>`).join('')}</ol>
        </section>

        <section aria-labelledby="table-h" class="slab">
          <h2 id="table-h" class="sr-only">Player stats table</h2>
          <div class="p-3 md:p-4 border-b border-(--line) flex flex-wrap gap-3 items-center">
            <label class="sr-only" for="sq">Search players</label>
            <input id="sq" class="field md:!w-64" type="search" placeholder="Search by name" autocomplete="off">
            <div class="flex gap-1" role="group" aria-label="Position">
              ${['ALL', 'G', 'F', 'C'].map((p) => `<button class="chip tag px-3" data-spos="${p}" aria-pressed="${p === sf.pos}">${p === 'ALL' ? 'All' : p}</button>`).join('')}
            </div>
            <label class="sr-only" for="st">Team</label>
            <select id="st" class="field !w-auto"><option value="">All teams</option>${[...F.teams.values()].map((t) => `<option value="${esc(t.code)}">${esc(t.name)}</option>`).join('')}</select>
            <label class="sr-only" for="sav">Availability</label>
            <select id="sav" class="field !w-auto"><option value="">All statuses</option>${F.AVAIL_KEYS.map((k) => `<option value="${k}">${F.AVAIL[k].label}</option>`).join('')}</select>
            <span id="round-pick" hidden>
              <label class="sr-only" for="sr">Round</label>
              <select id="sr" class="field !w-auto">${lastRounds.map((r) => `<option value="${r}">Round ${r}</option>`).join('')}</select>
            </span>
            <label class="flex items-center gap-2 text-sm text-(--muted)">Max price <input id="smx" type="range" min="3.5" max="22" step="0.5" value="22" class="w-28 accent-(--orange)"><output id="smxo" class="num text-lg text-(--text) w-10">22.0</output></label>
            <label class="flex items-center gap-2 text-sm text-(--muted) min-h-11 cursor-pointer"><input id="sgp" type="checkbox" checked class="w-4 h-4 accent-(--orange)"> 5 or more games</label>
            <span id="count" class="ml-auto text-sm text-(--muted)" aria-live="polite"></span>
          </div>
          <div class="relative overflow-x-auto scroll-x max-h-[70vh]">
            <table class="w-full text-sm border-collapse">
              <thead id="shead" class="sticky top-0 z-10 bg-(--panel)"></thead>
              <tbody id="sbody"></tbody>
            </table>
          </div>
        </section>
        <p class="text-sm text-(--muted) mt-3">Mockup data: the round view covers the last ${lastRounds.length} rounds. Prices and picks are placeholder values.</p>
      </div>`;
    $('#sq').addEventListener('input', (e) => { sf.q = e.target.value.toLowerCase(); statsTable(); });
    $('#st').addEventListener('change', (e) => { sf.team = e.target.value; statsTable(); });
    $('#sav').addEventListener('change', (e) => { sf.avail = e.target.value; statsTable(); });
    $('#sr').addEventListener('change', (e) => { sf.gd = +e.target.value; statsTable(); });
    $('#smx').addEventListener('input', (e) => { sf.max = +e.target.value; $('#smxo').textContent = fmt1(sf.max); statsTable(); });
    $('#sgp').addEventListener('change', (e) => { sf.minGp = e.target.checked; statsTable(); });
    document.querySelectorAll('[data-spos]').forEach((b) => b.addEventListener('click', () => {
      sf.pos = b.dataset.spos; document.querySelectorAll('[data-spos]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); statsTable();
    }));
    document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
      sf.view = b.dataset.view; sf.key = 'pir'; sf.dir = -1;
      document.querySelectorAll('[data-view]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      $('#round-pick').hidden = sf.view !== 'round';
      $('#value').hidden = sf.view === 'round';
      $('#sgp').closest('label').hidden = sf.view === 'round';
      statsTable();
    }));
    $('#shead').addEventListener('click', (e) => {
      const b = e.target.closest('[data-sort]');
      if (!b) return;
      const k = b.dataset.sort;
      sf.dir = sf.key === k ? -sf.dir : (k === 'name' || k === 'team' || k === 'pos' ? 1 : -1);
      sf.key = k;
      statsTable();
      $(`[data-sort="${k}"]`).focus();
    });
    $('#main').addEventListener('click', (e) => {
      const a = e.target.closest('[data-add]'); const r = e.target.closest('[data-remove]');
      if (a) { const err = F.addPlayer(a.dataset.add); announce(err || `${F.byCode.get(a.dataset.add).short} bought. ${fmt1(F.left())} credits left.`); }
      if (r) { const p = F.byCode.get(r.dataset.remove); const err = F.removePlayer(p.code); announce(err || `${p.short} sold. ${fmt1(F.left())} credits left.`); }
    });
    F.onChange(statsTable);
    statsTable();
  }

  function statsTable() {
    const cols = sf.view === 'round' ? roundCols : seasonCols;
    $('#shead').innerHTML = `<tr class="text-left text-(--muted)">
      <th scope="col" class="px-3 py-2 font-semibold w-10">#</th>
      ${cols.map(([k, label, get]) => {
        const sorted = sf.key === k;
        const align = numeric.has(k) ? 'text-right' : '';
        const sticky = k === 'name' ? 'sticky left-0 bg-(--panel) z-10' : '';
        if (!get) return `<th scope="col" class="px-2 py-2 font-semibold whitespace-nowrap ${sticky}">${label}</th>`;
        return `<th scope="col" class="px-2 py-2 font-semibold whitespace-nowrap ${align} ${sticky}" aria-sort="${sorted ? (sf.dir < 0 ? 'descending' : 'ascending') : 'none'}">
          <button data-sort="${k}" class="inline-flex items-center gap-1 min-h-9 cursor-pointer hover:text-(--text) ${sorted ? 'text-(--orange)' : ''}">${label}<span aria-hidden="true" class="w-2">${sorted ? (sf.dir < 0 ? '↓' : '↑') : ''}</span></button></th>`;
      }).join('')}
      <th scope="col" class="px-3 py-2"><span class="sr-only">Add or remove</span></th></tr>`;
    const get = cols.find(([k]) => k === sf.key)?.[2] || ((p) => p.pir);
    let list = F.players.filter((p) =>
      (sf.pos === 'ALL' || p.posLetter === sf.pos) && (!sf.team || p.team === sf.team) && (!sf.avail || p.avail === sf.avail) && p.price <= sf.max &&
      (!sf.q || `${p.first} ${p.last}`.toLowerCase().includes(sf.q)) &&
      (sf.view === 'round' ? !!line(p) : (!sf.minGp || p.gp >= 5)));
    list = list.sort((a, b) => { const x = get(a), y = get(b); return (x > y ? 1 : x < y ? -1 : 0) * sf.dir; });
    $('#count').textContent = `${list.length} players`;
    if (!list.length) { $('#sbody').innerHTML = `<tr><td colspan="${cols.length + 2}" class="px-4 py-8 text-center text-(--muted)">No players match these filters. Clear the search or raise the max price.</td></tr>`; return; }
    const td = 'px-2 py-1.5 whitespace-nowrap';
    $('#sbody').innerHTML = list.slice(0, 150).map((p, i) => {
      const mine = F.inSquad(p.code);
      const l = line(p);
      const cell = (k) => {
        switch (k) {
          case 'pos': return `<td class="${td} display font-bold text-(--orange)">${p.posLetter}</td>`;
          case 'name': return `<td class="${td} sticky left-0 ${mine ? 'bg-(--panel-2)' : 'bg-(--panel)'}"><button data-player="${esc(p.code)}" class="flex items-center gap-2 text-left cursor-pointer hover:text-(--orange) min-h-9">${F.headshot(p, 'w-8 h-8 rounded-full object-cover object-top bg-(--panel-2) shrink-0')}<span class="font-semibold">${esc(p.short)}</span></button></td>`;
          case 'team': return `<td class="${td}"><span class="flex items-center gap-1.5">${F.crest(p.team, 'w-5 h-5 object-contain')}${esc(p.team)}</span></td>`;
          case 'next': { const o = nextOpp(p); if (!o) return `<td class="${td} text-(--muted)">-</td>`; const d = diff(o.code); return `<td class="${td}"><span class="display font-bold px-1.5 py-0.5 ${d.cls}" title="${d.label} opponent">${o.home ? 'v' : '@'} ${esc(o.code)}</span><span class="sr-only">, ${d.label.toLowerCase()} opponent</span></td>`; }
          case 'avail': return `<td class="${td}">${F.availBar(p.avail, { compact: true })}</td>`;
          case 'opp': return `<td class="${td}">${l ? `${l.home ? 'v' : '@'} ${esc(l.opp)}` : '-'}</td>`;
          case 'trend': return `<td class="${td}">${spark(p.log)}</td>`;
          case 'price': return `<td class="${td} text-right tabular-nums">${fmt1(p.price)}</td>`;
          case 'pir': { const v = sf.view === 'round' ? l?.pir : p.pir; return `<td class="${td} text-right num text-lg ${v >= (sf.view === 'round' ? 20 : 15) ? 'text-(--orange)' : ''}">${sf.view === 'round' ? v : fmt1(v)}</td>`; }
          case 'ppc': return `<td class="${td} text-right tabular-nums">${(p.pir / p.price).toFixed(2)}</td>`;
          case 'pop': return `<td class="${td} text-right tabular-nums">${fmt1(p.pop)}%</td>`;
          case 'gp': return `<td class="${td} text-right tabular-nums">${p.gp}</td>`;
          default: return `<td class="${td} text-right tabular-nums">${sf.view === 'round' ? l?.[k] ?? '-' : fmt1(p[k])}</td>`;
        }
      };
      return `<tr class="border-t border-(--line) ${mine ? 'bg-(--panel-2)' : 'hover:bg-(--panel-2)/60'}">
        <td class="px-3 py-1.5 text-(--muted) tabular-nums">${i + 1}</td>
        ${cols.map(([k]) => cell(k)).join('')}
        <td class="px-3 py-1.5 text-right">${mine
          ? `<button data-remove="${esc(p.code)}" class="btn btn-ghost !min-h-9 !px-3 text-sm" aria-label="Remove ${esc(p.short)} from my team">In team</button>`
          : `<button data-add="${esc(p.code)}" class="btn btn-orange !min-h-9 !px-3 text-sm" aria-label="Add ${esc(p.short)} for ${fmt1(p.price)} credits">Add</button>`}</td>
      </tr>`;
    }).join('');
  }

  /* ---------- login ---------- */
  function loginPage() {
    const cd = F.countdown();
    let mode = location.hash === '#create' ? 'create' : 'signin';
    const root = $('#main');
    const field = (id, label, type, opts = {}) => `
      <div class="grid gap-1.5" data-field="${id}" ${opts.only ? `data-only="${opts.only}"` : ''}>
        <label for="${id}" class="font-semibold">${label}</label>
        <div class="relative">
          <input id="${id}" name="${id}" type="${type}" class="field ${opts.toggle ? '!pr-20' : ''}" autocomplete="${opts.ac || 'off'}" ${opts.hint ? `aria-describedby="${id}-hint ${id}-err"` : `aria-describedby="${id}-err"`}>
          ${opts.toggle ? `<button type="button" data-reveal="${id}" class="absolute right-1 top-1/2 -translate-y-1/2 h-9 px-3 text-sm font-semibold text-(--muted) hover:text-(--text) cursor-pointer" aria-pressed="false">Show</button>` : ''}
        </div>
        ${opts.hint ? `<p id="${id}-hint" class="text-sm text-(--muted)">${opts.hint}</p>` : ''}
        <p id="${id}-err" class="text-sm text-(--bad) font-semibold" hidden></p>
      </div>`;
    root.innerHTML = `
      <div class="min-h-dvh grid lg:grid-cols-[1.1fr_1fr]">
        <section class="court relative hidden lg:flex flex-col justify-between p-10 xl:p-14 border-r border-(--line)" aria-label="Round ${F.nextRound}">
          ${courtLines()}
          <a href="../index.html" class="relative flex items-center gap-2" aria-label="Fantasy27 mockups overview">
            <span class="tag bg-(--orange) text-(--on-orange) display font-extrabold text-2xl leading-none px-3 py-2">F27</span>
            <span class="display font-bold text-2xl">Fantasy27</span>
          </a>
          <div class="relative">
            <p class="display font-bold text-3xl text-(--muted)">Round ${F.nextRound} tips off in</p>
            <p class="num text-[7rem] xl:text-[8.5rem] leading-[0.85]">${cd.d}<span class="text-(--orange)">d</span> ${String(cd.h).padStart(2, '0')}<span class="text-(--orange)">h</span></p>
            <p class="mt-5 text-lg max-w-[42ch]">Pick five EuroLeague players, a 6th man, a bench and a coach. Every point they score in a real game counts for your team.</p>
          </div>
          <ul class="relative flex gap-2">${F.leaders(F.lastRound, 3).map(({ p, line: l }) => `
            <li class="flex items-center gap-2 bg-(--ink)/80 pr-4 tag">${F.headshot(p, 'w-12 h-12 object-cover object-top')}<span><span class="block display font-bold leading-tight">${esc(p.short)}</span><span class="block text-xs text-(--muted)">${l.pir} PIR in round ${F.lastRound}</span></span></li>`).join('')}</ul>
        </section>

        <section class="flex flex-col px-4 py-8 sm:px-10 lg:px-14 justify-center">
          <a href="../index.html" class="lg:hidden flex items-center gap-2 mb-10" aria-label="Fantasy27 mockups overview">
            <span class="tag bg-(--orange) text-(--on-orange) display font-extrabold text-xl leading-none px-3 py-1.5">F27</span>
            <span class="display font-bold text-xl">Fantasy27</span>
          </a>
          <div class="w-full max-w-[420px] mx-auto lg:mx-0">
            <h1 id="login-title" class="display font-bold text-4xl md:text-5xl leading-none"></h1>
            <p id="login-sub" class="text-(--muted) mt-2"></p>
            <div id="notice" class="mt-4 bg-(--panel-2) border-l-4 border-(--orange) px-4 py-3 text-sm" role="status" hidden></div>
            <div role="tablist" aria-label="Account" class="grid grid-cols-2 gap-1 mt-6 mb-6">
              <button role="tab" id="tab-signin" data-mode="signin" class="chip tag !min-h-11 text-lg">Sign in</button>
              <button role="tab" id="tab-create" data-mode="create" class="chip tag !min-h-11 text-lg">Create account</button>
            </div>
            <form id="auth" class="grid gap-4" novalidate aria-labelledby="login-title">
              <div id="form-error" role="alert" class="bg-[#3a1712] border-l-4 border-(--bad) px-3 py-2 text-sm font-semibold" hidden></div>
              ${field('name', 'Team name', 'text', { only: 'create', ac: 'off', hint: 'Shown in leagues and rankings. You can change it later.' })}
              ${field('email', 'Email', 'email', { ac: 'email' })}
              ${field('password', 'Password', 'password', { toggle: true, ac: 'current-password' })}
              <div class="flex items-center justify-between gap-3" data-only="signin">
                <label class="flex items-center gap-2 min-h-11 cursor-pointer"><input type="checkbox" name="remember" class="w-4 h-4 accent-(--orange)"> Keep me signed in</label>
                <a href="forgot.html" class="text-sm font-semibold underline underline-offset-4 hover:text-(--orange)">Forgot password?</a>
              </div>
              <div class="grid gap-1.5" data-only="create" data-field="rules">
                <label class="flex items-start gap-2 cursor-pointer"><input id="rules" type="checkbox" class="w-4 h-4 mt-1 accent-(--orange)" aria-describedby="rules-err"> <span>I agree to the game rules and the privacy policy.</span></label>
                <p id="rules-err" class="text-sm text-(--bad) font-semibold" hidden></p>
              </div>
              <button id="submit" class="btn btn-orange tag !min-h-12 text-xl mt-1" type="submit"></button>
            </form>
            <div class="grid gap-4 mt-4"><p class="or">or</p>${window.CxAuth.google('index.html')}</div>
            <p class="text-sm text-(--muted) mt-6">Mockup: nothing is sent anywhere. Any valid email and password signs you in.<br>States: <a class="underline" href="login.html?state=unverified">unverified email</a> · <a class="underline" href="login.html?state=google-error">Google failed</a> · <a class="underline" href="login.html?state=deleted">account deleted</a></p>
          </div>
        </section>
      </div>`;

    const setMode = (m, focus) => {
      mode = m;
      const create = m === 'create';
      $('#login-title').textContent = create ? 'Join the league' : 'Welcome back';
      $('#login-sub').textContent = create ? `Build your team before round ${F.nextRound} starts.` : `Sign in to set your lineup for round ${F.nextRound}.`;
      $('#submit').textContent = create ? 'Create account' : 'Sign in';
      $('#password').autocomplete = create ? 'new-password' : 'current-password';
      document.querySelectorAll('[data-only]').forEach((el) => { el.hidden = el.dataset.only !== m; });
      ['signin', 'create'].forEach((t) => { const b = $(`#tab-${t}`); b.setAttribute('aria-selected', String(t === m)); b.tabIndex = t === m ? 0 : -1; });
      const pw = $('#password').closest('[data-field]');
      let hint = $('#password-hint');
      if (create && !hint) {
        hint = Object.assign(document.createElement('p'), { id: 'password-hint', className: 'text-sm text-(--muted)', textContent: 'At least 10 characters.' });
        pw.insertBefore(hint, $('#password-err'));
      }
      if (hint) hint.hidden = !create;
      $('#password').setAttribute('aria-describedby', create ? 'password-hint password-err' : 'password-err');
      clearErrors();
      history.replaceState(null, '', create ? '#create' : location.pathname + location.search);
      if (focus) $(`#tab-${m}`).focus();
    };
    const clearErrors = () => {
      $('#form-error').hidden = true;
      root.querySelectorAll('[id$="-err"]').forEach((e) => { e.hidden = true; e.textContent = ''; });
      root.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
    };
    const fail = (id, msg) => { const e = $(`#${id}-err`); e.textContent = msg; e.hidden = false; $(`#${id}`).setAttribute('aria-invalid', 'true'); };

    document.querySelectorAll('[data-mode]').forEach((b) => {
      // Accounts are created in the 3-step sign-up (signup.html).
      b.addEventListener('click', () => (b.dataset.mode === 'create' ? (location.href = 'signup.html') : setMode('signin')));
      b.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') setMode(mode === 'signin' ? 'create' : 'signin', true); });
    });
    $('[data-reveal]').addEventListener('click', (e) => {
      const input = $('#password'); const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      e.currentTarget.textContent = show ? 'Hide' : 'Show';
      e.currentTarget.setAttribute('aria-pressed', String(show));
      e.currentTarget.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
    $('[data-reveal]').setAttribute('aria-label', 'Show password');
    $('#auth').addEventListener('submit', (e) => {
      e.preventDefault();
      clearErrors();
      const create = mode === 'create';
      const email = $('#email').value.trim(), pw = $('#password').value, name = $('#name').value.trim();
      const errors = [];
      if (create && name.length < 3) { fail('name', 'Enter a team name of at least 3 characters.'); errors.push('name'); }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { fail('email', email ? 'Enter an email like name@example.com.' : 'Enter your email.'); errors.push('email'); }
      if (!pw) { fail('password', 'Enter your password.'); errors.push('password'); }
      else if (create && pw.length < 10) { fail('password', 'Use at least 10 characters.'); errors.push('password'); }
      if (create && !$('#rules').checked) { fail('rules', 'Accept the game rules to create your account.'); errors.push('rules'); }
      if (errors.length) {
        const box = $('#form-error');
        box.className = 'bg-[#3a1712] border-l-4 border-(--bad) px-3 py-2 text-sm font-semibold';
        box.textContent = errors.length === 1 ? 'Fix the highlighted field.' : `Fix the ${errors.length} highlighted fields.`;
        box.hidden = false;
        $(`#${errors[0]}`).focus();
        return;
      }
      const btn = $('#submit');
      btn.disabled = true;
      btn.textContent = create ? 'Creating account…' : 'Signing in…';
      setTimeout(() => { location.href = create ? 'team.html' : 'index.html'; }, 700);
    });
    setMode(mode);

    const state = window.CxAuth.param('state');
    const notice = $('#notice');
    const text = { 'google-error': 'Google sign-in did not finish. Try again, or sign in with your email.', deleted: 'Your account was deleted.' }[state];
    if (text) { notice.textContent = text; notice.hidden = false; }
    if (state === 'unverified') {
      $('#email').value = 'chris@example.com';
      notice.innerHTML = '<p class="font-semibold">Verify your email first.</p><p class="text-(--muted)">Open the link we sent to chris@example.com. <button type="button" id="resend" class="underline underline-offset-4 text-(--text) cursor-pointer min-h-8">Send it again</button></p>';
      notice.hidden = false;
      $('#resend').addEventListener('click', () => announce('A new verification link is on its way.'));
    }
  }

  if (location.hash === '#create' && page === 'login') location.replace('signup.html');
  if (!['login', 'signup', 'forgot', 'reset', 'verify', 'welcome', 'account'].includes(page)) shell();
  // Shared helpers for the extra pages in pages.js (loaded before this file).
  const H = { F, $, esc, fmt1, team, svg, href, announce, courtLines, scorebug, statusStrip, tickCountdowns, NEWS, oppLabel, venue, hotBadge, availLine };
  const extra = Object.fromEntries(Object.entries(window.CxPages || {}).map(([k, fn]) => [k, () => fn(H)]));
  ({ home, team: teamPage, schedule: schedulePage, stats: statsPage, login: loginPage, ...extra })[page]();
})();
