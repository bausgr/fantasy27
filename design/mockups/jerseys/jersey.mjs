// Our own jersey drawings (no club kit or sponsor copied): one tank top, plain, stripes, side piping, halves or a fade, in each club's two or three colours.
// Colours picked by eye from the shirts of the 2026-27 headshots. main: the shirt; alt: pattern; trim: neck and armholes; ink: tag and number; tie: stripes on the coach's tie. Chosen by Chris on 2026-12-27.
export const KITS = {
  ASV: { main: '#232428', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tie: '#44474d' },
  BAR: { main: '#1d3f94', alt: '#a01c45', trim: '#f2c230', ink: '#ffffff', pattern: 'stripes', tie: '#a01c45' },
  BAS: { main: '#a51c3d', alt: '#17264d', trim: '#ffffff', ink: '#ffffff', pattern: 'halves', tie: '#17264d' },
  BES: { main: '#f4f5f6', alt: '#17181a', trim: '#17181a', ink: '#17181a', pattern: 'stripes', tie: '#ffffff' },
  DUB: { main: '#f6f4ee', alt: '#c4a062', trim: '#c4a062', ink: '#6d5222', pattern: 'fade' },
  HTA: { main: '#b81d2b', trim: '#ffffff', ink: '#ffffff', pattern: 'plain' },
  IST: { main: '#17345f', trim: '#3d9bd6', ink: '#ffffff', pattern: 'plain', tie: '#3d9bd6' },
  MAD: { main: '#fbfbfc', trim: '#1d2c52', ink: '#1d2c52', pattern: 'plain' },
  MIL: { main: '#d9222a', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tie: '#17264d' },
  MUN: { main: '#c8202f', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tie: '#ef8f95' },
  OLY: { main: '#d5202b', alt: '#ffffff', trim: '#ffffff', ink: '#ffffff', pattern: 'stripes', tie: '#ffffff' },
  PAM: { main: '#ee6a1f', trim: '#1c1c1e', ink: '#1c1c1e', pattern: 'plain', tie: '#1c1c1e' },
  PAN: { main: '#0c4d3c', trim: '#ffffff', ink: '#ffffff', pattern: 'plain' },
  PAR: { main: '#161719', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tie: '#ffffff' },
  PRS: { main: '#1a1726', trim: '#e0344e', ink: '#ffffff', pattern: 'plain', tie: '#e0344e' },
  RED: { main: '#d8232f', alt: '#ffffff', trim: '#ffffff', ink: '#ffffff', pattern: 'piping', tie: '#ffffff' },
  TEL: { main: '#f8d21c', trim: '#1f4fa3', ink: '#1a3f86', pattern: 'plain' },
  ULK: { main: '#16254f', alt: '#f6d51f', trim: '#f6d51f', ink: '#ffffff', pattern: 'stripes', tie: '#f6d51f' },
  VIR: { main: '#1a1e29', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tie: '#8f95a3' },
  ZAL: { main: '#0f7a43', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tie: '#ffffff' },
};

const BODY = 'M17 2C18 12 16 20 8.5 25L8 60H56L55.5 25C48 20 46 12 47 2L39.5 1C39 9.5 36.5 14 32 14S25 9.5 24.5 1Z';
const ARMS = 'M17 2C18 12 16 20 8.5 25M47 2C46 12 48 20 55.5 25';
const NECK = 'M24.5 1C25 9.5 27.5 14 32 14S39 9.5 39.5 1';
const SHIRT = 'M24 4L10 9.5C5.5 11.5 3.5 15 3 20L1 60H63L61 20C60.5 15 58.5 11.5 54 9.5L40 4Z';

const each = (xs, w, fill, o = 1) => xs.map((x) => `<path d="M${x} 0h${w}v60h-${w}z" fill="${fill}" opacity="${o}"/>`).join('');
const PATTERN = {
  plain: () => '',
  stripes: (k) => each([7.5, 15, 44.5, 52], 4.5, k.alt),
  piping: (k) => `<path d="M9 24h2.6L13 60h-2.8zM55 24h-2.6L51 60h2.8z" fill="${k.alt}"/>`,
  halves: (k) => `<path d="M32 0h32v60H32z" fill="${k.alt}"/>`,
  fade: (k) => `<linearGradient id="f${k.alt.slice(1)}" x2="0" y2="1"><stop offset=".45" stop-color="${k.alt}" stop-opacity="0"/><stop offset="1" stop-color="${k.alt}"/></linearGradient><path d="M6 0h52v60H6z" fill="url(#f${k.alt.slice(1)})"/>`,
};

/** Shared clip shapes and shading, once per page. */
export const DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<clipPath id="jb"><path d="${BODY}"/></clipPath><clipPath id="js"><path d="${SHIRT}"/></clipPath>
<linearGradient id="jh"><stop offset=".1" stop-color="#000" stop-opacity=".16"/><stop offset=".32" stop-color="#fff" stop-opacity=".1"/><stop offset=".62" stop-color="#fff" stop-opacity="0"/><stop offset=".9" stop-color="#000" stop-opacity=".18"/></linearGradient>
</defs></svg>`;

const text = (x, y, size, value, ink, halo) =>
  `<text x="${x}" y="${y}" font-size="${size}" text-anchor="middle" fill="${ink}"${halo ? ` stroke="${halo}" stroke-width="${size > 15 ? 4.5 : 3}" stroke-linejoin="round" paint-order="stroke"` : ''}>${value}</text>`;

/** A player's jersey: the club's tag over his number (without a number: the tag alone, larger). */
export function jersey(code, tag, number, cls = 'jersey') {
  const k = KITS[code];
  const halo = k.pattern === 'stripes' ? k.main : '';
  const label = number ? text(32, 27, 12, tag, k.ink, halo) + text(32, 51, 25, number, k.ink, halo) : text(32, 41, 17, tag, k.ink, halo);
  return `<svg class="${cls}" viewBox="0 0 64 60" aria-hidden="true"><path d="M24.5 1C28 4.5 36 4.5 39.5 1L38 13H26Z" fill="${k.main}"/><path d="M24.5 1C28 4.5 36 4.5 39.5 1L38 13H26Z" fill="#000" opacity=".45"/>
<g clip-path="url(#jb)"><path d="${BODY}" fill="${k.main}"/>${PATTERN[k.pattern](k)}<path d="${ARMS}" fill="none" stroke="${k.trim}" stroke-width="4.4"/><path d="${NECK}" fill="none" stroke="${k.trim}" stroke-width="4.4"/><path d="${BODY}" fill="url(#jh)"/></g>
<path class="edge" d="${BODY}" fill="none"/>${label}</svg>`;
}

/** A head coach: a white shirt, the tie in the club's colour. */
export function coach(code, tag, cls = 'jersey') {
  const k = KITS[code];
  const light = ['MAD', 'BES', 'DUB'].includes(code);
  const tie = light ? k.trim : k.main;
  return `<svg class="${cls}" viewBox="0 0 64 60" aria-hidden="true"><g clip-path="url(#js)"><path d="${SHIRT}" fill="#eef1f3"/><path d="M12 24L10.5 60M52 24L53.5 60" stroke="#c3cbd1" stroke-width="1.4"/><path d="M27 9h10l-2.6 6 4.6 34L32 58l-7-9 4.6-34z" fill="${tie}"/>${!k.tie ? '' : `<path d="M27.2 33L38 26v4.4L26.7 37.6zM26 43l13-8.4v4.4l-13.5 8.6z" fill="${k.tie}" opacity=".85"/>`}<path d="${SHIRT}" fill="url(#jh)" opacity=".55"/></g>
<path d="M24 4L20 9l8.5 9L32 9.5 35.5 18l8.5-9-4-5-8 5z" fill="#fff" stroke="#c3cbd1" stroke-width=".9" stroke-linejoin="round"/><path class="edge" d="${SHIRT}" fill="none"/>${text(15.8, 32, 8.4, tag, '#2a3036', '')}</svg>`;
}
