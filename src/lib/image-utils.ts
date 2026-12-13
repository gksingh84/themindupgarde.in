/**
 * Category-aware fallback illustrations for articles and cards.
 * Safe for use in both client components ('use client') and server code.
 */
export function getCategoryFallbackImage(category?: string): string {
  const cat = (category || '').toLowerCase();
  if (cat.includes('insurance')) {
    return '/images/insurance.svg';
  }
  if (
    cat.includes('bank') ||
    cat.includes('finance') ||
    cat.includes('money') ||
    cat.includes('wealth') ||
    cat.includes('tax') ||
    cat.includes('epfo') ||
    cat.includes('invest')
  ) {
    return '/images/banking.svg';
  }
  if (
    cat.includes('psychology') ||
    cat.includes('mind') ||
    cat.includes('habit') ||
    cat.includes('stoic') ||
    cat.includes('mental') ||
    cat.includes('model')
  ) {
    return '/images/mental-models.svg';
  }
  if (
    cat.includes('deep-work') ||
    cat.includes('productivity') ||
    cat.includes('focus') ||
    cat.includes('work') ||
    cat.includes('artificial') ||
    cat === 'ai'
  ) {
    return '/images/deep-work.svg';
  }
  return '/images/financial-independence.svg';
}

/**
 * Returns true if the URL points to our dynamic `/api/blogs/[id]/cover` endpoint (with or without query params).
 */
export function isCoverProxyUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const clean = url.split('?')[0].trim();
  return clean.startsWith('/api/blogs/') && clean.endsWith('/cover');
}

/**
 * Builds a cache-busted `/api/blogs/[id]/cover?v=...` URL so updated covers propagate immediately across Mobile & CDN.
 */
export function getCoverProxyUrl(id: string, version?: string | number | null): string {
  const base = `/api/blogs/${encodeURIComponent(id)}/cover`;
  if (!version) return base;
  const parsed = typeof version === 'number' ? version : Date.parse(String(version));
  const v = Number.isFinite(parsed) && parsed > 0 ? String(parsed) : encodeURIComponent(String(version));
  return v ? `${base}?v=${v}` : base;
}

/**
 * Normalizes a blog post cover image for public list/SSR rendering without embedding heavy base64 data URIs.
 */
export function resolvePublicCoverImage(
  coverImage: string | undefined | null,
  id: string,
  updatedAt?: string | null,
  category?: string
): string {
  const raw = (coverImage || '').trim();
  if (!raw) return getCategoryFallbackImage(category);
  if (raw.startsWith('data:')) {
    return getCoverProxyUrl(id, updatedAt);
  }
  if (isCoverProxyUrl(raw)) {
    return getCoverProxyUrl(id, updatedAt);
  }
  return raw;
}
