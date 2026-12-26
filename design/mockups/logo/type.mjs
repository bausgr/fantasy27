// Turns text into SVG paths from the fonts the app already ships (woff 1, TrueType outlines), so a logo file needs no font.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const ROOT = new URL('../../../node_modules/@fontsource/', import.meta.url);

export function loadFont(file) {
  const b = readFileSync(file.startsWith('./') ? new URL(file, import.meta.url) : new URL(file, ROOT));
  const tables = {};
  for (let i = 0, p = 44; i < b.readUInt16BE(12); i++, p += 20) {
    const [off, comp, orig] = [b.readUInt32BE(p + 4), b.readUInt32BE(p + 8), b.readUInt32BE(p + 12)];
    const raw = b.subarray(off, off + comp);
    tables[b.toString('latin1', p, p + 4)] = comp < orig ? inflateSync(raw) : raw;
  }
  const { head, hhea, hmtx, loca, glyf, cmap } = tables;
  if (!glyf) throw new Error(`${file}: no TrueType outlines`);
  const upm = head.readUInt16BE(18);
  const long = head.readInt16BE(50) === 1;
  const nH = hhea.readUInt16BE(34);
  const at = (g) => (long ? loca.readUInt32BE(g * 4) : loca.readUInt16BE(g * 2) * 2);
  const adv = (g) => hmtx.readUInt16BE(Math.min(g, nH - 1) * 4);

  let sub = 0;
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const o = cmap.readUInt32BE(8 + i * 8);
    if (cmap.readUInt16BE(o) === 4) sub = o;
  }
  const gid = (c) => {
    const n = cmap.readUInt16BE(sub + 6) / 2;
    for (let i = 0; i < n; i++) {
      const end = cmap.readUInt16BE(sub + 14 + i * 2);
      if (c > end) continue;
      const s = sub + 16 + n * 2 + i * 2;
      const start = cmap.readUInt16BE(s);
      if (c < start) return 0;
      const delta = cmap.readUInt16BE(s + n * 2);
      const ro = cmap.readUInt16BE(s + n * 4);
      if (!ro) return (c + delta) & 0xffff;
      const g = cmap.readUInt16BE(s + n * 4 + ro + (c - start) * 2);
      return g ? (g + delta) & 0xffff : 0;
    }
    return 0;
  };

  /** Contours of a glyph: arrays of {x, y, on}. */
  const contours = (g) => {
    const s = at(g);
    if (at(g + 1) === s) return [];
    const d = glyf.subarray(s);
    const nc = d.readInt16BE(0);
    if (nc < 0) {
      const out = [];
      let p = 10;
      for (let more = true; more; ) {
        const f = d.readUInt16BE(p);
        const child = d.readUInt16BE(p + 2);
        p += 4;
        const [dx, dy] = f & 1 ? [d.readInt16BE(p), d.readInt16BE(p + 2)] : [d.readInt8(p), d.readInt8(p + 1)];
        p += f & 1 ? 4 : 2;
        if (f & 0xc8) throw new Error('scaled composite glyph: not supported');
        out.push(...contours(child).map((c) => c.map((q) => ({ ...q, x: q.x + dx, y: q.y + dy }))));
        more = Boolean(f & 0x20);
      }
      return out;
    }
    const ends = Array.from({ length: nc }, (_, i) => d.readUInt16BE(10 + i * 2));
    const n = ends.at(-1) + 1;
    let p = 10 + nc * 2;
    p += 2 + d.readUInt16BE(p);
    const flags = [];
    while (flags.length < n) {
      const f = d[p++];
      flags.push(f);
      if (f & 8) for (let r = d[p++]; r > 0; r--) flags.push(f);
    }
    const axis = (short, same) => {
      let v = 0;
      return flags.map((f) => {
        if (f & short) v += f & same ? d[p++] : -d[p++];
        else if (!(f & same)) { v += d.readInt16BE(p); p += 2; }
        return v;
      });
    };
    const xs = axis(2, 16);
    const ys = axis(4, 32);
    let from = 0;
    return ends.map((e) => {
      const c = [];
      for (let i = from; i <= e; i++) c.push({ x: xs[i], y: ys[i], on: Boolean(flags[i] & 1) });
      from = e + 1;
      return c;
    });
  };
  return { upm, gid, adv, contours };
}

const r = (v) => Number(v.toFixed(2));
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });

/** { d, width }: baseline at y = 0, x starts at 0. `kern` holds pairs in thousandths of an em; `track` too. */
export function textPath(font, text, size, { track = 0, kern = {} } = {}) {
  const k = size / font.upm;
  const chars = [...text];
  const bearing = Math.min(...font.contours(font.gid(chars[0].codePointAt(0))).flat().map((p) => p.x)) * k;
  let x = -bearing;
  let d = '';
  chars.forEach((ch, i) => {
    const g = font.gid(ch.codePointAt(0));
    for (const c of font.contours(g)) {
      const pts = c.flatMap((p, j) => {
        const q = c[(j + 1) % c.length];
        return !p.on && !q.on ? [p, mid(p, q)] : [p];
      });
      const s = pts.findIndex((p) => p.on);
      const o = [...pts.slice(s), ...pts.slice(0, s), pts[s]];
      const xy = (p) => `${r(x + p.x * k)} ${r(-p.y * k)}`;
      d += `M${xy(o[0])}`;
      for (let j = 1; j < o.length; j++) d += o[j].on ? `L${xy(o[j])}` : `Q${xy(o[j])} ${xy(o[++j])}`;
      d += 'Z';
    }
    const last = i === chars.length - 1;
    x += font.adv(g) * k + (last ? 0 : ((track + (kern[ch + chars[i + 1]] ?? 0)) * size) / 1000);
  });
  return { d, width: r(x) };
}
