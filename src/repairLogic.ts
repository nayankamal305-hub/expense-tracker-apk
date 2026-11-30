import { DB, Txn } from './types';
import { parseBankSMS } from './parse';
import { strictIds, WEAK_NAME, payeeKey } from './dedupe';

export interface Fix { toKind?: 'transfer'; id: string; from: string; fromCat: string; to: string; toCat: string; why: string; amount: number; date: string }

/** Income rows whose name or category does not match what their own saved message says, because one edit was applied to many. Nothing is changed here: it only lists proposals. */
export function findIncomeFixes(db: DB): Fix[] {
  const inc = db.txns.filter((t) => t.kind === 'income' && t.orig && (t.source === 'sms' || t.source === 'email'));
  const parsed = new Map<string, { merchant: string; category: string } | null>();
  for (const t of inc) { const p = parseBankSMS(t.orig!); parsed.set(t.id, p && p.kind === 'income' ? { merchant: p.merchant, category: p.category } : null); }
  // a name shared by incomes whose messages name different payers = one edit that hit all of them
  const byName = new Map<string, Txn[]>();
  for (const t of inc) { const k = t.merchant.trim().toLowerCase(); (byName.get(k) || byName.set(k, []).get(k)!).push(t); }
  const bulk = new Set<string>();
  for (const [, list] of byName) {
    const payers = new Set<string>(); let weak = 0;
    for (const t of list) { const s = strictIds(t)[0]; if (s) payers.add(s); else weak++; }
    if (list.length >= 2 && (payers.size >= 2 || (payers.size >= 1 && weak >= 1 && !payers.has(payeeKey(list[0].merchant))))) list.forEach((t) => bulk.add(t.id));
  }
  const out: Fix[] = [];
  // own-account moves saved as income/expense: the alert names the user themselves (or says own account)
  for (const t of db.txns) {
    if (t.kind === 'transfer' || !t.orig || !(t.source === 'sms' || t.source === 'email')) continue;
    let p: ReturnType<typeof parseBankSMS> = null; try { p = parseBankSMS(t.orig); } catch { /* skip */ }
    if (p && p.transfer) out.push({ id: t.id, from: t.merchant, fromCat: t.category, to: t.merchant, toCat: 'Transfer', toKind: 'transfer', amount: t.amount, date: t.date, why: 'money moved between your own accounts, not income or spending' });
  }
  const moved = new Set(out.map((f) => f.id));
  for (const t of inc) {
    const p = parsed.get(t.id); if (!p || moved.has(t.id)) continue;
    const nameBad = bulk.has(t.id) && p.merchant.trim().toLowerCase() !== t.merchant.trim().toLowerCase();
    const refundBad = t.category === 'Refund' && p.category !== 'Refund';
    const catBad = bulk.has(t.id) && t.category !== p.category && t.category !== 'Salary';
    if (!nameBad && !refundBad && !catBad) continue;
    const toName = nameBad ? p.merchant : t.merchant;
    out.push({ id: t.id, from: t.merchant, fromCat: t.category, to: toName, toCat: p.category, amount: t.amount, date: t.date, why: nameBad ? 'name does not match the message' : 'category says Refund but the message does not' });
  }
  return out;
}

export function applyIncomeFixes(db: DB, fixes: Fix[]): DB {
  const m = new Map(fixes.map((f) => [f.id, f]));
  const wrong = new Set(fixes.filter((f) => !f.toKind).map((f) => f.from.trim().toLowerCase()));
  const rules = db.nameRules ? Object.fromEntries(Object.entries(db.nameRules).filter(([k, v]) => !(wrong.has(String(v).trim().toLowerCase()) || WEAK_NAME.test(k)))) : db.nameRules;
  return { ...db, nameRules: rules, txns: db.txns.map((t) => { const f = m.get(t.id); return f ? { ...t, merchant: f.to, category: f.toCat, kind: f.toKind || t.kind, renamed: f.toKind ? t.renamed : false, userCat: f.toKind ? true : false } : t; }) };
}
