// The five marks, each on a 240 x 240 grid. p: { fg, accent, dim } (no dim: one colour); k: 'full' or 'small' (fewer details, for 32px and below).
import { readFileSync } from 'node:fs';

const n = (v) => Number(v.toFixed(1));
let uid = 0;
/** Shapes cut out of other shapes, so the background shows through on any colour. */
const cut = (holes, body) => {
  const id = `c${++uid}`;
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="-20" y="-20" width="280" height="280"><rect x="-20" y="-20" width="280" height="280" fill="#fff"/>${holes}</mask><g mask="url(#${id})">${body}</g>`;
};
const line = (d, w) => `<path d="${d}" fill="none" stroke="#000" stroke-width="${w}"/>`;

export function seamF(p, k) {
  const w = k === 'small' ? 27 : 23;
  const id = `s${++uid}`;
  const mid = 'M74 128 C130 112 190 114 260 134';
  return `<clipPath id="${id}"><circle cx="120" cy="120" r="112"/></clipPath>` +
    cut(`<path d="M260 66 C200 48 140 46 77 60 C70 116 76 180 98 252" fill="none" stroke="#000" stroke-width="${w}" stroke-linejoin="miter"/>` + line(mid, w),
      `<g clip-path="url(#${id})"><rect width="240" height="240" fill="${p.accent}"/><path d="${mid} V260 H98 C78 190 72 160 74 128Z" fill="${p.fg}"/></g>`);
}

export function fle(p, k) {
  const small = k === 'small';
  const seams = small ? '' : line('M140 124 Q174 108 214 122', 6) + line('M168 82 Q186 118 172 158', 6);
  return `<path d="M20 14 H224 L208 66 H74 V94 H130 L114 146 H74 V${small ? 154 : 158} L20 ${small ? 134 : 138}Z" fill="${p.fg}"/>` +
    `<path d="M20 154 L74 174 H224 L208 226 H20Z" fill="${p.accent}"/>` +
    cut(seams, `<circle cx="175" cy="120" r="33" fill="${p.accent}"/>`);
}

/* Europe seen from above 17.5E 51.5N, where Greece, Italy and Britain are clear of the seams, simplified. europe-land.json: the coastlines around Europe from Natural Earth's 1:50m land (public domain). */
const land = JSON.parse(readFileSync(new URL('europe-land.json', import.meta.url), 'utf8'));
const RAD = Math.PI / 180;
function europe(tolerance, minArea, reach = 23) {
  const [l0, f0] = [17.5 * RAD, 51.5 * RAD];
  const R = 112 / Math.sin(reach * RAD);
  const project = ([lon, lat]) => {
    const [l, f] = [lon * RAD - l0, lat * RAD];
    const c = Math.sin(f0) * Math.sin(f) + Math.cos(f0) * Math.cos(f) * Math.cos(l);
    let x = R * Math.cos(f) * Math.sin(l);
    let y = -R * (Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(l));
    if (c < 0.6) { const h = Math.hypot(x, y) || 1; const far = R * 0.8; x = (x / h) * far; y = (y / h) * far; }
    return [120 + x, 120 + y];
  };
  const simplify = (pts) => {
    if (pts.length < 3) return pts;
    const [a, b] = [pts[0], pts.at(-1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let far = 0;
    let at = 0;
    pts.forEach((q, i) => {
      const dist = len ? Math.abs((b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1])) / len : Math.hypot(q[0] - a[0], q[1] - a[1]);
      if (dist > far) { far = dist; at = i; }
    });
    return far <= tolerance ? [a, b] : [...simplify(pts.slice(0, at + 1)).slice(0, -1), ...simplify(pts.slice(at))];
  };
  const area = (pts) => Math.abs(pts.reduce((s, q, i) => { const t = pts[(i + 1) % pts.length]; return s + q[0] * t[1] - t[0] * q[1]; }, 0) / 2);
  let d = '';
  for (const ring of land) {
    const pts = ring.map(project);
    if (!pts.some(([x, y]) => Math.hypot(x - 120, y - 120) < 112) || area(pts) < minArea) continue;
    d += `M${simplify(pts).map((q) => q.map(n).join(' ')).join('L')}Z`;
  }
  return d;
}
const EUROPE = { full: europe(2.1, 60) };

/** The outline of a seam (a cubic curve, turned by -32 degrees like the ball) as a closed shape. */
function band([p0, p1, p2, p3], w) {
  const [c, q] = [Math.cos(-32 * RAD), Math.sin(-32 * RAD)];
  const [left, right] = [[], []];
  for (let i = 0; i <= 80; i++) {
    const t = i / 80;
    const u = 1 - t;
    const [x, y] = [0, 1].map((k) => u ** 3 * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t ** 3 * p3[k]);
    const [dx, dy] = [0, 1].map((k) => u * u * (p1[k] - p0[k]) + 2 * u * t * (p2[k] - p1[k]) + t * t * (p3[k] - p2[k]));
    const h = Math.hypot(dx, dy);
    for (const [side, list] of [[w / 2, left], [-w / 2, right]]) {
      const [X, Y] = [x - (dy / h) * side - 120, y + (dx / h) * side - 120];
      list.push(`${(120 + X * c - Y * q).toFixed(2)} ${(120 + X * q + Y * c).toFixed(2)}`);
    }
  }
  return `M${[...left, ...right.reverse()].join('L')}Z`;
}
const SEAMS = [
  [[-10, 117.7], [80, 138], [160, 138], [250, 117.7]],
  [[121.7, -10], [106, 80], [106, 160], [121.7, 250]],
  [[22, 8], [84, 70], [84, 170], [22, 232]],
  [[218, 8], [156, 70], [156, 170], [218, 232]],
];
/** body without the seams: real cuts (one clip per seam), not masks, so print programs keep them as vectors. */
const withoutSeams = (body, w) => SEAMS.reduce((inner, seam) => {
  const id = `c${++uid}`;
  return `<clipPath id="${id}"><path clip-rule="evenodd" d="M-40 -40H280V280H-40Z${band(seam, w)}"/></clipPath><g clip-path="url(#${id})">${inner}</g>`;
}, body);

/** 'small': the ball without the map, on its own dark disc, for browser tabs. */
export function continent(p, k) {
  if (k === 'small') return `<circle cx="120" cy="120" r="120" fill="#101214"/>${withoutSeams(`<circle cx="120" cy="120" r="110" fill="#4cc9f0"/>`, 17)}`;
  const id = `s${++uid}`;
  return withoutSeams(`<clipPath id="${id}"><circle cx="120" cy="120" r="112"/></clipPath><g clip-path="url(#${id})">${p.dim ? `<rect width="240" height="240" fill="${p.dim}"/>` : `<circle cx="120" cy="120" r="108" fill="none" stroke="${p.accent}" stroke-width="8"/>`}<path d="${EUROPE.full}" fill="${p.accent}" stroke="${p.accent}" stroke-width="2.5" stroke-linejoin="round"/></g>`, 7);
}

export function rim(p, k) {
  const small = k === 'small';
  const w = small ? 14 : 9;
  const id = `s${++uid}`;
  const edge = small ? 121 : 125;
  return `<clipPath id="${id}"><path d="M28 157 A106 30 0 0 0 212 157 A92 78 0 0 1 28 157Z"/></clipPath>` +
    `<g clip-path="url(#${id})" fill="none" stroke="${p.fg}" stroke-width="${w}"><path d="M28 157 A92 78 0 0 0 212 157" stroke-width="${w * 2}"/><path d="M82 146 Q84 206 120 234 M158 146 Q156 206 120 234 M120 146 V236"/>${small ? '' : '<path d="M30 184 A92 22 0 0 0 210 184"/>'}</g>` +
    cut(line('M120 0 V190', w) + line('M20 98 Q120 78 220 98', w) + (small ? '' : line('M48 14 Q92 84 66 180', w) + line('M192 14 Q148 84 174 180', w)) + `<path d="M0 ${edge} A120 34 0 0 0 240 ${edge} V240 H0Z" fill="#000"/>`,
      `<circle cx="120" cy="96" r="88" fill="${p.accent}"/>`) +
    `<path d="M14 143 A106 30 0 0 0 226 143" fill="none" stroke="${p.fg}" stroke-width="${small ? 21 : 17}" stroke-linecap="round"/>`;
}

export function fiveStar(p, k) {
  const w = k === 'small' ? 16 : 11;
  const id = `s${++uid}`;
  const at = (r, a) => `${n(120 + r * Math.cos(a * RAD))} ${n(120 + r * Math.sin(a * RAD))}`;
  const turns = [0, 1, 2, 3, 4].map((i) => i * 72 - 82);
  const star = `${turns.map((a, i) => `${i ? 'L' : 'M'}${at(62, a)}L${at(28, a + 36)}`).join('')}Z`;
  const seams = turns.map((a) => `M${at(50, a)}Q${at(88, a + 4)} ${at(125, a + 26)}`).join('');
  return `<clipPath id="${id}"><circle cx="120" cy="120" r="112"/></clipPath>` +
    cut(line(seams, w) + `<path d="${star}" stroke="#000" stroke-width="${n(w * 1.6)}"/>`, `<g clip-path="url(#${id})"><rect width="240" height="240" fill="${p.accent}"/></g>`) +
    `<path d="${star}" fill="${p.fg}"/>`;
}
