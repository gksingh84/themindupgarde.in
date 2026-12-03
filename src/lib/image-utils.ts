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
