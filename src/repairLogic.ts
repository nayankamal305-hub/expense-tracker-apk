import { DB } from './types';
import { parseBankSMS, nameBeforeRrn, isOwnLoose } from './parse';
import { WEAK_NAME, nameKey } from './dedupe';

export interface Fix { toKind?: 'transfer' | 'income' | 'expense'; id: string; from: string; fromCat: string; to: string; toCat: string; why: string; amount: number; date: string }

const weak = (n: string) => WEAK_NAME.test(n.trim()) || /^bank (debit|credit)$/i.test(n.trim());

/** Rows whose name, category or direction does not match their own saved SMS / email, e.g. because one edit was once applied to many rows or an older parser read the footer. Nothing is changed here: it only lists proposals. */
export function findIncomeFixes(db: DB): Fix[] {
  const rows = db.txns.filter((t) => t.orig && (t.source === 'sms' || t.source === 'email'));
  const parsed = new Map<string, ReturnType<typeof parseBankSMS>>();
  for (const t of rows) { let p: ReturnType<typeof parseBankSMS> = null; try { p = parseBankSMS(t.orig!); } catch { /* skip */ } parsed.set(t.id, p); }
  // one name shared by rows whose own messages name different parties = one edit that hit all of them
  const groups = new Map<string, string[]>();
  for (const t of rows) { const k = t.kind + '|' + nameKey(t.merchant); (groups.get(k) || groups.set(k, []).get(k)!).push(t.id); }
  const bulk = new Set<string>();
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    const names = new Set(ids.map((id) => { const p = parsed.get(id); return p ? nameKey(p.merchant) : ''; }));
    if (names.size >= 2) ids.forEach((id) => bulk.add(id));
  }
  const out: Fix[] = [];
  for (const t of rows) {
    const p = parsed.get(t.id); if (!p) continue;
    const wantKind: 'transfer' | 'income' | 'expense' = p.transfer ? 'transfer' : p.kind;
    const kindBad = t.kind !== wantKind && t.kind !== 'transfer';
    const sameName = nameKey(p.merchant) === nameKey(t.merchant);
    const parsedWeakOverSpecific = weak(p.merchant) && !weak(t.merchant);
    const fromAlertName = !!t.renamed && nameKey(t.orig || '').includes(nameKey(t.merchant)); // 'renamed' set by an old bulk rename: the name is just a piece of the alert text, not a name he typed
    const junkSaved = /^(help|e\.?bank|support|customer care|team slice|slice|slice bank|slice help)$/i.test(t.merchant.trim()) || (!t.renamed && p.kind === 'income' && !weak(t.merchant) && nameKey(t.orig || '').length > 0 && !nameKey(t.orig || '').includes(nameKey(t.merchant)));
    const nameBad = !sameName && (junkSaved || !(parsedWeakOverSpecific && !bulk.has(t.id)) && (!t.renamed || bulk.has(t.id) || fromAlertName));
    const refundBad = t.kind === 'income' && t.category === 'Refund' && p.category !== 'Refund';
    const catBad = false; // a name fix never changes the category he has (only a wrong Refund label or a Transfer does)
    if (!kindBad && !nameBad && !refundBad && !catBad) continue;
    const toName = nameBad ? p.merchant : t.merchant;
    const keepCat = !!t.userCat && !kindBad && !bulk.has(t.id) && !refundBad;
    const toCat = keepCat || (nameBad && !kindBad && !refundBad && !catBad) ? t.category : p.category; // a name fix alone keeps the category he has
    const why = kindBad ? (wantKind === 'transfer' ? 'money moved between your own accounts, not income or spending' : `the message says ${wantKind === 'income' ? 'received' : 'paid'}, but it is saved as ${t.kind}`) : nameBad ? 'name does not match the message' : 'category does not match the message';
    out.push({ id: t.id, from: t.merchant, fromCat: t.category, to: toName, toCat, amount: t.amount, date: t.date, why, toKind: kindBad ? wantKind : undefined });
  }
  return out;
}

export function applyIncomeFixes(db: DB, fixes: Fix[]): DB {
  const m = new Map(fixes.map((f) => [f.id, f]));
  const wrong = new Set(fixes.filter((f) => nameKey(f.from) !== nameKey(f.to)).map((f) => nameKey(f.from)));
  const rules = db.nameRules ? Object.fromEntries(Object.entries(db.nameRules).filter(([k, v]) => !(wrong.has(nameKey(String(v))) || WEAK_NAME.test(k)))) : db.nameRules;
  return { ...db, nameRules: rules, txns: db.txns.map((t) => {
    const f = m.get(t.id); if (!f) return t;
    const renamedName = nameKey(f.from) !== nameKey(f.to);
    return { ...t, merchant: f.to, category: f.toCat, kind: f.toKind || t.kind, renamed: renamedName ? false : t.renamed, userCat: f.toKind === 'transfer' };
  }) };
}

/** Every saved SMS / email row (expense and income) gets the name between "From"/"To" and RRN, unless the user typed that name himself. Cheap: one small match per row. */
export interface Rederived { id: string; prev: string; to: string; prevKind: string; prevCat: string; toTransfer: boolean }
export function rederiveNames(db: DB): { changes: Rederived[] } {
  const changes: Rederived[] = [];
  for (const t of db.txns) {
    if (!t.orig || (t.source !== 'sms' && t.source !== 'email')) continue;
    if (t.renamed && !nameKey(t.orig).includes(nameKey(t.merchant))) continue; // typed by hand (not a piece of the alert): stays
    const n = nameBeforeRrn(t.orig);
    if (!n) continue;
    const toTransfer = isOwnLoose(n) && t.kind !== 'transfer'; // the name before RRN is the user: own-account move, counted in neither expense nor income
    if (nameKey(n) === nameKey(t.merchant) && !toTransfer) continue;
    changes.push({ id: t.id, prev: t.merchant, to: n, prevKind: t.kind, prevCat: t.category, toTransfer });
  }
  return { changes };
}
