// Direction A: Courtside. Team overview (2026-12-24): the page between Home and the roster (court + market).
// Mock data only. ?status=trades|locked|check|subs, ?new=1 (no players saved yet), ?nocountry=1 (no country on the account).
(() => {
  // The app's current names and colours (app/utils/game.ts); the older mockup pages still use the Phase 6 names.
  const LABEL = { trades: 'Trades open', locked: 'Live games', check: 'Check results', subs: 'Substitutions open' };
  const TONE = { trades: 'bg-[#7fd88f] text-[#0d2414]', locked: 'bg-[#c9302c] text-white', check: 'bg-[#5a4011] text-[#ffe3a3]', subs: 'bg-[#f2d13c] text-[#2a1c00]' };
  const int = (n) => n.toLocaleString('en-GB');
  const dec = (n) => n.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const GLOBE = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18';
  const PENCIL = 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4';

  window.CxPages.overview = (H) => {
    const { F, $, esc, svg, href, announce, courtLines } = H;
    const S = F.status;
    const isNew = !!F.params.get('new');
    const noCountry = !!F.params.get('nocountry');

    // The Round shown: the current one once it has points, else the last finished one.
    const shown = isNew ? null
      : S.key === 'trades' ? { n: F.lastRound, rank: 4212, points: 96.4, note: '' }
      : S.key === 'subs' ? { n: S.round, rank: 3870, points: 61.2, note: ' so far' }
      : { n: S.round, rank: null, points: 43.8, note: ' so far' };
    const open = S.key === 'trades' || S.key === 'subs';
    const days = (cd) => (cd.d >= 2 ? `${cd.d} days` : cd.text);

    const stat = (label, value, tone = '') => `
      <div class="px-2 py-3 text-center min-w-0">
        <dt class="text-xs font-bold uppercase tracking-wide text-(--muted)">${label}</dt>
        <dd class="num text-3xl sm:text-4xl leading-tight ${tone}">${value}</dd>
      </div>`;

    const league = ({ icon, name, rank, total, to }) => `
      <li><a href="${href(to)}" class="slab hover:border-(--orange) flex items-center gap-3 px-4 py-2.5 min-h-16 group">
        ${icon}
        <span class="display font-bold text-xl leading-tight min-w-0 flex-1 group-hover:text-(--orange)">${esc(name)}</span>
        <span class="text-right shrink-0">
          <span class="block num text-2xl leading-tight"><span class="sr-only">Your rank: </span>${isNew ? '<span aria-hidden="true">–</span><span class="sr-only">none yet</span>' : int(rank)}</span>
          <span class="block text-xs text-(--muted) tabular-nums">over ${int(total)}<span class="sr-only"> teams</span></span>
        </span>
        <span class="text-(--muted) group-hover:text-(--orange)">${svg('M9 6l6 6-6 6', 18)}</span>
      </a></li>`;
    const tile = (inner) => `<span class="w-9 h-9 shrink-0 grid place-items-center bg-(--panel-2) display font-bold" aria-hidden="true">${inner}</span>`;
    const later = (title, text) => `
      <div class="slab px-4 py-4"><h3 class="display font-bold text-xl text-(--muted)">${title}</h3><p class="text-sm text-(--muted) mt-0.5">${text}</p></div>`;

    function draw() {
      const name = F.state().name;
      const cd = F.countdown();
      $('#main').innerHTML = `
        <section class="court court-warm relative overflow-hidden border-b border-(--line)" aria-labelledby="ov-h">
          ${courtLines()}
          <div class="relative mx-auto max-w-[512px] px-4 py-8 md:py-12">
            <div class="bg-(--ink)/90 border border-(--line)">
              <div class="flex items-center gap-3 px-4 sm:px-6 pt-4">
                ${F.crest('PAN', 'w-11 h-11 object-contain shrink-0')}
                <h1 id="ov-h" class="display font-bold text-3xl sm:text-4xl leading-none min-w-0 flex-1 break-words">${esc(name)}</h1>
                <button type="button" id="ov-edit" class="w-11 h-11 shrink-0 grid place-items-center text-(--muted) hover:text-(--orange) cursor-pointer" aria-haspopup="dialog" aria-label="Edit team: name, delete">${svg(PENCIL, 22)}</button>
              </div>
              ${shown ? `
              <dl class="grid grid-cols-3 px-2 sm:px-4 py-2 divide-x divide-(--line)">
                ${stat(`Rank R${shown.n}`, shown.rank ? int(shown.rank) : '<span aria-hidden="true">–</span><span class="sr-only">after this Turn</span>')}
                ${stat(`FPT R${shown.n}${shown.note ? `<span class="normal-case tracking-normal font-semibold">${shown.note}</span>` : ''}`, dec(shown.points), 'text-(--orange)')}
                ${stat('FPT total', dec(1284.5 + (S.key === 'subs' ? shown.points : 0)))}
              </dl>` : `
              <div class="px-4 sm:px-6 py-5"><p class="display font-bold text-2xl">Pick your players</p>
                <p class="text-(--muted) mt-1">Choose 10 players and a coach, then save. Your points and ranks appear here after the first games.</p></div>`}
              <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-1 px-4 sm:px-6 py-3 border-t border-(--line) display font-bold uppercase tracking-wide text-sm" role="group" aria-label="Game status">
                <span class="flex gap-1"><span class="rounded-lg bg-(--panel-2) px-2 sm:px-3 py-1.5"><span aria-hidden="true">R${S.round}</span><span class="sr-only">Round ${S.round}</span></span>
                <span class="rounded-lg bg-(--panel) px-2 sm:px-3 py-1.5"><span aria-hidden="true">T${S.turn}/${S.turns}</span><span class="sr-only">, Turn ${S.turn} of ${S.turns}</span></span></span>
                <span class="rounded-lg px-3 py-1.5 whitespace-nowrap ${TONE[S.key]}" data-status>${LABEL[S.key]}</span>
                ${open ? `<span class="text-right" role="timer" aria-label="Locks in ${cd.words}"><span id="ov-cd" class="num text-lg tabular-nums">${days(cd)}</span></span>` : ''}
              </div>
              <div class="px-4 sm:px-6 pb-5">
                <a href="${href(`team.html${isNew ? '?new=1' : ''}`)}" class="btn btn-orange w-full !min-h-14 !text-2xl">${open || isNew ? 'Manage team' : 'View team'}</a>
              </div>
            </div>
          </div>
        </section>

        <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8 grid gap-8 lg:grid-cols-2 items-start">
          <section aria-labelledby="ov-main" class="min-w-0">
            <h2 id="ov-main" class="display font-bold text-2xl uppercase tracking-wide mb-3">Main leagues</h2>
            <ul class="grid gap-2">
              ${league({ icon: tile(svg(GLOBE, 22)), name: 'Global League', rank: 61594, total: 128431, to: 'rankings.html' })}
              ${noCountry
                ? `<li><a href="account.html" class="slab border-dashed hover:border-(--orange) flex items-center gap-3 px-4 py-2.5 min-h-16">${tile('+')}<span class="min-w-0"><span class="block display font-bold text-xl leading-tight">Add your country</span><span class="block text-sm text-(--muted)">Set it in My account to see your country's league.</span></span></a></li>`
                : league({ icon: tile('GR'), name: 'Greece', rank: 14210, total: 31870, to: 'rankings.html?country=GR' })}
              ${league({ icon: F.crest('PAN', 'w-9 h-9 object-contain shrink-0'), name: F.teams.get('PAN').name, rank: 9386, total: 19204, to: 'rankings.html?club=PAN' })}
            </ul>
            <div class="mt-2">${later('Trophy Cup', 'Groups, then knockout games against other teams: coming later.')}</div>
          </section>
          <section aria-labelledby="ov-pers" class="min-w-0">
            <h2 id="ov-pers" class="display font-bold text-2xl uppercase tracking-wide mb-3">Personal leagues</h2>
            ${later('Play against your friends', 'Create a league, join one with a code or join a public league: coming later.')}
          </section>
        </div>
        <dialog id="ov-dlg" aria-labelledby="ov-dlg-h"></dialog>`;
      $('#ov-edit').addEventListener('click', () => { editView(); $('#ov-dlg').showModal(); $('#ov-name')?.focus(); });
      $('#ov-dlg').addEventListener('click', (e) => { if (e.target.id === 'ov-dlg' || e.target.closest('[data-close]')) $('#ov-dlg').close(); });
    }

    /* ---------- pencil: change the name, delete the team ---------- */
    function editView() {
      const name = F.state().name;
      $('#ov-dlg').innerHTML = `
        <div class="slab p-6 grid gap-5 max-w-[460px] mx-auto">
          <h2 id="ov-dlg-h" class="display font-bold text-3xl leading-tight">Edit team</h2>
          ${open ? '' : `<p class="text-sm bg-(--panel-2) border-l-4 border-[#f2b53c] px-3 py-2">${LABEL[S.key]}: the team can't be changed now. You can change the name when the Turn is completed.</p>`}
          <form id="ov-rename" class="grid gap-1.5" novalidate>
            <label for="ov-name" class="font-semibold">Team name</label>
            <input id="ov-name" class="field" value="${esc(name)}" maxlength="24" autocomplete="off" aria-describedby="ov-name-help" ${open ? '' : 'disabled'}>
            <p id="ov-name-help" class="text-sm text-(--muted)">3 to 24 characters. Shown in the public rankings.</p>
            <div class="flex flex-wrap justify-end gap-3 mt-3">
              <button type="button" class="btn btn-ghost" data-close>Close</button>
              <button class="btn btn-orange" ${open ? '' : 'disabled'}>Save name</button>
            </div>
          </form>
          <div class="border-t border-(--line) pt-4 flex flex-wrap items-center justify-between gap-3">
            <div class="min-w-0 flex-1 basis-52"><h3 class="font-semibold">Delete team</h3>
              <p class="text-sm text-(--muted)">${S.key === 'trades' ? 'Removes the team from the game.' : 'You can delete a team when trades are open.'}</p></div>
            <button type="button" id="ov-del" class="btn btn-ghost" ${S.key === 'trades' ? '' : 'disabled'}>Delete team</button>
          </div>
        </div>`;
      $('#ov-rename').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = $('#ov-name'), value = input.value.trim();
        if (value.length < 3) {
          input.setAttribute('aria-invalid', 'true');
          $('#ov-name-help').textContent = 'Use at least 3 characters.';
          $('#ov-name-help').className = 'text-sm text-(--bad)';
          return input.focus();
        }
        F.rename(value); draw(); announce('Team name saved.'); $('#ov-edit').focus();
      });
      $('#ov-del').addEventListener('click', () => { deleteView(); $('#ov-confirm').focus(); });
    }
    function deleteView() {
      const name = F.state().name;
      $('#ov-dlg').innerHTML = `
        <form id="ov-delete" class="slab p-6 grid gap-4 max-w-[460px] mx-auto" novalidate>
          <h2 id="ov-dlg-h" class="display font-bold text-3xl leading-tight break-words">Delete ${esc(name)}?</h2>
          <p>The team leaves the rankings and all leagues, with its points. You can't bring it back.</p>
          <p class="text-(--muted)">You can create a new team in its place. It starts from 0 points in Round ${S.round}.</p>
          <div class="grid gap-1.5">
            <label for="ov-confirm" class="font-semibold">Type <span class="text-(--orange)">${esc(name)}</span> to confirm</label>
            <input id="ov-confirm" class="field" autocomplete="off" maxlength="24" aria-describedby="ov-confirm-err">
            <p id="ov-confirm-err" class="text-sm text-(--bad)" role="alert"></p>
          </div>
          <div class="flex flex-wrap justify-end gap-3">
            <button type="button" class="btn btn-ghost" data-close>Keep my team</button>
            <button class="btn btn-danger">Delete team</button>
          </div>
        </form>`;
      $('#ov-delete').addEventListener('submit', (e) => {
        e.preventDefault();
        if ($('#ov-confirm').value.trim() !== name) {
          $('#ov-confirm').setAttribute('aria-invalid', 'true');
          $('#ov-confirm-err').textContent = 'The name does not match.';
          return $('#ov-confirm').focus();
        }
        location.href = href('index.html');
      });
    }

    draw();
    setInterval(() => { const el = $('#ov-cd'); if (el) el.textContent = days(F.countdown()); }, 1000);
  };
})();
