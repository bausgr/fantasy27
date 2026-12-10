// Direction A: Courtside. Extra pages (Phase 1, 2026-12-09). Each page gets the shared helpers H from app.js.
window.CxPages = {
  /* ---------- sign-up: 3 steps + review ---------- */
  signup(H) {
    const { F, $, esc } = H;
    const KEY = 'f27-signup-v1';
    const COUNTRIES = ['Greece', 'Cyprus', 'Spain', 'Turkey', 'Serbia', 'Lithuania', 'Israel', 'Italy', 'France', 'Germany', 'Monaco', 'United Arab Emirates', 'United Kingdom', 'United States', 'Other'];
    const STEPS = ['Account', 'About you', 'Favourite team', 'Review'];
    let data = {};
    try { data = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { /* ignore */ }
    let step = 0;
    const RULES_PW = [
      ['len', 'At least 8 characters', (v) => v.length >= 8],
      ['num', '1 number', (v) => /\d/.test(v)],
      ['up', '1 capital letter', (v) => /[A-Z]/.test(v)],
      ['low', '1 lowercase letter', (v) => /[a-z]/.test(v)],
      ['sp', '1 special character', (v) => /[^A-Za-z0-9]/.test(v)],
    ];
    const field = (id, label, input, hint = '') => `
      <div class="grid gap-1.5" data-field="${id}">
        <label for="${id}" class="font-semibold">${label}</label>
        ${input}
        ${hint ? `<p id="${id}-hint" class="text-sm text-(--muted)">${hint}</p>` : ''}
        <p id="${id}-err" class="text-sm text-(--bad) font-semibold" hidden></p>
      </div>`;
    const text = (id, type, ac, extra = '') => `<input id="${id}" name="${id}" type="${type}" class="field" autocomplete="${ac}" value="${esc(data[id] || '')}" aria-describedby="${id}-err" ${extra}>`;

    function stepper() {
      return `<ol class="grid grid-cols-4 gap-1 mb-8" aria-label="Sign-up steps">${STEPS.map((s, i) => `
        <li class="step ${i < step ? 'done' : ''}" ${i === step ? 'aria-current="step"' : ''}>
          <span class="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
            <span class="step-num w-8 h-8 shrink-0 grid place-items-center display font-extrabold bg-(--panel-2) text-(--muted)">${i < step ? '✓' : i + 1}</span>
            <span class="text-xs sm:text-sm font-semibold ${i === step ? '' : 'text-(--muted)'}">${s}<span class="sr-only">${i < step ? ', done' : i === step ? ', current step' : ''}</span></span>
          </span>
          <span class="block h-1 mt-2 ${i <= step ? 'bg-(--orange)' : 'bg-(--panel-2)'}" aria-hidden="true"></span>
        </li>`).join('')}</ol>`;
    }

    function body() {
      if (step === 0) {
        return `
          <div class="grid sm:grid-cols-2 gap-4">
            ${field('first', 'First name', text('first', 'text', 'given-name'))}
            ${field('last', 'Last name', text('last', 'text', 'family-name'))}
          </div>
          ${field('email', 'Email address', text('email', 'email', 'email'))}
          ${field('country', 'Country', `<select id="country" class="field" autocomplete="country-name" aria-describedby="country-err"><option value="">Select your country</option>${COUNTRIES.map((c) => `<option ${data.country === c ? 'selected' : ''}>${c}</option>`).join('')}</select>`)}
          ${field('password', 'Password', `<div class="relative"><input id="password" type="password" class="field !pr-20" autocomplete="new-password" aria-describedby="pw-rules password-err">
            <button type="button" id="reveal" class="absolute right-1 top-1/2 -translate-y-1/2 h-9 px-3 text-sm font-semibold text-(--muted) hover:text-(--text) cursor-pointer" aria-pressed="false" aria-label="Show password">Show</button></div>
            <ul id="pw-rules" class="grid sm:grid-cols-2 gap-x-4 gap-y-1 text-sm mt-1" aria-label="Password must have">${RULES_PW.map(([k, l]) => `<li data-rule="${k}" class="flex items-center gap-2 text-(--muted)"><span class="w-4 text-center" aria-hidden="true">○</span>${l}<span class="sr-only">: not yet</span></li>`).join('')}</ul>`)}
          ${field('repeat', 'Repeat password', '<input id="repeat" type="password" class="field" autocomplete="new-password" aria-describedby="repeat-err">')}
          <div class="slab px-4 py-3 grid gap-2">
            <label class="flex items-center justify-between gap-4 cursor-pointer"><span class="font-semibold">E-mail notifications</span><input id="optin" type="checkbox" role="switch" class="switch" ${data.optin ? 'checked' : ''}></label>
            <p class="text-sm text-(--muted)">I'd like to receive Round reminders, prize news and offers from Fantasy27. You can turn this off at any time in your account. We use your data as described in the Privacy Policy.</p>
          </div>
          <div class="grid gap-1.5" data-field="terms">
            <label class="flex items-start gap-2 cursor-pointer"><input id="terms" type="checkbox" class="w-5 h-5 mt-0.5 accent-(--orange)" aria-describedby="terms-err" ${data.terms ? 'checked' : ''}>
              <span>I agree to the <a href="rules.html" class="underline underline-offset-4">Terms and Conditions</a> and the <a href="rules.html" class="underline underline-offset-4">Privacy Policy</a>.</span></label>
            <p id="terms-err" class="text-sm text-(--bad) font-semibold" hidden></p>
          </div>`;
      }
      if (step === 1) {
        return `
          ${field('dob', 'Date of birth', text('dob', 'date', 'bday', 'max="2012-12-31"'), 'You must be 16 or older to play.')}
          ${field('city', 'City', text('city', 'text', 'address-level2'))}`;
      }
      if (step === 2) {
        return `
          <fieldset class="grid gap-2">
            <legend class="font-semibold mb-2">Competition</legend>
            <label class="slab flex items-center gap-3 px-4 min-h-12 cursor-pointer"><input type="radio" name="comp" value="EL" checked class="w-5 h-5 accent-(--orange)"> EuroLeague</label>
            <label class="slab flex items-center gap-3 px-4 min-h-12 text-(--muted)"><input type="radio" name="comp" value="EC" disabled class="w-5 h-5"> EuroCup <span class="ml-auto text-xs">Coming later</span></label>
          </fieldset>
          ${field('fav', 'Favourite team', `<select id="fav" class="field" aria-describedby="fav-hint fav-err"><option value="">Pick your team</option>${[...F.teams.values()].sort((a, b) => a.short.localeCompare(b.short)).map((t) => `<option value="${esc(t.code)}" ${data.fav === t.code ? 'selected' : ''}>${esc(t.short)}</option>`).join('')}</select>`, 'You can change it later in your account settings.')}`;
      }
      const t = F.teams.get(data.fav);
      const rows = [['First name', data.first, 0], ['Last name', data.last, 0], ['Email', `${data.email} <span class="text-xs text-(--muted)">(locked)</span>`, -1], ['Country', data.country, 0],
        ['Language', 'English', -1], ['E-mail notifications', data.optin ? 'On' : 'Off', 0], ['Date of birth', data.dob ? F.fmtDate(data.dob, { day: 'numeric', month: 'long', year: 'numeric' }) : '', 1],
        ['City', data.city, 1], ['Favourite team', t ? t.short : '', 2]];
      return `
        <dl class="slab divide-y divide-(--line)">${rows.map(([k, v, s]) => `
          <div class="grid grid-cols-[9rem_1fr_auto] sm:grid-cols-[12rem_1fr_auto] items-center gap-3 px-4 py-2.5">
            <dt class="text-sm text-(--muted) uppercase tracking-wide">${k}</dt>
            <dd class="font-semibold min-w-0 break-words">${k === 'Email' ? `${esc(data.email)} <span class="text-xs text-(--muted) font-normal">(locked)</span>` : esc(v)}</dd>
            <dd>${s >= 0 ? `<button type="button" data-goto="${s}" class="text-sm underline underline-offset-4 hover:text-(--orange) min-h-11 px-1 cursor-pointer" aria-label="Edit ${k.toLowerCase()}">Edit</button>` : ''}</dd>
          </div>`).join('')}</dl>`;
    }

    function render(focusHeading) {
      $('#main').innerHTML = `
        <div class="min-h-dvh grid lg:grid-cols-[1fr_1.25fr]">
          <section class="court relative hidden lg:flex flex-col justify-between p-10 xl:p-14 border-r border-(--line)" aria-label="About Fantasy27">
            ${H.courtLines()}
            <a href="../index.html" class="relative flex items-center gap-2" aria-label="Fantasy27 mockups overview">
              <span class="tag bg-(--orange) text-(--on-orange) display font-extrabold text-2xl leading-none px-3 py-2">F27</span><span class="display font-bold text-2xl">Fantasy27</span></a>
            <div class="relative">
              <p class="display font-extrabold text-6xl xl:text-7xl leading-[0.9]">Your team.<br>Every game<br><span class="text-(--orange)">counts.</span></p>
              <ul class="mt-6 grid gap-2 text-lg max-w-[40ch]">
                <li>Two Classic teams of 10 players and a coach.</li>
                <li>100 credits each, 4 trades per Round.</li>
                <li>Live scores during every EuroLeague game.</li>
              </ul>
            </div>
            <p class="relative text-sm text-(--muted)">Already playing? <a href="login.html" class="underline underline-offset-4 text-(--text)">Sign in</a></p>
          </section>
          <section class="px-4 py-8 sm:px-10 lg:px-14 flex flex-col">
            <a href="../index.html" class="lg:hidden flex items-center gap-2 mb-8" aria-label="Fantasy27 mockups overview">
              <span class="tag bg-(--orange) text-(--on-orange) display font-extrabold text-xl leading-none px-3 py-1.5">F27</span><span class="display font-bold text-xl">Fantasy27</span></a>
            <div class="w-full max-w-[560px] mx-auto lg:mx-0">
              ${step < 4 ? stepper() : ''}
              ${step < 4 ? `
                <p class="text-sm text-(--muted) font-semibold">Step ${step + 1} of 4</p>
                <h1 id="su-title" tabindex="-1" class="display font-bold text-4xl md:text-5xl leading-none mt-1 mb-6">${['Create your account', 'Tell us about you', 'Choose your favourite team', 'Check your details'][step]}</h1>
                <form id="su" class="grid gap-4" novalidate aria-labelledby="su-title">
                  <div id="su-error" role="alert" class="bg-[#3a1712] border-l-4 border-(--bad) px-3 py-2 text-sm font-semibold" hidden></div>
                  ${body()}
                  <div class="flex gap-3 mt-2">
                    ${step > 0 ? '<button type="button" id="back" class="btn btn-ghost">Back</button>' : ''}
                    <button type="submit" id="next" class="btn btn-orange tag !min-h-12 text-xl flex-1">${['Create account', 'Next', 'Finish', 'Continue'][step]}</button>
                  </div>
                </form>
                ${step === 0 ? '<p class="text-sm text-(--muted) mt-6">Mockup: nothing is sent anywhere. Google sign-in is planned next to this form.</p>' : ''}` : `
                <div class="slab p-6 grid gap-4">
                  <span class="w-14 h-14 grid place-items-center bg-(--orange) text-(--on-orange)" aria-hidden="true">${H.svg('M4 6h16v12H4zM4 7l8 6 8-6', 28)}</span>
                  <h1 id="su-title" tabindex="-1" class="display font-bold text-4xl leading-none">Check your email</h1>
                  <p>We sent a verification link to <strong>${esc(data.email)}</strong>. Open it to activate your account, then create your first team.</p>
                  <p class="text-sm text-(--muted)">No email after a few minutes? Check your spam folder or <button type="button" class="underline underline-offset-4 cursor-pointer" id="resend">send it again</button>.</p>
                  <a href="create-team.html" class="btn btn-orange tag !min-h-12 text-xl">Create your team</a>
                </div>`}
            </div>
          </section>
        </div>`;
      if (focusHeading) $('#su-title')?.focus();
      $('#resend')?.addEventListener('click', () => H.announce('Verification email sent again.'));
      if (step >= 4) return;
      $('#back')?.addEventListener('click', () => { step -= 1; render(true); });
      document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => { step = +b.dataset.goto; render(true); }));
      const pw = $('#password');
      if (pw) {
        pw.addEventListener('input', () => RULES_PW.forEach(([k, , test]) => {
          const ok = test(pw.value);
          const li = document.querySelector(`[data-rule="${k}"]`);
          li.className = `flex items-center gap-2 ${ok ? 'text-(--good)' : 'text-(--muted)'}`;
          li.firstElementChild.textContent = ok ? '✓' : '○';
          li.lastElementChild.textContent = ok ? ': done' : ': not yet';
        }));
        $('#reveal').addEventListener('click', (e) => {
          const show = pw.type === 'password';
          pw.type = show ? 'text' : 'password';
          e.currentTarget.textContent = show ? 'Hide' : 'Show';
          e.currentTarget.setAttribute('aria-pressed', String(show));
          e.currentTarget.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
        });
      }
      $('#su').addEventListener('submit', (e) => {
        e.preventDefault();
        document.querySelectorAll('[id$="-err"]').forEach((x) => { x.hidden = true; x.textContent = ''; });
        document.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
        const errs = [];
        const fail = (id, msg) => { const el = $(`#${id}-err`); el.textContent = msg; el.hidden = false; $(`#${id}`).setAttribute('aria-invalid', 'true'); errs.push(id); };
        const v = (id) => ($(`#${id}`)?.value || '').trim();
        if (step === 0) {
          if (!v('first')) fail('first', 'Enter your first name.');
          if (!v('last')) fail('last', 'Enter your last name.');
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('email'))) fail('email', v('email') ? 'Enter an email like name@example.com.' : 'Enter your email address.');
          if (!v('country')) fail('country', 'Select your country.');
          const missing = RULES_PW.filter(([, , t]) => !t($('#password').value)).map(([, l]) => l.toLowerCase());
          if (missing.length) fail('password', `Your password needs ${missing.join(', ')}.`);
          if (!$('#repeat').value) fail('repeat', 'Repeat your password.');
          else if ($('#repeat').value !== $('#password').value) fail('repeat', 'The passwords do not match.');
          if (!$('#terms').checked) fail('terms', 'Accept the Terms and Conditions to create your account.');
          if (!errs.length) Object.assign(data, { first: v('first'), last: v('last'), email: v('email'), country: v('country'), optin: $('#optin').checked, terms: true });
        } else if (step === 1) {
          if (!v('dob')) fail('dob', 'Enter your date of birth.');
          else if (new Date(v('dob')) > new Date('2010-12-10')) fail('dob', 'You must be 16 or older to play.');
          if (!v('city')) fail('city', 'Enter your city.');
          if (!errs.length) Object.assign(data, { dob: v('dob'), city: v('city') });
        } else if (step === 2) {
          if (!v('fav')) fail('fav', 'Pick your favourite team.');
          if (!errs.length) data.fav = v('fav');
        }
        if (errs.length) {
          const box = $('#su-error');
          box.textContent = errs.length === 1 ? 'Fix the highlighted field.' : `Fix the ${errs.length} highlighted fields.`;
          box.hidden = false;
          $(`#${errs[0]}`).focus();
          return;
        }
        try { sessionStorage.setItem(KEY, JSON.stringify(data)); } catch { /* ignore */ }
        step += 1;
        render(true);
      });
    }
    render(false);
  },

  /* ---------- create team: pre-step ---------- */
  create(H) {
    const { F, $, esc } = H;
    let fav = '';
    try { fav = JSON.parse(sessionStorage.getItem('f27-signup-v1') || '{}').fav || ''; } catch { /* ignore */ }
    const late = Math.round((100 + 0.3 * (F.nextRound - 1)) * 10) / 10;
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-10 grid gap-10 lg:grid-cols-[1fr_1fr] items-start">
        <section aria-labelledby="ct-h" class="slab p-6 sm:p-8">
          <p class="text-sm text-(--muted) font-semibold">Classic fantasy · team 2 of 2</p>
          <h1 id="ct-h" class="display font-bold text-5xl leading-none mt-1 mb-6">Create your team</h1>
          <form id="ct" class="grid gap-5" novalidate>
            <div class="grid gap-1.5">
              <label for="tname" class="font-semibold">Team name</label>
              <input id="tname" class="field" maxlength="24" autocomplete="off" aria-describedby="tname-hint tname-err">
              <p id="tname-hint" class="text-sm text-(--muted)">3 to 24 characters. Shown in the Global League and the rankings.</p>
              <p id="tname-err" class="text-sm text-(--bad) font-semibold" hidden></p>
            </div>
            <div class="grid gap-1.5">
              <label for="tfav" class="font-semibold">Favourite team</label>
              <select id="tfav" class="field" aria-describedby="tfav-err"><option value="">Pick your team</option>${[...F.teams.values()].sort((a, b) => a.short.localeCompare(b.short)).map((t) => `<option value="${esc(t.code)}" ${fav === t.code ? 'selected' : ''}>${esc(t.short)}</option>`).join('')}</select>
              <p id="tfav-err" class="text-sm text-(--bad) font-semibold" hidden></p>
            </div>
            <button class="btn btn-orange tag !min-h-12 text-xl" type="submit">Next: pick your players</button>
          </form>
        </section>
        <section aria-labelledby="ct-info" class="grid gap-4">
          <h2 id="ct-info" class="display font-bold text-3xl">Joining in Round ${F.nextRound}</h2>
          <dl class="grid grid-cols-2 gap-px bg-(--line) border border-(--line)">
            <div class="bg-(--panel) px-4 py-3"><dt class="text-xs text-(--muted)">Your budget</dt><dd class="num text-4xl text-(--orange)">${late.toFixed(1)}</dd><dd class="text-xs text-(--muted)">100 + 0.3 × ${F.nextRound - 1} Rounds played</dd></div>
            <div class="bg-(--panel) px-4 py-3"><dt class="text-xs text-(--muted)">Entry score</dt><dd class="num text-4xl">Avg</dd><dd class="text-xs text-(--muted)">The average team score, added at the end of the Round</dd></div>
          </dl>
          <ul class="slab divide-y divide-(--line)">
            ${[['10 players + 1 coach', '4 guards, 4 forwards, 2 centers and a head coach.'], ['Max 4 per club', 'At most 4 players from the same EuroLeague team.'],
              ['Your picks are free', 'Building a new team does not use trades.']].map(([a, b]) => `<li class="px-4 py-3"><p class="display font-bold text-lg">${a}</p><p class="text-sm text-(--muted)">${b}</p></li>`).join('')}
          </ul>
        </section>
      </div>`;
    $('#ct').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#tname').value.trim(), team = $('#tfav').value;
      ['tname', 'tfav'].forEach((id) => { $(`#${id}-err`).hidden = true; $(`#${id}`).removeAttribute('aria-invalid'); });
      const errs = [];
      if (name.length < 3) { $('#tname-err').textContent = 'Enter a team name of at least 3 characters.'; errs.push('tname'); }
      if (!team) { $('#tfav-err').textContent = 'Pick your favourite team.'; errs.push('tfav'); }
      errs.forEach((id) => { $(`#${id}-err`).hidden = false; $(`#${id}`).setAttribute('aria-invalid', 'true'); });
      if (errs.length) { $(`#${errs[0]}`).focus(); return; }
      try { localStorage.removeItem('f27-squad-new-v2'); } catch { /* ignore */ }
      location.href = H.href(`team.html?new=1&name=${encodeURIComponent(name)}`);
    });
  },

  /* ---------- lineups ---------- */
  lineups(H) {
    const { F, $, esc, fmt1, team } = H;
    const S = F.status;
    const games = [...F.rounds.get(S.round)].sort((a, b) => F.kickoff(a) - F.kickoff(b));
    let sel = (location.hash.slice(1) && games.find((g) => g.code === location.hash.slice(1))) || games.find((g) => g.turn === S.turn) || games[0];
    const ORDER = { G: 0, F: 1, C: 2 };
    function split(code) {
      const roster = F.players.filter((p) => p.team === code).sort((a, b) => b.price - a.price);
      const starters = [];
      for (const [pos, n] of [['G', 2], ['F', 2], ['C', 1]]) starters.push(...roster.filter((p) => p.posLetter === pos && p.avail !== 'OUT').slice(0, n));
      const bench = roster.filter((p) => !starters.includes(p)).sort((a, b) => ORDER[a.posLetter] - ORDER[b.posLetter] || b.price - a.price);
      return { starters, bench };
    }
    const row = (p, right) => `
      <li><button data-player="${esc(p.code)}" class="w-full grid ${right ? 'grid-cols-[auto_1fr_auto]' : 'grid-cols-[auto_1fr_auto]'} items-center gap-x-3 gap-y-1 bg-(--panel) hover:bg-(--panel-2) px-3 py-2 text-left cursor-pointer min-h-14">
        <span class="w-8 h-8 grid place-items-center display font-extrabold bg-(--panel-2) text-(--orange)" aria-label="${F.POS_NAME[p.posLetter]}">${p.posLetter}</span>
        <span class="min-w-0"><span class="block display font-bold text-lg leading-tight uppercase truncate">${esc(p.last)}</span>${F.availBar(p.avail, { compact: true })}</span>
        <span class="num text-xl">${fmt1(p.price)}<span class="text-xs not-italic font-semibold text-(--muted) ml-0.5">cr</span></span>
      </button></li>`;
    function side(code, right) {
      const { starters, bench } = split(code);
      return `
        <section aria-labelledby="side-${code}" class="min-w-0">
          <h3 id="side-${code}" class="flex items-center gap-2 mb-3 ${right ? 'sm:flex-row-reverse sm:text-right' : ''}">${F.crest(code, 'w-8 h-8 object-contain')}<span class="display font-bold text-2xl">${esc(team(code)?.short || code)}</span></h3>
          <h4 class="text-xs font-bold uppercase tracking-wider text-(--muted) mb-1.5">Starting five</h4>
          <ul class="grid gap-1.5 mb-5">${starters.map((p) => row(p, right)).join('')}</ul>
          <h4 class="text-xs font-bold uppercase tracking-wider text-(--muted) mb-1.5">Bench</h4>
          <ul class="grid gap-1.5">${bench.map((p) => row(p, right)).join('')}</ul>
        </section>`;
    }
    function draw() {
      const turns = Array.from({ length: F.rounds.get(S.round).turns }, (_, i) => i + 1);
      $('#main').innerHTML = `
        <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8">
          <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
            <h1 class="display font-bold text-4xl md:text-5xl">Lineups <span class="text-(--muted)">Round ${S.round}</span></h1>
            <p class="text-sm text-(--muted) max-w-[52ch]">Expected starters are each club's most valuable available players per position. Bars show the latest injury report.</p>
          </div>
          <nav aria-label="Round ${S.round} games" class="relative flex gap-4 overflow-x-auto scroll-x pb-3 mb-6">
            ${turns.map((t) => `
              <div class="shrink-0">
                <p class="text-xs font-bold uppercase tracking-wider text-(--muted) mb-1.5">Turn ${t} · ${F.fmtDate(F.turnGames(S.round, t)[0].date)}</p>
                <ul class="flex gap-1.5">${games.filter((g) => g.turn === t).map((g) => `
                  <li><a href="#${g.code}" data-game="${g.code}" ${g === sel ? 'aria-current="true"' : ''} class="flex flex-col items-center gap-1 px-2.5 py-2 min-w-[92px] ${g === sel ? 'bg-(--text) text-(--ink)' : 'bg-(--panel) hover:bg-(--panel-2)'}">
                    <span class="text-[11px] font-semibold ${g === sel ? '' : 'text-(--muted)'}">${esc(g.time || 'TBC')}</span>
                    <span class="flex items-center gap-1.5">${F.crest(g.home, 'w-6 h-6 object-contain')}${F.crest(g.away, 'w-6 h-6 object-contain')}</span>
                    <span class="display font-bold text-sm">${esc(g.home)} · ${esc(g.away)}</span>
                    <span class="sr-only">${esc(team(g.home)?.name)} against ${esc(team(g.away)?.name)}</span></a></li>`).join('')}</ul>
              </div>`).join('')}
          </nav>
          <section aria-labelledby="game-h" class="slab mb-6">
            <h2 id="game-h" class="sr-only">${esc(team(sel.home)?.short)} against ${esc(team(sel.away)?.short)}</h2>
            <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-4">
              <span class="flex items-center gap-3 min-w-0">${F.crest(sel.home, 'w-12 h-12 object-contain shrink-0')}<span class="display font-bold text-xl sm:text-2xl truncate">${esc(team(sel.home)?.short)}</span></span>
              <span class="text-center"><span class="block text-sm text-(--muted)">${F.fmtDate(sel.date, { weekday: 'long', day: 'numeric', month: 'short' })}</span><span class="block num text-3xl">${esc(sel.time || 'TBC')}</span><span class="block text-xs text-(--muted)">Turn ${sel.turn}</span></span>
              <span class="flex items-center gap-3 min-w-0 flex-row-reverse text-right">${F.crest(sel.away, 'w-12 h-12 object-contain shrink-0')}<span class="display font-bold text-xl sm:text-2xl truncate">${esc(team(sel.away)?.short)}</span></span>
            </div>
          </section>
          <div class="grid gap-8 sm:grid-cols-2">${side(sel.home, false)}${side(sel.away, true)}</div>
          <section aria-labelledby="legend-h" class="mt-8 slab px-4 py-3">
            <h2 id="legend-h" class="display font-bold text-lg mb-2">Availability</h2>
            <ul class="flex flex-wrap gap-x-6 gap-y-2">${F.AVAIL_KEYS.map((k) => `<li>${F.availBar(k)}</li>`).join('')}</ul>
          </section>
        </div>`;
      document.querySelectorAll('[data-game]').forEach((a) => a.addEventListener('click', (e) => {
        e.preventDefault();
        sel = games.find((g) => g.code === a.dataset.game);
        history.replaceState(null, '', `#${sel.code}`);
        draw();
        document.querySelector(`[data-game="${sel.code}"]`).focus();
      }));
    }
    draw();
  },

  /* ---------- standings ---------- */
  standings(H) {
    const { F, $, esc, team } = H;
    const rows = F.standings();
    const zone = (i) => (i < 6 ? 'border-(--orange)' : i < 10 ? 'border-[#f2d16b]' : 'border-transparent');
    const rec = (w, l) => `${w}-${l}`;
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8">
        <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
          <h1 class="display font-bold text-4xl md:text-5xl">Standings</h1>
          <p class="text-(--muted)">EuroLeague regular season ${esc(F.D.season.replace('E', ''))}-${String(+F.D.season.slice(1) + 1).slice(2)} after Round ${F.lastRound}</p>
        </div>
        <div class="slab relative overflow-x-auto scroll-x">
          <table class="w-full text-sm border-collapse">
            <caption class="sr-only">EuroLeague standings: games played, wins, losses, win percentage, points for and against, home and away record, overtime record, last 10 games</caption>
            <thead><tr class="text-left text-(--muted)">
              <th scope="col" class="px-3 py-2 w-10">#</th>
              <th scope="col" class="px-3 py-2 sticky left-0 bg-(--panel) z-10">Club</th>
              ${[['GP', 'Games played'], ['W', 'Wins'], ['L', 'Losses'], ['Win%', 'Win percentage'], ['PTS+', 'Points scored'], ['PTS-', 'Points allowed'], ['+/-', 'Point difference'], ['H', 'Home record'], ['A', 'Away record'], ['OT', 'Overtime record'], ['L10', 'Last 10 games'], ['Streak', 'Current streak']]
                .map(([a, t]) => `<th scope="col" class="px-2 py-2 text-right whitespace-nowrap"><abbr title="${t}" class="no-underline">${a}</abbr></th>`).join('')}
            </tr></thead>
            <tbody>${rows.map((r, i) => {
              const l10 = r.seq.slice(-10);
              return `<tr class="border-t border-(--line) hover:bg-(--panel-2)/60">
                <td class="px-3 py-2 border-l-4 ${zone(i)} num text-lg">${i + 1}</td>
                <th scope="row" class="px-3 py-2 font-normal sticky left-0 bg-(--panel) z-10"><span class="flex items-center gap-2 whitespace-nowrap">${F.crest(r.t, 'w-7 h-7 object-contain')}<span class="display font-bold text-base">${esc(team(r.t)?.short || r.t)}</span></span></th>
                <td class="px-2 text-right tabular-nums">${r.gp}</td>
                <td class="px-2 text-right tabular-nums font-semibold">${r.w}</td>
                <td class="px-2 text-right tabular-nums">${r.l}</td>
                <td class="px-2 text-right tabular-nums">${(r.pct * 100).toFixed(1).replace('.0', '')}%</td>
                <td class="px-2 text-right tabular-nums">${r.pf}</td>
                <td class="px-2 text-right tabular-nums">${r.pa}</td>
                <td class="px-2 text-right tabular-nums ${r.diff > 0 ? 'text-(--good)' : r.diff < 0 ? 'text-(--bad)' : ''}">${r.diff > 0 ? '+' : ''}${r.diff}</td>
                <td class="px-2 text-right tabular-nums">${rec(r.hw, r.hl)}</td>
                <td class="px-2 text-right tabular-nums">${rec(r.aw, r.al)}</td>
                <td class="px-2 text-right tabular-nums text-(--muted)">-</td>
                <td class="px-2 text-right tabular-nums">${rec(l10.filter((x) => x === 'W').length, l10.filter((x) => x === 'L').length)}</td>
                <td class="px-3 text-right"><span class="display font-bold px-1.5 ${r.streak.startsWith('W') ? 'bg-[#1c3a22] text-[#9fe8ad]' : 'bg-[#4a1d16] text-[#ffb8aa]'}">${r.streak}</span></td>
              </tr>`; }).join('')}</tbody>
          </table>
        </div>
        <ul class="flex flex-wrap gap-x-6 gap-y-2 mt-3 text-sm text-(--muted)">
          <li class="flex items-center gap-2"><span class="w-1 h-5 bg-(--orange)" aria-hidden="true"></span>1st to 6th: Playoffs</li>
          <li class="flex items-center gap-2"><span class="w-1 h-5 bg-[#f2d16b]" aria-hidden="true"></span>7th to 10th: Play-in</li>
          <li>Ties are broken by point difference here; the official order uses head-to-head results. OT record follows once the sync stores overtime.</li>
        </ul>
      </div>`;
  },

  /* ---------- news ---------- */
  news(H) {
    const { $, esc, F } = H;
    const items = H.NEWS();
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
        <h1 class="display font-bold text-4xl md:text-5xl mb-6">News</h1>
        <article id="${items[0].id}" class="court border border-(--line) mb-8" aria-labelledby="n-${items[0].id}">
          ${H.courtLines()}
          <div class="relative px-6 py-10 md:px-10 md:py-14 max-w-[720px]">
            <p class="text-xs font-bold uppercase tracking-wider text-(--orange)">${esc(items[0].tag)} · ${F.fmtDate(items[0].date, { day: 'numeric', month: 'long' })}</p>
            <h2 id="n-${items[0].id}" class="display font-extrabold text-5xl md:text-6xl leading-[0.95] mt-2">${esc(items[0].title)}</h2>
            <p class="text-lg mt-4">${esc(items[0].body)}</p>
          </div>
        </article>
        <ul class="grid gap-4 md:grid-cols-3">${items.slice(1).map((n) => `
          <li><article id="${n.id}" class="slab h-full px-5 py-4" aria-labelledby="n-${n.id}">
            <p class="text-xs font-bold uppercase tracking-wider text-(--orange)">${esc(n.tag)}</p>
            <h2 id="n-${n.id}" class="display font-bold text-2xl leading-tight mt-1">${esc(n.title)}</h2>
            <p class="text-sm text-(--muted) mt-1">${F.fmtDate(n.date, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
            <p class="mt-3">${esc(n.body)}</p>
          </article></li>`).join('')}</ul>
        <p class="text-sm text-(--muted) mt-6">News is written in the admin panel. Messages to players are sent by email (Brevo) from the admin's Messages area.</p>
      </div>`;
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  },

  /* ---------- rules ---------- */
  rules(H) {
    const { $, F } = H;
    const R = F.RULES;
    const sec = (id, t, html) => `<section id="${id}" aria-labelledby="${id}-h" class="scroll-mt-24"><h2 id="${id}-h" class="display font-bold text-3xl mb-2">${t}</h2><div class="prose-f27 text-(--text)/90">${html}</div></section>`;
    const table = (cap, head, rows) => `<div class="slab relative overflow-x-auto my-3"><table class="w-full text-sm"><caption class="sr-only">${cap}</caption>
      <thead><tr class="text-left text-(--muted)">${head.map((h, i) => `<th scope="col" class="px-3 py-2 ${i ? 'text-right' : ''}">${h}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr class="border-t border-(--line)">${r.map((c, i) => `<td class="px-3 py-1.5 ${i ? 'text-right tabular-nums' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    const toc = [['play', 'How to play'], ['squad', 'Your squad'], ['scoring', 'Player scoring'], ['coach', 'Coach scoring'], ['turns', 'Rounds, Turns and locking'], ['subs', 'Substitutions'], ['trades', 'Trades'], ['prices', 'Prices'], ['availability', 'Availability'], ['late', 'Joining late'], ['moved', 'Postponed games']];
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8 grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Rules sections" class="lg:sticky lg:top-24 self-start">
          <h1 class="display font-bold text-4xl md:text-5xl mb-4">Rules</h1>
          <ol class="grid gap-0.5 text-sm">${toc.map(([id, t]) => `<li><a href="#${id}" class="block px-3 py-2 min-h-10 text-(--muted) hover:text-(--text) hover:bg-(--panel)">${t}</a></li>`).join('')}</ol>
        </nav>
        <div class="grid gap-10 max-w-[760px] min-w-0">
          ${sec('play', 'How to play', `<p>Classic mode is all against all. Build up to <strong>2 teams</strong>, each with <strong>${R.budget} credits</strong>. Any player can be in any number of teams. Your players score with their real EuroLeague stats, and your teams compete in the Global League.</p>`)}
          ${sec('squad', 'Your squad', `<p>Each team has <strong>10 players and a head coach</strong>: 4 guards, 4 forwards and 2 centers. A formation picks the starting five (guards-forwards-centers):</p>
            <ul><li>${R.formations.join(', ')}</li><li>The <strong>6th man</strong> can play any position and scores full points.</li><li>The other 4 players are the <strong>bench</strong> and score half points.</li>
            <li>At most <strong>${R.maxPerTeam} players</strong> from the same EuroLeague club (the coach does not count).</li><li>Selling a player leaves his slot empty where it is; nothing moves around.</li></ul>`)}
          ${sec('scoring', 'Player scoring', `<p>The base score is the player's performance index rating (PIR), regular time and overtime:</p>
            ${table('Player actions and points', ['Action', 'Points'], [['Point scored', '+1'], ['Rebound', '+1'], ['Assist', '+1'], ['Steal', '+1'], ['Block made', '+1'], ['Foul drawn', '+1'], ['Turnover', '−1'], ['Shot blocked by an opponent', '−1'], ['Foul committed', '−1'], ['Missed shot', '−1'], ['Missed free throw', '−1']])}
            <p>Then, in this order:</p><ul><li><strong>Team win:</strong> +10% of the score's size (18 becomes 19.8; −3 becomes −2.7).</li><li><strong>Captain</strong> (starting five only): ×2. <strong>Bench</strong>: ×0.5. Starters, the 6th man and the coach count 100%.</li><li>Each player's final score is rounded to 1 decimal.</li></ul>
            <p class="slab px-4 py-3"><strong>Example:</strong> your captain has 18 PIR and his team wins. 18 + 1.8 = 19.8, then ×2 = <strong>39.6</strong>.</p>`)}
          ${sec('coach', 'Coach scoring', `<p>The coach scores on his team's result, even if he is absent or ejected.</p>
            ${table('Coach points by result', ['Result', 'Win', 'Loss'], [['By 1 to 10 points, or in overtime', '+10', '−5'], ['By 11 to 20 points', '+20', '−10'], ['By 21 points or more', '+25', '−20']])}`)}
          ${sec('turns', 'Rounds, Turns and locking', `<p>A <strong>Round</strong> is split into <strong>Turns</strong>: each Turn is one game day (T1, T2, sometimes T3). The game has three states:</p>
            <ul><li><strong>Trades open:</strong> between Rounds. Buy, sell, substitute, pick your captain and formation.</li>
            <li><strong>Game locked:</strong> from the first tip-off of each game day until that Turn's scores are verified. No changes at all.</li>
            <li><strong>Substitutions open:</strong> between Turns of the same Round. Swap court and bench, change captain and formation. No trades.</li></ul>
            <p>The countdown at the top shows when the next lock starts. Scores update live every 5 minutes; during a game the +10% win bonus goes to the team that is leading at that moment.</p>`)}
          ${sec('subs', 'Substitutions', `<p>You can make <strong>${R.subs} substitutions per Round</strong> between Turns; some Rounds have unlimited substitutions. One swap between court and bench counts as 1 substitution. A player moved to the bench scores half points. Line up the players who play in Turn 1 before the Round starts, and keep options for later Turns.</p>`)}
          ${sec('trades', 'Trades', `<p>The market opens between Rounds. You can sell up to <strong>${R.sells} players</strong> per Round and buy new ones; the coach counts as one of the ${R.sells}. Trades are unlimited in the Play-in, Playoffs and Final Four, and in announced windows during the regular season.</p>
            <p>Changed your mind? <strong>Reset</strong> (↺ next to the court) puts back the team you had at the end of the last Round and gives your trades back.</p>`)}
          ${sec('prices', 'Prices', `<p>Player prices change after every Round with their score and their starting value: with the same score, a cheaper player gains more. Your team's value changes with them, and so does your buying power.</p>`)}
          ${sec('availability', 'Availability', `<p>Bars show each player's status from the latest injury report:</p>
            <ul class="!list-none !pl-0 grid gap-2">${F.AVAIL_KEYS.map((k) => `<li>${F.availBar(k)}</li>`).join('')}</ul>`)}
          ${sec('late', 'Joining late', `<p>Teams created after the season started get <strong>100 + 0.3 credits for every Round played</strong> (Round 7: 101.8). They start with the average team score, added at the end of the Round. Players picked during a Round do not score in that Round.</p>`)}
          ${sec('moved', 'Postponed games', `<p>Games moved between two Rounds still count. Games moved while a Round is in progress give the players involved (and their coach) their season average at the end of Turn 1. A captain on an awarded average is not doubled; a captain in a cancelled game keeps the double.</p>`)}
        </div>
      </div>`;
  },

  /* ---------- prizes ---------- */
  prizes(H) {
    const { $ } = H;
    const prizes = [['1st', 'Season champion', 'Grand prize, to be announced'], ['2nd', 'Runner-up', 'Prize to be announced'], ['3rd', 'Third place', 'Prize to be announced']];
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
        <h1 class="display font-bold text-4xl md:text-5xl mb-2">Prizes</h1>
        <p class="text-(--muted) mb-8 max-w-[60ch]">The best managers of the season win. Prizes are set by the Fantasy27 team and may change before the season ends.</p>
        <section aria-labelledby="season-h" class="mb-10">
          <h2 id="season-h" class="display font-bold text-3xl mb-4">Season prizes · Global League</h2>
          <ol class="grid gap-3 md:grid-cols-3">${prizes.map(([place, t, d], i) => `
            <li class="slab ${i === 0 ? 'court md:row-span-1' : ''} relative overflow-hidden px-5 py-6">
              ${i === 0 ? H.courtLines() : ''}
              <div class="relative"><p class="num text-6xl ${i === 0 ? 'text-(--orange)' : 'text-(--muted)'}">${place}</p>
              <h3 class="display font-bold text-2xl">${t}</h3><p class="text-(--muted)">${d}</p></div>
            </li>`).join('')}</ol>
        </section>
        <section aria-labelledby="round-h" class="grid gap-4 md:grid-cols-2">
          <div class="slab px-5 py-4"><h2 id="round-h" class="display font-bold text-2xl">Monthly prize</h2><p class="text-(--muted)">The team with the most points in a calendar month. Prize to be announced.</p></div>
          <div class="slab px-5 py-4"><h2 class="display font-bold text-2xl">Who can win</h2><p class="text-(--muted)">Verified accounts that follow the rules. Each person can win once per prize, with their best team.</p></div>
        </section>
        <p class="text-sm text-(--muted) mt-6">This page's content is edited in the admin panel.</p>
      </div>`;
  },

  /* ---------- contact ---------- */
  contact(H) {
    const { $ } = H;
    const f = (id, label, input) => `<div class="grid gap-1.5"><label for="${id}" class="font-semibold">${label}</label>${input}<p id="${id}-err" class="text-sm text-(--bad) font-semibold" hidden></p></div>`;
    $('#main').innerHTML = `
      <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8 grid gap-10 lg:grid-cols-[1.2fr_1fr] items-start">
        <section aria-labelledby="c-h" class="slab p-6 sm:p-8">
          <h1 id="c-h" class="display font-bold text-4xl md:text-5xl mb-2">Contact us</h1>
          <p class="text-(--muted) mb-6">Questions about the rules, your account or a score? We usually reply within two working days.</p>
          <div id="c-done" class="bg-(--panel-2) border-l-4 border-(--good) px-4 py-3 mb-4" role="status" hidden></div>
          <form id="cf" class="grid gap-4" novalidate>
            <div class="grid sm:grid-cols-2 gap-4">
              ${f('cname', 'Name', '<input id="cname" class="field" autocomplete="name" value="Chris V." aria-describedby="cname-err">')}
              ${f('cemail', 'Email', '<input id="cemail" type="email" class="field" autocomplete="email" aria-describedby="cemail-err">')}
            </div>
            ${f('csub', 'Topic', '<select id="csub" class="field" aria-describedby="csub-err"><option value="">Choose a topic</option><option>Rules and scoring</option><option>My account</option><option>A wrong score or price</option><option>Prizes</option><option>Something else</option></select>')}
            ${f('cmsg', 'Message', '<textarea id="cmsg" rows="6" class="field !py-2" maxlength="2000" aria-describedby="cmsg-hint cmsg-err"></textarea><p id="cmsg-hint" class="text-sm text-(--muted)">At least 20 characters.</p>')}
            <button class="btn btn-orange tag !min-h-12 text-xl" type="submit">Send message</button>
          </form>
        </section>
        <aside aria-labelledby="faq-h" class="grid gap-3">
          <h2 id="faq-h" class="display font-bold text-3xl">Quick answers</h2>
          ${[['When does my team lock?', 'At the first tip-off of each game day. The countdown at the top shows the time left.', 'turns'], ['How many trades do I have?', 'Up to 4 sells per Round, the coach included.', 'trades'], ['Why did my player score half?', 'Bench players score 50%. Move him to the court before the next lock.', 'subs']]
            .map(([q, a, id]) => `<details class="slab px-4 py-3"><summary class="cursor-pointer font-semibold min-h-8">${q}</summary><p class="text-(--muted) mt-2">${a} <a href="rules.html#${id}" class="underline underline-offset-4 text-(--text)">Read the rule</a></p></details>`).join('')}
        </aside>
      </div>`;
    $('#cf').addEventListener('submit', (e) => {
      e.preventDefault();
      const errs = [];
      const fail = (id, msg) => { $(`#${id}-err`).textContent = msg; $(`#${id}-err`).hidden = false; $(`#${id}`).setAttribute('aria-invalid', 'true'); errs.push(id); };
      ['cname', 'cemail', 'csub', 'cmsg'].forEach((id) => { $(`#${id}-err`).hidden = true; $(`#${id}`).removeAttribute('aria-invalid'); });
      if (!$('#cname').value.trim()) fail('cname', 'Enter your name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test($('#cemail').value.trim())) fail('cemail', 'Enter an email like name@example.com.');
      if (!$('#csub').value) fail('csub', 'Choose a topic.');
      if ($('#cmsg').value.trim().length < 20) fail('cmsg', 'Write at least 20 characters.');
      if (errs.length) { $(`#${errs[0]}`).focus(); return; }
      $('#cf').reset();
      const done = $('#c-done');
      done.textContent = 'Message sent. We will reply to your email address.';
      done.hidden = false;
    });
  },
};
