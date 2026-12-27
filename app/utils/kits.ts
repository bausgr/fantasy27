// Each club's jersey, drawn by ClubJersey.vue: our own simple drawings, never a copy of a real kit or its sponsors (Chris, 2026-12-27; mockup
// design/mockups/jerseys/). Keyed by the club's code (MAD), not by the tag on screen (RMB). A new club gets a line here; until then it wears grey.
export type KitPattern = 'plain' | 'stripes' | 'piping' | 'halves' | 'fade';

export interface Kit {
  /** The shirt. */
  main: string;
  /** The pattern's colour (every pattern but plain). */
  alt?: string;
  /** Neck and armholes. */
  trim: string;
  /** Tag and number. */
  ink: string;
  pattern: KitPattern;
  /** The head coach's tie, where the shirt's colour is too light for one. */
  tie?: string;
  /** Stripes on that tie. */
  tieStripe?: string;
}

export const KITS: Readonly<Record<string, Kit>> = {
  ASV: { main: '#232428', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tieStripe: '#44474d' },
  BAR: { main: '#1d3f94', alt: '#a01c45', trim: '#f2c230', ink: '#ffffff', pattern: 'stripes', tieStripe: '#a01c45' },
  BAS: { main: '#a51c3d', alt: '#17264d', trim: '#ffffff', ink: '#ffffff', pattern: 'halves', tieStripe: '#17264d' },
  BES: { main: '#f4f5f6', alt: '#17181a', trim: '#17181a', ink: '#17181a', pattern: 'stripes', tie: '#17181a', tieStripe: '#ffffff' },
  DUB: { main: '#f6f4ee', alt: '#c4a062', trim: '#c4a062', ink: '#6d5222', pattern: 'fade', tie: '#c4a062' },
  HTA: { main: '#b81d2b', trim: '#ffffff', ink: '#ffffff', pattern: 'plain' },
  IST: { main: '#17345f', trim: '#3d9bd6', ink: '#ffffff', pattern: 'plain', tieStripe: '#3d9bd6' },
  MAD: { main: '#fbfbfc', trim: '#1d2c52', ink: '#1d2c52', pattern: 'plain', tie: '#1d2c52' },
  MIL: { main: '#d9222a', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tieStripe: '#17264d' },
  MUN: { main: '#c8202f', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tieStripe: '#ef8f95' },
  OLY: { main: '#d5202b', alt: '#ffffff', trim: '#ffffff', ink: '#ffffff', pattern: 'stripes', tieStripe: '#ffffff' },
  PAM: { main: '#ee6a1f', trim: '#1c1c1e', ink: '#1c1c1e', pattern: 'plain', tieStripe: '#1c1c1e' },
  PAN: { main: '#0c4d3c', trim: '#ffffff', ink: '#ffffff', pattern: 'plain' },
  PAR: { main: '#161719', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tieStripe: '#ffffff' },
  PRS: { main: '#1a1726', trim: '#e0344e', ink: '#ffffff', pattern: 'plain', tieStripe: '#e0344e' },
  RED: { main: '#d8232f', alt: '#ffffff', trim: '#ffffff', ink: '#ffffff', pattern: 'piping', tieStripe: '#ffffff' },
  TEL: { main: '#f8d21c', trim: '#1f4fa3', ink: '#1a3f86', pattern: 'plain' },
  ULK: { main: '#16254f', alt: '#f6d51f', trim: '#f6d51f', ink: '#ffffff', pattern: 'stripes', tieStripe: '#f6d51f' },
  VIR: { main: '#1a1e29', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tieStripe: '#8f95a3' },
  ZAL: { main: '#0f7a43', trim: '#ffffff', ink: '#ffffff', pattern: 'plain', tieStripe: '#ffffff' },
};

/** A club without a kit of its own. */
export const NEUTRAL_KIT: Kit = { main: '#525b63', trim: '#ffffff', ink: '#ffffff', pattern: 'plain' };

export const kitOf = (teamCode: string): Kit => (Object.hasOwn(KITS, teamCode) ? KITS[teamCode]! : NEUTRAL_KIT);

/** Outlines in the 64 × 60 drawing, shared with the clip shapes in JerseyDefs.vue. */
export const JERSEY_BODY = 'M17 2C18 12 16 20 8.5 25L8 60H56L55.5 25C48 20 46 12 47 2L39.5 1C39 9.5 36.5 14 32 14S25 9.5 24.5 1Z';
export const COACH_SHIRT = 'M24 4L10 9.5C5.5 11.5 3.5 15 3 20L1 60H63L61 20C60.5 15 58.5 11.5 54 9.5L40 4Z';
