// The image hosts the player app may load from (crests, headshots, news and prize images). The Nuxt CSP's
// img-src, the admin image fields and the public API all use this list, so an image the CSP would block is
// refused when it is saved instead of silently missing in the app. Approved by Chris 2026-12-11.
export const IMAGE_HOSTS = ['media-cdn.incrowdsports.com', 'media-cdn.cortextech.io'] as const;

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
