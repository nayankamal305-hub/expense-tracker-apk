import { detailText } from './parse';

export interface DupItem {
  id?: string;
  kind: string;
  amount: number;
  merchant: string;
  date: string;
  time?: string;
  orig?: string;
  raw?: string;
  origFrom?: string;
  source?: string;
  splits?: unknown[];
  grp?: string;
}

const GENERIC = /^(bank (debit|credit)|upi \d*|upi|statement entry|unknown)$/i;

/** Reference numbers (RRN / UTR / UPI ref / txn id): 9 to 14 digit numbers in the message text. */
export function refsOf(t: DupItem): Set<string> {
  const text = `${t.orig || ''} ${t.raw || ''}`;
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![\dxX*])(\d{9,14})(?!\d)/g)) out.add(m[1]);
  return out;
}
/** Last 4 digits of the card / account the message names (xx8094, A/c X1234, ending 4321). */
export function last4Of(t: DupItem): string {
  const text = `${t.orig || ''} ${t.raw || ''}`;
  const m = text.match(/(?:\bx{1,}|\*{2,}|ending(?: in| with)?|a\/c(?: no\.?)?|account(?: no\.?)?|card(?: no\.?)?)\s*[x*#:.-]*\s*(\d{4})\b/i);
  return m ? m[1] : '';
}
export function normPayee(m: string): string {
  return (m || '').toLowerCase().replace(/\b(limited|ltd|pvt|private|india|online|services|payments?|upi|the|and)\b/g, ' ').replace(/[^a-z0-9]/g, '');
}
function payeeCompat(a: DupItem, b: DupItem): boolean {
  const weak = (t: DupItem) => GENERIC.test(t.merchant || '') || (t.origFrom || '').startsWith('Gmail notification') || !t.merchant;
  if (weak(a) || weak(b)) return true;
  const x = normPayee(a.merchant), y = normPayee(b.merchant);
  if (!x || !y) return true;
  if (x === y) return true;
  const s = x.length <= y.length ? x : y, l = x.length <= y.length ? y : x;
  return s.length >= 4 && l.includes(s);
}
function ts(t: DupItem): number | null {
  if (!t.time) return null;
  const v = Date.parse(`${t.date}T${t.time.length === 5 ? t.time : t.time.slice(0, 5)}:00`);
  return Number.isNaN(v) ? null : v;
}

/** Are these two the same real-world payment (SMS + bank email + Gmail notification + re-read)? */
export function isDup(a: DupItem, b: DupItem): boolean {
  if (Math.abs(a.amount - b.amount) >= 0.01 || a.kind !== b.kind) return false;
  const ra = refsOf(a), rb = refsOf(b);
  if (ra.size && rb.size) {
    for (const r of ra) if (rb.has(r)) return true; // same RRN: certain
    return false; // both carry a ref and they differ: two different payments
  }
  if (!payeeCompat(a, b)) return false;
  const ta = ts(a), tb = ts(b);
  if (ta !== null && tb !== null) {
    if (Math.abs(ta - tb) > 45 * 60000) return false;
  } else if (a.date !== b.date) return false;
  const la = last4Of(a), lb = last4Of(b);
  if (la && lb && la !== lb) return false; // different card / account
  return true;
}

export function richness(t: DupItem): number {
  const d = detailText({ kind: t.kind, merchant: t.merchant, orig: t.orig });
  return (t.splits && t.splits.length ? 5000 : 0) + (t.grp ? 1000 : 0) + d.length + (GENERIC.test(t.merchant) ? 0 : 60) + (t.time ? 5 : 0);
}

const REMOVABLE = (t: DupItem) => t.source === 'sms' || t.source === 'email';

/** One-time / repeatable cleanup: drop duplicate auto-captured items (keeps the fullest, never touches manual, import or recurring entries, never drops shared splits). */
export function dedupeList<T extends DupItem & { id: string; category?: string }>(items: T[]): { items: T[]; removed: number } {
  const keep: T[] = [];
  let removed = 0;
  const sorted = [...items];
  for (const t of sorted) {
    if (!REMOVABLE(t)) { keep.push(t); continue; }
    const i = keep.findIndex((k) => REMOVABLE(k) && isDup(k, t) && !((k.splits?.length || 0) && (t.splits?.length || 0)));
    if (i < 0) { keep.push(t); continue; }
    const k = keep[i];
    const [best, other] = richness(t) > richness(k) ? [t, k] : [k, t];
    const merged: T = { ...best };
    if (GENERIC.test(best.merchant) && !GENERIC.test(other.merchant)) { merged.merchant = other.merchant; if (other.category) merged.category = other.category; }
    if (!merged.splits?.length && other.splits?.length) { merged.splits = other.splits; merged.grp = other.grp; }
    keep[i] = merged; removed++;
  }
  // keep original order
  const ids = new Set(keep.map((k) => k.id));
  return { items: keep.length === items.length ? items : items.filter((x) => ids.has(x.id)).map((x) => keep.find((k) => k.id === x.id)!), removed };
}

/** Normalised payee key for "same receiver" matching; '' when the payee is too generic to match on. */
export function payeeKey(m: string): string {
  if (!m || GENERIC.test(m.trim())) return '';
  const k = normPayee(m);
  return k.length >= 3 ? k : '';
}
function samePayee(a: string, b: string): boolean {
  const x = payeeKey(a), y = payeeKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const s = x.length <= y.length ? x : y, l = x.length <= y.length ? y : x;
  return s.length >= 5 && l.startsWith(s); // "swiggy" vs "swiggyinstamart" no longer an issue: only a prefix of the same brand word
}

export interface CatChange { list: 'txns' | 'review'; id: string; prev: string }
/** Set the category of one item AND of every other saved / Review item of the same receiver (same kind). Returns what changed so it can be undone. */
export function applyPayeeCategory<D extends { txns: any[]; review: any[]; rules: any[] }>(db: D, srcId: string, merchant: string, kind: string, category: string, learn: (d: D, m: string, c: string) => D): { db: D; changes: CatChange[]; others: number } {
  const changes: CatChange[] = [];
  const pk = payeeKey(merchant);
  const flat = (x: string) => (x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const hit = (t: any) => t.id === srcId || (t.kind === kind && samePayee(t.merchant, merchant)) ||
    // items titled differently ("Bank debit", email vs SMS): the saved original text still names the payee
    (pk.length >= 5 && flat(t.orig || t.note || '').includes(flat(pk)));
  const mapList = (list: 'txns' | 'review') => (db[list] as any[]).map((t) => {
    if (!hit(t) || t.category === category) return t;
    changes.push({ list, id: t.id, prev: t.category });
    return { ...t, category };
  });
  let out: D = { ...db, txns: mapList('txns'), review: mapList('review') };
  if (kind === 'expense') out = learn(out, merchant, category); // future items of this receiver
  return { db: out, changes, others: changes.filter((c) => c.id !== srcId).length };
}
export function undoCategoryChange<D extends { txns: any[]; review: any[]; rules: any[] }>(db: D, changes: CatChange[], rules: any[]): D {
  const m = new Map(changes.map((c) => [c.list + c.id, c.prev]));
  const fix = (list: 'txns' | 'review') => (db[list] as any[]).map((t) => (m.has(list + t.id) ? { ...t, category: m.get(list + t.id) } : t));
  return { ...db, txns: fix('txns'), review: fix('review'), rules };
}
