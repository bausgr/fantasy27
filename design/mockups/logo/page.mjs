// Writes index.html (the five concepts) and continent.html (the chosen one in five sports typefaces): node design/mockups/logo/page.mjs
import { writeFileSync } from 'node:fs';

const CONCEPTS = [
  { id: 'seam-f', name: 'Seam F', idea: 'A basketball whose seams draw an F.', good: 'Reads at every size, even in a browser tab, and takes the place of today’s F27 badge without moving anything.', weak: 'Europe is only in the small line, not in the mark.' },
  { id: 'f-plus-l', name: 'F + L = E', idea: 'F for Fantasy stands on L for Land. Together they make the E of Europe, with the ball in the middle.', good: 'The strongest link between the name and Europe. The slanted ends come from the tags in the app, and the lettering is drawn for it.', weak: 'Some people will read an E first and need the name next to it.' },
  { id: 'continent', name: 'Continent', idea: 'Europe on the ball, crossed by its seams.', good: 'Explains itself at once and matches the map on the Home page. Best when large: covers, banners, shirts.', weak: 'Too much detail for a browser tab. Below 32 px it needs its simplified version.' },
  { id: 'globe-hoop', name: 'Globe hoop', idea: 'The ball drops through the hoop, and the net is the lower half of a globe.', good: 'The most basketball of the five. Friendly and easy to describe.', weak: 'It says world more than Europe, and the net closes up at small sizes.' },
  { id: 'five-star', name: 'Five star', idea: 'Five panels for the five starters, turning around one European star.', good: 'Has the most movement, and works well as a badge, a sticker or a loading animation.', weak: 'The ball is less obvious: some may see a camera shutter.' },
];

const SPORTS = [
  { id: 'kanit', name: 'Kanit', idea: 'Wide, heavy and leaning forward.', good: 'The most speed and weight, like the title of a sports broadcast. Its width balances the round ball.', weak: 'The longest on one line, so the narrow menu needs the two-line version.' },
  { id: 'saira', name: 'Saira', idea: 'Squared curves, as on racing numbers.', good: 'Technical and modern. The letters are more open, so it stays clear when small.', weak: 'Leans towards motorsport more than basketball.' },
  { id: 'teko', name: 'Teko', idea: 'Upright and square, like a scoreboard.', good: 'Solid and calm, with straight sides that are easy to print, cut or embroider.', weak: 'No movement: the least energetic of the five.' },
  { id: 'anton', name: 'Anton', idea: 'Tall poster capitals.', good: 'The biggest letters in the least width. Very strong on banners and shirts.', weak: 'The tight gaps inside the letters fill in at small sizes.' },
  { id: 'barlow', name: 'Barlow Condensed', idea: 'Narrow and slanted, like the name on a jersey.', good: 'Fast and compact: fits the app’s menu on one line better than Kanit or Saira.', weak: 'Lighter than the others next to the full ball.' },
].map((c) => ({ ...c, id: `continent/${c.id}`, key: c.id, compact: true }));

const img = (c, file, alt = '', cls = '') => `<img src="${c.id}/${file}.svg" alt="${alt}"${cls ? ` class="${cls}"` : ''}>`;

const section = (c) => `
  <section id="${c.key ?? c.id}" aria-labelledby="${c.key ?? c.id}-h">
    <div class="intro">
      <h2 id="${c.key ?? c.id}-h">${c.name}</h2>
      <p class="idea">${c.idea}</p>
      <dl><div><dt>Strong</dt><dd>${c.good}</dd></div><div><dt>Weak</dt><dd>${c.weak}</dd></div></dl>
    </div>
    <div class="board">
      <figure class="main dark">${img(c, 'logo-line-on-dark', `Fantasy Land logo, ${c.name}, on dark`)}</figure>
      <figure class="light">${img(c, 'logo-line-on-light', 'The same logo on white')}</figure>
      <figure class="stack dark">${img(c, 'stacked-on-dark', 'Stacked version')}</figure>
      <figure class="one ice">${img(c, 'logo-black', 'One colour, black')}</figure>
      <figure class="one photo">${img(c, 'logo-white', 'One colour, white')}</figure>
      <figure class="use site">
        <div class="shot" aria-hidden="true">
          <div class="tab">${img(c, 'small-on-dark')}<span>Home | Fantasy Land</span></div>
          <div class="app"><div class="side"><div class="brand">${img(c, c.compact ? 'compact-on-dark' : 'logo-on-dark')}</div><span class="on">Home</span><span>Stats</span><span>Lineups</span><span>Rankings</span></div>
          <div class="hero"><b>Round 18 locks in</b><strong>29h 14m</strong><i>My team</i></div></div>
        </div>
        <figcaption>Website and browser tab</figcaption>
      </figure>
      <figure class="use paper">
        <div class="cover" aria-hidden="true">${img(c, 'logo-line-on-light')}<div><b>Partnership proposal</b><span>Season 2026–27</span></div>${img(c, 'mark-on-light', '', 'big')}</div>
        <figcaption>Proposal cover</figcaption>
      </figure>
      <figure class="use sizes">
        <div>${img(c, 'app-icon', 'App icon', 'i96')}<span class="row">${img(c, 'mark-on-dark', '64 px', 'i64')}${img(c, 'small-on-dark', '32 px', 'i32')}${img(c, 'small-on-dark', '16 px', 'i16')}</span></div>
        <figcaption>App icon, then 64, 32 and 16 px</figcaption>
      </figure>
    </div>
  </section>`;

const font = (family, folder, weight) => `@font-face{font-family:'${family}';font-weight:${weight};src:url('../../../node_modules/@fontsource/${folder}/files/${folder}-latin-${weight}-normal.woff2') format('woff2')}`;

const page = (file, title, lead, nav, list) => writeFileSync(new URL(file, import.meta.url), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
${[400, 500, 600].map((w) => font('Plex', 'ibm-plex-sans', w)).join('\n')}
${font('PlexC', 'ibm-plex-sans-condensed', 700)}
:root{--ink:#101214;--panel:#1a1d20;--line:#3a4047;--text:#f2f4f5;--muted:#a4adb4;--ice:#4cc9f0;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--ink);color:var(--text);font:400 17px/1.5 Plex,system-ui,sans-serif;letter-spacing:-.012em}
main,header{max-width:1360px;margin:auto;padding-inline:clamp(16px,4vw,48px)}
header{padding-block:56px 24px}
h1,h2{font-family:PlexC,sans-serif;line-height:1.05;margin:0;letter-spacing:-.015em}
h1{font-size:clamp(2.2rem,5vw,3.6rem)}
header p{max-width:62ch;color:var(--muted);margin:14px 0 32px}
nav{display:grid;grid-template-columns:repeat(5,1fr);border:1px solid var(--line)}
nav a{display:grid;justify-items:center;gap:14px;padding:26px 10px 18px;color:inherit;text-decoration:none;font-weight:600}
nav a+a{border-left:1px solid var(--line)}
nav a:hover{background:var(--panel)}
a:focus-visible{outline:3px solid var(--ice);outline-offset:2px}
nav img{width:min(104px,70%)}
nav.rows{grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:12px;border:0}
nav.rows a,nav.rows a+a{border:0;background:var(--panel);padding:34px 24px 18px;color:var(--muted)}
nav.rows a:hover{background:#272b30;color:var(--text)}
nav.rows img{width:auto;height:96px;max-width:100%;object-fit:contain}
section{padding-block:72px 24px;scroll-margin-top:0}
.intro{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:8px 48px;margin-bottom:28px}
h2{font-size:2.4rem}
.idea{margin:8px 0 0;font-size:1.2rem;line-height:1.4;max-width:34ch;grid-column:1}
dl{margin:6px 0 0;grid-column:2;grid-row:1/3;display:grid;gap:10px;align-content:start}
dl div{display:grid;grid-template-columns:72px 1fr}
dt{font-weight:600;color:var(--ice)}dd{margin:0;color:var(--muted);max-width:60ch}
.board{display:grid;grid-template-columns:repeat(12,1fr);gap:12px}
figure{margin:0;display:grid;place-items:center;min-width:0}
figure>img{max-width:100%}
.dark{background:#1a1d20}.light{background:#fff}.ice{background:var(--ice)}
.photo{background:linear-gradient(90deg,rgba(0,0,0,.18) 50%,transparent 0) 0 0/96px,linear-gradient(160deg,#4a535b,#23282d)}
.main{grid-column:span 8;height:360px;padding:40px}.main img{width:min(640px,100%);max-height:220px}
.stack{grid-column:span 4;padding:32px}.stack img{height:250px;width:auto}
.light{grid-column:span 6;height:220px;padding:32px;order:1}.light img{width:min(420px,100%);max-height:130px}
.one{grid-column:span 3;height:220px;padding:28px;order:1}.one img{width:min(220px,100%);max-height:84px}
.use{order:2;place-items:stretch;align-content:start}
figcaption{color:var(--muted);font-size:.9rem;padding-top:8px}
.site{grid-column:span 6}.paper{grid-column:span 3}.sizes{grid-column:span 3}
.shot,.cover,.sizes>div{height:340px;overflow:hidden}
.shot{background:#272b30;border:1px solid var(--line);display:grid;grid-template-rows:38px 1fr}
.tab{display:flex;align-items:center;gap:8px;background:var(--ink);width:210px;margin:6px 0 0 10px;padding:0 12px;font-size:12px;border-radius:8px 8px 0 0}
.tab img{width:16px;height:16px}
.app{display:grid;grid-template-columns:200px 1fr;background:var(--ink)}
.side{border-right:1px solid var(--line);font-size:14px;font-weight:600;color:var(--muted)}
.brand{height:56px;display:flex;align-items:center;padding:0 14px;border-bottom:1px solid var(--line);margin-bottom:10px}
.brand img{height:34px;max-width:100%}
.side span{display:block;padding:9px 16px}.side .on{background:#1a1d20;color:var(--text);box-shadow:inset 3px 0 var(--ice)}
.hero{padding:56px 28px;background:radial-gradient(ellipse at 40% 20%,#1f2930,var(--ink) 78%);font-family:PlexC;min-width:0}
.hero b{display:block;color:var(--muted);font-size:20px}.hero strong{display:block;font-size:52px;line-height:1.1;white-space:nowrap}
.hero i{display:inline-block;margin-top:16px;padding:8px 22px 8px 16px;background:var(--ice);color:#03161d;font-style:normal;clip-path:polygon(0 0,100% 0,calc(100% - 10px) 100%,0 100%)}
.cover{background:#fff;color:#101214;position:relative;padding:26px 24px;display:flex;flex-direction:column;justify-content:space-between}
.cover>img:first-child{width:min(200px,85%);max-height:70px;object-fit:contain;object-position:left}
.cover b{display:block;font:700 26px/1.1 PlexC}.cover span{color:#4b545b;font-size:14px}
.cover .big{position:absolute;right:-52px;top:92px;width:164px}
.sizes>div{background:linear-gradient(180deg,#4a535b 0 60%,#1a1d20 60%);display:grid;grid-template-rows:60% 40%;place-items:center}
.i96{width:128px}.row{display:flex;align-items:center;gap:26px}.i64{width:64px}.i32{width:32px}.i16{width:16px}
@media(max-width:900px){
  nav{grid-template-columns:repeat(2,1fr)}nav a+a{border-left:0}nav a{border-bottom:1px solid var(--line)}
  .intro{grid-template-columns:1fr}dl{grid-column:1;grid-row:auto;margin-top:14px}
  .main,.stack,.light,.site,.paper,.sizes{grid-column:1/-1}.one{grid-column:span 6;height:150px;padding:18px}
  .main,.light{height:210px;padding:24px}section{padding-top:56px}
  .app{grid-template-columns:150px 1fr}.hero{padding:40px 16px}.hero strong{font-size:36px}.brand{padding:0 10px}
}
</style>
</head>
<body>
<header>
  <h1>${title}</h1>
  <p>${lead}</p>
  ${nav}
</header>
<main>${list.map(section).join('')}
</main>
</body>
</html>
`);

page('index.html', 'Five logos for Fantasy Land', 'All in the app’s Graphite Ice colours, all about basketball in Europe. Each one is shown on dark, on white, in one colour and in real use. The small line can be left out.',
  `<nav aria-label="Concepts">${CONCEPTS.map((c) => `<a href="#${c.id}">${img(c, 'mark-on-dark')}${c.name}</a>`).join('')}</nav>`, CONCEPTS);
page('continent.html', 'Continent in five sports typefaces', 'The same ball each time; only the lettering changes. All five typefaces are free to use, also commercially (SIL Open Font License).',
  `<nav class="rows" aria-label="Typefaces">${SPORTS.map((c) => `<a href="#${c.key}">${img(c, 'logo-on-dark')}${c.name}</a>`).join('')}</nav>`, SPORTS);
