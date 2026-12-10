/** /api and /admin, with or without a trailing path or query: the paths Express answers. */
export function isExpressPath(path: string): boolean {
  return /^\/(api|admin)(?:[/?]|$)/.test(path);
}
