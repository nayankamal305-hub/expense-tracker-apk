import { detailText, extractMerchant, nameBeforeRrn } from './parse';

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

const GENERIC = /^(([a-z0-9]+ ){0,2}bank (debit|credit)|upi \d*|upi|statement entry|unknown)$/i;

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

const flatOf = (x: string) => (x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** Every name an item is known by: its shown name AND the receiver named in its original SMS / email text (old items have older, different names). */
export function identities(t: { merchant: string; orig?: string; kind?: string }, extra: string[] = []): string[] {
  const out = new Set<string>();
  for (const n of [t.merchant, ...extra]) { const k = payeeKey(n); if (k) out.add(k); }
  if (t.orig) { try { const m = extractMerchant(t.orig, t.kind === 'income'); const k = payeeKey(m); if (k) out.add(k); } catch { /* ignore */ } }
  return [...out];
}
function keysMatch(a: string[], b: string[]): boolean {
  for (const x of a) for (const y of b) {
    if (x === y) return true;
    const s = x.length <= y.length ? x : y, l = x.length <= y.length ? y : x;
    if (s.length >= 5 && l.startsWith(s)) return true;
  }
  return false;
}
/** Normalised payee key for "same receiver" matching; '' when the payee is too generic to match on. */
export function payeeKey(m: string): string {
  if (!m || GENERIC.test(m.trim())) return '';
  const k = normPayee(m);
  return k.length >= 2 ? k : '';
}
/** Names that many different people / messages share: never a reason to treat two items as "the same payer". */
export const WEAK_NAME = /^(([a-z0-9]+ ){0,2}bank (debit|credit)|help|e\.?bank|support|customer care|upi\b.*|cash( deposit| withdrawal)?|refund|[a-z ]* refund|salary|cashback|bank interest|credit card payment|statement entry|unknown|other|income|transfer|payment|neft|imps|rtgs|atm|cheque.*|self)$/i;
/** Exact name key: the name as shown, lower-case letters and digits only. "BHIM" and "NPCI BHIM" are different names. */
export const nameKey = (x: string) => (x || '').replace(/[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const usable = (name: string) => { const k = nameKey(name); return k.length >= 2 && !WEAK_NAME.test(name.trim()) && !GENERIC.test(name.trim()); };
/** Key of the payer / receiver named INSIDE the saved message, or '' when the message names nobody specific. */
export function strictIds(t: { orig?: string; kind?: string }): string[] {
  if (!t.orig) return [];
  try {
    const r = nameBeforeRrn(t.orig); if (r) return [nameKey(r)]; // the name written before RRN decides, a stale rule for another word of the alert (e.g. the trailing "From Bhim") cannot take over
    const m = extractMerchant(t.orig, t.kind === 'income');
    const k = nameKey(m);
    if (!m || k.length < 2 || WEAK_NAME.test(m.trim()) || GENERIC.test(m.trim())) return [];
    return [k];
  } catch { return []; }
}
const specific = (ks: string[]) => ks.filter((k) => k && !WEAK_NAME.test(k) && k.length >= 3);
function samePayee(a: string, b: string): boolean {
  const x = payeeKey(a), y = payeeKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const s = x.length <= y.length ? x : y, l = x.length <= y.length ? y : x;
  return s.length >= 5 && l.startsWith(s); // "swiggy" vs "swiggyinstamart" no longer an issue: only a prefix of the same brand word
}

export interface CatChange { list: 'txns' | 'review'; id: string; prev: string }
/** Set the category of one item AND of every other saved / Review item of the same receiver (same kind). Returns what changed so it can be undone. */
export function applyPayeeCategory<D extends { txns: any[]; review: any[]; rules: any[] }>(db: D, srcId: string, merchant: string, kind: string, category: string, learn: (d: D, m: string, c: string) => D, all = false): { db: D; changes: CatChange[]; others: number; matches: number } {
  const changes: CatChange[] = [];
  // exactly the same name and the same kind: nothing else (not "contains", not "starts with", not other incomes / expenses)
  const same = nameKey(merchant);
  const sameName = (t: any) => t.id !== srcId && usable(merchant) && t.kind === kind && nameKey(t.merchant) === same;
  const matches = [...db.txns, ...db.review].filter((t: any) => sameName(t) && t.category !== category).length; // others that WOULD change if the user chooses "apply to all"
  // default: this one transaction only. Others change only when the user explicitly chooses it (all = true).
  const hit = (t: any) => t.id === srcId || (all && sameName(t));
  const mapList = (list: 'txns' | 'review') => (db[list] as any[]).map((t) => {
    if (!hit(t)) return t;
    if (t.category === category) return t.userCat ? t : { ...t, userCat: true };
    changes.push({ list, id: t.id, prev: t.category });
    return { ...t, category, userCat: true };
  });
  let out: D = { ...db, txns: mapList('txns'), review: mapList('review') };
  if (all && kind === 'expense') out = learn(out, merchant, category); // future items of this exact name, only when the user chose "all"
  return { db: out, changes, others: changes.filter((c) => c.id !== srcId).length, matches };
}
export function undoCategoryChange<D extends { txns: any[]; review: any[]; rules: any[] }>(db: D, changes: CatChange[], rules: any[]): D {
  const m = new Map(changes.map((c) => [c.list + c.id, c.prev]));
  const fix = (list: 'txns' | 'review') => (db[list] as any[]).map((t) => (m.has(list + t.id) ? { ...t, category: m.get(list + t.id) } : t));
  return { ...db, txns: fix('txns'), review: fix('review'), rules };
}

/* ---------- permanent "already seen" memory (data layer) ---------- */
const hash = (x: string) => { let h = 5381; for (let i = 0; i < x.length; i++) h = ((h * 33) ^ x.charCodeAt(i)) >>> 0; return h.toString(36); };
/** Stable fingerprints of one payment: reference numbers, the exact message text, and amount + kind + date + time. */
export function fingerprints(t: DupItem): string[] {
  const out: string[] = [];
  for (const r of refsOf(t)) out.push('r:' + r + ':' + t.amount.toFixed(2));
  const txt = (t.raw || t.orig || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (txt.length > 20 && (t.source === 'sms' || t.source === 'email')) out.push('t:' + hash(txt.slice(0, 300)));
  if (t.time && (t.source === 'sms' || t.source === 'email')) out.push(`a:${t.amount.toFixed(2)}|${t.kind}|${t.date}|${t.time.slice(0, 5)}`);
  return out;
}
export function markSeen(seen: string[] | undefined, items: DupItem[]): string[] {
  const set = new Set(seen || []);
  for (const i of items) for (const f of fingerprints(i)) set.add(f);
  const arr = [...set];
  return arr.length > 8000 ? arr.slice(arr.length - 8000) : arr;
}
/** Items that are genuinely new: not seen before, not a duplicate of anything saved / in Review / earlier in the batch. */
export function freshItems<D extends { txns: any[]; review: any[]; seen?: string[] }>(d: D, items: any[]): any[] {
  const seen = new Set(d.seen || []);
  const out: any[] = [];
  for (const i of items) {
    if (fingerprints(i).some((f) => seen.has(f))) continue;
    if (d.review.some((x) => x.id === i.id || x.raw === i.raw) ) continue;
    if (d.txns.some((x) => isDup(x, i)) || d.review.some((x) => isDup(x, i)) || out.some((x) => isDup(x, i))) continue;
    out.push(i);
  }
  return out;
}
/** Use inside update(): adds only new items to Review and remembers them forever. */
export function nameFor(rules: Record<string, string> | undefined, merchant: string): string | null {
  const k = payeeKey(merchant);
  if (!k || !rules || WEAK_NAME.test(merchant.trim())) return null;
  if (rules[k]) return rules[k];
  for (const rk of Object.keys(rules)) if (samePayee(rk, merchant)) return rules[rk];
  return null;
}
export function nameForItem(rules: Record<string, string> | undefined, t: { merchant: string; orig?: string; kind?: string }): string | null {
  if (!rules) return null;
  for (const k of strictIds(t)) if (rules[k]) return rules[k]; // the name written in this very alert, exact match only
  const own = nameKey(t.merchant);
  return usable(t.merchant) && rules[own] ? rules[own] : null;
}
export interface NameChange { list: 'txns' | 'review'; id: string; prev: string; prevRenamed?: boolean }
/** The user renamed one item of a receiver: every item of that receiver gets the new name, and future ones too. */
export function applyPayeeRename<D extends { txns: any[]; review: any[]; nameRules?: Record<string, string> }>(db: D, srcId: string, oldName: string, newName: string, all = false): { db: D; changes: NameChange[]; others: number; matches: number } {
  const changes: NameChange[] = [];
  const src: any = [...db.txns, ...db.review].find((t: any) => t.id === srcId);
  if (!src || !newName.trim() || nameKey(newName) === nameKey(oldName)) return { db, changes, others: 0, matches: 0 };
  const old = nameKey(oldName);
  const sameName = (t: any) => t.id !== srcId && usable(oldName) && t.kind === src.kind && nameKey(t.merchant) === old && t.merchant !== newName.trim();
  const matches = [...db.txns, ...db.review].filter(sameName).length;
  const hit = (t: any) => all && sameName(t); // default: only the edited transaction (the caller already renamed it)
  const map = (list: 'txns' | 'review') => (db[list] as any[]).map((t) => {
    if (!hit(t)) return t;
    changes.push({ list, id: t.id, prev: t.merchant, prevRenamed: t.renamed });
    return { ...t, merchant: newName.trim(), renamed: true };
  });
  const rules = { ...(db.nameRules || {}) };
  // future alerts naming the same payer get the new name: keyed by the exact name written in the alert (and the old shown name)
  if (all && usable(oldName)) { rules[old] = newName.trim(); for (const k of strictIds(src)) rules[k] = newName.trim(); }
  return { db: { ...db, txns: map('txns'), review: map('review'), nameRules: rules }, changes, others: changes.length, matches };
}
export function undoRename<D extends { txns: any[]; review: any[]; nameRules?: Record<string, string> }>(db: D, changes: NameChange[], rules: Record<string, string> | undefined): D {
  const by = new Map(changes.map((c) => [c.id, c]));
  const fix = (t: any) => { const c = by.get(t.id); return c ? { ...t, merchant: c.prev, renamed: c.prevRenamed } : t; };
  return { ...db, txns: db.txns.map(fix), review: db.review.map(fix), nameRules: rules };
}
export function ingestFields<D extends { txns: any[]; review: any[]; seen?: string[]; nameRules?: Record<string, string> }>(d: D, items: any[]): { txns: any[]; seen: string[] } {
  // new SMS / email payments go straight into the ledger (no confirm step); duplicates and non-bank mail are filtered before and here
  const f = freshItems(d, items).map((i) => { const n = nameForItem(d.nameRules, i); const { duplicate, ...rest } = i; return { ...rest, createdAt: Date.now(), ...(n ? { merchant: n, renamed: true } : {}) }; });
  return { txns: [...f, ...d.txns], seen: markSeen(d.seen, f) };
}
/** Restore = merge, nothing is lost: transactions by id then by payment identity, categories the user chose win, every list is united. */
export function mergeBackup<D extends Record<string, any>>(cur: D, back: D): D {
  const guessy = (t: any) => !t.userCat && (t.category === 'Other' || t.category === 'Other Income');
  const byId = new Map<string, any>();
  for (const t of back.txns || []) byId.set(t.id, t);
  for (const t of cur.txns || []) {
    const b = byId.get(t.id);
    // same transaction on both sides: keep the one the user shaped (category, name, note); backup wins a tie on category
    byId.set(t.id, b ? { ...t, category: t.userCat ? t.category : (b.userCat || !guessy(b) ? b.category : t.category), userCat: t.userCat || b.userCat, merchant: b.renamed && !t.renamed ? b.merchant : t.merchant, renamed: t.renamed || b.renamed, note: t.note || b.note, splits: t.splits?.length ? t.splits : b.splits, grp: t.grp || b.grp } : t);
  }
  const merged = [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  // a re-read copy (new id, guessed category) of a payment that the backup already has: the backup's category and name win
  const bk = back.txns || [];
  const fixDup = (t: any) => {
    if (t.userCat || t.renamed) return t;
    const b = bk.find((x: any) => x.id !== t.id && x.source !== 'manual' && isDup(x, t));
    return b && (b.userCat || b.renamed || b.category !== t.category) ? { ...t, category: b.category, userCat: b.userCat, merchant: b.renamed ? b.merchant : t.merchant, renamed: b.renamed || t.renamed } : t;
  };
  const txns = dedupeList(merged.map(fixDup)).items;
  const seen = markSeen([...(cur.seen || []), ...(back.seen || [])], txns);
  const rv = new Map<string, any>();
  for (const t of [...(back.review || []), ...(cur.review || [])]) rv.set(t.id, t);
  const review = dedupeList([...rv.values()]).items.filter((x) => !txns.some((t) => isDup(t, x)));
  const bothOrBack = (k: string, key: (x: any) => string) => { const m = new Map<string, any>(); for (const x of [...(cur[k] || []), ...(back[k] || [])]) m.set(key(x), x); return [...m.values()]; };
  const ignored = (() => { const m = new Map<string, any>(); for (const x of [...(back.ignored || []), ...(cur.ignored || [])]) if (!txns.some((t) => t.id === x.id)) m.set(x.id, x); return [...m.values()]; })();
  return {
    ...cur, ...back, googleEmail: cur.googleEmail || back.googleEmail || null,
    txns, review, ignored, seen: markSeen(seen, review),
    customCategories: bothOrBack('customCategories', (c) => c.name),
    rules: bothOrBack('rules', (r) => String(r.merchant || '').toLowerCase()),
    nameRules: { ...(cur.nameRules || {}), ...(back.nameRules || {}) },
    budgets: bothOrBack('budgets', (b) => b.category),
    bills: bothOrBack('bills', (b) => b.id),
    accounts: bothOrBack('accounts', (a) => a.id),
    recurring: bothOrBack('recurring', (r) => r.id),
    trackers: bothOrBack('trackers', (r) => r.id),
    groups: bothOrBack('groups', (r) => r.id),
    loans: bothOrBack('loans', (r) => r.id),
    emailSenders: [...new Set([...(cur.emailSenders || []), ...(back.emailSenders || [])])],
    smsSenders: [...new Set([...(cur.smsSenders || []), ...(back.smsSenders || [])])],
    allowedSenders: [...new Set([...(cur.allowedSenders || []), ...(back.allowedSenders || [])])],
    gmailAccounts: [...new Set([...(cur.gmailAccounts || []), ...(back.gmailAccounts || [])])],
    acctPrefs: { ...(cur.acctPrefs || {}), ...(back.acctPrefs || {}) },
    prefs: { ...(cur.prefs || {}), ...(back.prefs || {}) },
  } as D;
}

/** One-time accept: every pending (review) and every ignored item that passes the current filter goes into the transaction list; `everything` also takes the ones the filter still rejects. Duplicates are never added. */
export function acceptAllDetected<D extends { txns: any[]; review: any[]; ignored?: any[]; seen?: string[] }>(d: D, isBad: (t: any) => boolean, everything = false): { next: D; added: number; left: number } {
  const take: any[] = [...d.review];
  const keep: any[] = [];
  for (const x of d.ignored || []) {
    if (everything || !x.item?.orig || !isBad(x.item)) take.push(x.item); else keep.push(x);
  }
  const fresh = take.filter((r) => !r.duplicate && !d.txns.some((t) => t.id === r.id || isDup(t, r))).map((r) => { const { duplicate, ...rest } = r; return { ...rest, createdAt: rest.createdAt || Date.now() }; });
  const merged = dedupeList([...fresh, ...d.txns]).items;
  const added = merged.length - d.txns.length;
  return { next: { ...d, txns: merged, review: [], ignored: keep, seen: markSeen(d.seen, merged) }, added: Math.max(0, added), left: keep.length };
}

/** Who sent this email item: the stored sender key, the Gmail-notification sender name, or the brand word at the start of the text. */
export function senderKeyOf(t: { fromKey?: string; origFrom?: string; orig?: string; merchant?: string }): string {
  if (t.fromKey) return t.fromKey.toLowerCase();
  const n = (t.origFrom || '').match(/^Gmail notification \((.+)\)$/);
  if (n && n[1] && n[1] !== 'Gmail') return n[1].toLowerCase().trim();
  const first = (t.orig || '').split(/\n|\. /)[0].toLowerCase();
  const m = first.match(/^([a-z][a-z0-9]{2,})/);
  const mk = payeeKey(t.merchant || '');
  if (mk && mk.length >= 3 && (t.orig || '').toLowerCase().slice(0, 200).includes(mk)) return mk;
  return m ? m[1] : '';
}
export function sameSender(a: { fromKey?: string; origFrom?: string; orig?: string; merchant?: string }, b: { fromKey?: string; origFrom?: string; orig?: string; merchant?: string }): boolean {
  const x = senderKeyOf(a), y = senderKeyOf(b);
  return !!x && !!y && (x === y || (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))));
}
export function senderAllowed(allowed: string[] | undefined, t: { fromKey?: string; origFrom?: string; orig?: string; merchant?: string }): boolean {
  if (!allowed || !allowed.length) return false;
  const k = senderKeyOf(t);
  return !!k && allowed.some((a) => a === k || (a.length >= 4 && k.length >= 4 && (a.includes(k) || k.includes(a))));
}
/** Restore one ignored item: every ignored item from the same sender comes back too, and that sender is allowed from now on. */
export function restoreIgnoredSender<D extends { txns: any[]; review: any[]; ignored?: any[]; allowedSenders?: string[]; seen?: string[] }>(d: D, id: string): { db: D; count: number } {
  const x = (d.ignored || []).find((i) => i.id === id);
  if (!x) return { db: d, count: 0 };
  const key = senderKeyOf(x.item);
  const take = (d.ignored || []).filter((i) => i.id === id || (key && sameSender(i.item, x.item)));
  const ids = new Set(take.map((i) => i.id));
  const have = new Set([...d.txns, ...d.review].map((t) => t.id));
  const toTxns = take.filter((i) => i.from === 'txns' && !have.has(i.id)).map((i) => i.item);
  const toReview = take.filter((i) => i.from !== 'txns' && !have.has(i.id)).map((i) => i.item);
  const allowed = key ? [...new Set([...(d.allowedSenders || []), key])] : d.allowedSenders;
  return { db: { ...d, txns: [...toTxns, ...d.txns], review: [...toReview, ...d.review], ignored: (d.ignored || []).filter((i) => !ids.has(i.id)), allowedSenders: allowed }, count: take.length };
}
