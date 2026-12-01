import { Txn } from './types';
import { BANKS } from './bills';
import { monthKey, todayStr } from './store';

/* Accounts and cards found by themselves in SMS / email text: bank + last digits + card or account. */
export interface AcctInfo { key: string; bank: string; kind: 'card' | 'account'; last4: string; label: string; digits?: string[] }

/** SMS sender codes (JX-SLCBNK-S, AX-CBSSBI-S...) and extra wording that name the bank. */
const CODES: [RegExp, string][] = [
  [/slcbnk|slice/i, 'Slice'], [/cbssbi|sbi(?:inb|psg|upi|bnk|crd)|atmsbi|\bsbi\b|state bank/i, 'SBI'], [/yesbnk|yes ?bank/i, 'Yes Bank'], [/hdfc(?:bk|bn)|hdfc/i, 'HDFC'],
  [/icici(?:b|bk)|icici/i, 'ICICI'], [/axis(?:bk|bn)|axis/i, 'Axis'], [/kotak(?:b|bk)?/i, 'Kotak'], [/pnbsms|pnbank|\bpnb\b|punjab national/i, 'PNB'], [/bobsms|barodabank|baroda|\bbob\b/i, 'Bank of Baroda'],
  [/canbnk|canara/i, 'Canara'], [/unionb|union bank/i, 'Union Bank'], [/idfc/i, 'IDFC First'], [/indusb|indusind/i, 'IndusInd'], [/fedbnk|federal/i, 'Federal'], [/rblbnk|\brbl\b/i, 'RBL'],
  [/aubank|\bau (?:small|bank)/i, 'AU'], [/paytmb|paytm bank/i, 'Paytm Bank'], [/boiind|bank of india/i, 'Bank of India'], [/idbibk|idbi/i, 'IDBI'], [/onecard|one card/i, 'OneCard'],
  [/amex|american express/i, 'Amex'], [/hsbc/i, 'HSBC'], [/\bcred\b/i, 'CRED'],
];
export function bankOf(hay: string): string {
  return (BANKS.find(([r]) => r.test(hay)) || CODES.find(([r]) => r.test(hay)) || [null, ''])[1] as string;
}

export function acctOf(t: Pick<Txn, 'merchant'> & { orig?: string; origFrom?: string }): AcctInfo | null {
  const text = `${t.orig || ''}`.replace(/\s+/g, ' ');
  if (!text) return null;
  const hay = `${t.origFrom || ''} ${text}`;
  const card = text.match(/\b(?:credit|debit)?\s*card\b[^.\d]{0,30}?(?:no\.?|number|ending(?: with| in)?)?\s*[x*•\s]*(\d{4})\b/i);
  const acct = text.match(/\b(?:a\/c|acct?\.?|account)\b[^.\d]{0,25}?(?:no\.?|number|ending(?: with| in)?)?\s*[x*•\s]*(\d{3,12})\b/i);
  const bare = text.match(/\b(?:x{2,}|\*{2,}|•{2,})\s?(\d{4,12})\b/i);
  const isCard = !!card && (!acct || (card.index ?? 0) < (acct.index ?? 1e9) || /credit card|debit card/i.test(text));
  let last4 = isCard ? card![1] : acct ? acct[1].padStart(4, '0').slice(-4) : bare ? bare[1].slice(-4) : card ? card[1] : '';
  const bank = bankOf(hay);
  if (!last4 && !bank) return null;
  if (!last4) return null; // a bank alone is not an account
  // One account per bank (savings, UPI, debit card all go there). Each credit card is its own entry by its last digits; no credit card wording = no card entry.
  const CREDIT_ONLY = /^(?:Slice|OneCard|CRED|Amex)$/;
  const creditWords = /credit card|\bcc\b|credit limit|available limit|avl\.? (?:limit|credit)|outstanding|total due|statement|reward points/i.test(text);
  const debitWords = /debit card|\ba\/c\b|\bacct?\b|account|\bupi\b|\bvpa\b|\bimps\b|\bneft\b|savings/i.test(text);
  let kind: 'card' | 'account';
  if (/debit card/i.test(text) && !/credit card/i.test(text)) kind = 'account';
  else if (creditWords) kind = 'card';
  else if (card && CREDIT_ONLY.test(bank) && !(acct && !/credit card/i.test(text))) kind = 'card';
  else if (card && !debitWords) kind = 'card';
  else kind = 'account';
  if (kind === 'card' && card) last4 = card[1];
  const b = bank || 'Bank';
  const nm = kind === 'card' ? 'credit card' : 'account';
  const key = bank ? (kind === 'card' ? `${bank}|card|${last4}` : `${bank}|account`) : `bank|${kind}|${last4}`;
  return { key: key.toLowerCase(), bank: b, kind, last4, label: bank ? (kind === 'card' ? `${bank} credit card ••${last4}` : `${bank} account`) : `Bank ${nm} ••${last4}`, digits: [last4] };
}

export interface AcctSummary extends AcctInfo {
  count: number; spent: number; received: number; spentMonth: number; receivedMonth: number; countMonth: number;
  top: { name: string; amount: number; n: number }[];
  trend: { month: string; spent: number }[];
  recent: Txn[];
}

export type AcctPrefs = Record<string, { name?: string; hidden?: boolean; mergeInto?: string }>;
/** Which account / card each transaction belongs to, after the user's rename / merge / hide choices. */
export function assignAccounts(txns: Txn[], prefs: AcctPrefs = {}): Map<string, { key: string; label: string; info: AcctInfo }> {
  const out = new Map<string, { key: string; label: string; info: AcctInfo }>();
  const infos = txns.map((t) => ({ t, a: acctOf(t as any) })).filter((x) => x.a) as { t: Txn; a: AcctInfo }[];
  const digitBank = new Map<string, AcctInfo>();
  for (const { a } of infos) if (a.bank !== 'Bank') { if (!digitBank.has(a.kind + a.last4)) digitBank.set(a.kind + a.last4, a); }
  const labels = new Map<string, string>();
  for (const { a } of infos) if (!labels.has(a.key)) labels.set(a.key, a.label);
  for (const { t, a: a0 } of infos) {
    let a = a0;
    if (a.bank === 'Bank' && digitBank.has(a.kind + a.last4)) { const k = digitBank.get(a.kind + a.last4)!; a = { ...a, bank: k.bank, key: k.key, label: k.label }; }
    let key = a.key; let hops = 0;
    while (prefs[key]?.mergeInto && prefs[key].mergeInto !== key && hops++ < 5) key = prefs[key].mergeInto!;
    const base = key === a.key ? a.label : (labels.get(key) || a.label);
    out.set(t.id, { key, label: prefs[key]?.name || base, info: { ...a, key, label: prefs[key]?.name || base } });
  }
  return out;
}

export function summarize(txns: Txn[], prefs: AcctPrefs = {}): AcctSummary[] {
  const map = new Map<string, { info: AcctInfo; list: Txn[] }>();
  const asg = assignAccounts(txns, prefs);
  for (const t of txns) {
    const x = asg.get(t.id); if (!x) continue;
    const a = x.info;
    const e = map.get(a.key) || { info: { ...a, digits: [] as string[] }, list: [] };
    e.list.push(t);
    for (const d of a.digits || [a.last4]) if (d && !e.info.digits!.includes(d)) e.info.digits!.push(d);
    map.set(a.key, e);
  }
  const mk = monthKey(todayStr());
  const months: string[] = [];
  { const d = new Date(); for (let i = 5; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); months.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); } }
  const out: AcctSummary[] = [];
  for (const { info, list } of map.values()) {
    if (prefs[info.key]?.hidden) continue;
    info.last4 = info.digits!.join(', ');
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

export interface AcctPeriodStats {
  spent: number; received: number; count: number;
  top: { name: string; amount: number; n: number }[];
  rows: Txn[];
  buckets: { label: string; spent: number; received: number }[];
}
/** One account's numbers inside a date range (inclusive). Transfers are left out. Bars: days for a month, months otherwise (years for a long all-time range). */
export function acctPeriodStats(list: Txn[], from: string, to: string, period: 'month' | 'quarter' | 'year' | 'all'): AcctPeriodStats {
  const rows = list.filter((t) => (t.kind === 'expense' || t.kind === 'income') && t.date >= from && t.date <= to)
    .sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
  let spent = 0, received = 0;
  const payees = new Map<string, { amount: number; n: number }>();
  const byYear = period === 'all' && (parseInt(to.slice(0, 4), 10) - parseInt(from.slice(0, 4), 10)) >= 2;
  const bk = new Map<string, { spent: number; received: number }>();
  for (const t of rows) {
    const k = period === 'month' ? t.date.slice(8, 10) : byYear ? t.date.slice(0, 4) : t.date.slice(0, 7);
    const b = bk.get(k) || { spent: 0, received: 0 };
    if (t.kind === 'expense') { spent += t.amount; b.spent += t.amount; const p = payees.get(t.merchant) || { amount: 0, n: 0 }; p.amount += t.amount; p.n++; payees.set(t.merchant, p); }
    else { received += t.amount; b.received += t.amount; }
    bk.set(k, b);
  }
  const mn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const buckets = [...bk.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ label: period === 'month' ? String(parseInt(k, 10)) : byYear ? k : (mn[parseInt(k.slice(5, 7), 10) - 1] + (period === 'all' ? " '" + k.slice(2, 4) : '')), ...v }));
  return { spent, received, count: rows.length, top: [...payees.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount).slice(0, 5), rows, buckets };
}
