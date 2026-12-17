// Direction A: Courtside. Phase 7 pages (2026-12-17): Stats (Players + Teams), Schedule (Games + Difficulty),
// Lineups and Standings, all from real local data (window.F27S, design/scripts/export-stats-mockup-data.ts),
// the prototype of the season stats payload. Everything is aggregated here in the browser, as the app will.
(() => {
  const D = window.F27S;
  if (!D) return;
  const I = Object.fromEntries(D.line.map((k, i) => [k, i]));
  const tc = (s) => String(s || '').toLowerCase().replace(/(^|[\s'\-.])\p{L}/gu, (m) => m.toUpperCase());
  const r1 = (n) => Math.sign(n) * Math.round(Math.abs(n) * 10) / 10;
  const fx = (n, d = 1) => (n === null || n === undefined || Number.isNaN(n) ? '–' : Number(n).toFixed(d));

  const G = D.games.map((a, i) => ({ i, code: a[0], rd: a[1], turn: a[2], home: a[3], away: a[4], hs: a[5], as: a[6], ot: a[7], played: !!a[8], tip: a[9], conf: !!a[10] }));
  const P = D.players.map((p, i) => ({ ...p, i, last: tc(p.surname), firstName: p.first, short: p.first ? `${p.first[0]}. ${tc(p.surname)}` : tc(p.surname), inGame: p.id > 0 }));
  const clubs = D.teams.map((t) => t.code);
  const clubName = new Map(D.teams.map((t) => [t.code, t]));
  const lastRound = Math.max(...G.filter((g) => g.played).map((g) => g.rd));
  const nextRound = Math.min(...G.filter((g) => !g.played).map((g) => g.rd));
  const phaseOf = new Map(D.rounds.map((r) => [r.n, r.phase]));
  const won = (g, home) => (g.hs === null || g.as === null ? null : home ? g.hs > g.as : g.as > g.hs);
  const timeOf = (g) => (g.tip && g.conf ? new Date(g.tip).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Athens' }) : 'TBC');
  const dateOf = (g) => (g.tip ? g.tip.slice(0, 10) : null);
  const nextGame = (club) => G.filter((g) => g.rd >= nextRound && !g.played && (g.home === club || g.away === club)).sort((a, b) => a.rd - b.rd || (a.tip || '').localeCompare(b.tip || ''))[0];

  /* ---------- aggregation (the app's app/utils/stats.ts) ---------- */
  function playerRows(from, to) {
    const acc = new Map();
    const get = (p) => acc.get(p) || (acc.set(p, { gp: 0, sec: 0, pts: 0, reb: 0, ast: 0, stl: 0, to: 0, blk: 0, blka: 0, fd: 0, fc: 0, fgx: 0, ftx: 0, pir: 0, fpt: 0, w: [], l: [], log: [], bands: {} }), acc.get(p));
    for (const l of D.lines) {
      const g = G[l[I.g]];
      if (g.rd < from || g.rd > to || l[I.sec] <= 0) continue;
      const a = get(l[I.p]);
      a.gp++; a.sec += l[I.sec]; a.pts += l[I.pts]; a.reb += l[I.oreb] + l[I.dreb]; a.ast += l[I.ast]; a.stl += l[I.stl]; a.to += l[I.to];
      a.blk += l[I.blk]; a.blka += l[I.blka]; a.fd += l[I.fr]; a.fc += l[I.fc];
      a.fgx += l[I.fga2] - l[I.fgm2] + l[I.fga3] - l[I.fgm3]; a.ftx += l[I.fta] - l[I.ftm];
      a.pir += l[I.pir]; a.fpt += l[I.fpt]; a.log.push(l[I.fpt]);
      (won(g, !!l[I.h]) ? a.w : a.l).push(l[I.fpt]);
    }
    for (const [gi, p, fpt] of D.coachLines) {
      const g = G[gi];
      if (g.rd < from || g.rd > to) continue;
      const a = get(p);
      a.gp++; a.fpt += fpt; a.log.push(fpt);
      (fpt > 0 ? a.w : a.l).push(fpt);
      const band = g.ot > 0 ? (fpt > 0 ? 'W OT' : 'L OT') : ({ 10: 'W 1-10', 20: 'W 11-20', 25: 'W 21+', '-5': 'L 1-10', '-10': 'L 11-20', '-20': 'L 21+' })[fpt];
      a.bands[band] = (a.bands[band] || 0) + 1;
    }
    return acc;
  }

  function teamRows(from, to) {
    const t = new Map(clubs.map((c) => [c, { n: 0, pts: 0, opp: 0, fgm2: 0, fga2: 0, fgm3: 0, fga3: 0, fta: 0, oreb: 0, dreb: 0, ast: 0, to: 0, oOreb: 0, oDreb: 0, oFga: 0, oFta: 0, oTo: 0, poss: 0, oPoss: 0, pace: 0 }]));
    const side = new Map();
    for (const l of D.lines) {
      const g = G[l[I.g]];
      if (g.rd < from || g.rd > to || !g.played) continue;
      const k = `${g.i}:${l[I.h]}`;
      const s = side.get(k) || (side.set(k, { fgm2: 0, fga2: 0, fgm3: 0, fga3: 0, fta: 0, oreb: 0, dreb: 0, ast: 0, to: 0 }), side.get(k));
      for (const f of ['fgm2', 'fga2', 'fgm3', 'fga3', 'fta', 'oreb', 'dreb', 'ast', 'to']) s[f] += l[I[f]];
    }
    const poss = (s) => s.fga2 + s.fga3 - s.oreb + s.to + 0.44 * s.fta;
    for (const g of G) {
      if (g.rd < from || g.rd > to || !g.played) continue;
      const h = side.get(`${g.i}:1`), a = side.get(`${g.i}:0`);
      if (!h || !a) continue;
      for (const [club, me, them, pf, pa] of [[g.home, h, a, g.hs, g.as], [g.away, a, h, g.as, g.hs]]) {
        const r = t.get(club);
        r.n++; r.pts += pf; r.opp += pa;
        for (const f of ['fgm2', 'fga2', 'fgm3', 'fga3', 'fta', 'oreb', 'dreb', 'ast', 'to']) r[f] += me[f];
        r.oOreb += them.oreb; r.oDreb += them.dreb;
        r.poss += poss(me); r.oPoss += poss(them);
        r.pace += (poss(me) * 40) / (40 + 5 * g.ot);
      }
    }
    return clubs.map((c) => {
      const r = t.get(c);
      return {
        club: c, n: r.n,
        ppg: r.pts / r.n, oppg: r.opp / r.n, rpg: (r.oreb + r.dreb) / r.n, orpg: (r.oOreb + r.oDreb) / r.n,
        fg2: (100 * r.fgm2) / r.fga2, fg3: (100 * r.fgm3) / r.fga3, pace: r.pace / r.n,
        ortg: (100 * r.pts) / r.poss, drtg: (100 * r.opp) / r.oPoss, ast100: (100 * r.ast) / r.poss, to100: (100 * r.to) / r.poss,
      };
    });
  }

  /** FPT conceded per game to each position (G/F/C), season so far: the Difficulty view's measure. */
  function allowedByPosition() {
    const sum = new Map(clubs.map((c) => [c, { G: 0, F: 0, C: 0, n: 0 }]));
    const seen = new Set();
    for (const l of D.lines) {
      const g = G[l[I.g]];
      const pos = P[l[I.p]].pos;
      const defending = l[I.h] ? g.away : g.home;
      if (!seen.has(`${g.i}:${defending}`)) { seen.add(`${g.i}:${defending}`); sum.get(defending).n++; }
      if (pos === 'G' || pos === 'F' || pos === 'C') sum.get(defending)[pos] += l[I.fpt];
    }
    return new Map([...sum].map(([c, s]) => [c, { G: s.G / s.n, F: s.F / s.n, C: s.C / s.n }]));
  }

  function standings() {
    const rows = new Map(clubs.map((c) => [c, { club: c, gp: 0, w: 0, l: 0, pf: 0, pa: 0, hw: 0, hl: 0, aw: 0, al: 0, otw: 0, otl: 0, seq: [] }]));
    const rs = G.filter((g) => g.played && phaseOf.get(g.rd) === 'RS').sort((a, b) => a.rd - b.rd);
    for (const g of rs) {
      for (const [club, pf, pa, home] of [[g.home, g.hs, g.as, true], [g.away, g.as, g.hs, false]]) {
        const r = rows.get(club); const w = pf > pa;
        r.gp++; r.pf += pf; r.pa += pa; r[w ? 'w' : 'l']++; r[home ? (w ? 'hw' : 'hl') : (w ? 'aw' : 'al')]++;
        if (g.ot > 0) r[w ? 'otw' : 'otl']++;
        r.seq.push(w ? 'W' : 'L');
      }
    }
    const list = [...rows.values()];
    // EuroLeague tie-break: head-to-head wins among the tied clubs, then head-to-head point difference,
    // then overall point difference, then points scored.
    const byWins = new Map();
    for (const r of list) (byWins.get(r.w) || byWins.set(r.w, []).get(r.w)).push(r);
    for (const group of byWins.values()) {
      if (group.length < 2) continue;
      const set = new Set(group.map((r) => r.club));
      for (const r of group) { r.h2hW = 0; r.h2hD = 0; }
      for (const g of rs) {
        if (!set.has(g.home) || !set.has(g.away)) continue;
        const h = group.find((r) => r.club === g.home), a = group.find((r) => r.club === g.away);
        (g.hs > g.as ? h : a).h2hW++;
        h.h2hD += g.hs - g.as; a.h2hD += g.as - g.hs;
      }
    }
    return list.sort((a, b) => b.w - a.w || (b.h2hW ?? 0) - (a.h2hW ?? 0) || (b.h2hD ?? 0) - (a.h2hD ?? 0) || (b.pf - b.pa) - (a.pf - a.pa) || b.pf - a.pf)
      .map((r) => { let k = 1; while (r.seq[r.seq.length - k - 1] === r.seq.at(-1)) k++; return { ...r, streak: r.seq.length ? `${r.seq.at(-1)}${k}` : '-' }; });
  }

  /* ---------- small pieces ---------- */
  function spark(vals, w = 64, h = 20) {
    if (!vals.length) return '<span class="text-(--muted) text-xs">No games</span>';
    const max = Math.max(...vals, 1), min = Math.min(...vals, 0);
    const xy = vals.map((v, i) => [(i / Math.max(1, vals.length - 1)) * (w - 6) + 3, h - 3 - ((v - min) / (max - min || 1)) * (h - 6)]);
    const last = xy.at(-1);
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Last ${vals.length} FPT: ${vals.join(', ')}"><polyline points="${xy.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#b7a495" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="3" fill="#ff7a1a"/></svg>`;
  }
  const niceTicks = (lo, hi, n = 5) => {
    const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6)); return { ticks: out, step };
  };

  /* ---------- charts (the app's RankedBars.vue / LabelledScatter.vue) ---------- */
  /** Ranked dot plot: one row per club, best first, on an axis fitted to the data (not from zero: these are
   *  levels such as 78-92 points, where bars from zero would all look the same). Values sit in a fixed column. */
  function rankedBars(rows, key, { unit = '', digits = 1, lowerBetter = false, hi = '' } = {}) {
    const sorted = [...rows].sort((a, b) => (lowerBetter ? a[key] - b[key] : b[key] - a[key]));
    const avg = rows.reduce((s, r) => s + r[key], 0) / rows.length;
    const narrow = innerWidth < 640; // phones: a narrower drawing so text keeps its size, club codes instead of names
    const W = narrow ? 340 : 560, L = narrow ? 64 : 150, R = narrow ? 44 : 58, rowH = 22, top = 26, H = top + sorted.length * rowH + 28;
    const lo = Math.min(...sorted.map((r) => r[key])), hiV = Math.max(...sorted.map((r) => r[key]));
    const { step } = niceTicks(lo, hiV, 4);
    const a0 = Math.floor(lo / step) * step, a1 = Math.ceil(hiV / step) * step;
    const ticks = []; for (let v = a0; v <= a1 + 1e-9; v += step) ticks.push(+v.toFixed(6));
    const x = (v) => L + ((v - a0) / (a1 - a0 || 1)) * (W - L - R);
    return `<svg viewBox="0 0 ${W} ${H}" class="w-full h-auto" role="img" aria-label="${esc(unit || key)} by club, ${lowerBetter ? 'lowest' : 'highest'} first; average ${fx(avg, digits)}. Table view below.">
      ${ticks.map((t) => `<line x1="${x(t)}" x2="${x(t)}" y1="${top - 4}" y2="${H - 24}" stroke="#3b2a1f"/><text x="${x(t)}" y="${H - 8}" fill="#b7a495" font-size="12" text-anchor="middle">${t}</text>`).join('')}
      <line x1="${x(avg)}" x2="${x(avg)}" y1="${top - 6}" y2="${H - 24}" stroke="#b7a495" stroke-width="1.5" stroke-dasharray="6 4"/>
      <text x="${x(avg)}" y="${top - 11}" fill="#b7a495" font-size="12" text-anchor="middle">avg ${fx(avg, digits)}</text>
      ${sorted.map((r, i) => {
        const y = top + i * rowH + rowH / 2, v = r[key], on = r.club === hi, dim = hi && !on;
        return `<g${dim ? ' opacity="0.4"' : ''}>
          <title>${esc(clubName.get(r.club)?.name)}: ${fx(v, digits)}${unit} (${i + 1} of ${sorted.length})</title>
          <rect x="0" y="${y - rowH / 2}" width="${W}" height="${rowH}" fill="${on ? '#2a1f18' : 'transparent'}"/>
          <text x="18" y="${y + 4.5}" fill="#b7a495" font-size="12" text-anchor="end">${i + 1}</text>
          <text x="26" y="${y + 4.5}" fill="#f6ede4" font-size="13" ${on ? 'font-weight="700"' : ''}>${esc(narrow ? clubName.get(r.club)?.tv : clubName.get(r.club)?.short || r.club)}</text>
          <line x1="${L}" x2="${x(v)}" y1="${y}" y2="${y}" stroke="#3b2a1f" stroke-width="2"/>
          <circle cx="${x(v)}" cy="${y}" r="${on ? 6.5 : 5}" fill="${on ? '#f6ede4' : '#ff7a1a'}" stroke="#1e1612" stroke-width="2"/>
          <text x="${W - 4}" y="${y + 4.5}" fill="#f6ede4" font-size="13" text-anchor="end" ${on ? 'font-weight="700"' : ''}>${fx(v, digits)}</text>
        </g>`;
      }).join('')}
    </svg>`;
  }

  function scatter(rows, kx, ky, { lx, ly, digits = 1, hi = '', invY = false }) {
    const narrow = innerWidth < 640;
    const W = narrow ? 360 : 640, H = narrow ? 380 : 440, l = 54, r = narrow ? 36 : 20, t = 24, b = 46;
    const xs = rows.map((d) => d[kx]), ys = rows.map((d) => d[ky]);
    const pad = (a) => (Math.max(...a) - Math.min(...a)) * 0.08 || 1;
    const X = niceTicks(Math.min(...xs) - pad(xs), Math.max(...xs) + pad(xs), 5), Y = niceTicks(Math.min(...ys) - pad(ys), Math.max(...ys) + pad(ys), 5);
    const x0 = Math.min(Math.min(...xs) - pad(xs), X.ticks[0]), x1 = Math.max(Math.max(...xs) + pad(xs), X.ticks.at(-1));
    const y0 = Math.min(Math.min(...ys) - pad(ys), Y.ticks[0]), y1 = Math.max(Math.max(...ys) + pad(ys), Y.ticks.at(-1));
    const sx = (v) => l + ((v - x0) / (x1 - x0)) * (W - l - r), sy = (v) => (invY ? t + ((v - y0) / (y1 - y0)) * (H - t - b) : H - b - ((v - y0) / (y1 - y0)) * (H - t - b));
    const ax = xs.reduce((s, v) => s + v, 0) / xs.length, ay = ys.reduce((s, v) => s + v, 0) / ys.length;
    return `<svg viewBox="0 0 ${W} ${H}" class="w-full h-auto" role="img" aria-label="${esc(lx)} against ${esc(ly)} for every club. Table view below.">
      ${X.ticks.map((v) => `<line x1="${sx(v)}" x2="${sx(v)}" y1="${t}" y2="${H - b}" stroke="#3b2a1f"/><text x="${sx(v)}" y="${H - b + 16}" fill="#b7a495" font-size="12" text-anchor="middle">${v}</text>`).join('')}
      ${Y.ticks.map((v) => `<line x1="${l}" x2="${W - r}" y1="${sy(v)}" y2="${sy(v)}" stroke="#3b2a1f"/><text x="${l - 8}" y="${sy(v) + 4}" fill="#b7a495" font-size="12" text-anchor="end">${v}</text>`).join('')}
      <line x1="${sx(ax)}" x2="${sx(ax)}" y1="${t}" y2="${H - b}" stroke="#b7a495" stroke-width="1.5" stroke-dasharray="6 4"/>
      <line x1="${l}" x2="${W - r}" y1="${sy(ay)}" y2="${sy(ay)}" stroke="#b7a495" stroke-width="1.5" stroke-dasharray="6 4"/>
      <text x="${sx(ax) + 4}" y="${t + 10}" fill="#b7a495" font-size="12" font-style="italic">avg ${fx(ax, digits)}</text>
      <text x="${l + 4}" y="${sy(ay) - 6}" fill="#b7a495" font-size="12" font-style="italic">avg ${fx(ay, digits)}</text>
      <text x="${(l + W - r) / 2}" y="${H - 8}" fill="#f6ede4" font-size="12" text-anchor="middle">${esc(lx)} →</text>
      <text x="14" y="${(t + H - b) / 2}" fill="#f6ede4" font-size="12" text-anchor="middle" transform="rotate(-90 14 ${(t + H - b) / 2})">${esc(ly)} ${invY ? '(lower is better) →' : '→'}</text>
      ${rows.map((d) => {
        const cx = sx(d[kx]), cy = sy(d[ky]), on = d.club === hi;
        return `<g${hi && !on ? ' opacity="0.35"' : ''}><title>${esc(clubName.get(d.club)?.name)}: ${esc(lx)} ${fx(d[kx], digits)}, ${esc(ly)} ${fx(d[ky], digits)}</title>
          <circle cx="${cx}" cy="${cy}" r="14" fill="transparent"/>
          <circle cx="${cx}" cy="${cy}" r="${on ? 7 : 5.5}" fill="${on ? '#f6ede4' : '#ff7a1a'}" stroke="#1e1612" stroke-width="2"/>
          <text x="${cx + 9}" y="${cy + 4}" fill="#f6ede4" font-size="12" ${on ? 'font-weight="700"' : ''}>${esc(clubName.get(d.club)?.tv || d.club)}</text></g>`;
      }).join('')}
    </svg>`;
  }

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  Object.assign(window.CxPages, {
    /* ---------- Stats: Players (EFC columns + our extras) and Teams (charts) ---------- */
    stats(H) {
      const { F, $ } = H;
      const sf = { tab: location.hash === '#teams' ? 'teams' : 'players', from: 1, to: lastRound, mode: 'AVG', role: 'ALL', team: '', avail: '', max: 30, min: 0, q: '', active: true, key: 'fpt', dir: -1, limit: 50, range: 'season', hi: '' };
      const rounds = [...new Set(G.filter((g) => g.played).map((g) => g.rd))].sort((a, b) => a - b);
      const COLS = [
        ['fpt', 'FPT', 'Fantasy points: PIR plus 10% on a win'], ['pos', 'Pos', 'Position'], ['team', 'Team', 'Club'], ['next', 'Next', 'Next opponent'], ['avail', 'Availability', 'Latest injury report'],
        ['cr', 'CR', 'Current price in credits'], ['plus', 'Plus', 'Price change since the start of the season'],
        ['vpc', 'FPT/CR', 'FPT per credit'], ['trend', 'Last 5', 'FPT in the last 5 games'], ['gp', 'GP', 'Games played'], ['min', 'MIN', 'Minutes'],
        ['pts', 'PTS', 'Points'], ['reb', 'REB', 'Rebounds'], ['ast', 'AST', 'Assists'], ['stl', 'STL', 'Steals'], ['to', 'TO', 'Turnovers'],
        ['blk', 'BLK', 'Blocks'], ['blka', 'BLKA', 'Shots blocked'], ['fd', 'FD', 'Fouls drawn'], ['fc', 'FC', 'Fouls committed'],
        ['fgx', 'FG miss', 'Missed field goals'], ['ftx', 'FT miss', 'Missed free throws'], ['wfpt', 'W FPT', 'FPT in wins'], ['lfpt', 'L FPT', 'FPT in losses'],
      ];
      const BANDS = ['W 1-10', 'W 11-20', 'W 21+', 'W OT', 'L 1-10', 'L 11-20', 'L 21+', 'L OT'];
      const HC_COLS = [...COLS.filter(([k]) => ['fpt', 'pos', 'team', 'next', 'cr', 'plus', 'vpc', 'trend', 'gp'].includes(k)), ...BANDS.map((b) => [`band:${b}`, b, `${b.startsWith('W') ? 'Wins' : 'Losses'} ${b.slice(2) === 'OT' ? 'in overtime' : `by ${b.slice(2)} points`}`])];
      const numeric = (k) => !['pos', 'team', 'next', 'avail', 'trend', 'name'].includes(k);

      function rowsFor() {
        const agg = playerRows(sf.from, sf.to);
        const per = (a, v) => (sf.mode === 'AVG' ? (a.gp ? v / a.gp : null) : v);
        return P.filter((p) => p.inGame && (!sf.active || p.active) && p.price !== null).map((p) => {
          const a = agg.get(p.i) || { gp: 0, sec: 0, log: [], w: [], l: [], bands: {} };
          const avg = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null);
          const fptAvg = a.gp ? a.fpt / a.gp : null;
          const hc = p.pos === 'HC';
          const row = {
            p, gp: a.gp, cr: p.price, plus: p.plus, fpt: per(a, a.fpt ?? 0), vpc: fptAvg === null ? null : fptAvg / p.price,
            min: hc ? null : per(a, a.sec / 60), trend: a.log.slice(-5), wfpt: avg(a.w), lfpt: avg(a.l), bands: a.bands,
          };
          for (const k of ['pts', 'reb', 'ast', 'stl', 'to', 'blk', 'blka', 'fd', 'fc', 'fgx', 'ftx']) row[k] = hc ? null : per(a, a[k] ?? 0);
          const ng = nextGame(p.team);
          row.next = ng ? { opp: ng.home === p.team ? ng.away : ng.home, home: ng.home === p.team, rd: ng.rd, turn: ng.turn } : null;
          return row;
        }).filter((r) =>
          (sf.role === 'ALL' || r.p.pos === sf.role) && (!sf.team || r.p.team === sf.team) && (!sf.avail || r.p.av === sf.avail) && r.cr <= sf.max && r.gp >= sf.min &&
          (!sf.q || `${r.p.firstName} ${r.p.last}`.toLowerCase().includes(sf.q)));
      }

      function playersPanel() {
        return `
          <div class="slab">
            <details class="group border-b border-(--line)" ${innerWidth >= 768 ? 'open' : ''}>
            <summary class="md:hidden list-none cursor-pointer flex items-center justify-between px-3 min-h-12 display font-bold text-lg">Filters<span aria-hidden="true" class="text-(--muted) group-open:rotate-180 transition-transform">▾</span></summary>
            <div class="p-3 md:p-4 grid gap-3">
              <div class="flex flex-wrap gap-3 items-end">
                <label class="grid gap-1 text-xs font-bold uppercase tracking-wider text-(--muted)">From
                  <select id="sfrom" class="field !w-auto normal-case tracking-normal text-base font-normal text-(--text)">${rounds.map((r) => `<option value="${r}" ${r === sf.from ? 'selected' : ''}>Round ${r}</option>`).join('')}</select></label>
                <label class="grid gap-1 text-xs font-bold uppercase tracking-wider text-(--muted)">To
                  <select id="sto" class="field !w-auto normal-case tracking-normal text-base font-normal text-(--text)">${rounds.map((r) => `<option value="${r}" ${r === sf.to ? 'selected' : ''}>Round ${r}</option>`).join('')}</select></label>
                <div class="grid gap-1"><span class="text-xs font-bold uppercase tracking-wider text-(--muted)" id="mode-l">Stats type</span>
                  <div class="flex gap-1" role="group" aria-labelledby="mode-l">${['AVG', 'TOT'].map((m) => `<button class="chip tag px-4" data-mode="${m}" aria-pressed="${m === sf.mode}" title="${m === 'AVG' ? 'Per game' : 'Totals'}">${m}</button>`).join('')}</div></div>
                <div class="grid gap-1"><span class="text-xs font-bold uppercase tracking-wider text-(--muted)" id="role-l">Role</span>
                  <div class="flex gap-1" role="group" aria-labelledby="role-l">${['ALL', 'G', 'F', 'C', 'HC'].map((r) => `<button class="chip tag px-3" data-role="${r}" aria-pressed="${r === sf.role}">${r === 'ALL' ? 'All' : r}</button>`).join('')}</div></div>
                <label class="grid gap-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Club
                  <select id="steam" class="field !w-auto normal-case tracking-normal text-base font-normal text-(--text)"><option value="">All clubs</option>${D.teams.map((t) => `<option value="${t.code}">${esc(t.short)}</option>`).join('')}</select></label>
                <label class="grid gap-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Availability
                  <select id="savail" class="field !w-auto normal-case tracking-normal text-base font-normal text-(--text)"><option value="">All statuses</option>${F.AVAIL_KEYS.map((k) => `<option value="${k}">${F.AVAIL[k].label}</option>`).join('')}</select></label>
              </div>
              <div class="flex flex-wrap gap-3 items-center">
                <label class="sr-only" for="sq">Search players</label>
                <input id="sq" class="field md:!w-64" type="search" placeholder="Search by name" autocomplete="off">
                <label class="flex items-center gap-2 text-sm text-(--muted)">Max credits <input id="smax" type="range" min="4" max="30" step="0.5" value="${sf.max}" class="w-28 accent-(--orange)"><output id="smaxo" class="num text-lg text-(--text) w-10">${fx(sf.max)}</output></label>
                <label class="flex items-center gap-2 text-sm text-(--muted)">Min games <select id="smin" class="field !w-auto !min-h-10 text-(--text)">${[0, 1, 3, 5, 10].map((n) => `<option value="${n}" ${n === sf.min ? 'selected' : ''}>${n || 'Any'}</option>`).join('')}</select></label>
                <label class="flex items-center gap-2 text-sm text-(--muted) min-h-11 cursor-pointer"><input id="sact" type="checkbox" ${sf.active ? 'checked' : ''} class="w-4 h-4 accent-(--orange)"> Active players only</label>
                <button id="sreset" class="ml-auto text-sm text-(--orange) underline underline-offset-4 min-h-11 cursor-pointer">Reset filters</button>
                <span id="count" class="text-sm text-(--muted)" aria-live="polite"></span>
              </div>
            </div>
            </details>
            <div class="relative overflow-x-auto scroll-x max-h-[72vh]">
              <table class="w-full text-sm border-collapse">
                <caption class="sr-only">Player stats. Select a column heading to sort.</caption>
                <thead id="shead" class="sticky top-0 z-20 bg-(--panel)"></thead>
                <tbody id="sbody"></tbody>
              </table>
            </div>
            <div class="p-3 flex items-center justify-between gap-3 border-t border-(--line)">
              <p class="text-xs text-(--muted)">FPT = PIR plus 10% of |PIR| on a win (coaches: their result band). Plus = price change since the start of the season. Rounds ${rounds[0]}–${lastRound} played so far.</p>
              <button id="smore" class="btn btn-ghost !min-h-10 text-sm shrink-0">Show 50 more</button>
            </div>
          </div>`;
      }

      function drawTable() {
        const cols = sf.role === 'HC' ? HC_COLS : COLS;
        const getv = (r, k) => (k === 'name' ? r.p.last : k === 'pos' ? r.p.pos : k === 'team' ? r.p.team : k === 'avail' ? F.AVAIL_KEYS.indexOf(r.p.av) : k.startsWith('band:') ? r.bands[k.slice(5)] || 0 : r[k]);
        $('#shead').innerHTML = `<tr class="text-left text-(--muted)">
          <th scope="col" class="hidden md:table-cell px-3 py-2 font-semibold w-10">#</th>
          <th scope="col" class="px-2 py-2 font-semibold sticky left-0 bg-(--panel) z-10" aria-sort="${sf.key === 'name' ? (sf.dir < 0 ? 'descending' : 'ascending') : 'none'}"><button data-sort="name" class="inline-flex items-center gap-1 min-h-9 cursor-pointer hover:text-(--text) ${sf.key === 'name' ? 'text-(--orange)' : ''}">Player</button></th>
          ${cols.map(([k, label, title]) => {
            const sorted = sf.key === k, al = numeric(k) ? 'text-right' : '';
            const hl = k === 'fpt' ? 'bg-(--panel-2)' : '';
            if (k === 'trend' || k === 'next') return `<th scope="col" class="px-2 py-2 font-semibold whitespace-nowrap ${hl}"><abbr title="${esc(title)}" class="no-underline">${label}</abbr></th>`;
            return `<th scope="col" class="px-2 py-2 font-semibold whitespace-nowrap ${al} ${hl}" aria-sort="${sorted ? (sf.dir < 0 ? 'descending' : 'ascending') : 'none'}">
              <button data-sort="${k}" title="${esc(title)}" class="inline-flex items-center gap-1 min-h-9 cursor-pointer hover:text-(--text) ${sorted ? 'text-(--orange)' : ''}">${label}<span aria-hidden="true" class="w-2">${sorted ? (sf.dir < 0 ? '↓' : '↑') : ''}</span></button></th>`;
          }).join('')}</tr>`;
        let list = rowsFor();
        list.sort((a, b) => { const x = getv(a, sf.key) ?? -1e9, y = getv(b, sf.key) ?? -1e9; return (x > y ? 1 : x < y ? -1 : 0) * sf.dir || b.fpt - a.fpt; });
        $('#count').textContent = `${list.length} ${sf.role === 'HC' ? 'coaches' : 'players'}`;
        $('#smore').hidden = list.length <= sf.limit;
        if (!list.length) { $('#sbody').innerHTML = `<tr><td colspan="${cols.length + 2}" class="px-4 py-8 text-center text-(--muted)">No players match these filters. Clear the search or raise the max credits.</td></tr>`; return; }
        const td = 'px-2 py-1.5 whitespace-nowrap';
        $('#sbody').innerHTML = list.slice(0, sf.limit).map((r, i) => {
          const p = r.p;
          const cell = (k) => {
            if (k.startsWith('band:')) return `<td class="${td} text-right tabular-nums">${r.bands[k.slice(5)] || '–'}</td>`;
            switch (k) {
              case 'pos': return `<td class="${td} display font-bold text-(--orange)">${p.pos}</td>`;
              case 'team': return `<td class="${td}"><span class="flex items-center gap-1.5">${F.crest(p.team, 'w-5 h-5 object-contain')}${esc(clubName.get(p.team)?.tv || p.team)}</span></td>`;
              case 'next': return `<td class="${td}">${r.next ? `<span class="display font-bold">${r.next.home ? 'v' : '@'} ${esc(clubName.get(r.next.opp)?.tv)}</span> <span class="text-xs text-(--muted)">T${r.next.turn}</span>` : '–'}</td>`;
              case 'avail': return `<td class="${td}">${p.pos === 'HC' ? '' : F.availBar(p.av, { compact: true })}</td>`;
              case 'trend': return `<td class="${td}">${spark(r.trend)}</td>`;
              case 'cr': return `<td class="${td} text-right tabular-nums">${fx(r.cr)}</td>`;
              case 'plus': return `<td class="${td} text-right tabular-nums ${r.plus > 0 ? 'text-(--good)' : r.plus < 0 ? 'text-(--bad)' : 'text-(--muted)'}">${r.plus > 0 ? '+' : ''}${fx(r.plus)}</td>`;
              case 'fpt': return `<td class="${td} text-right num text-lg bg-(--panel-2)/60 ${sf.mode === 'AVG' && r.fpt >= 15 ? 'text-(--orange)' : ''}">${fx(r.fpt)}</td>`;
              case 'vpc': return `<td class="${td} text-right tabular-nums">${fx(r.vpc, 2)}</td>`;
              case 'gp': return `<td class="${td} text-right tabular-nums">${r.gp}</td>`;
              default: return `<td class="${td} text-right tabular-nums">${fx(r[k])}</td>`;
            }
          };
          return `<tr class="border-t border-(--line) hover:bg-(--panel-2)/60">
            <td class="hidden md:table-cell px-3 py-1.5 text-(--muted) tabular-nums">${i + 1}</td>
            <th scope="row" class="${td} font-normal sticky left-0 bg-(--panel) z-10"><button data-player="${esc(p.code)}" class="flex items-center gap-2 text-left cursor-pointer hover:text-(--orange) min-h-9">${F.headshot({ img: p.img, first: p.firstName, last: p.last }, 'w-8 h-8 rounded-full object-cover object-top bg-(--panel-2) shrink-0')}<span class="font-semibold">${esc(p.short)}</span></button></th>
            ${cols.map(([k]) => cell(k)).join('')}</tr>`;
        }).join('');
      }

      const CHARTS = [
        ['ppg', 'Points per game', 'bars', {}], ['oppg', "Opponents' points per game", 'bars', { lowerBetter: true }],
        ['rpg', 'Rebounds per game', 'bars', {}], ['orpg', "Opponents' rebounds per game", 'bars', { lowerBetter: true }],
        ['fg2', '2-point field goal %', 'bars', { unit: '%' }], ['fg3', '3-point field goal %', 'bars', { unit: '%' }],
        ['fg2|fg3', '2FG% against 3FG%', 'scatter', { lx: '2FG%', ly: '3FG%' }],
        ['pace', 'Pace (possessions per 40 minutes)', 'bars', {}],
        ['ortg', 'Offensive rating (points per 100 possessions)', 'bars', {}], ['drtg', 'Defensive rating (points allowed per 100 possessions)', 'bars', { lowerBetter: true }],
        ['ortg|drtg', 'Offensive rating against defensive rating (better at both ends: top right)', 'scatter', { lx: 'Offensive rating', ly: 'Defensive rating', invY: true }],
        ['ast100', 'Assists per 100 possessions', 'bars', {}], ['to100', 'Turnovers per 100 possessions', 'bars', { lowerBetter: true }],
      ];
      function teamsPanel() {
        const n = { season: null, 10: 10, 5: 5, 3: 3 }[sf.range];
        const from = n ? Math.max(1, lastRound - n + 1) : 1;
        const rows = teamRows(from, lastRound).filter((r) => r.n > 0);
        const tableView = (key, label) => {
          const ks = key.split('|');
          const sorted = [...rows].sort((a, b) => b[ks[0]] - a[ks[0]]);
          return `<details class="mt-2"><summary class="cursor-pointer text-sm text-(--muted) hover:text-(--text) min-h-9 inline-flex items-center">Table view</summary>
            <table class="w-full text-sm mt-2"><caption class="sr-only">${esc(label)}</caption><thead><tr class="text-left text-(--muted)"><th scope="col" class="py-1">#</th><th scope="col">Club</th>${ks.map((k) => `<th scope="col" class="text-right">${esc(CHARTS.find((c) => c[0] === k)?.[1] || k)}</th>`).join('')}<th scope="col" class="text-right">Games</th></tr></thead>
            <tbody>${sorted.map((r, i) => `<tr class="border-t border-(--line)"><td class="py-1 tabular-nums">${i + 1}</td><th scope="row" class="font-normal text-left">${esc(clubName.get(r.club)?.short)}</th>${ks.map((k) => `<td class="text-right tabular-nums">${fx(r[k])}</td>`).join('')}<td class="text-right tabular-nums">${r.n}</td></tr>`).join('')}</tbody></table></details>`;
        };
        return `
          <div class="flex flex-wrap items-end gap-4 mb-5">
            <div class="grid gap-1"><span class="text-xs font-bold uppercase tracking-wider text-(--muted)" id="range-l">Games</span>
              <div class="flex gap-1" role="group" aria-labelledby="range-l">${[['season', 'Season'], ['10', 'Last 10'], ['5', 'Last 5'], ['3', 'Last 3']].map(([k, l]) => `<button class="chip tag px-4" data-range="${k}" aria-pressed="${k === sf.range}">${l}</button>`).join('')}</div></div>
            <label class="grid gap-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Highlight a club
              <select id="shi" class="field !w-auto normal-case tracking-normal text-base font-normal text-(--text)"><option value="">None</option>${D.teams.map((t) => `<option value="${t.code}" ${t.code === sf.hi ? 'selected' : ''}>${esc(t.short)}</option>`).join('')}</select></label>
            <p class="text-sm text-(--muted) ml-auto max-w-[46ch]">Rounds ${from}–${lastRound}, from our own box scores. Possessions = FGA − offensive rebounds + turnovers + 0.44 × FTA. Dashed lines mark the average.</p>
          </div>
          <div class="grid gap-4 xl:grid-cols-2">${CHARTS.map(([key, label, kind, o]) => `
            <section class="slab p-4" aria-labelledby="ch-${key.replace('|', '-')}">
              <h2 id="ch-${key.replace('|', '-')}" class="display font-bold text-xl leading-tight">${esc(label)}</h2>
              <p class="text-xs text-(--muted) mb-2">${kind === 'scatter' ? 'Dashed lines mark the averages' : o.lowerBetter ? 'Lowest first: lower is better. Dashed line marks the average' : 'Highest first. Dashed line marks the average'}</p>
              ${kind === 'bars' ? rankedBars(rows, key, { ...o, hi: sf.hi }) : scatter(rows, ...key.split('|'), { ...o, hi: sf.hi })}
              ${tableView(key, label)}
            </section>`).join('')}</div>`;
      }

      function draw() {
        $('#main').innerHTML = `
          <div class="mx-auto max-w-[1400px] px-4 md:px-6 py-8">
            <div class="flex flex-wrap items-end justify-between gap-4 mb-5">
              <div>
                <h1 class="display font-bold text-4xl md:text-5xl">Stats</h1>
                <p class="text-(--muted)">EuroLeague ${esc(D.season)}, after Round ${lastRound}.</p>
              </div>
              <div role="tablist" aria-label="Stats views" class="flex gap-1">
                ${[['players', 'Players'], ['teams', 'Teams']].map(([k, l]) => `<button role="tab" id="tab-${k}" aria-controls="panel-${k}" aria-selected="${k === sf.tab}" tabindex="${k === sf.tab ? 0 : -1}" data-tab="${k}" class="chip tag px-5 !min-h-11 text-lg">${l}</button>`).join('')}
              </div>
            </div>
            <div role="tabpanel" id="panel-${sf.tab}" aria-labelledby="tab-${sf.tab}">${sf.tab === 'players' ? playersPanel() : teamsPanel()}</div>
          </div>`;
        document.querySelectorAll('[data-tab]').forEach((b) => {
          b.addEventListener('click', () => { sf.tab = b.dataset.tab; history.replaceState(null, '', sf.tab === 'teams' ? '#teams' : location.pathname + location.search); draw(); $(`#tab-${sf.tab}`).focus(); });
          b.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { sf.tab = sf.tab === 'players' ? 'teams' : 'players'; draw(); $(`#tab-${sf.tab}`).focus(); } });
        });
        if (sf.tab === 'teams') {
          document.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { sf.range = b.dataset.range; draw(); $(`[data-range="${sf.range}"]`).focus(); }));
          $('#shi').addEventListener('change', (e) => { sf.hi = e.target.value; draw(); $('#shi').focus(); });
          return;
        }
        const re = () => { sf.limit = 50; drawTable(); };
        $('#sfrom').addEventListener('change', (e) => { sf.from = +e.target.value; if (sf.from > sf.to) { sf.to = sf.from; $('#sto').value = sf.to; } re(); });
        $('#sto').addEventListener('change', (e) => { sf.to = +e.target.value; if (sf.to < sf.from) { sf.from = sf.to; $('#sfrom').value = sf.from; } re(); });
        $('#steam').addEventListener('change', (e) => { sf.team = e.target.value; re(); });
        $('#savail').addEventListener('change', (e) => { sf.avail = e.target.value; re(); });
        $('#sq').addEventListener('input', (e) => { sf.q = e.target.value.toLowerCase(); re(); });
        $('#smax').addEventListener('input', (e) => { sf.max = +e.target.value; $('#smaxo').textContent = fx(sf.max); re(); });
        $('#smin').addEventListener('change', (e) => { sf.min = +e.target.value; re(); });
        $('#sact').addEventListener('change', (e) => { sf.active = e.target.checked; re(); });
        $('#smore').addEventListener('click', () => { sf.limit += 50; drawTable(); });
        $('#sreset').addEventListener('click', () => { Object.assign(sf, { from: 1, to: lastRound, mode: 'AVG', role: 'ALL', team: '', avail: '', max: 30, min: 0, q: '', active: true, key: 'fpt', dir: -1 }); draw(); });
        document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { sf.mode = b.dataset.mode; document.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); re(); }));
        document.querySelectorAll('[data-role]').forEach((b) => b.addEventListener('click', () => { sf.role = b.dataset.role; if (sf.key.startsWith('band:') || (sf.role === 'HC' && !HC_COLS.some(([k]) => k === sf.key))) sf.key = 'fpt'; document.querySelectorAll('[data-role]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); re(); }));
        $('#shead').addEventListener('click', (e) => {
          const b = e.target.closest('[data-sort]'); if (!b) return;
          const k = b.dataset.sort;
          sf.dir = sf.key === k ? -sf.dir : (['name', 'team', 'pos'].includes(k) ? 1 : -1);
          sf.key = k; drawTable(); $(`[data-sort="${k}"]`).focus();
        });
        drawTable();
      }
      draw();
    },

    /* ---------- Schedule: Games (Rounds strip, Turns, key players) and Difficulty (FPT allowed by position) ---------- */
    schedule(H) {
      const { F, $ } = H;
      const st = { tab: location.hash === '#difficulty' ? 'difficulty' : 'games', round: nextRound, pos: 'G' };
      const agg = playerRows(1, lastRound);
      const avgOf = (p) => { const a = agg.get(p.i); return a && a.gp ? a.fpt / a.gp : 0; };
      const allowed = allowedByPosition();
      // Played: the 3 best FPT of that game for the side. Upcoming: the 3 best season averages of the club.
      const keyPlayers = (club, g) => (g.played
        ? D.lines.filter((x) => x[I.g] === g.i && !!x[I.h] === (club === g.home)).sort((a, b) => b[I.fpt] - a[I.fpt]).slice(0, 3).map((x) => P[x[I.p]])
        : P.filter((p) => p.inGame && p.active && p.team === club && p.pos !== 'HC').sort((a, b) => avgOf(b) - avgOf(a)).slice(0, 3)).map((p) => {
        const l = g.played ? D.lines.find((x) => x[I.g] === g.i && x[I.p] === p.i) : null;
        return `<li class="flex items-center gap-2 bg-(--ink) px-2 py-1.5">${F.headshot({ img: p.img, first: p.firstName, last: p.last }, 'w-8 h-8 rounded-full object-cover object-top bg-(--panel-2) shrink-0')}
          <span class="flex-1 truncate text-sm">${esc(p.short)}</span><span class="num text-lg">${l ? fx(l[I.fpt]) : fx(avgOf(p))}</span><span class="text-[11px] text-(--muted) w-12">${l ? 'FPT' : 'avg FPT'}</span></li>`;
      }).join('');
      const bug = (g) => {
        const hw = g.played ? g.hs > g.as : null;
        const side = (c, w, right) => `<span class="flex items-center gap-3 min-w-0 ${right ? 'flex-row-reverse text-right' : ''}">${F.crest(c, 'w-9 h-9 object-contain shrink-0')}<span class="display font-bold text-lg leading-tight truncate ${w === false ? 'text-(--muted)' : ''}">${esc(clubName.get(c)?.short || c)}</span></span>`;
        const mid = g.played
          ? `<span class="num text-2xl">${g.hs}<span class="text-(--muted) mx-1">-</span>${g.as}</span><span class="block text-[11px] text-(--muted)">Final${g.ot ? ` · ${g.ot > 1 ? `${g.ot}OT` : 'OT'}` : ''}</span>`
          : `<span class="num text-2xl">${timeOf(g)}</span><span class="block text-[11px] text-(--muted)">${dateOf(g) ? F.fmtDate(dateOf(g), { weekday: 'short', day: 'numeric' }) : ''}</span>`;
        return `<li class="bg-(--panel) border-l-4 ${g.played ? 'border-(--line)' : 'border-(--orange)'} px-3 py-2">
          <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-3">${side(g.home, hw === null ? null : hw, false)}<span class="text-center min-w-20 bg-(--ink) px-2 py-1">${mid}</span>${side(g.away, hw === null ? null : !hw, true)}</div>
          <details class="group"><summary class="cursor-pointer text-sm text-(--muted) hover:text-(--text) py-1 list-none flex items-center justify-center min-h-9"><span class="group-open:hidden">Show key players</span><span class="hidden group-open:inline">Hide key players</span></summary>
            <div class="grid grid-cols-2 gap-3 pt-1 pb-1"><ul class="grid gap-1">${keyPlayers(g.home, g)}</ul><ul class="grid gap-1">${keyPlayers(g.away, g)}</ul></div></details></li>`;
      };
      function gamesPanel() {
        const games = G.filter((g) => g.rd === st.round).sort((a, b) => a.turn - b.turn || (a.tip || '').localeCompare(b.tip || ''));
        const turns = [...new Set(games.map((g) => g.turn))];
        return `
          <nav aria-label="Rounds" class="flex gap-1 overflow-x-auto scroll-x pb-2 mb-6">${D.rounds.map((r) => `<button class="chip shrink-0 tag px-3 ${r.n < nextRound ? 'text-(--muted)' : ''}" data-round="${r.n}" aria-pressed="${r.n === st.round}" aria-label="${esc(r.name)}">${r.phase === 'RS' ? `R${r.n}` : esc(r.phase)}${r.phase !== 'RS' ? ` ${r.n}` : ''}</button>`).join('')}</nav>
          ${turns.map((t) => { const list = games.filter((g) => g.turn === t); return `
            <section class="mb-8" aria-labelledby="turn-${t}">
              <h2 id="turn-${t}" class="flex items-baseline gap-3 mb-3"><span class="display font-bold text-2xl">Turn ${t}</span><span class="text-(--muted)">${dateOf(list[0]) ? F.fmtDate(dateOf(list[0]), { weekday: 'long', day: 'numeric', month: 'long' }) : 'Date to be confirmed'}</span></h2>
              <ul class="grid gap-2">${list.map(bug).join('')}</ul>
            </section>`; }).join('') || '<p class="text-(--muted)">No games in this Round.</p>'}`;
      }
      function difficultyPanel() {
        const ahead = D.rounds.map((r) => r.n).filter((n) => n >= nextRound).slice(0, 5);
        const vals = clubs.map((c) => allowed.get(c)[st.pos]).sort((a, b) => a - b);
        const league = vals.reduce((s, v) => s + v, 0) / vals.length;
        // Diverging red (hard) to blue (easy) around a neutral middle; every cell also shows its number.
        const BANDS = [
          ['Very hard', 'bg-[#8f2f1f] text-(--text)'], ['Hard', 'bg-[#55291f] text-(--text)'], ['Average', 'bg-(--panel-2) text-(--text)'],
          ['Easy', 'bg-[#1f4462] text-(--text)'], ['Very easy', 'bg-[#2d6a99] text-(--text)'],
        ];
        const band = (v) => BANDS[Math.min(4, Math.floor((vals.filter((x) => x < v).length / vals.length) * 5))];
        const rows = clubs.map((c) => {
          const cells = ahead.map((rd) => { const g = G.find((x) => x.rd === rd && (x.home === c || x.away === c)); if (!g) return null; const o = g.home === c ? g.away : g.home; return { o, home: g.home === c, v: allowed.get(o)[st.pos] }; });
          const got = cells.filter(Boolean);
          return { c, cells, run: got.reduce((s, x) => s + x.v, 0) / Math.max(1, got.length) };
        }).sort((a, b) => b.run - a.run);
        const posName = { G: 'guards', F: 'forwards', C: 'centers' }[st.pos];
        return `
          <div class="flex flex-wrap items-end justify-between gap-4 mb-5">
            <div class="grid gap-1"><span class="text-xs font-bold uppercase tracking-wider text-(--muted)" id="dpos-l">Position</span>
              <div class="flex gap-1" role="group" aria-labelledby="dpos-l">${[['G', 'Guards'], ['F', 'Forwards'], ['C', 'Centers']].map(([k, l]) => `<button class="chip tag px-4" data-dpos="${k}" aria-pressed="${k === st.pos}">${l}</button>`).join('')}</div></div>
            <p class="text-sm text-(--muted) max-w-[60ch]">Each cell is the opponent and the FPT it allows per game to ${posName} this season (league average ${fx(league)}). More allowed = an easier game for your ${posName}.</p>
          </div>
          <section aria-labelledby="easy-h" class="mb-8">
            <h2 id="easy-h" class="display font-bold text-2xl mb-3">Easiest runs for ${posName}, Rounds ${ahead[0]} to ${ahead.at(-1)}</h2>
            <ol class="grid gap-2 md:grid-cols-3">${rows.slice(0, 3).map((r, i) => `
              <li class="flex items-center gap-3 bg-(--panel) border-l-4 border-(--orange) px-3 py-2.5">
                <span class="num text-3xl text-(--orange) w-6">${i + 1}</span>${F.crest(r.c, 'w-9 h-9 object-contain')}
                <span class="min-w-0 flex-1"><span class="block display font-bold text-lg truncate">${esc(clubName.get(r.c)?.short)}</span><span class="block text-xs text-(--muted)">Opponents allow ${fx(r.run)} FPT per game to ${posName}</span></span>
              </li>`).join('')}</ol>
          </section>
          <section aria-labelledby="grid-h">
            <div class="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <h2 id="grid-h" class="display font-bold text-2xl">Fixture difficulty for ${posName}</h2>
              <ul class="text-sm text-(--muted) flex flex-wrap gap-3">${BANDS.map(([l, cls]) => `<li class="inline-flex items-center gap-1.5"><span class="w-3 h-3 ${cls}" aria-hidden="true"></span>${l}</li>`).join('')}<li>@ = away</li></ul>
            </div>
            <div class="slab relative overflow-x-auto scroll-x">
              <table class="w-full text-sm border-collapse">
                <caption class="sr-only">Opponents of each club in the next ${ahead.length} Rounds, with the FPT each allows per game to ${posName}</caption>
                <thead><tr class="text-left text-(--muted)"><th scope="col" class="px-3 py-2 font-semibold sticky left-0 bg-(--panel)">Club</th>
                  ${ahead.map((rd) => `<th scope="col" class="px-1 py-2 font-semibold text-center display text-base">R${rd}</th>`).join('')}
                  <th scope="col" class="px-3 py-2 font-semibold text-right">Run average</th></tr></thead>
                <tbody>${rows.map(({ c, cells, run }) => `
                  <tr class="border-t border-(--line)">
                    <th scope="row" class="px-3 py-1.5 font-normal sticky left-0 bg-(--panel)"><span class="flex items-center gap-2 whitespace-nowrap">${F.crest(c, 'w-6 h-6 object-contain')}<span class="display font-bold text-base">${esc(clubName.get(c)?.short)}</span></span></th>
                    ${cells.map((x) => { if (!x) return '<td class="px-1 text-center text-(--muted)">–</td>'; const [l, cls] = band(x.v); return `<td class="px-1 py-1"><span class="block text-center py-1 min-w-16 ${cls}"><span class="display font-bold block leading-tight">${x.home ? '' : '@'}${esc(clubName.get(x.o)?.tv)}</span><span class="text-[11px] tabular-nums">${fx(x.v)}</span><span class="sr-only">, ${l.toLowerCase()}</span></span></td>`; }).join('')}
                    <td class="px-3 text-right num text-lg">${fx(run)}</td></tr>`).join('')}</tbody>
              </table>
            </div>
          </section>`;
      }
      function draw() {
        $('#main').innerHTML = `
          <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
            <div class="flex flex-wrap items-end justify-between gap-4 mb-5">
              <h1 class="display font-bold text-4xl md:text-5xl">Schedule</h1>
              <div role="tablist" aria-label="Schedule views" class="flex gap-1">${[['games', 'Games'], ['difficulty', 'Difficulty']].map(([k, l]) => `<button role="tab" id="tab-${k}" aria-controls="panel-${k}" aria-selected="${k === st.tab}" tabindex="${k === st.tab ? 0 : -1}" data-tab="${k}" class="chip tag px-5 !min-h-11 text-lg">${l}</button>`).join('')}</div>
            </div>
            <div role="tabpanel" id="panel-${st.tab}" aria-labelledby="tab-${st.tab}">${st.tab === 'games' ? gamesPanel() : difficultyPanel()}</div>
          </div>`;
        document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { st.tab = b.dataset.tab; history.replaceState(null, '', st.tab === 'difficulty' ? '#difficulty' : location.pathname + location.search); draw(); $(`#tab-${st.tab}`).focus(); }));
        document.querySelectorAll('[data-round]').forEach((b) => b.addEventListener('click', () => { st.round = +b.dataset.round; draw(); $(`[data-round="${st.round}"]`).focus(); }));
        document.querySelectorAll('[data-dpos]').forEach((b) => b.addEventListener('click', () => { st.pos = b.dataset.dpos; draw(); $(`[data-dpos="${st.pos}"]`).focus(); }));
        $('[data-round][aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
      }
      draw();
    },

    /* ---------- Lineups: the current Round, expected starters by price ---------- */
    lineups(H) {
      const { F, $ } = H;
      const games = G.filter((g) => g.rd === nextRound).sort((a, b) => a.turn - b.turn || (a.tip || '').localeCompare(b.tip || ''));
      let sel = games.find((g) => g.code === location.hash.slice(1)) || games[0];
      const ORDER = { G: 0, F: 1, C: 2 };
      const split = (club) => {
        const roster = P.filter((p) => p.inGame && p.active && p.team === club && p.pos !== 'HC' && p.price !== null).sort((a, b) => b.price - a.price);
        const starters = [];
        for (const [pos, n] of [['G', 2], ['F', 2], ['C', 1]]) starters.push(...roster.filter((p) => p.pos === pos && p.av !== 'OUT').slice(0, n));
        return { starters, bench: roster.filter((p) => !starters.includes(p)).sort((a, b) => ORDER[a.pos] - ORDER[b.pos] || b.price - a.price) };
      };
      const row = (p) => `<li><button data-player="${esc(p.code)}" class="w-full grid grid-cols-[auto_1fr_auto] items-center gap-x-3 bg-(--panel) hover:bg-(--panel-2) px-3 py-2 text-left cursor-pointer min-h-14">
        <span class="w-8 h-8 grid place-items-center display font-extrabold bg-(--panel-2) text-(--orange)" aria-label="${F.POS_NAME[p.pos]}">${p.pos}</span>
        <span class="min-w-0"><span class="block display font-bold text-lg leading-tight uppercase truncate">${esc(p.last)}</span>${F.availBar(p.av, { compact: true })}</span>
        <span class="num text-xl">${fx(p.price)}<span class="text-xs not-italic font-semibold text-(--muted) ml-0.5">cr</span></span></button></li>`;
      const side = (c, right) => { const { starters, bench } = split(c); return `
        <section aria-labelledby="side-${c}" class="min-w-0">
          <h3 id="side-${c}" class="flex items-center gap-2 mb-3 ${right ? 'sm:flex-row-reverse sm:text-right' : ''}">${F.crest(c, 'w-8 h-8 object-contain')}<span class="display font-bold text-2xl">${esc(clubName.get(c)?.short)}</span></h3>
          <h4 class="text-xs font-bold uppercase tracking-wider text-(--muted) mb-1.5">Starting five</h4><ul class="grid gap-1.5 mb-5">${starters.map(row).join('')}</ul>
          <h4 class="text-xs font-bold uppercase tracking-wider text-(--muted) mb-1.5">Bench</h4><ul class="grid gap-1.5">${bench.map(row).join('')}</ul>
        </section>`; };
      function draw() {
        const turns = [...new Set(games.map((g) => g.turn))];
        $('#main').innerHTML = `
          <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8">
            <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
              <h1 class="display font-bold text-4xl md:text-5xl">Lineups <span class="text-(--muted)">Round ${nextRound}</span></h1>
              <p class="text-sm text-(--muted) max-w-[52ch]">Expected starters are each club's most valuable available players per position. Bars show the latest injury report.</p>
            </div>
            <nav aria-label="Round ${nextRound} games" class="flex gap-4 overflow-x-auto scroll-x pb-3 mb-6">${turns.map((t) => { const list = games.filter((g) => g.turn === t); return `
              <div class="shrink-0"><p class="text-xs font-bold uppercase tracking-wider text-(--muted) mb-1.5">Turn ${t}${dateOf(list[0]) ? ` · ${F.fmtDate(dateOf(list[0]))}` : ''}</p>
                <ul class="flex gap-1.5">${list.map((g) => `<li><a href="#${g.code}" data-game="${g.code}" ${g === sel ? 'aria-current="true"' : ''} class="flex flex-col items-center gap-1 px-2.5 py-2 min-w-[92px] ${g === sel ? 'bg-(--text) text-(--ink)' : 'bg-(--panel) hover:bg-(--panel-2)'}">
                  <span class="text-[11px] font-semibold ${g === sel ? '' : 'text-(--muted)'}">${timeOf(g)}</span>
                  <span class="flex items-center gap-1.5">${F.crest(g.home, 'w-6 h-6 object-contain')}${F.crest(g.away, 'w-6 h-6 object-contain')}</span>
                  <span class="display font-bold text-sm">${esc(clubName.get(g.home)?.tv)} · ${esc(clubName.get(g.away)?.tv)}</span>
                  <span class="sr-only">${esc(clubName.get(g.home)?.name)} against ${esc(clubName.get(g.away)?.name)}</span></a></li>`).join('')}</ul></div>`; }).join('')}
            </nav>
            <section aria-labelledby="game-h" class="slab mb-6"><h2 id="game-h" class="sr-only">${esc(clubName.get(sel.home)?.short)} against ${esc(clubName.get(sel.away)?.short)}</h2>
              <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-4">
                <span class="flex items-center gap-3 min-w-0">${F.crest(sel.home, 'w-12 h-12 object-contain shrink-0')}<span class="display font-bold text-xl sm:text-2xl truncate">${esc(clubName.get(sel.home)?.short)}</span></span>
                <span class="text-center"><span class="block text-sm text-(--muted)">${dateOf(sel) ? F.fmtDate(dateOf(sel), { weekday: 'long', day: 'numeric', month: 'short' }) : 'TBC'}</span><span class="block num text-3xl">${timeOf(sel)}</span><span class="block text-xs text-(--muted)">Turn ${sel.turn}</span></span>
                <span class="flex items-center gap-3 min-w-0 flex-row-reverse text-right">${F.crest(sel.away, 'w-12 h-12 object-contain shrink-0')}<span class="display font-bold text-xl sm:text-2xl truncate">${esc(clubName.get(sel.away)?.short)}</span></span>
              </div></section>
            <div class="grid gap-8 sm:grid-cols-2">${side(sel.home, false)}${side(sel.away, true)}</div>
            <section aria-labelledby="legend-h" class="mt-8 slab px-4 py-3"><h2 id="legend-h" class="display font-bold text-lg mb-2">Availability</h2>
              <ul class="flex flex-wrap gap-x-6 gap-y-2">${F.AVAIL_KEYS.map((k) => `<li>${F.availBar(k)}</li>`).join('')}</ul></section>
          </div>`;
        document.querySelectorAll('[data-game]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); sel = games.find((g) => g.code === a.dataset.game); history.replaceState(null, '', `#${sel.code}`); draw(); document.querySelector(`[data-game="${sel.code}"]`).focus(); }));
      }
      draw();
    },

    /* ---------- Standings: regular season from the games, EuroLeague tie-break ---------- */
    standings(H) {
      const { F, $ } = H;
      const rows = standings();
      const zone = (i) => (i < 6 ? 'border-(--orange)' : i < 10 ? 'border-[#f2d16b]' : 'border-transparent');
      const rec = (w, l) => `${w}-${l}`;
      const after = Math.max(...G.filter((g) => g.played && phaseOf.get(g.rd) === 'RS').map((g) => g.rd));
      $('#main').innerHTML = `
        <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8">
          <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
            <h1 class="display font-bold text-4xl md:text-5xl">Standings</h1>
            <p class="text-(--muted)">EuroLeague regular season ${esc(D.season.replace('E', ''))}-${String(+D.season.slice(1) + 1).slice(2)} after Round ${after}</p>
          </div>
          <div class="slab relative overflow-x-auto scroll-x">
            <table class="w-full text-sm border-collapse">
              <caption class="sr-only">EuroLeague standings: games played, wins, losses, win percentage, points for and against, home, away and overtime records, last 10 games, streak</caption>
              <thead><tr class="text-left text-(--muted)"><th scope="col" class="px-3 py-2 w-10">#</th><th scope="col" class="px-3 py-2 sticky left-0 bg-(--panel) z-10">Club</th>
                ${[['GP', 'Games played'], ['W', 'Wins'], ['L', 'Losses'], ['Win%', 'Win percentage'], ['PTS+', 'Points scored'], ['PTS-', 'Points allowed'], ['+/-', 'Point difference'], ['H', 'Home record'], ['A', 'Away record'], ['OT', 'Record in overtime games'], ['L10', 'Last 10 games'], ['Streak', 'Current streak']]
                  .map(([a, t]) => `<th scope="col" class="px-2 py-2 text-right whitespace-nowrap"><abbr title="${t}" class="no-underline">${a}</abbr></th>`).join('')}</tr></thead>
              <tbody>${rows.map((r, i) => { const l10 = r.seq.slice(-10); const diff = r.pf - r.pa; return `
                <tr class="border-t border-(--line) hover:bg-(--panel-2)/60">
                  <td class="px-3 py-2 border-l-4 ${zone(i)} num text-lg">${i + 1}</td>
                  <th scope="row" class="px-3 py-2 font-normal sticky left-0 bg-(--panel) z-10"><span class="flex items-center gap-2 whitespace-nowrap">${F.crest(r.club, 'w-7 h-7 object-contain')}<span class="display font-bold text-base">${esc(clubName.get(r.club)?.short)}</span></span></th>
                  <td class="px-2 text-right tabular-nums">${r.gp}</td><td class="px-2 text-right tabular-nums font-semibold">${r.w}</td><td class="px-2 text-right tabular-nums">${r.l}</td>
                  <td class="px-2 text-right tabular-nums">${r.gp ? ((100 * r.w) / r.gp).toFixed(1).replace('.0', '') : 0}%</td>
                  <td class="px-2 text-right tabular-nums">${r.pf}</td><td class="px-2 text-right tabular-nums">${r.pa}</td>
                  <td class="px-2 text-right tabular-nums ${diff > 0 ? 'text-(--good)' : diff < 0 ? 'text-(--bad)' : ''}">${diff > 0 ? '+' : ''}${diff}</td>
                  <td class="px-2 text-right tabular-nums">${rec(r.hw, r.hl)}</td><td class="px-2 text-right tabular-nums">${rec(r.aw, r.al)}</td>
                  <td class="px-2 text-right tabular-nums ${r.otw + r.otl ? '' : 'text-(--muted)'}">${r.otw + r.otl ? rec(r.otw, r.otl) : '–'}</td>
                  <td class="px-2 text-right tabular-nums">${rec(l10.filter((x) => x === 'W').length, l10.filter((x) => x === 'L').length)}</td>
                  <td class="px-3 text-right"><span class="display font-bold px-1.5 ${r.streak.startsWith('W') ? 'bg-[#1c3a22] text-[#9fe8ad]' : 'bg-[#4a1d16] text-[#ffb8aa]'}">${r.streak}</span></td>
                </tr>`; }).join('')}</tbody>
            </table>
          </div>
          <ul class="flex flex-wrap gap-x-6 gap-y-2 mt-3 text-sm text-(--muted)">
            <li class="flex items-center gap-2"><span class="w-1 h-5 bg-(--orange)" aria-hidden="true"></span>1st to 6th: Playoffs</li>
            <li class="flex items-center gap-2"><span class="w-1 h-5 bg-[#f2d16b]" aria-hidden="true"></span>7th to 10th: Play-in</li>
            <li>Ties: head-to-head wins among the tied clubs, then head-to-head point difference, then overall point difference, then points scored.</li>
          </ul>
        </div>`;
    },
  });
})();
