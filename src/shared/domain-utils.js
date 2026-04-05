const EXCLUDED_SCHEMES = ['chrome-extension://', 'chrome://', 'about:', 'file://', 'data:', 'blob:'];

export function isExcludedUrl(url) {
  return EXCLUDED_SCHEMES.some(scheme => url.startsWith(scheme));
}

export function extractRootDomain(url) {
  try {
    const { hostname } = new URL(url);
    return hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

export function normalizeDomain(domain) {
  return domain.replace(/^(https?:\/\/)?(www\.)?/i, '').replace(/\/.*$/, '').toLowerCase().trim();
}

// Checks if `url` exactly matches any full-URL entry (starts with http/https) in the blocklist.
// Domain-only entries (e.g. "youtube.com") are handled by isBlocked — not this function.
export function isExactBlocked(url, blocklist) {
  if (!blocklist?.length) return false;
  const fullUrlEntries = blocklist.filter(e => /^https?:\/\//i.test(e.trim()));
  if (!fullUrlEntries.length) return false;
  try {
    const parsed = new URL(url);
    const normalized = parsed.origin + parsed.pathname.replace(/\/$/, '');
    return fullUrlEntries.some(entry => {
      try {
        const e = new URL(entry.trim());
        return normalized === e.origin + e.pathname.replace(/\/$/, '');
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

export function isBlocked(url, blocklist, blockSubdomains) {
  if (isExcludedUrl(url)) return false;

  const hostname = extractRootDomain(url);
  if (!hostname) return false;

  return blocklist.some(entry => {
    const blocked = normalizeDomain(entry);
    if (hostname === blocked) return true;
    if (blockSubdomains && hostname.endsWith('.' + blocked)) return true;
    return false;
  });
}
