// Minimal Public Suffix List implementation (https://publicsuffix.org/list/).
// No dependency: the list is parsed once and kept in memory.

export interface PslRules {
  exact: Set<string>;
  wildcard: Set<string>;
  exception: Set<string>;
  /** Rules from the "PRIVATE DOMAINS" section (shared hosting platforms). */
  privateRules: Set<string>;
}

export function parsePsl(text: string): PslRules {
  const rules: PslRules = {
    exact: new Set(),
    wildcard: new Set(),
    exception: new Set(),
    privateRules: new Set(),
  };
  let inPrivate = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.includes('===BEGIN PRIVATE DOMAINS===')) inPrivate = true;
    if (line.includes('===END PRIVATE DOMAINS===')) inPrivate = false;
    if (!line || line.startsWith('//')) continue;
    const rule = toAscii(line.split(/\s/)[0]!.toLowerCase());
    if (rule.startsWith('!')) {
      rules.exception.add(rule.slice(1));
    } else if (rule.startsWith('*.')) {
      rules.wildcard.add(rule.slice(2));
      if (inPrivate) rules.privateRules.add(rule.slice(2));
    } else {
      rules.exact.add(rule);
      if (inPrivate) rules.privateRules.add(rule);
    }
  }
  return rules;
}

/** Converts an IDN rule to punycode, keeping a leading "!" or "*." marker. */
function toAscii(rule: string): string {
  if (/^[\x00-\x7f]*$/.test(rule)) return rule;
  const prefix = rule.match(/^(!|\*\.)/)?.[0] ?? '';
  try {
    // URL performs the IDNA conversion for us.
    return prefix + new URL(`http://${rule.slice(prefix.length)}`).hostname;
  } catch {
    return rule;
  }
}

export interface SuffixResult {
  publicSuffix: string;
  registrableDomain: string | null;
  /** The matched rule if it comes from the private section. */
  privateSuffix: string | null;
}

export function lookup(rules: PslRules, hostname: string): SuffixResult {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const labels = host.split('.');
  // Default rule "*": the last label is the public suffix.
  let suffixLen = 1;
  let matchedRule: string | null = null;
  for (let i = 0; i < labels.length; i++) {
    const candidate = labels.slice(i).join('.');
    const parent = labels.slice(i + 1).join('.');
    if (rules.exception.has(candidate)) {
      suffixLen = labels.length - i - 1;
      matchedRule = null;
      break;
    }
    if (rules.exact.has(candidate) && labels.length - i > suffixLen) {
      suffixLen = labels.length - i;
      matchedRule = candidate;
    }
    if (parent && rules.wildcard.has(parent) && labels.length - i > suffixLen) {
      suffixLen = labels.length - i;
      matchedRule = parent;
    }
  }
  const publicSuffix = labels.slice(labels.length - suffixLen).join('.');
  const registrableDomain =
    labels.length > suffixLen ? labels.slice(labels.length - suffixLen - 1).join('.') : null;
  const privateSuffix = matchedRule && rules.privateRules.has(matchedRule) ? matchedRule : null;
  return { publicSuffix, registrableDomain, privateSuffix };
}
