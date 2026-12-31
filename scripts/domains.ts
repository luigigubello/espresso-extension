// Reads what a registry says about a domain, and what in it is a reason to worry:
// a domain that expires can be registered again by anyone, and would still be
// official for Espresso. Pure.

export interface Registration {
  /** False if the registry does not know the domain. */
  found: boolean;
  createdAt: number | null;
  expiresAt: number | null;
  /** Lowercase, without spaces: "pendingdelete". */
  status: string[];
}

const DAY = 24 * 60 * 60 * 1000;
/** Younger than this, it may have changed hands: a login known to everybody is older. */
const YOUNG_DAYS = 365;
/** On the way out. "clientHold" is a domain switched off by its registrar. */
const BAD_STATUS = /^(redemptionperiod|pendingdelete.*|clienthold|serverhold|inactive|no-registrar.*|toberegistered|expired)$/;

const date = (text: string | undefined): number | null => {
  const [, y, m, d] = /^(\d{4})[-./](\d{2})[-./](\d{2})/.exec(text ?? '') ?? [];
  return y ? Date.UTC(Number(y), Number(m) - 1, Number(d)) : null;
};
const plain = (status: string) => status.toLowerCase().replace(/https?:\S+/g, '').replace(/\s+/g, '');

export function fromRdap(json: { status?: string[]; events?: Array<{ eventAction: string; eventDate: string }> }): Registration {
  const event = (action: string) => date(json.events?.find((e) => e.eventAction === action)?.eventDate);
  return { found: true, createdAt: event('registration'), expiresAt: event('expiration'), status: (json.status ?? []).map(plain) };
}

/** WHOIS has no format. Null if this answer says nothing, for example because of a limit on requests. */
export function fromWhois(text: string): Registration | null {
  const lines = text.split(/\r?\n/).filter((l) => !/^\s*[%#>]/.test(l));
  const field = (names: RegExp) => lines.flatMap((l) => /^\s*([^:]+?)\s*:\s*(\S.*?)\s*$/.exec(l)?.slice(1) ?? []).flatMap((v, i, all) => (i % 2 === 0 && names.test(v) ? [all[i + 1]!] : []));
  const status = field(/^(domain )?status$/i).flatMap((s) => s.split(' / ')).map(plain);
  if (status.some((s) => /^(available|free)$/.test(s)) || lines.some((l) => /^\s*(no match|not found|no data found|domain not found|no entries found)\b/i.test(l))) {
    return { found: false, createdAt: null, expiresAt: null, status: [] };
  }
  const createdAt = date(field(/^(creation date|created|created on|registered|registered on|registration date|domain registered)$/i)[0]);
  const expiresAt = date(field(/^(registry expiry date|registrar registration expiration date|expire date|expiry date|expiration date|expires|expires on|paid-till)$/i)[0]);
  return createdAt || expiresAt || status.length ? { found: true, createdAt, expiresAt, status } : null;
}

/** Reasons to look at the domain by hand. Empty if all is well. */
export function worries({ found, createdAt, expiresAt, status }: Registration, now: number): string[] {
  if (!found) return ['it is not registered: anyone can take it'];
  const all = status.filter((s) => BAD_STATUS.test(s)).map((s) => `its status is ${s}`);
  if (expiresAt !== null && expiresAt < now - DAY) all.push(`it expired on ${new Date(expiresAt).toISOString().slice(0, 10)}`);
  if (createdAt !== null && createdAt > now - YOUNG_DAYS * DAY) all.push(`it was registered on ${new Date(createdAt).toISOString().slice(0, 10)}: it may have a new owner`);
  return all;
}
