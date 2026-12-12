// Direction A: Courtside. Extra pages (Phase 1, 2026-12-09; account pages Phase 3, 2026-12-10).
// Each page gets the shared helpers H from app.js.
const CX_COUNTRIES = ['Greece', 'Cyprus', 'Spain', 'Turkey', 'Serbia', 'Lithuania', 'Israel', 'Italy', 'France', 'Germany', 'Monaco', 'United Arab Emirates', 'United Kingdom', 'United States', 'Other'];

/* Account helpers, shared by the sign-up, login and account pages. */
window.CxAuth = (() => {
  const RULES_PW = [
    ['len', 'At least 8 characters', (v) => v.length >= 8],
    ['num', '1 number', (v) => /\d/.test(v)],
    ['up', '1 capital letter', (v) => /[A-Z]/.test(v)],
    ['low', '1 lowercase letter', (v) => /[a-z]/.test(v)],
    ['sp', '1 special character', (v) => /[^A-Za-z0-9]/.test(v)],
  ];
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const param = (k) => new URLSearchParams(location.search).get(k);
  const field = (id, label, input, hint = '') => `
    <div class="grid gap-1.5">
      <label for="${id}" class="font-semibold">${label}</label>
      ${input}
      ${hint ? `<p id="${id}-hint" class="text-sm text-(--muted)">${hint}</p>` : ''}
      <p id="${id}-err" class="text-sm text-(--bad) font-semibold" hidden></p>
    </div>`;
  const password = (id, label, ac, rules = false) => field(id, label, `
    <div class="relative"><input id="${id}" type="password" class="field !pr-20" autocomplete="${ac}" aria-describedby="${rules ? `${id}-rules ` : ''}${id}-err">
      <button type="button" data-show="${id}" class="absolute right-1 top-1/2 -translate-y-1/2 h-9 px-3 text-sm font-semibold text-(--muted) hover:text-(--text) cursor-pointer" aria-pressed="false" aria-label="Show password">Show</button></div>
    ${rules ? `<ul id="${id}-rules" data-rules-for="${id}" class="grid sm:grid-cols-2 gap-x-4 gap-y-1 text-sm mt-1" aria-label="Password must have">${RULES_PW.map(([k, l]) => `<li data-rule="${k}" class="flex items-center gap-2 text-(--muted)"><span class="w-4 text-center" aria-hidden="true">○</span>${l}<span class="sr-only">: not yet</span></li>`).join('')}</ul>` : ''}`);
  /** Show/hide buttons and the live password checklist. */
  function wirePasswords(root = document) {
    root.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => {
      const input = document.getElementById(b.dataset.show);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.textContent = show ? 'Hide' : 'Show';
      b.setAttribute('aria-pressed', String(show));
      b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    }));
    root.querySelectorAll('[data-rules-for]').forEach((ul) => {
      const input = document.getElementById(ul.dataset.rulesFor);
      input.addEventListener('input', () => RULES_PW.forEach(([k, , test]) => {
        const ok = test(input.value);
        const li = ul.querySelector(`[data-rule="${k}"]`);
        li.className = `flex items-center gap-2 ${ok ? 'text-(--good)' : 'text-(--muted)'}`;
        li.firstElementChild.textContent = ok ? '✓' : '○';
        li.lastElementChild.textContent = ok ? ': done' : ': not yet';
      }));
    });
  }
  const passwordError = (v) => {
    const missing = RULES_PW.filter(([, , t]) => !t(v)).map(([, l]) => l.toLowerCase());
    return missing.length ? `Your password needs ${missing.join(', ')}.` : '';
  };
  /** checks: [id, message or ''] pairs. Shows the errors, focuses the first, returns true when valid. */
  function validate(form, checks) {
    form.querySelectorAll('[id$="-err"]').forEach((x) => { x.hidden = true; x.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    const bad = checks.filter(([, msg]) => msg);
    for (const [id, msg] of bad) {
      const el = document.getElementById(`${id}-err`);
      el.textContent = msg;
      el.hidden = false;
      document.getElementById(id).setAttribute('aria-invalid', 'true');
    }
    if (bad.length) document.getElementById(bad[0][0]).focus();
    return !bad.length;
  }
  const G = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  const google = (href) => `<a href="${href}" class="btn btn-google">${G}Continue with Google</a>`;
  return { RULES_PW, EMAIL, param, field, password, wirePasswords, passwordError, validate, google, G };
})();

/* Split court panel for the signed-out account pages. */
function cxAuthFrame(H, body) {
  H.$('#main').innerHTML = `
    <div class="min-h-dvh grid lg:grid-cols-[1fr_1.25fr]">
      <section class="court relative hidden lg:flex flex-col justify-between p-10 xl:p-14 border-r border-(--line)" aria-label="About Fantasy27">
        ${H.courtLines()}
        <a href="../index.html" class="relative flex items-center gap-2" aria-label="Fantasy27 mockups overview">
          <span class="tag bg-(--orange) text-(--on-orange) display font-extrabold text-2xl leading-none px-3 py-2">F27</span><span class="display font-bold text-2xl">Fantasy27</span></a>
        <p class="relative display font-extrabold text-6xl xl:text-7xl leading-[0.9]">Back in<br>the <span class="text-(--orange)">game.</span></p>
        <p class="relative text-sm text-(--muted)">Remembered it? <a href="login.html" class="underline underline-offset-4 text-(--text)">Sign in</a></p>
      </section>
      <section class="px-4 py-8 sm:px-10 lg:px-14 flex flex-col lg:justify-center">
        <a href="../index.html" class="lg:hidden flex items-center gap-2 mb-10" aria-label="Fantasy27 mockups overview">
          <span class="tag bg-(--orange) text-(--on-orange) display font-extrabold text-xl leading-none px-3 py-1.5">F27</span><span class="display font-bold text-xl">Fantasy27</span></a>
        <div class="w-full max-w-[440px] mx-auto lg:mx-0">${body}</div>
      </section>
    </div>`;
}

/* Minimal header for signed-in pages until the Phase 4 shell. */
function cxAccountHeader(H, current) {
  const link = (href, key, label) => `<a href="${href}" ${key === current ? 'aria-current="page"' : ''} class="min-h-11 flex items-center px-3 font-semibold ${key === current ? 'text-(--orange)' : 'text-(--muted) hover:text-(--text)'}">${label}</a>`;
  return `
    <header class="border-b border-(--line) bg-(--ink)">
      <div class="mx-auto max-w-[900px] px-4 md:px-6 h-16 flex items-center gap-1">
        <a href="welcome.html" class="flex items-center gap-2 mr-auto" aria-label="Fantasy27 home">
          <span class="tag bg-(--orange) text-(--on-orange) display font-extrabold text-xl leading-none px-3 py-1.5">F27</span><span class="display font-bold text-xl hidden sm:inline">Fantasy27</span></a>
        <nav aria-label="Main" class="flex">${link('account.html', 'account', 'Account')}${link('login.html', 'out', 'Sign out')}</nav>
      </div>
    </header>`;
}

window.CxPages = {
  /* ---------- sign-up: 3 steps + review (?mode=google: after Google, no password) ---------- */
  signup(H) {
    const { F, $, esc } = H;
    const A = window.CxAuth;
    const google = A.param('mode') === 'google';
    const KEY = google ? 'f27-signup-google-v1' : 'f27-signup-v1';
    const COUNTRIES = CX_COUNTRIES;
    const STEPS = ['Account', 'About you', 'Favourite team', 'Review'];
    let data = google ? { first: 'Chris', last: 'Vasdaris', email: 'chris@example.com' } : {};
    try { Object.assign(data, JSON.parse(sessionStorage.getItem(KEY) || '{}')); } catch { /* ignore */ }
    let step = 0;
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
          ${google
            ? field('email', 'Email address', text('email', 'email', 'email', 'readonly'), 'From your Google account.')
            : field('email', 'Email address', text('email', 'email', 'email'))}
          ${field('country', 'Country', `<select id="country" class="field" autocomplete="country-name" aria-describedby="country-err"><option value="">Select your country</option>${COUNTRIES.map((c) => `<option ${data.country === c ? 'selected' : ''}>${c}</option>`).join('')}</select>`)}
          ${google ? '' : `${A.password('password', 'Password', 'new-password', true)}
          ${field('repeat', 'Repeat password', '<input id="repeat" type="password" class="field" autocomplete="new-password" aria-describedby="repeat-err">')}`}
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
                <h1 id="su-title" tabindex="-1" class="display font-bold text-4xl md:text-5xl leading-none mt-1 mb-6">${[google ? 'Finish your account' : 'Create your account', 'Tell us about you', 'Choose your favourite team', 'Check your details'][step]}</h1>
                ${step === 0 && !google ? `<div class="grid gap-4 mb-4">${A.google('signup.html?mode=google')}<p class="or">or sign up with email</p></div>` : ''}
                <form id="su" class="grid gap-4" novalidate aria-labelledby="su-title">
                  <div id="su-error" role="alert" class="bg-[#3a1712] border-l-4 border-(--bad) px-3 py-2 text-sm font-semibold" hidden></div>
                  ${body()}
                  <div class="flex gap-3 mt-2">
                    ${step > 0 ? '<button type="button" id="back" class="btn btn-ghost">Back</button>' : ''}
                    <button type="submit" id="next" class="btn btn-orange tag !min-h-12 text-xl flex-1">${['Continue', 'Next', 'Review', google ? 'Create account' : 'Finish'][step]}</button>
                  </div>
                </form>
                ${step === 0 ? '<p class="text-sm text-(--muted) mt-6">Mockup: nothing is sent anywhere.</p>' : ''}` : `
                <div class="slab p-6 grid gap-4">
                  <span class="w-14 h-14 grid place-items-center bg-(--orange) text-(--on-orange)" aria-hidden="true">${H.svg('M4 6h16v12H4zM4 7l8 6 8-6', 28)}</span>
                  <h1 id="su-title" tabindex="-1" class="display font-bold text-4xl leading-none">Check your email</h1>
                  <p>We sent a verification link to <strong>${esc(data.email)}</strong>. Open it within 24 hours to activate your account. You can sign in after that.</p>
                  <p class="text-sm text-(--muted)">No email after a few minutes? Check your spam folder or <button type="button" class="underline underline-offset-4 cursor-pointer" id="resend">send it again</button>.</p>
                  <a href="login.html" class="btn btn-orange tag !min-h-12 text-xl">Back to sign in</a>
                  <p class="text-sm text-(--muted)">Mockup: <a href="verify.html" class="underline underline-offset-4">open the link from the email</a>.</p>
                </div>`}
            </div>
          </section>
        </div>`;
      if (focusHeading) $('#su-title')?.focus();
      $('#resend')?.addEventListener('click', () => H.announce('Verification email sent again.'));
      if (step >= 4) return;
      $('#back')?.addEventListener('click', () => { step -= 1; render(true); });
      document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => { step = +b.dataset.goto; render(true); }));
      A.wirePasswords($('#su'));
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
          if (!google) {
            const pwErr = A.passwordError($('#password').value);
            if (pwErr) fail('password', pwErr);
            if (!$('#repeat').value) fail('repeat', 'Repeat your password.');
            else if ($('#repeat').value !== $('#password').value) fail('repeat', 'The passwords do not match.');
          }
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
        if (google && step === 3) { location.href = 'welcome.html'; return; }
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

  /* ---------- forgot password ---------- */
  forgot(H) {
    const { $, esc } = H;
    const A = window.CxAuth;
    cxAuthFrame(H, `
      <h1 id="fp-h" class="display font-bold text-4xl md:text-5xl leading-none">Forgot your password?</h1>
      <p class="text-(--muted) mt-2 mb-6">Enter your email and we'll send you a link to set a new one.</p>
      <form id="fp" class="grid gap-4" novalidate aria-labelledby="fp-h">
        ${A.field('email', 'Email address', '<input id="email" type="email" class="field" autocomplete="email" aria-describedby="email-err">')}
        <button class="btn btn-orange tag !min-h-12 text-xl" type="submit">Send reset link</button>
      </form>
      <p class="text-sm mt-6"><a href="login.html" class="underline underline-offset-4">Back to sign in</a></p>`);
    $('#fp').addEventListener('submit', (e) => {
      e.preventDefault();
      const email = $('#email').value.trim();
      if (!A.validate($('#fp'), [['email', A.EMAIL.test(email) ? '' : 'Enter an email like name@example.com.']])) return;
      cxAuthFrame(H, `
        <div class="slab p-6 grid gap-4">
          <h1 id="done-h" tabindex="-1" class="display font-bold text-4xl leading-none">Check your email</h1>
          <p>If <strong>${esc(email)}</strong> has an account, we sent a reset link. It works once, for 1 hour.</p>
          <p class="text-sm text-(--muted)">Nothing after a few minutes? Check your spam folder or <button type="button" id="resend" class="underline underline-offset-4 cursor-pointer">send it again</button>.</p>
          <a href="login.html" class="btn btn-orange tag !min-h-12 text-xl">Back to sign in</a>
          <p class="text-sm text-(--muted)">Mockup: <a href="reset.html" class="underline underline-offset-4">open the link from the email</a>.</p>
        </div>`);
      $('#done-h').focus();
      $('#resend').addEventListener('click', () => H.announce('If the account exists, the email is on its way.'));
    });
  },

  /* ---------- reset password (?state=expired) ---------- */
  reset(H) {
    const { $ } = H;
    const A = window.CxAuth;
    if (A.param('state') === 'expired') {
      cxAuthFrame(H, `
        <div class="slab p-6 grid gap-4">
          <h1 class="display font-bold text-4xl leading-none">This link no longer works</h1>
          <p>Reset links work once, for 1 hour. Ask for a new one.</p>
          <a href="forgot.html" class="btn btn-orange tag !min-h-12 text-xl">Send a new link</a>
        </div>`);
      return;
    }
    cxAuthFrame(H, `
      <h1 id="rp-h" class="display font-bold text-4xl md:text-5xl leading-none">Set a new password</h1>
      <p class="text-(--muted) mt-2 mb-6">You'll be signed out on your other devices.</p>
      <form id="rp" class="grid gap-4" novalidate aria-labelledby="rp-h">
        ${A.password('password', 'New password', 'new-password', true)}
        ${A.password('repeat', 'Repeat new password', 'new-password')}
        <button class="btn btn-orange tag !min-h-12 text-xl" type="submit">Save and sign in</button>
      </form>`);
    A.wirePasswords($('#rp'));
    $('#rp').addEventListener('submit', (e) => {
      e.preventDefault();
      const pw = $('#password').value;
      if (A.validate($('#rp'), [['password', A.passwordError(pw)], ['repeat', $('#repeat').value === pw ? '' : 'The passwords do not match.']])) location.href = 'welcome.html?from=reset';
    });
  },

  /* ---------- verify email (?state=verifying|done|expired) ---------- */
  verify(H) {
    const { $ } = H;
    const A = window.CxAuth;
    const state = A.param('state');
    const verifying = () => cxAuthFrame(H, `
      <div class="slab p-6 grid gap-4 justify-items-start" role="status">
        <span class="spin w-10 h-10 rounded-full border-4 border-(--line) border-t-(--orange)" aria-hidden="true"></span>
        <h1 class="display font-bold text-4xl leading-none">Verifying your email…</h1>
        <p class="text-(--muted)">This takes a moment.</p>
      </div>`);
    const done = () => {
      cxAuthFrame(H, `
        <div class="slab p-6 grid gap-4">
          <span class="w-14 h-14 grid place-items-center bg-(--orange) text-(--on-orange)" aria-hidden="true">${H.svg('M5 12l5 5 9-10', 30)}</span>
          <h1 id="v-h" tabindex="-1" class="display font-bold text-4xl leading-none">Email verified</h1>
          <p>Your account is active and you're signed in.</p>
          <a href="welcome.html" class="btn btn-orange tag !min-h-12 text-xl">Continue</a>
        </div>`);
      $('#v-h').focus();
    };
    const expired = () => {
      cxAuthFrame(H, `
        <h1 id="x-h" class="display font-bold text-4xl md:text-5xl leading-none">This link no longer works</h1>
        <p class="text-(--muted) mt-2 mb-6">Verification links work once, for 24 hours. If you already verified, just sign in. Otherwise ask for a new link.</p>
        <p id="sent" role="status" class="bg-(--panel-2) border-l-4 border-(--good) px-4 py-3 mb-4" hidden></p>
        <form id="vf" class="grid gap-4" novalidate aria-labelledby="x-h">
          ${A.field('email', 'Email address', '<input id="email" type="email" class="field" autocomplete="email" aria-describedby="email-err">')}
          <button class="btn btn-orange tag !min-h-12 text-xl" type="submit">Send a new link</button>
        </form>
        <p class="text-sm mt-6"><a href="login.html" class="underline underline-offset-4">Back to sign in</a></p>`);
      $('#vf').addEventListener('submit', (e) => {
        e.preventDefault();
        if (!A.validate($('#vf'), [['email', A.EMAIL.test($('#email').value.trim()) ? '' : 'Enter an email like name@example.com.']])) return;
        $('#sent').textContent = 'If that address still needs verifying, a new link is on its way.';
        $('#sent').hidden = false;
      });
    };
    if (state === 'expired') return expired();
    if (state === 'done') return done();
    verifying();
    if (!state) setTimeout(done, 1200);
  },

  /* ---------- welcome (placeholder until Phase 4) ---------- */
  welcome(H) {
    const { $ } = H;
    const reset = window.CxAuth.param('from') === 'reset';
    $('#main').innerHTML = `
      ${cxAccountHeader(H, 'welcome')}
      <section class="court border-b border-(--line)" aria-labelledby="w-h">
        ${H.courtLines()}
        <div class="relative mx-auto max-w-[900px] px-4 md:px-6 py-14 md:py-20">
          ${reset ? '<p role="status" class="bg-(--panel) border-l-4 border-(--good) px-4 py-3 mb-6 max-w-[480px]">Your new password is saved.</p>' : ''}
          <h1 id="w-h" class="display font-extrabold text-6xl md:text-8xl leading-[0.9]">You're in,<br><span class="text-(--orange)">Chris.</span></h1>
          <p class="mt-5 text-lg max-w-[48ch]">Your account is ready. Team building opens in an upcoming update; until then, check your details and read the rules.</p>
          <div class="mt-6 flex flex-wrap gap-3">
            <a href="account.html" class="btn btn-orange tag">My account</a>
            <a href="rules.html" class="btn btn-ghost bg-(--ink)/70">Read the rules</a>
          </div>
        </div>
      </section>`;
  },

  /* ---------- account (?account=linked | google) ---------- */
  account(H) {
    const { F, $, esc } = H;
    const A = window.CxAuth;
    const variant = A.param('account');
    const hasPassword = variant !== 'google';
    const linked = variant === 'google' || variant === 'linked';
    const opt = (list, sel) => list.map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
    const teams = [...F.teams.values()].sort((a, b) => a.short.localeCompare(b.short)).map((t) => [t.code, t.short]);
    const input = (id, label, type, value, ac) => A.field(id, label, `<input id="${id}" type="${type}" class="field" autocomplete="${ac}" value="${value}" aria-describedby="${id}-err">`);
    const section = (id, title, body, extra = '') => `
      <section aria-labelledby="${id}" class="slab p-5 sm:p-6 ${extra}">
        <h2 id="${id}" class="display font-bold text-2xl mb-4">${title}</h2>${body}
      </section>`;
    $('#main').innerHTML = `
      ${cxAccountHeader(H, 'account')}
      <div class="mx-auto max-w-[900px] px-4 md:px-6 py-8 grid gap-6">
        <h1 class="display font-bold text-4xl md:text-5xl">My account</h1>
        ${section('s-profile', 'Profile', `
          <form id="profile" class="grid gap-4" novalidate aria-labelledby="s-profile">
            <div class="grid sm:grid-cols-2 gap-4">
              ${input('first', 'First name', 'text', 'Chris', 'given-name')}
              ${input('last', 'Last name', 'text', 'Vasdaris', 'family-name')}
            </div>
            ${A.field('email', 'Email address', '<input id="email" type="email" class="field" value="chris@example.com" readonly aria-describedby="email-hint">', 'To change your email, <a href="contact.html" class="underline underline-offset-4 text-(--text)">contact us</a>.')}
            <div class="grid sm:grid-cols-2 gap-4">
              ${A.field('country', 'Country', `<select id="country" class="field" autocomplete="country-name" aria-describedby="country-err">${opt(CX_COUNTRIES.map((c) => [c, c]), 'Greece')}</select>`)}
              ${input('city', 'City', 'text', 'Athens', 'address-level2')}
              ${input('dob', 'Date of birth', 'date', '1990-05-14', 'bday')}
              ${A.field('fav', 'Favourite team', `<select id="fav" class="field" aria-describedby="fav-err">${opt(teams, teams[0]?.[0])}</select>`)}
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <button class="btn btn-orange tag" type="submit">Save profile</button>
              <p id="profile-ok" role="status" class="text-sm font-semibold text-(--good)"></p>
            </div>
          </form>`)}
        ${section('s-mail', 'E-mail notifications', `
          <div class="grid gap-1 divide-y divide-(--line)">
            <label class="flex items-center justify-between gap-4 cursor-pointer min-h-14 py-2"><span><span class="block font-semibold">Email me before each Round's deadline</span><span id="rem-hint" class="block text-sm text-(--muted)">One reminder 24 hours before the Round's first game, while you have a saved team.</span></span><input id="reminders" type="checkbox" role="switch" class="switch" aria-describedby="rem-hint"></label>
            <label class="flex items-center justify-between gap-4 cursor-pointer min-h-14 py-2"><span><span class="block font-semibold" id="optin-label">Prize news and offers</span></span><input id="optin" type="checkbox" role="switch" class="switch" checked></label>
          </div>
          <p class="text-sm text-(--muted) mt-2">Saved as soon as you switch them. Account emails (like password resets) are always sent.</p>`)}
        ${section('s-pw', hasPassword ? 'Change password' : 'Set a password', `
          ${hasPassword ? '' : '<p class="text-(--muted) mb-4">You sign in with Google. Set a password to also sign in with your email.</p>'}
          <form id="pw" class="grid gap-4 max-w-[440px]" novalidate aria-labelledby="s-pw">
            ${hasPassword ? A.password('current', 'Current password', 'current-password') : ''}
            ${A.password('password', 'New password', 'new-password', true)}
            ${A.password('repeat', 'Repeat new password', 'new-password')}
            <div class="flex flex-wrap items-center gap-3">
              <button class="btn btn-orange tag" type="submit">${hasPassword ? 'Change password' : 'Set password'}</button>
              <p id="pw-ok" role="status" class="text-sm font-semibold text-(--good)"></p>
            </div>
          </form>`)}
        ${section('s-google', 'Google sign-in', linked ? `
          <div class="flex flex-wrap items-center justify-between gap-4">
            <p class="flex items-center gap-3">${A.G}<span>Linked to <strong>chris@example.com</strong></span></p>
            <button type="button" id="unlink" class="btn btn-ghost" ${hasPassword ? '' : 'disabled aria-describedby="unlink-why"'}>Unlink Google</button>
          </div>
          ${hasPassword ? '' : '<p id="unlink-why" class="text-sm text-(--muted) mt-3">Set a password first, so you can still sign in.</p>'}` : `
          <p class="text-(--muted)">Not linked. To link it, sign out and choose “Continue with Google” with <strong class="text-(--text)">chris@example.com</strong>.</p>`)}
        ${section('s-del', 'Delete account', `
          <p class="text-(--muted) mb-4">Removes your account, profile and teams for good.</p>
          <button type="button" id="del" class="btn btn-ghost">Delete my account</button>`)}
        <p class="text-sm text-(--muted)">Mockup variants: <a class="underline" href="account.html">password only</a> · <a class="underline" href="account.html?account=linked">password and Google</a> · <a class="underline" href="account.html?account=google">Google only</a></p>
      </div>
      <dialog id="del-dlg" aria-labelledby="del-h">
        <form id="del-form" class="slab p-6 grid gap-4 max-w-[460px] mx-auto" novalidate>
          <h2 id="del-h" class="display font-bold text-3xl">Delete your account?</h2>
          <p>This cannot be undone. Your profile and teams are removed.</p>
          ${hasPassword
            ? A.password('delpw', 'Your password', 'current-password')
            : A.field('delpw', 'Type DELETE to confirm', '<input id="delpw" class="field" autocomplete="off" aria-describedby="delpw-err">')}
          <div class="flex flex-wrap justify-end gap-3"><button type="button" class="btn btn-ghost" data-keep>Keep my account</button><button type="submit" class="btn btn-danger">Delete account</button></div>
        </form>
      </dialog>`;
    A.wirePasswords($('#main'));
    $('#profile').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = (id) => $(`#${id}`).value.trim();
      $('#profile-ok').textContent = '';
      if (A.validate($('#profile'), [['first', v('first') ? '' : 'Enter your first name.'], ['last', v('last') ? '' : 'Enter your last name.'],
        ['city', v('city') ? '' : 'Enter your city.'], ['dob', v('dob') && v('dob') <= '2010-12-10' ? '' : 'You must be 16 or older to play.']])) $('#profile-ok').textContent = 'Profile saved.';
    });
    $('#optin').addEventListener('change', (e) => H.announce(e.target.checked ? 'Prize news and offers on.' : 'Prize news and offers off.'));
    $('#reminders').addEventListener('change', (e) => H.announce(e.target.checked ? 'Round reminders on.' : 'Round reminders off.'));
    $('#pw').addEventListener('submit', (e) => {
      e.preventDefault();
      const pw = $('#password').value;
      $('#pw-ok').textContent = '';
      const checks = [['password', A.passwordError(pw)], ['repeat', $('#repeat').value === pw ? '' : 'The passwords do not match.']];
      if (hasPassword) checks.unshift(['current', $('#current').value ? '' : 'Enter your current password.']);
      if (!A.validate($('#pw'), checks)) return;
      $('#pw').reset();
      $('#pw').querySelector('[id="password"]').dispatchEvent(new Event('input'));
      $('#pw-ok').textContent = hasPassword ? 'Password changed. Other devices were signed out.' : 'Password set.';
    });
    $('#unlink')?.addEventListener('click', () => H.announce('Google unlinked.'));
    $('#del').addEventListener('click', () => $('#del-dlg').showModal());
    $('[data-keep]').addEventListener('click', () => $('#del-dlg').close());
    $('#del-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = $('#delpw').value;
      const msg = hasPassword ? (v ? '' : 'Enter your password.') : (v === 'DELETE' ? '' : 'Type DELETE in capitals.');
      if (A.validate($('#del-form'), [['delpw', msg]])) location.href = 'login.html?state=deleted';
    });
    if (A.param('dialog') === 'delete') $('#del-dlg').showModal();
  },
};
