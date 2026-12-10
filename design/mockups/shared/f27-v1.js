// Shared mockup logic, version 1 (2026-12-08), kept for the B (Night Session) and C (Stat Desk) directions.
// Placeholder rules: 5 starters + 6th man + 3 bench + head coach, 115.0 credits, 4 trades per round,
// captain scores double, 6th man 100 %, bench 50 %. Fantasy points = PIR. Prices, popularity and gains are mock values.
// The chosen Courtside direction uses shared/f27.js with the real rules.
(function () {
  const D = window.F27;
  const RULES = { budget: 115, trades: 4, benchFactor: 0.5, captainFactor: 2 };
  const POS = { 1: 'G', 2: 'F', 3: 'C' };
  const POS_NAME = { G: 'Guard', F: 'Forward', C: 'Center', HC: 'Head coach' };

  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const title = (s) =>
    s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase()).replace(/\b(Ii|Iii|Iv)\b/g, (m) => m.toUpperCase());
  function splitName(raw) {
    const s = String(raw || '').trim();
    if (s.includes(',')) {
      const [last, first] = s.split(',').map((x) => title(x.trim()));
      return { first, last };
    }
    return { first: '', last: title(s) };
  }

  const teams = new Map(D.teams.map((t) => [t.code, t]));
  const coaches = D.coaches.map((c) => {
    const n = splitName(c.name);
    return { ...c, ...n, short: (n.first ? n.first[0] + '. ' : '') + n.last, pos: 'HC', posLetter: 'HC', price: 6.5, pir: 0, log: [], isCoach: true };
  });
  const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const players = D.players.map((p) => {
    const n = splitName(p.name);
    const h = hash(p.code);
    return {
      ...p,
      ...n,
      short: (n.first ? n.first[0] + '. ' : '') + n.last,
      posLetter: POS[p.pos] || 'F',
      price: Math.round(Math.min(25, Math.max(4, p.price + (((h >>> 3) % 31) - 15) / 10)) * 10) / 10,
      pop: Math.round(((p.pir / 25) * 40 + (h % 120) / 10) * 10) / 10,
      gain: Math.round((((h % 61) - 20) / 10) * 10) / 10,
    };
  });
  const byCode = new Map([...players, ...coaches].map((p) => [p.code, p]));

  const rounds = new Map();
  for (const g of D.games) {
    if (!rounds.has(g.gd)) rounds.set(g.gd, []);
    rounds.get(g.gd).push(g);
  }
  for (const list of rounds.values()) {
    const dates = [...new Set(list.map((g) => g.date))].sort();
    list.forEach((g) => (g.turn = Math.min(2, dates.indexOf(g.date) + 1)));
  }
  const roundNumbers = [...rounds.keys()].sort((a, b) => a - b);
  const nextRound = roundNumbers.find((r) => rounds.get(r).some((g) => !g.played)) ?? roundNumbers.at(-1);
  const lastRound = roundNumbers.filter((r) => r < nextRound).at(-1) ?? nextRound;
  const kickoff = (g) => new Date(`${g.date}T${g.time || '20:00'}:00`);
  const deadline = rounds.get(nextRound).map(kickoff).sort((a, b) => a - b)[0];

  const gameOf = (team, gd) => (rounds.get(gd) || []).find((g) => g.home === team || g.away === team);
  function nextGames(team, count = 5) {
    return D.games
      .filter((g) => !g.played && (g.home === team || g.away === team))
      .slice(0, count)
      .map((g) => ({ ...g, isHome: g.home === team, opp: g.home === team ? g.away : g.home }));
  }
  const pirIn = (p, gd) => p.log?.find((l) => l.gd === gd)?.pir ?? null;
  function leaders(gd, n = 5) {
    return players
      .map((p) => ({ p, line: p.log.find((l) => l.gd === gd) }))
      .filter((x) => x.line)
      .sort((a, b) => b.line.pir - a.line.pir)
      .slice(0, n);
  }

  const KEY = 'f27-mock-squad-v1';
  function defaultSquad() {
    const value = (p) => p.pir / p.price;
    const pool = players.filter((p) => p.gp >= 5);
    const pick = (letter, n, taken, cap) =>
      pool
        .filter((p) => p.posLetter === letter && !taken.has(p.code) && p.price <= cap)
        .sort((a, b) => value(b) * 0.4 + b.pir / 25 - (value(a) * 0.4 + a.pir / 25))
        .slice(0, n);
    const taken = new Set();
    const take = (list) => list.forEach((p) => taken.add(p.code)) || list.map((p) => p.code);
    const starters = [...take(pick('G', 2, taken, 16)), ...take(pick('F', 2, taken, 15)), ...take(pick('C', 1, taken, 17))];
    const sixth = take(pick('G', 1, taken, 8))[0];
    const bench = [...take(pick('F', 1, taken, 6)), ...take(pick('C', 1, taken, 6)), ...take(pick('G', 1, taken, 5))];
    const hc = coaches.find((c) => c.team === 'OLY')?.code ?? coaches[0].code;
    return { starters, sixth, bench, hc, captain: starters[4], tradesUsed: 0 };
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s && Array.isArray(s.starters)) return s;
    } catch { /* storage unavailable */ }
    return defaultSquad();
  }
  let squad = load();
  const listeners = new Set();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(squad)); } catch { /* ignore */ }
    listeners.forEach((fn) => fn(squad));
  }
  const slots = () => [...squad.starters, squad.sixth, ...squad.bench].filter(Boolean);
  const inSquad = (code) => slots().includes(code) || squad.hc === code;
  const spent = () => [...slots(), squad.hc].filter(Boolean).reduce((t, c) => t + (byCode.get(c)?.price ?? 0), 0);
  const left = () => Math.round((RULES.budget - spent()) * 10) / 10;

  function roundScore(gd) {
    let total = 0;
    const lines = [];
    const add = (code, factor, role) => {
      const p = byCode.get(code);
      const pir = p ? pirIn(p, gd) : null;
      const pts = pir == null ? 0 : pir * factor;
      total += pts;
      lines.push({ p, role, pir, pts });
    };
    squad.starters.forEach((c) => add(c, c === squad.captain ? RULES.captainFactor : 1, c === squad.captain ? 'Captain' : 'Starter'));
    if (squad.sixth) add(squad.sixth, 1, '6th man');
    squad.bench.forEach((c) => add(c, RULES.benchFactor, 'Bench'));
    return { total: Math.round(total * 10) / 10, lines };
  }

  function addPlayer(code) {
    const p = byCode.get(code);
    if (!p || inSquad(code)) return null;
    if (p.price > left() + 0.001) return `Not enough credits: ${p.short || p.last} costs ${p.price.toFixed(1)}, you have ${left().toFixed(1)} left.`;
    if (p.isCoach) {
      if (squad.hc) return 'Remove your head coach first.';
      squad.hc = code;
    } else if (squad.starters.length < 5) squad.starters.push(code);
    else if (!squad.sixth) squad.sixth = code;
    else if (squad.bench.length < 3) squad.bench.push(code);
    else return 'Your squad is full. Remove a player first.';
    squad.tradesUsed = Math.min(RULES.trades, squad.tradesUsed + 0.5);
    save();
    return null;
  }
  function removePlayer(code) {
    if (squad.hc === code) squad.hc = null;
    squad.starters = squad.starters.filter((c) => c !== code);
    squad.bench = squad.bench.filter((c) => c !== code);
    if (squad.sixth === code) squad.sixth = null;
    if (squad.captain === code) squad.captain = squad.starters[0] ?? null;
    squad.tradesUsed = Math.min(RULES.trades, squad.tradesUsed + 0.5);
    save();
  }
  function setCaptain(code) {
    if (squad.starters.includes(code)) { squad.captain = code; save(); }
  }
  function reset() { squad = defaultSquad(); save(); }

  function countdown(to = deadline) {
    const ms = Math.max(0, to - Date.now());
    const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4);
    return { d, h, m, text: `${d}d ${h}h ${m}m` };
  }
  const fmtDate = (iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', opts);
  function img(url, alt, cls, fallback) {
    const fb = `<span class="${cls} f27-fallback" aria-hidden="true">${esc(fallback)}</span>`;
    if (!url) return fb;
    return `<img src="${esc(url)}" alt="${esc(alt)}" class="${cls}" decoding="async" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:this.className+' f27-fallback',textContent:${esc(JSON.stringify(fallback))}}))">`;
  }
  const crest = (code, cls) => {
    const t = teams.get(code);
    return img(t?.crest, t ? `${t.name} crest` : code, cls, code);
  };
  const headshot = (p, cls) => img(p.img, '', cls, ((p.first?.[0] || '') + (p.last?.[0] || '')).toUpperCase());

  window.Fx = {
    D, RULES, POS_NAME, esc, teams, players, coaches, byCode, rounds, roundNumbers, nextRound, lastRound, deadline,
    kickoff, gameOf, nextGames, pirIn, leaders, countdown, fmtDate, crest, headshot,
    squad: () => squad, slots, inSquad, spent, left, roundScore, addPlayer, removePlayer, setCaptain, reset,
    onChange: (fn) => listeners.add(fn),
  };
})();
