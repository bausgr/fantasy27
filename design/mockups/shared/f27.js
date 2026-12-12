// Shared mockup logic: data helpers, the real Classic-mode rules and the squad state.
// Rules (plan, 2026-12-09): 100 cr; 10 fixed slots (4 G, 4 F, 2 C) + head coach; a formation picks the
// starting five, the 6th man is any position, the other 4 are the bench. Selling empties the slot in place.
// Score: base (PIR categories) -> +10% of |score| on a team win -> captain x2 / bench x0.5, rounded to 1 decimal.
// Mockup only: prices, availability, popularity and the clock are mock values. Page state lives in localStorage.
(function () {
  const D = window.F27;
  const params = new URLSearchParams(location.search);
  const POS = { 1: 'G', 2: 'F', 3: 'C' };
  const POS_NAME = { G: 'Guard', F: 'Forward', C: 'Center', HC: 'Head coach' };
  const RULES = {
    budget: 100, sells: 4, subs: 4, maxPerTeam: 4, benchFactor: 0.5, captainFactor: 2, winBonus: 0.1,
    shape: { G: 4, F: 4, C: 2 },
    formations: ['2-2-1', '1-2-2', '2-1-2', '1-3-1', '3-1-1'],
    unlimitedSubs: params.get('subs') === 'unlimited',
  };
  // Availability: the bar value is derived from the status, never shown as a number.
  const AVAIL = {
    READY: { label: 'Ready', value: 100, color: '#7fd88f' },
    EXPECTED: { label: 'Expected', value: 85, color: '#c2e57f' },
    GAME_TIME: { label: 'Game-time', value: 65, color: '#f2d16b' },
    QUESTIONABLE: { label: 'Questionable', value: 50, color: '#ffb347' },
    UNCERTAIN: { label: 'Uncertain', value: 50, color: '#ffb347' },
    DOUBTFUL: { label: 'Doubtful', value: 25, color: '#ff9466' },
    OUT: { label: 'Out', value: 0, color: '#ff7b7b' },
  };
  const AVAIL_KEYS = Object.keys(AVAIL);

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
  /** Round half away from zero to 1 decimal (final player scores). */
  const r1 = (x) => Math.sign(x) * Math.round(Math.abs(x) * 10 + 1e-9) / 10;
  const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  function mockAvail(code, gp) {
    const n = hash(code + 'av') % 100;
    if (gp === 0 && n < 40) return 'OUT';
    return n < 76 ? 'READY' : n < 82 ? 'EXPECTED' : n < 86 ? 'GAME_TIME' : n < 89 ? 'QUESTIONABLE' : n < 91 ? 'UNCERTAIN' : n < 95 ? 'DOUBTFUL' : 'OUT';
  }

  const teams = new Map(D.teams.map((t) => [t.code, t]));
  const players = D.players.map((p) => {
    const n = splitName(p.name);
    const h = hash(p.code);
    return {
      ...p, ...n,
      short: (n.first ? n.first[0] + '. ' : '') + n.last,
      posLetter: POS[p.pos] || 'F',
      price: Math.round(Math.min(22, Math.max(3.5, p.price * 0.85 + (((h >>> 3) % 31) - 15) / 10)) * 10) / 10,
      pop: Math.round(((p.pir / 25) * 40 + (h % 120) / 10) * 10) / 10,
      gain: Math.round((((h % 61) - 20) / 10) * 10) / 10,
      avail: mockAvail(p.code, p.gp),
    };
  });
  const coaches = D.coaches.map((c) => {
    const n = splitName(c.name);
    return { ...c, ...n, short: (n.first ? n.first[0] + '. ' : '') + n.last, pos: 'HC', posLetter: 'HC', price: Math.round((3.5 + (hash(c.code) % 41) / 10) * 10) / 10, pir: 0, log: [], isCoach: true, avail: 'READY' };
  });
  const byCode = new Map([...players, ...coaches].map((p) => [p.code, p]));

  /* ---------- Rounds, Turns and the game status ---------- */
  const rounds = new Map();
  for (const g of D.games) {
    if (!rounds.has(g.gd)) rounds.set(g.gd, []);
    rounds.get(g.gd).push(g);
  }
  for (const list of rounds.values()) {
    const dates = [...new Set(list.map((g) => g.date))].sort();
    list.forEach((g) => (g.turn = dates.indexOf(g.date) + 1));
    list.turns = dates.length;
  }
  const roundNumbers = [...rounds.keys()].sort((a, b) => a - b);
  const nextRound = roundNumbers.find((r) => rounds.get(r).some((g) => !g.played)) ?? roundNumbers.at(-1);
  const lastRound = roundNumbers.filter((r) => r < nextRound).at(-1) ?? nextRound;
  // Late join: a new team gets 100 + 0.3 cr for every Round already played (Round 16: 104.5).
  if (params.get('new')) RULES.budget = r1(100 + 0.3 * (nextRound - 1));
  const kickoff = (g) => new Date(`${g.date}T${g.time || '20:00'}:00`);
  const turnGames = (gd, t) => (rounds.get(gd) || []).filter((g) => g.turn === t);
  const lockOf = (gd, t) => turnGames(gd, t).map(kickoff).sort((a, b) => a - b)[0];

  // Status from ?status=trades|locked|check|subs (default trades). Phase 6: check = Check live scores. The mock clock starts at a fixed moment per status
  // and then ticks, so screenshots are stable and the countdown still moves.
  const statusKey = ['trades', 'locked', 'check', 'subs'].includes(params.get('status')) ? params.get('status') : 'trades';
  const STATUS_LABEL = { trades: 'Trades open', locked: 'Game locked', check: 'Check live scores', subs: 'Substitutions open' };
  const turnsNext = rounds.get(nextRound).turns;
  const turn = statusKey === 'subs' ? Math.min(2, turnsNext) : 1;
  const lockAt = lockOf(nextRound, turn);
  const startOffset = { trades: -(28 * 36e5 + 13 * 6e4), locked: 65 * 6e4, check: 4 * 36e5, subs: -(7 * 36e5 + 29 * 6e4) }[statusKey];
  const t0 = Date.now();
  const now = () => lockAt.getTime() + startOffset + (Date.now() - t0);
  const status = { key: statusKey, label: STATUS_LABEL[statusKey], round: nextRound, turn, turns: turnsNext, lockAt, live: statusKey === 'locked', check: statusKey === 'check', readOnly: statusKey === 'locked' || statusKey === 'check' };

  const gameOf = (team, gd) => (rounds.get(gd) || []).find((g) => g.home === team || g.away === team);
  const turnOf = (team, gd = nextRound) => gameOf(team, gd)?.turn ?? null;
  function nextGames(team, count = 5) {
    return D.games
      .filter((g) => !g.played && (g.home === team || g.away === team))
      .slice(0, count)
      .map((g) => ({ ...g, isHome: g.home === team, opp: g.home === team ? g.away : g.home }));
  }
  /** Home or away in the player's next/current Round game: { code, home } or null. */
  const fixture = (p, gd = nextRound) => { const g = gameOf(p.team, gd); return g ? { code: g.home === p.team ? g.away : g.home, home: g.home === p.team } : null; };
  /** Hot (mock): his score beat his own price in each of his last 3 Rounds. The app reads players_statistics. */
  // Mockup only: the captain also shows the badge, so every screenshot has one.
  const hot = (p) => !p.isCoach && ((p.log?.length >= 3 && p.log.slice(-3).every((l) => l.pir > p.price)) || state?.current?.captain === p.code);
  const pirIn = (p, gd) => p.log?.find((l) => l.gd === gd)?.pir ?? null;

  /* ---------- Scoring ---------- */
  function result(team, gd) {
    const g = gameOf(team, gd);
    if (!g || !g.played) return null;
    const mine = g.home === team ? g.hs : g.as, opp = g.home === team ? g.as : g.hs;
    return { won: mine > opp, margin: Math.abs(mine - opp) };
  }
  /** role: S starter, C captain, 6 sixth man, B bench. Returns null when the player did not play. */
  function playerScore(p, gd, role = 'S') {
    const base = pirIn(p, gd);
    if (base == null) return null;
    let s = base;
    if (result(p.team, gd)?.won) s += Math.abs(s) * RULES.winBonus;
    return r1(s * (role === 'C' ? RULES.captainFactor : role === 'B' ? RULES.benchFactor : 1));
  }
  function coachScore(c, gd) {
    const r = result(c.team, gd);
    if (!r) return null;
    const m = r.margin; // OT is not in the stored data yet (plan, Phase 2)
    return r.won ? (m <= 10 ? 10 : m <= 20 ? 20 : 25) : (m <= 10 ? -5 : m <= 20 ? -10 : -20);
  }
  function leaders(gd, n = 5, date) {
    return players
      .map((p) => ({ p, line: p.log.find((l) => l.gd === gd) }))
      .filter((x) => x.line && (!date || gameOf(x.p.team, gd)?.date === date))
      .map((x) => ({ ...x, score: playerScore(x.p, gd) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }

  /* ---------- Squad: 10 fixed slots + head coach ---------- */
  const KEY = params.get('new') ? 'f27-squad-new-v2' : 'f27-squad-v2';
  const emptySlots = () => [
    ...['G1', 'G2', 'G3', 'G4'].map((id) => ({ id, pos: 'G', role: 'B', code: null })),
    ...['F1', 'F2', 'F3', 'F4'].map((id) => ({ id, pos: 'F', role: 'B', code: null })),
    ...['C1', 'C2'].map((id) => ({ id, pos: 'C', role: 'B', code: null })),
  ];
  const clone = (x) => JSON.parse(JSON.stringify(x));
  function rolesFor(slots, formation) {
    const need = Object.fromEntries(['G', 'F', 'C'].map((k, i) => [k, +formation.split('-')[i]]));
    const prio = { S: 0, 6: 1, B: 2 };
    for (const pos of ['G', 'F', 'C']) {
      slots.filter((s) => s.pos === pos)
        .sort((a, b) => prio[a.role] - prio[b.role] || (byCode.get(b.code)?.pir ?? -1) - (byCode.get(a.code)?.pir ?? -1))
        .forEach((s, i) => { s.role = i < need[pos] ? 'S' : s.role === '6' ? '6' : 'B'; });
    }
    if (!slots.some((s) => s.role === '6')) {
      const best = slots.filter((s) => s.role === 'B').sort((a, b) => (byCode.get(b.code)?.pir ?? -1) - (byCode.get(a.code)?.pir ?? -1))[0];
      if (best) best.role = '6';
    }
    return slots;
  }
  function build(pick) {
    const sq = { slots: rolesFor(emptySlots(), '2-2-1'), hc: null, formation: '2-2-1', captain: null };
    const taken = new Set(), perTeam = {};
    let left = RULES.budget;
    const order = ['S', '6', 'B'];
    const caps = { S: 12.2, 6: 9, B: 5.6 };
    for (const role of order) {
      for (const s of sq.slots.filter((x) => x.role === role)) {
        const p = pick(players.filter((c) => c.posLetter === s.pos && !taken.has(c.code) && c.avail !== 'OUT' && (perTeam[c.team] || 0) < RULES.maxPerTeam && c.price <= Math.min(caps[role], left - 4)));
        if (!p) continue;
        s.code = p.code; taken.add(p.code); perTeam[p.team] = (perTeam[p.team] || 0) + 1; left -= p.price;
      }
    }
    sq.hc = pick(coaches.filter((c) => c.price <= left))?.code ?? null;
    sq.captain = sq.slots.filter((s) => s.role === 'S').sort((a, b) => byCode.get(b.code).pir - byCode.get(a.code).pir)[0]?.code ?? null;
    return sq;
  }
  const valueOf = (p) => p.pir / p.price * 0.4 + p.pir / 25;
  const suggested = () => build((list) => list.filter((p) => p.gp >= 5 || p.isCoach).sort((a, b) => (b.isCoach ? b.price - a.price : valueOf(b) - valueOf(a)))[0]);
  const randomTeam = () => build((list) => { const pool = list.filter((p) => p.gp >= 3 || p.isCoach); return pool[Math.floor(Math.random() * pool.length)]; });
  const blank = () => ({ slots: rolesFor(emptySlots(), '2-2-1'), hc: null, formation: '2-2-1', captain: null });

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s?.current?.slots?.length === 10) return s;
    } catch { /* storage unavailable */ }
    const base = params.get('new') ? blank() : suggested();
    return { base: clone(base), committed: clone(base), current: clone(base), subsUsed: 0, name: params.get('name') || 'Courtside Crew' };
  }
  let state = load();
  const listeners = new Set();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
    listeners.forEach((fn) => fn());
  }
  const squad = () => state.current;
  const codes = (sq = squad()) => [...sq.slots.map((s) => s.code), sq.hc].filter(Boolean);
  const inSquad = (code) => codes().includes(code);
  const spent = () => codes().reduce((t, c) => t + (byCode.get(c)?.price ?? 0), 0);
  const left = () => Math.round((RULES.budget - spent()) * 10) / 10;
  const isNew = () => codes(state.base).length === 0;
  const tradesUsed = () => (isNew() ? 0 : codes(state.base).filter((c) => !inSquad(c)).length);
  const dirty = () => JSON.stringify(state.current) !== JSON.stringify(state.committed);
  const subsLeft = () => (RULES.unlimitedSubs ? Infinity : Math.max(0, RULES.subs - state.subsUsed));
  const slotOf = (code) => squad().slots.find((s) => s.code === code);
  const roleOf = (code) => (squad().hc === code ? 'HC' : slotOf(code)?.role ?? null);

  function canTrade() {
    if (status.key === 'subs' && !isNew()) return 'Trades are closed while substitutions are open: only court and bench swaps are allowed.';
    if (status.key === 'locked' && !isNew()) return 'The game is locked: no trades until the scores are verified.';
    return null;
  }
  function addPlayer(code) {
    const p = byCode.get(code);
    if (!p || inSquad(code)) return null;
    const closed = canTrade();
    if (closed) return closed;
    if (p.price > left() + 0.001) return `Not enough credits: ${p.short} costs ${p.price.toFixed(1)}, you have ${left().toFixed(1)} left.`;
    if (p.isCoach) {
      if (squad().hc) return 'Sell your head coach first.';
      squad().hc = code;
    } else {
      const same = codes().filter((c) => !byCode.get(c).isCoach && byCode.get(c).team === p.team).length;
      if (same >= RULES.maxPerTeam) return `You already have ${RULES.maxPerTeam} players from ${teams.get(p.team)?.name || p.team}.`;
      const slot = squad().slots.find((s) => s.pos === p.posLetter && !s.code);
      if (!slot) return `No free ${POS_NAME[p.posLetter].toLowerCase()} slot. Sell a ${POS_NAME[p.posLetter].toLowerCase()} first.`;
      slot.code = code;
      if (slot.role === 'S' && !squad().captain) squad().captain = code;
    }
    save();
    return null;
  }
  function removePlayer(code) {
    const closed = canTrade();
    if (closed) return closed;
    const inBase = codes(state.base).includes(code);
    if (inBase && !isNew() && tradesUsed() >= RULES.sells) return `You have used all ${RULES.sells} trades this Round. Use Reset to undo a sale.`;
    if (squad().hc === code) squad().hc = null;
    const s = slotOf(code);
    if (s) s.code = null; // the slot stays where it is: nothing rotates
    if (squad().captain === code) squad().captain = null;
    save();
    return null;
  }
  function setCaptain(code) {
    if (status.key === 'locked') return 'The game is locked.';
    if (slotOf(code)?.role !== 'S') return 'The captain must be in the starting five.';
    squad().captain = code;
    save();
    return null;
  }
  const field = (r) => r === 'S' || r === '6';
  const shapeOf = (slots) => ['G', 'F', 'C'].map((p) => slots.filter((s) => s.pos === p && s.role === 'S').length).join('-');
  /** Swap the roles of two slots (field <-> bench, or 6th man <-> starter). */
  function swap(idA, idB) {
    if (status.key === 'locked') return 'The game is locked.';
    const sq = squad();
    const a = sq.slots.find((s) => s.id === idA), b = sq.slots.find((s) => s.id === idB);
    if (!a || !b || a === b || a.role === b.role) return 'Pick one player on the court and one on the bench.';
    const costs = field(a.role) !== field(b.role) && status.key === 'subs' && !isNew();
    if (costs && subsLeft() < 1) return 'No substitutions left this Round.';
    const next = clone(sq.slots);
    const na = next.find((s) => s.id === idA), nb = next.find((s) => s.id === idB);
    [na.role, nb.role] = [nb.role, na.role];
    const shape = shapeOf(next);
    if (!RULES.formations.includes(shape)) return `That makes a ${shape} starting five, which is not an allowed formation.`;
    sq.slots = next;
    sq.formation = shape;
    if (!sq.slots.some((s) => s.role === 'S' && s.code === sq.captain)) sq.captain = sq.slots.find((s) => s.role === 'S' && s.code)?.code ?? null;
    if (costs) state.subsUsed += 1;
    save();
    return null;
  }
  function setFormation(f) {
    if (status.key === 'locked') return 'The game is locked.';
    const sq = squad();
    const before = sq.slots.map((s) => field(s.role));
    const next = rolesFor(clone(sq.slots), f);
    const moved = next.filter((s, i) => field(s.role) !== before[i]).length / 2;
    if (status.key === 'subs' && !isNew() && moved > subsLeft()) return `This formation needs ${moved} substitutions; you have ${subsLeft()} left.`;
    sq.slots = next;
    sq.formation = f;
    if (!sq.slots.some((s) => s.role === 'S' && s.code === sq.captain)) sq.captain = sq.slots.find((s) => s.role === 'S' && s.code)?.code ?? null;
    if (status.key === 'subs' && !isNew()) state.subsUsed += moved;
    save();
    return null;
  }
  /** Reset (↺): back to last Round's saved roster; buys/sells undone, trades given back. */
  function resetToBase() { state.current = clone(state.base); state.subsUsed = 0; save(); }
  /** Reset substitutions (between Turns): back to the last saved lineup, substitutions given back. */
  function resetSubs() { state.current = clone(state.committed); state.subsUsed = state.subsCommitted || 0; save(); }
  function randomize() {
    const closed = canTrade();
    if (closed) return closed;
    state.current = randomTeam();
    save();
    return null;
  }
  function commit() { state.committed = clone(state.current); state.subsCommitted = state.subsUsed; save(); }
  function rename(name) { state.name = name; save(); }

  /** Live or final team score for a Round; each player's score is rounded before it is added. */
  function teamScore(gd) {
    const sq = squad();
    const lines = [];
    let total = 0;
    for (const s of [...sq.slots].sort((a, b) => ({ S: 0, 6: 1, B: 2 })[a.role] - ({ S: 0, 6: 1, B: 2 })[b.role])) {
      const p = byCode.get(s.code);
      if (!p) continue;
      const role = s.role === 'S' && sq.captain === s.code ? 'C' : s.role;
      const pts = playerScore(p, gd, role);
      total += pts ?? 0;
      lines.push({ p, role, base: pirIn(p, gd), pts });
    }
    const c = byCode.get(sq.hc);
    if (c) { const pts = coachScore(c, gd); total += pts ?? 0; lines.push({ p: c, role: 'HC', base: null, pts }); }
    return { total: r1(total), lines };
  }

  /* ---------- Standings ---------- */
  function standings() {
    const rows = new Map([...teams.keys()].map((t) => [t, { t, gp: 0, w: 0, l: 0, pf: 0, pa: 0, hw: 0, hl: 0, aw: 0, al: 0, seq: [] }]));
    for (const g of [...D.games].filter((x) => x.played).sort((a, b) => kickoff(a) - kickoff(b))) {
      for (const [code, mine, opp, home] of [[g.home, g.hs, g.as, true], [g.away, g.as, g.hs, false]]) {
        const r = rows.get(code);
        if (!r) continue;
        const won = mine > opp;
        r.gp++; r.pf += mine; r.pa += opp; r.seq.push(won ? 'W' : 'L');
        if (won) { r.w++; home ? r.hw++ : r.aw++; } else { r.l++; home ? r.hl++ : r.al++; }
      }
    }
    const list = [...rows.values()].map((r) => {
      const last = r.seq.at(-1);
      let n = 0;
      for (let i = r.seq.length - 1; i >= 0 && r.seq[i] === last; i--) n++;
      return { ...r, diff: r.pf - r.pa, pct: r.gp ? r.w / r.gp : 0, last5: r.seq.slice(-5), streak: last ? `${last}${n}` : '-' };
    });
    return list.sort((a, b) => b.w - a.w || b.diff - a.diff);
  }

  /* ---------- View helpers ---------- */
  function countdown(to = status.lockAt) {
    const ms = Math.max(0, to - now());
    const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4), s = Math.floor((ms % 6e4) / 1e3);
    const pad = (x) => String(x).padStart(2, '0');
    return { d, h, m, s, text: `${d * 24 + h}:${pad(m)}:${pad(s)}`, words: `${d} days ${h} hours ${m} minutes` };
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
  /** Availability bar: length from the status, colour from the status, the status name as text. */
  function availBar(key, { compact = false } = {}) {
    const a = AVAIL[key] || AVAIL.READY;
    return `<span class="avail ${compact ? 'avail-compact' : ''}" title="Availability: ${a.label}">
      <span class="avail-track" aria-hidden="true"><span class="avail-fill" style="width:${a.value}%;background:${a.color}"></span></span>
      <span class="avail-label" style="color:${a.color}"><span class="sr-only">Availability: </span>${a.label}</span></span>`;
  }
  const keepParams = (href) => {
    const keep = new URLSearchParams();
    for (const k of ['status', 'subs']) if (params.get(k)) keep.set(k, params.get(k));
    const q = keep.toString();
    return q ? `${href}${href.includes('?') ? '&' : '?'}${q}` : href;
  };

  window.Fx = {
    D, RULES, POS_NAME, AVAIL, AVAIL_KEYS, esc, r1, teams, players, coaches, byCode, rounds, roundNumbers, nextRound, lastRound,
    status, now, fixture, hot, kickoff, lockOf, turnGames, gameOf, turnOf, nextGames, pirIn, result, playerScore, coachScore, leaders, standings,
    countdown, fmtDate, crest, headshot, availBar, keepParams, params,
    squad, state: () => state, slotOf, roleOf, inSquad, spent, left, tradesUsed, subsLeft, isNew, dirty, teamScore,
    addPlayer, removePlayer, setCaptain, swap, setFormation, resetToBase, resetSubs, randomize, commit, rename,
    onChange: (fn) => listeners.add(fn),
  };
})();
