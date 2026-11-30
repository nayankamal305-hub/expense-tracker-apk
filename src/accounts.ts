import { Txn } from './types';
import { BANKS } from './bills';
import { monthKey, todayStr } from './store';

/* Accounts and cards found by themselves in SMS / email text: bank + last digits + card or account. */
export interface AcctInfo { key: string; bank: string; kind: 'card' | 'account'; last4: string; label: string }

export function acctOf(t: Pick<Txn, 'merchant'> & { orig?: string; origFrom?: string }): AcctInfo | null {
  const text = `${t.orig || ''}`.replace(/\s+/g, ' ');
  if (!text) return null;
  const hay = `${t.origFrom || ''} ${text}`;
  const card = text.match(/\b(?:credit|debit)?\s*card\b[^.\d]{0,30}?(?:no\.?|number|ending(?: with| in)?)?\s*[x*•\s]*(\d{4})\b/i);
  const acct = text.match(/\b(?:a\/c|acct?\.?|account)\b[^.\d]{0,25}?(?:no\.?|number|ending(?: with| in)?)?\s*[x*•\s]*(\d{3,4})\b/i);
  const bare = text.match(/\b(?:x{2,}|\*{2,}|•{2,})\s?(\d{4})\b/i);
  const isCard = !!card && (!acct || (card.index ?? 0) < (acct.index ?? 1e9) || /credit card|debit card/i.test(text));
  const last4 = isCard ? card![1] : acct ? acct[1].padStart(4, '0').slice(-4) : bare ? bare[1] : card ? card[1] : '';
  const bank = (BANKS.find(([r]) => r.test(hay)) || [null, ''])[1] as string;
  if (!last4 && !bank) return null;
  if (!last4) return null; // a bank alone is not an account
  const kind: 'card' | 'account' = isCard || (!acct && !!card) ? 'card' : 'account';
  const b = bank || 'Bank';
  const cardType = /credit card/i.test(text) ? 'credit card' : /debit card/i.test(text) ? 'debit card' : 'card';
  return { key: `${b}|${kind}|${last4}`.toLowerCase(), bank: b, kind, last4, label: `${b} ${kind === 'card' ? cardType : 'account'} ••${last4}` };
}

export interface AcctSummary extends AcctInfo {
  count: number; spent: number; received: number; spentMonth: number; receivedMonth: number; countMonth: number;
  top: { name: string; amount: number; n: number }[];
  trend: { month: string; spent: number }[];
  recent: Txn[];
}

export function summarize(txns: Txn[]): AcctSummary[] {
  const map = new Map<string, { info: AcctInfo; list: Txn[] }>();
  for (const t of txns) {
    const a = acctOf(t as any);
    if (!a) continue;
    const e = map.get(a.key) || { info: a, list: [] };
    e.list.push(t);
    map.set(a.key, e);
  }
  const mk = monthKey(todayStr());
  const months: string[] = [];
  { const d = new Date(); for (let i = 5; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); months.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); } }
  const out: AcctSummary[] = [];
  for (const { info, list } of map.values()) {
    const ex = list.filter((t) => t.kind === 'expense'), inc = list.filter((t) => t.kind === 'income');
    const sum = (l: Txn[]) => l.reduce((a, t) => a + t.amount, 0);
    const payees = new Map<string, { amount: number; n: number }>();
    for (const t of ex) { const p = payees.get(t.merchant) || { amount: 0, n: 0 }; p.amount += t.amount; p.n++; payees.set(t.merchant, p); }
    out.push({
      ...info, count: list.length, spent: sum(ex), received: sum(inc),
      spentMonth: sum(ex.filter((t) => monthKey(t.date) === mk)), receivedMonth: sum(inc.filter((t) => monthKey(t.date) === mk)), countMonth: list.filter((t) => monthKey(t.date) === mk).length,
      top: [...payees.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount).slice(0, 5),
      trend: months.map((m) => ({ month: m, spent: sum(ex.filter((t) => monthKey(t.date) === m)) })),
      recent: [...list].sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''))).slice(0, 6),
    });
  }
  return out.sort((a, b) => b.count - a.count);
}
