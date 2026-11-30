// Run with: npm test  (bundles with esbuild, runs with node, no extra packages)
import { parseBankSMS, detectKind, notTxnReason } from '../src/parse';
import { balances, GroupData } from '../src/cloud';
import { formatMoney } from '../src/currency';
import { periodRange, postDueRecurring, exportCSV, emptyDB, periodMonths } from '../src/store';
import { isDup, dedupeList, mergeBackup } from '../src/dedupe';
import { summarize } from '../src/accounts';

let pass = 0, fail = 0;
const out: string[] = [];
function t(name: string, ok: boolean, info = '') { if (ok) pass++; else fail++; out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + info}`); }
const eq = (name: string, a: any, b: any) => t(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);

// --- SMS parsing
const s1 = parseBankSMS('Rs.1,250.50 debited from A/c XX1234 on 12-11-26 to VPA zomato@icici. UPI Ref 123456789012. -SBI');
t('sms debit amount', !!s1 && s1.amount === 1250.5 && s1.kind === 'expense', JSON.stringify(s1));
const s2 = parseBankSMS('INR 5,000.00 credited to A/c XX1234 on 13-11-26 by salary. Avl bal INR 90,000.00');
t('sms credit amount is not the balance', !!s2 && s2.amount === 5000 && s2.kind === 'income', JSON.stringify(s2));
t('otp message is filtered', !!notTxnReason('123456 is your OTP for transaction of Rs.500.00 at AMAZON. Do not share.'));
t('otp for upi txn is filtered', !!notTxnReason('OTP for UPI txn of Rs 250 to Swiggy is 884213. Valid 10 mins'));
t('scheduled debit is filtered', !!notTxnReason('Your a/c XX1234 will be debited Rs 500 on 05-12 for NACH mandate.'));
t('completed debit passes the filter', notTxnReason('Rs.1,250.50 debited from A/c XX1234 on 12-11-26 to VPA zomato@icici. UPI Ref 123456789012.') === null);
eq('detectKind debit', detectKind('Rs 10 debited from your account'), 'expense');
eq('detectKind credit', detectKind('Rs 10 credited to your account'), 'income');

// --- shared group balances
const g: GroupData = { name: 'g', owner: 'o', fetched: 0, people: [{ id: 'owner', name: 'A' }, { id: '1', name: 'B' }, { id: '2', name: 'C' }],
  splits: [{ id: 's1', payer: 'owner', merchant: 'x', amount: 100, date: '2026-01-01', note: '', shares: { owner: 33.34, '1': 33.33, '2': 33.33 } }], pays: [] };
let b = balances(g);
eq('balances: owner net +66.66', b.net.owner, 66.66);
eq('balances: two pairs owe owner', b.pairs.map((p) => [p.from, p.to, p.amount]).sort(), [['1', 'owner', 33.33], ['2', 'owner', 33.33]]);
const sumNet = Object.values(b.net).reduce((a, v) => a + v, 0);
t('balances: nets sum to zero', Math.abs(sumNet) < 0.005, String(sumNet));
b = balances({ ...g, pays: [{ id: 'p', from: '1', to: 'owner', amount: 33.33, date: '2026-01-02' }] });
eq('settlement clears the pair', b.pairs.map((p) => [p.from, p.amount]), [['2', 33.33]]);
b = balances({ ...g, pays: [{ id: 'p', from: '1', to: 'owner', amount: 50, date: '2026-01-02' }] });
eq('overpayment flips direction', b.pairs.filter((p) => p.from === 'owner').map((p) => p.amount), [16.67]);
// three-way: B pays, A owes B, C owes B, and A paid earlier for C
const g3: GroupData = { ...g, splits: [
  { id: 'a', payer: '1', merchant: 'm', amount: 90, date: 'd', note: '', shares: { owner: 30, '1': 30, '2': 30 } },
  { id: 'b', payer: 'owner', merchant: 'm', amount: 60, date: 'd', note: '', shares: { owner: 20, '1': 20, '2': 20 } }] };
b = balances(g3);
eq('pairwise netting', b.pairs.map((p) => `${p.from}>${p.to}:${p.amount}`).sort(), ['2>1:30', '2>owner:20', 'owner>1:10']);

// --- money formatting
eq('INR grouping lakh', formatMoney(1234567, 'INR'), '₹12,34,567');
eq('INR small', formatMoney(999, 'INR'), '₹999');
eq('INR negative', formatMoney(-1500, 'INR'), '-₹1,500');
t('INR drops paise (display rounds to rupee)', formatMoney(10.6, 'INR') === '₹11');

// --- note: amounts are JS numbers (rupees with paise), not integer paise. Sums of many values can drift by 1e-15; every display rounds, and splits round to 2 places.
let acc = 0; for (let i = 0; i < 10; i++) acc += 0.1;
t('rounded sum of ten 0.10 is 1.00', Math.round(acc * 100) / 100 === 1);

// --- period ranges
const db = emptyDB();
eq('month range Feb 2028', periodRange('month', '2028-02-10', db), ['2028-02-01', '2028-02-29']);
eq('quarter range', periodRange('quarter', '2026-05-10', db), ['2026-04-01', '2026-06-30']);
eq('year range', periodRange('year', '2026-05-10', db), ['2026-01-01', '2026-12-31']);
eq('periodMonths quarter', periodMonths('quarter', '2026-05-10', db), 3);

// --- recurring: month-end rules
{
  const d = { ...emptyDB(), recurring: [{ id: 'r', name: 'rent', amount: 100, kind: 'expense' as const, category: 'Bills & Utilities', frequency: 'monthly' as const, dayOfMonth: 31, nextDate: '2026-01-31', active: true }] };
  (globalThis as any).localStorage = { getItem() { return null }, setItem() {} };
  const n = postDueRecurring(d);
  const dates = n.txns.map((x) => x.date);
  const feb = dates.some((x) => x.startsWith('2026-02'));
  t('monthly on the 31st posts in February (clamped to month end)', feb, dates.slice(0, 4).join(','));
  const perMonth: Record<string, number> = {}; for (const x of dates) perMonth[x.slice(0, 7)] = (perMonth[x.slice(0, 7)] || 0) + 1;
  t('monthly on the 31st never posts twice in one month', Object.values(perMonth).every((c) => c === 1), JSON.stringify(perMonth));
}

// --- CSV export safety
{
  const csv = exportCSV([{ id: '1', kind: 'expense', amount: 10, merchant: '=HYPERLINK("http://x")', category: 'Other', date: '2026-01-01', createdAt: 1 } as any]);
  t('csv: merchant starting with = is neutralised', !/,"=HYPERLINK/.test(csv), csv.split('\n')[1]);
}

// --- duplicates and backups
const a = { id: '1', kind: 'expense', amount: 250, merchant: 'Zomato', category: 'Food & Dining', date: '2026-01-01', source: 'sms', orig: 'Rs 250 debited from A/c XX1234 to zomato Ref 111222333', createdAt: 1 } as any;
const a2 = { ...a, id: '2', source: 'email', orig: 'Rs 250.00 debited A/c XX1234 zomato Ref 111222333' };
t('same ref + amount from SMS and email is one payment', isDup(a, a2));
const other = { ...a, id: '3', date: '2026-01-02', orig: 'Rs 250 debited from A/c XX1234 to zomato Ref 999888777' };
t('different ref on a different day is a new payment', !isDup(a, other));
eq('dedupe keeps one of two', dedupeList([a, a2]).items.length, 1);
{
  const cur = { ...emptyDB(), txns: [a] } as any;
  const m1 = mergeBackup(cur, { ...emptyDB(), txns: [a, other] } as any) as any;
  const m2 = mergeBackup(m1, { ...emptyDB(), txns: [a, other] } as any) as any;
  eq('restoring the same backup twice adds nothing', m2.txns.length, m1.txns.length);
  t('restore adds the missing txn only', m1.txns.length === 2, String(m1.txns.length));
}
// --- accounts: one per bank
{
  const sm = summarize([
    { id: '1', kind: 'expense', amount: 10, merchant: 'x', category: 'Other', date: '2026-01-01', source: 'sms', orig: 'Rs 10 debited from A/c XX1234 -SBI', origFrom: 'AX-CBSSBI-S', createdAt: 1 },
    { id: '2', kind: 'expense', amount: 10, merchant: 'y', category: 'Other', date: '2026-01-02', source: 'sms', orig: 'Rs 10 spent via UPI from SBI a/c XX1234', origFrom: 'AX-CBSSBI-S', createdAt: 2 }] as any);
  eq('same bank account is one entry', sm.length, 1);
}
console.log(out.join('\n')); console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
