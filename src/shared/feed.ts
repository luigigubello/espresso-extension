// The phishing feed. One entry per line, in one of two forms:
//   evil.example             the whole host is bad
//   docs.google.com/x?id=1   only this page is, because the host is popular and
//                            anyone can publish there
// The same rules are used to build the list (scripts/build-lists.mjs).

export interface PhishingFeed {
  hosts: Set<string>;
  /** Pages by hostname. */
  pages: Map<string, URL[]>;
}

/** Returns null for anything that is not a web address. */
export function feedEntry(url: string, isPopular: (hostname: string) => boolean): string | null {
  const u = parse(url);
  if (!u) return null;
  return isPopular(u.hostname) ? u.hostname + u.pathname + u.search : u.hostname;
}

export function parseFeed(text: string): PhishingFeed {
  const feed: PhishingFeed = { hosts: new Set(), pages: new Map() };
  for (const line of text.split('\n')) {
    const entry = line.trim();
    const u = entry ? parse(`https://${entry}`) : null;
    if (!u) continue;
    if (!entry.includes('/')) feed.hosts.add(u.hostname);
    else feed.pages.set(u.hostname, [...(feed.pages.get(u.hostname) ?? []), u]);
  }
  return feed;
}

/** A popular host is never listed as a whole, whatever the feed says. */
export function isListed(feed: PhishingFeed, url: string, popular: boolean): boolean {
  const u = parse(url);
  if (!u) return false;
  if (!popular && feed.hosts.has(u.hostname)) return true;
  return (feed.pages.get(u.hostname) ?? []).some((p) => samePage(p, u));
}

/** Same path and at least the same parameters: links often carry extra ones for tracking. */
function samePage(listed: URL, visited: URL): boolean {
  const path = (u: URL) => u.pathname.replace(/\/+$/, '');
  return path(listed) === path(visited) && [...listed.searchParams].every(([k, v]) => visited.searchParams.getAll(k).includes(v));
}

function parse(url: string): URL | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hostname = u.hostname.replace(/\.$/, '');
    return u;
  } catch {
    return null;
  }
}
