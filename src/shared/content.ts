// Editable page text (content_sections): plain text with {tokens}. Shared by the server and the player app.

/** The tokens a section body may use, filled in from the game settings. */
export const CONTENT_TOKENS = ['budget', 'maxPerClub', 'subsPerRound', 'tradesPerRound', 'lateJoinPerRound', 'formations'] as const;
export type ContentToken = (typeof CONTENT_TOKENS)[number];
export type TokenValues = Partial<Record<ContentToken, string | number>>;

/** Replaces known {tokens} with their values; unknown ones stay as written. */
export function fillTokens(text: string, values: TokenValues): string {
  return text.replace(/\{([A-Za-z]+)\}/g, (whole, name: string) => {
    const value = values[name as ContentToken];
    return value === undefined ? whole : String(value);
  });
}

export type TextBlock = { kind: 'p'; text: string } | { kind: 'list'; items: string[] };

/**
 * Splits a plain-text body into blocks: blank lines separate blocks; a block whose lines all start with "- "
 * is a list. Other line breaks inside a paragraph are kept as spaces. Never HTML.
 */
export function textBlocks(body: string): TextBlock[] {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0)
    .map((lines): TextBlock =>
      lines.every((line) => line.startsWith('- '))
        ? { kind: 'list', items: lines.map((line) => line.slice(2).trim()) }
        : { kind: 'p', text: lines.join(' ') },
    );
}
