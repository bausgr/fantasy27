// The image hosts the player app may load from (crests, headshots, news and prize images). The Nuxt CSP's
// img-src, the admin image fields and the public API all use this list, so an image the CSP would block is
// refused when it is saved instead of silently missing in the app. Approved by Chris 2026-12-11.
export const IMAGE_HOSTS = ['media-cdn.incrowdsports.com', 'media-cdn.cortextech.io'] as const;

/** Width of small pictures: at least twice their size on screen (at most 64 px), so they stay sharp. */
const SMALL_WIDTH = 128;

/** The same picture in a small size, made by the image host (a headshot is 550 KB in full, 6 KB small). */
export function smallImage(url: string): string {
  if (!isAllowedImageUrl(url)) return url;
  const small = new URL(url);
  small.searchParams.set('width', String(SMALL_WIDTH));
  small.searchParams.set('format', 'webp');
  return small.toString();
}

/** An https URL on one of IMAGE_HOSTS. */
export function isAllowedImageUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && (IMAGE_HOSTS as readonly string[]).includes(parsed.hostname);
  } catch {
    return false;
  }
}
