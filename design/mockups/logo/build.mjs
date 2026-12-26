// Draws every version of the five Fantasy Land logo concepts: node design/mockups/logo/build.mjs
// Output: <concept>/*.svg (no fonts needed) and *.png, then previews/*.png of index.html.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import * as marks from './marks.mjs';
import { loadFont, textPath } from './type.mjs';

const HERE = new URL('./', import.meta.url);
const TAGLINE = 'European basketball fantasy';

// Graphite Ice (app/assets/css/main.css).
const PALETTE = {
  'on-dark': { fg: '#f2f4f5', accent: '#4cc9f0', dim: '#56606a', line: '#a4adb4' },
  'on-light': { fg: '#101214', accent: '#1fa8d4', dim: '#d3dadf', line: '#4b545b' },
  white: { fg: '#ffffff', accent: '#ffffff', dim: null, line: '#ffffff' },
  black: { fg: '#000000', accent: '#000000', dim: null, line: '#000000' },
};

const plex = (w, s = 'normal') => loadFont(`ibm-plex-sans/files/ibm-plex-sans-latin-${w}-${s}.woff`);
const cond = (w, s = 'normal') => loadFont(`ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-${w}-${s}.woff`);
const inter = (w) => loadFont(`inter/files/inter-latin-${w}-normal.woff`);

/** A font's words, scaled to a cap height: { d, width, cap }. */
const set = (font, options = {}) => (text, cap) => {
  const capUnits = Math.max(...font.contours(font.gid(72)).flat().map((p) => p.y)); // H
  return { ...textPath(font, text, (cap * font.upm) / capUnits, options), cap };
};

/** Lettering drawn for F + L = E: same stroke and same slanted ends as the mark. 100 high. */
const DRAWN = {
  F: [66, 'M0 0H66L59 23H23V40H55L48 62H23V100H0Z'],
  A: [90, 'M32 0H58L90 100H66L60.5 81H29.5L24 100H0ZM45 27L35.5 61H54.5Z'],
  N: [80, 'M0 0H23L57 60V0H80V100H57L23 40V100H0Z'],
  T: [78, 'M0 0H78L71 23H50V100H27V23H0Z'],
  S: [72, 'M14 0H72L65 23H23V39H59L72 52V87L59 100H0L7 77H49V61H13L0 48V14Z'],
  Y: [86, 'M0 0H26L43 35L60 0H86L54.5 60V100H31.5V60Z'],
  L: [64, 'M0 0H23V77H64L57 100H0Z'],
  D: [78, 'M0 0H56L78 22V78L56 100H0ZM23 23V77H46L55 68V32L46 23Z'],
};
const DRAWN_KERN = { FA: -16, AN: 2, NT: 2, TA: -20, AS: -4, SY: -4, LA: 0, ND: 3 };
const drawn = (text, cap) => {
  const k = cap / 100;
  let x = 0;
  let d = '';
  [...text].forEach((ch, i, all) => {
    if (ch === ' ') { x += 34; return; }
    const [w, path] = DRAWN[ch];
    let isX = true;
    d += path.replace(/([MLHVZ])([^MLHVZ]*)/g, (_, c, args) => {
      if (c === 'Z') return 'Z';
      isX = c !== 'V';
      return c + args.trim().split(/\s+/).map((v) => { const out = isX ? (Number(v) + x) * k : (Number(v) - 100) * k; if (c === 'M' || c === 'L') isX = !isX; return Number(out.toFixed(2)); }).join(' ');
    });
    x += w + (all[i + 1] && all[i + 1] !== ' ' ? 9 + (DRAWN_KERN[ch + all[i + 1]] ?? 0) : 0);
  });
  return { d, width: x * k, cap };
};

const CONCEPTS = [
  { id: 'seam-f', mark: marks.seamF, type: set(plex(700), { track: -22, kern: { Fa: -25, y: 0, ' L': -40, La: -8 } }), lines: ['Fantasy Land'], cap: 88 },
  { id: 'f-plus-l', mark: marks.fle, type: drawn, lines: ['FANTASY', 'LAND'], cap: 72 },
  { id: 'continent', mark: marks.continent, type: set(inter(800), { track: -42, kern: { Fa: -20, ' L': -30 } }), lines: ['Fantasy Land'], cap: 84 },
  { id: 'globe-hoop', mark: marks.rim, type: set(cond(700), { track: 18, kern: { FA: -30, TA: -35, SY: -8, LA: 8 } }), lines: ['FANTASY', 'LAND'], cap: 72 },
  { id: 'five-star', mark: marks.fiveStar, type: set(cond(700, 'italic'), { track: 0, kern: { FA: -30, TA: -35, SY: -8 } }), lines: ['FANTASY LAND'], cap: 92 },
];

// The chosen mark with sports lettering (fonts/, all under the SIL Open Font License 1.1).
const SPORTS = [
  ['kanit', 'kanit-latin-800-italic', 82],
  ['saira', 'saira-latin-800-italic', 82],
  ['teko', 'teko-latin-700-normal', 100],
  ['anton', 'anton-latin-400-normal', 112],
  ['barlow', 'barlow-condensed-latin-800-italic', 104],
];

const small = plex(500);
const f = (v) => Number(v.toFixed(1));
const svg = (w, h, body, title = 'Fantasy Land') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(w)} ${f(h)}" width="${f(w)}" height="${f(h)}" role="img" aria-label="${title}">${body}</svg>\n`;
const path = (d, x, y, fill) => `<path transform="translate(${f(x)} ${f(y)})" d="${d}" fill="${fill}"/>`;

/** The name (and the small line under it, as wide as the name) as a block. */
function words(c, p, { tagline, center, lines = c.lines, cap = c.cap }) {
  const rows = lines.map((t) => c.type(t, cap));
  const width = Math.max(...rows.map((q) => q.width));
  const gap = cap * 0.27;
  let y = 0;
  let body = '';
  rows.forEach((q) => {
    y += cap;
    body += path(q.d, center ? (width - q.width) / 2 : 0, y, p.fg);
    y += gap;
  });
  y -= gap;
  // Room under the baseline for the y of "Fantasy".
  const descends = /[a-z]/.test(lines.join(''));
  if (tagline) {
    const plain = textPath(small, TAGLINE, 100);
    const size = Math.min(37, (width / plain.width) * 100);
    const track = Math.max(0, Math.min(25, ((width - (plain.width * size) / 100) / (TAGLINE.length - 1) / size) * 1000));
    const line = textPath(small, TAGLINE, size, { track });
    y += (descends ? cap * 0.42 : cap * 0.3) + size * 0.7;
    body += path(line.d, center ? (width - line.width) / 2 : 0, y, p.line);
  }
  return { body, width, height: y };
}

function horizontal(c, p, tagline, options = {}) {
  const block = words(c, p, { tagline, ...options });
  const x = 240 + 36;
  return svg(x + block.width + 4, 240, `${c.mark(p, 'full')}<g transform="translate(${x} ${f((240 - block.height) / 2)})">${block.body}</g>`);
}
function stacked(c, p) {
  const block = words(c, p, { tagline: true, center: true });
  const w = Math.max(240, block.width) + 8;
  return svg(w, 240 + 40 + block.height + 14, `<g transform="translate(${f(w / 2 - 120)} 0)">${c.mark(p, 'full')}</g><g transform="translate(${f((w - block.width) / 2)} 280)">${block.body}</g>`);
}
const icon = (c, p, bg) => svg(512, 512, `<rect width="512" height="512" rx="112" fill="${bg}"/><g transform="translate(64 64) scale(1.6)">${c.mark(p, 'full')}</g>`);

const browser = await chromium.launch();
const page = await browser.newPage();

/** The font's own kerning for the pairs of the name, measured by the browser, in thousandths of an em. */
async function kerning(file) {
  const data = readFileSync(new URL(`fonts/${file}.woff`, HERE)).toString('base64');
  return page.evaluate(async ([src, text]) => {
    const face = new FontFace('Measured', `url(data:font/woff;base64,${src})`);
    document.fonts.add(await face.load());
    const g = document.createElement('canvas').getContext('2d');
    g.font = '1000px Measured';
    const w = (s) => g.measureText(s).width;
    return Object.fromEntries([...text].slice(1).map((b, i) => [text[i] + b, w(text[i] + b) - w(text[i]) - w(b)]));
  }, [data, 'FANTASY LAND']);
}
for (const [id, file, cap] of SPORTS) {
  const kern = await kerning(file);
  if (id === 'saira') kern.LA += 26; // its own spacing lets L and A touch
  const type = set(loadFont(`./fonts/${file}.woff`), { kern });
  CONCEPTS.push({ id: `continent/${id}`, mark: marks.continent, type, lines: ['FANTASY LAND'], cap, compact: true });
}
async function png(markup, file, width) {
  const [, w, h] = markup.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
  const height = Math.round((width * h) / w);
  await page.setViewportSize({ width, height });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${width}px;height:${height}px}</style>${markup}`);
  await page.screenshot({ path: file, omitBackground: true });
}

for (const c of CONCEPTS) {
  const dir = fileURLToPath(new URL(`${c.id}/`, HERE));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const files = {};
  for (const [name, p] of Object.entries(PALETTE)) {
    files[`mark-${name}`] = svg(240, 240, c.mark(p, 'full'));
    files[`logo-${name}`] = horizontal(c, p, false);
    files[`logo-line-${name}`] = horizontal(c, p, true);
    files[`stacked-${name}`] = stacked(c, p);
    if (c.compact) files[`compact-${name}`] = horizontal(c, p, false, { lines: ['FANTASY', 'LAND'], cap: 86 });
  }
  files['small-on-dark'] = svg(240, 240, c.mark(PALETTE['on-dark'], 'small'));
  files['small-on-light'] = svg(240, 240, c.mark(PALETTE['on-light'], 'small'));
  files['app-icon'] = icon(c, PALETTE['on-dark'], '#1a1d20');
  for (const [name, markup] of Object.entries(files)) writeFileSync(`${dir}${name}.svg`, markup);
  for (const name of ['logo-line-on-dark', 'logo-line-on-light', 'stacked-on-dark', 'stacked-on-light']) await png(files[name], `${dir}${name}.png`, 1600);
  await png(files['app-icon'], `${dir}app-icon.png`, 512);
}

// The chosen logo (Continent + Saira) as files to use: final/.
{
  const c = CONCEPTS.find((q) => q.id === 'continent/saira');
  const dir = fileURLToPath(new URL('final/', HERE));
  for (const sub of ['svg', 'png', 'print', 'web']) {
    rmSync(dir + sub, { recursive: true, force: true });
    mkdirSync(dir + sub, { recursive: true });
  }
  const shapes = {
    logo: (p) => horizontal(c, p, false),
    'logo-line': (p) => horizontal(c, p, true),
    compact: (p) => horizontal(c, p, false, { lines: ['FANTASY', 'LAND'], cap: 86 }),
    stacked: (p) => stacked(c, p),
    mark: (p) => svg(240, 240, c.mark(p, 'full')),
  };
  for (const [shape, draw] of Object.entries(shapes)) for (const [name, p] of Object.entries(PALETTE)) {
    writeFileSync(`${dir}svg/${shape}-${name}.svg`, draw(p));
    await png(draw(p), `${dir}png/${shape}-${name}.png`, shape === 'mark' ? 1024 : 2400);
  }
  for (const [shape, name] of [['logo-line', 'on-light'], ['logo', 'on-light'], ['stacked', 'on-light'], ['logo', 'black']]) {
    const markup = shapes[shape](PALETTE[name]);
    const [, w, h] = markup.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
    await page.setContent(`<style>@page{size:${w + 1}px ${h + 1}px;margin:0}body{margin:0}svg{display:block}</style>${markup}`);
    await page.pdf({ path: `${dir}print/${shape}-${name}.pdf`, preferCSSPageSize: true, printBackground: true });
  }
  const dark = PALETTE['on-dark'];
  const tab = svg(240, 240, c.mark(dark, 'small'));
  const tile = (scale) => svg(512, 512, `<rect width="512" height="512" fill="#1a1d20"/><g transform="translate(${256 - 120 * scale} ${256 - 120 * scale}) scale(${scale})">${c.mark(dark, 'full')}</g>`);
  writeFileSync(`${dir}web/favicon.svg`, tab);
  await png(tab, `${dir}web/favicon-32.png`, 32);
  await png(tile(1.75), `${dir}web/apple-touch-icon.png`, 180);
  await png(tile(1.75), `${dir}web/icon-192.png`, 192);
  await png(tile(1.75), `${dir}web/icon-512.png`, 512);
  await png(tile(1.4), `${dir}web/icon-maskable-512.png`, 512);
  // favicon.ico: one 32px PNG in an ICO wrapper, for programs that ask for /favicon.ico.
  const data = readFileSync(`${dir}web/favicon-32.png`);
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = 32; head[7] = 32;
  head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(data.length, 14); head.writeUInt32LE(22, 18);
  writeFileSync(`${dir}web/favicon.ico`, Buffer.concat([head, data]));
  // The picture shown when a link to the app is shared.
  const row = words(c, dark, { tagline: true });
  const k = 640 / row.width;
  const share = svg(1200, 630, `<rect width="1200" height="630" fill="#101214"/><g transform="translate(700 -30) scale(2.9)" opacity=".28">${c.mark(dark, 'full')}</g><g transform="translate(80 96) scale(.8)">${c.mark(dark, 'full')}</g><g transform="translate(80 ${f(534 - row.height * k)}) scale(${k.toFixed(4)})">${row.body}</g>`);
  await png(share, `${dir}web/share.png`, 1200);
}

if (process.argv.includes('--previews')) {
  const out = fileURLToPath(new URL('previews/', HERE));
  mkdirSync(out, { recursive: true });
  for (const [name, width, height, file] of [['logo-desktop', 1440, 900, 'index.html'], ['logo-phone', 390, 844, 'index.html'], ['continent-desktop', 1440, 900, 'continent.html'], ['continent-phone', 390, 844, 'continent.html']]) {
    await page.setViewportSize({ width, height });
    await page.goto(new URL(file, HERE).href);
    await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) console.log(`${name}: ${wide}px too wide`);
    await page.screenshot({ path: `${out}${name}.png`, fullPage: true });
  }
}
await browser.close();
