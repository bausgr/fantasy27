// Parses the basketnews EuroLeague injury report (server-rendered HTML). One table: a club row
// (`tr.injury_reports__team-row`, id = club slug, the club name in its link) followed by that club's player rows,
// five cells each: position, player (link), status (`span.player-status__id-N`), Round, comments.
// The page's update time is `dateModified` in its JSON-LD.
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { AvailabilityStatus } from '../generated/prisma/client.js';

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

export interface ReportRow {
  position: string | null;
  playerName: string;
  status: AvailabilityStatus;
  statusText: string;
  roundText: string | null;
  comments: string | null;
}

export interface ReportClub {
  slug: string;
  name: string;
  rows: ReportRow[];
}

export interface InjuryReportPage {
  updatedAt: Date | null;
  clubs: ReportClub[];
}

/** The source's status ids (`player-status__id-N`). */
export const STATUS_BY_ID: Readonly<Record<number, AvailabilityStatus>> = {
  1: 'READY',
  2: 'EXPECTED',
  3: 'QUESTIONABLE',
  4: 'GAME_TIME',
  5: 'DOUBTFUL',
  6: 'OUT',
  7: 'UNCERTAIN',
};

/** The same statuses by their words, for a span without a known id. */
const STATUS_BY_TEXT: Readonly<Record<string, AvailabilityStatus>> = {
  ready: 'READY',
  expected: 'EXPECTED',
  questionable: 'QUESTIONABLE',
  'game-time': 'GAME_TIME',
  'game time': 'GAME_TIME',
  doubtful: 'DOUBTFUL',
  out: 'OUT',
  uncertain: 'UNCERTAIN',
};

const isElement = (n: Node): n is Element => 'tagName' in n;
const attr = (el: Element, name: string) => el.attrs.find((a) => a.name === name)?.value ?? null;
const hasClass = (el: Element, cls: string) => (attr(el, 'class') ?? '').split(/\s+/).includes(cls);

function children(n: Node): Element[] {
  return 'childNodes' in n ? n.childNodes.filter(isElement) : [];
}

function* walk(n: Node): Generator<Element> {
  for (const child of children(n)) {
    yield child;
    yield* walk(child);
  }
}

function find(n: Node, test: (el: Element) => boolean): Element | null {
  for (const el of walk(n)) if (test(el)) return el;
  return null;
}

/** The element's text, whitespace collapsed. */
export function textOf(n: Node): string {
  let out = '';
  const visit = (node: Node) => {
    if (node.nodeName === '#text') out += (node as DefaultTreeAdapterTypes.TextNode).value;
    else if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(n);
  return out.replace(/\s+/g, ' ').trim();
}

export function statusFrom(span: Element): { status: AvailabilityStatus; text: string } | null {
  const text = textOf(span);
  const idClass = (attr(span, 'class') ?? '').match(/player-status__id-(\d+)/);
  const byId = idClass ? STATUS_BY_ID[Number(idClass[1])] : undefined;
  const status = byId ?? STATUS_BY_TEXT[text.toLowerCase()];
  return status ? { status, text } : null;
}

/** The report's `dateModified` (JSON-LD), or null. */
function updatedAt(doc: Node): Date | null {
  for (const el of walk(doc)) {
    if (el.tagName !== 'script' || attr(el, 'type') !== 'application/ld+json') continue;
    const match = textOf(el).match(/"dateModified"\s*:\s*"([^"]+)"/);
    if (match) {
      const d = new Date(match[1]!);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return null;
}

const blankToNull = (s: string) => (s === '' ? null : s);

export function parseInjuryReport(html: string): InjuryReportPage {
  const doc = parse(html);
  const firstClub = find(doc, (el) => el.tagName === 'tr' && hasClass(el, 'injury_reports__team-row'));
  const clubs: ReportClub[] = [];
  if (firstClub?.parentNode) {
    let club: ReportClub | null = null;
    for (const tr of children(firstClub.parentNode as Node)) {
      if (tr.tagName !== 'tr') continue;
      if (hasClass(tr, 'injury_reports__team-row')) {
        const link = find(tr, (el) => el.tagName === 'a');
        club = { slug: attr(tr, 'id') ?? '', name: textOf(link ?? tr), rows: [] };
        clubs.push(club);
        continue;
      }
      const cells = children(tr).filter((el) => el.tagName === 'td');
      if (!club || cells.length < 5) continue;
      const [pos, player, statusCell, round, comments] = cells as [Element, Element, Element, Element, Element];
      const span = find(statusCell, (el) => hasClass(el, 'player-status'));
      const status = span ? statusFrom(span) : null;
      const playerName = textOf(player);
      if (!status || playerName === '') continue;
      club.rows.push({
        position: blankToNull(textOf(pos)),
        playerName,
        status: status.status,
        statusText: status.text,
        roundText: blankToNull(textOf(round)),
        comments: blankToNull(textOf(comments).slice(0, 1000)),
      });
    }
  }
  return { updatedAt: updatedAt(doc), clubs };
}
