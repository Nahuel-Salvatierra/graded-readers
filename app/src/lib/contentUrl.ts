const RAW_BASE = (import.meta.env.VITE_CONTENT_BASE_URL ?? "").trim();

/** CDN or empty string for same-origin (Vite public/ in dev). */
export function contentBaseUrl(): string {
  return RAW_BASE.replace(/\/+$/, "");
}

export function isRemoteContent(): boolean {
  return contentBaseUrl().length > 0;
}

/**
 * Resolve a content path like `/books/catalog.json` or `books/x` against the
 * content base. Absolute http(s) URLs are returned unchanged.
 */
export function contentUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const base = contentBaseUrl();
  return base ? `${base}${normalized}` : normalized;
}
