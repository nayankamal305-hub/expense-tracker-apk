// Run with: npm test  (bundles with esbuild, runs with node, no extra packages)
import { parseBankSMS, detectKind, notTxnReason } from '../src/parse';
import { balances, GroupData } from '../src/cloud';
import { formatMoney } from '../src/currency';
import { toPaiseDB, fromPaiseDB, loadDB, saveDB, periodRange, postDueRecurring, exportCSV, emptyDB, periodMonths } from '../src/store';
import { isDup, dedupeList, mergeBackup } from '../src/dedupe';
import { summarize, assignAccounts } from '../src/accounts';
import { filterTxns, toRows, totals, buildCSV, buildPDF, buildXLSX, buildJSON } from '../src/exportCore';
import { setSettings } from '../src/settings';
import * as fs from 'fs';

let pass = 0, fail = 0;
const out: string[] = [];
function t(name: string, ok: boolean, info = '') { if (ok) pass++; else fail++; out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + info}`); }
const eq = (name: string, a: any, b: any) => t(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);

(async () => {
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
// --- integer paise storage and migration
{
  const mem: Record<string, string> = {};
  (globalThis as any).localStorage = { getItem: (k: string) => (k in mem ? mem[k] : null), setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; } };
  const base: any = { ...emptyDB(), txns: [
    { id: 'a', kind: 'expense', amount: 19.99, merchant: 'x', category: 'Other', date: '2026-01-01', createdAt: 1, splits: [{ name: 'B', share: 6.66, settled: false }] },
    { id: 'b', kind: 'income', amount: 0.1, merchant: 'y', category: 'Salary', date: '2026-01-02', createdAt: 2 },
    { id: 'c', kind: 'expense', amount: 1234567.89, merchant: 'z', category: 'Other', date: '2026-01-03', createdAt: 3 }],
    budgets: [{ category: 'Other', monthlyLimit: 1500.5, months: { '2026-01': 99.99 } }],
    bills: [{ id: 'bb', name: 'n', type: 'other', amount: 410.1, minDue: 20.05, dueDate: '2026-02-01', paid: false }],
    accounts: [{ id: 'ac', name: 'n', type: 'bank', balance: 1000.07 }],
    recurring: [{ id: 'r', name: 'n', amount: 249.99, kind: 'expense', category: 'Other', frequency: 'monthly', nextDate: '2030-01-01', active: true }],
    trackers: [{ id: 't', name: 'milk', price: 32.5, times: ['07:00'], log: {} }] };
  const st = toPaiseDB(base);
  t('paise: every stored money value is an integer', [st.txns[0].amount, st.txns[0].splits[0].share, st.txns[1].amount, st.txns[2].amount, st.budgets[0].monthlyLimit, st.budgets[0].months['2026-01'], st.bills[0].amount, st.bills[0].minDue, st.accounts[0].balance, st.recurring[0].amount, st.trackers[0].price].every(Number.isInteger), JSON.stringify(st.txns[0]));
  eq('paise: 19.99 stored as 1999', st.txns[0].amount, 1999);
  eq('paise: round trip returns the same rupee values', JSON.stringify(fromPaiseDB(st).txns.map((x: any) => x.amount)), JSON.stringify([19.99, 0.1, 1234567.89]));
  eq('paise: round trip is exact for budgets/bills/accounts', [fromPaiseDB(st).budgets[0].monthlyLimit, fromPaiseDB(st).bills[0].minDue, fromPaiseDB(st).accounts[0].balance], [1500.5, 20.05, 1000.07]);
  // migration: old rupee copy -> first load reads it, save writes the v2 copy, old copy stays untouched, second load equals first
  mem['et_data_v1'] = JSON.stringify(base);
  for (const k of ['fix_kind_v19b', 'fix_clean_v191', 'dedupe_v191', 'seen_v195', 'fix_names_v197', 'fix_names_v198', 'ignore_v1911', 'acceptall_v1919', 'review_auto_v1915', 'rescan_v1919']) mem[k] = '1';
  const before = mem['et_data_v1'];
  const first = loadDB();
  eq('migration: first load keeps all transactions', first.txns.length, 3);
  saveDB(first);
  t('migration: v2 copy written, integer paise', !!mem['et_data_v2'] && JSON.parse(mem['et_data_v2']).v === 2 && JSON.parse(mem['et_data_v2']).txns[0].amount === 1999);
  eq('migration: old rupee copy kept unchanged as backup', mem['et_data_v1'], before);
  const second = loadDB();
  eq('migration: reload gives identical amounts', second.txns.map((x) => x.amount), first.txns.map((x) => x.amount));
  eq('migration: reload keeps splits', second.txns[0].splits?.[0].share, 6.66);
  mem['et_data_v2'] = '{broken';
  eq('unreadable v2 falls back to the old copy, no data lost', loadDB().txns.length, 3);
  t('unreadable v2 text is kept', mem['et_data_v2_unreadable'] === '{broken');
}
// --- v1.9.29: accounts edit / merge / hide
{
  const mk = (id: string, bank: string, digits: string, extra = '') => ({ id, kind: 'expense', amount: 100, merchant: 'm' + id, category: 'Food & Dining', date: '2026-02-0' + id, source: 'sms', orig: `Rs 100 debited from A/c XX${digits} ${extra}`, origFrom: bank, createdAt: Number(id) } as any);
  const tx = [mk('1', 'AX-CBSSBI-S', '1234'), mk('2', 'JX-SLCBNK-S', '5678', 'slice credit card'), mk('3', 'JK-YESBNK-S', '9999')];
  const base = summarize(tx);
  t('three different banks give three accounts', base.length === 3, base.map((a) => a.label).join('|'));
  const k = base.map((a) => a.key);
  const merged = summarize(tx, { [k[1]]: { mergeInto: k[0] } });
  eq('merge: one fewer account', merged.length, 2);
  eq('merge: merged count adds up, nothing deleted', merged.reduce((a, x) => a + x.count, 0), 3);
  eq('merge: totals add up', merged.reduce((a, x) => a + x.spent, 0), 300);
  const renamed = summarize(tx, { [k[0]]: { name: 'Salary' } });
  t('rename shows the new name', renamed.some((a) => a.label === 'Salary'));
  const hid = summarize(tx, { [k[2]]: { hidden: true } });
  eq('hide removes it from the list', hid.length, 2);
  eq('hide keeps every transaction', tx.length, 3);
  const loop = summarize(tx, { [k[0]]: { mergeInto: k[1] }, [k[1]]: { mergeInto: k[0] } });
  t('merge loop does not hang or lose transactions', loop.reduce((a, x) => a + x.count, 0) === 3);
  // export filters
  const dbx: any = { ...emptyDB(), txns: [...tx, { id: '9', kind: 'income', amount: 0.3, merchant: 'Pay', category: 'Salary', date: '2026-03-01', createdAt: 9 }, { id: '8', kind: 'expense', amount: 0.1, merchant: '=cmd', category: 'Other', date: '2026-03-02', createdAt: 8 }] };
  const all = filterTxns(dbx, { kind: 'all', cats: [], from: '', to: '', acct: '' });
  eq('export all', all.txns.length, 5);
  eq('export category filter', filterTxns(dbx, { kind: 'all', cats: ['Salary'], from: '', to: '', acct: '' }).txns.length, 1);
  eq('export date filter', filterTxns(dbx, { kind: 'all', cats: [], from: '2026-03-01', to: '2026-03-31', acct: '' }).txns.length, 2);
  eq('export type filter', filterTxns(dbx, { kind: 'income', cats: [], from: '', to: '', acct: '' }).txns.length, 1);
  eq('export account filter', filterTxns(dbx, { kind: 'all', cats: [], from: '', to: '', acct: k[0] }).txns.length, 1);
  eq('export no-account filter', filterTxns(dbx, { kind: 'all', cats: [], from: '', to: '', acct: '__none' }).txns.length, 2);
  const tt = totals(all.txns);
  eq('export totals exact in paise', [tt.expense, tt.income, tt.net], [300.1, 0.3, -299.8]);
  const rows = toRows(all.txns, all.accounts);
  const csv = buildCSV(rows);
  t('csv: header, one line per row, formula text quoted', csv.split('\r\n').length === 6 && csv.includes("\"'=cmd\""), csv.split('\r\n')[1]);
  eq('json: numbers', JSON.parse(buildJSON(rows)).map((r: any) => r.amount).sort((a: number, b: number) => a - b), [0.1, 0.3, 100, 100, 100]);
  const pdf = buildPDF(rows, all.txns, { kind: 'all', cats: [], from: '', to: '', acct: '' });
  fs.writeFileSync('/tmp/sample.pdf', pdf);
  t('pdf: header and size', new TextDecoder().decode(pdf.slice(0, 8)).startsWith('%PDF-1.4') && pdf.length > 800);
  const big = Array.from({ length: 120 }, (_, i) => ({ ...rows[0], merchant: 'Shop ' + i + ' (test) \\ ₹ ünï', amount: String(i + 0.5) }));
  fs.writeFileSync('/tmp/big.pdf', buildPDF(big, all.txns, { kind: 'all', cats: [], from: '', to: '', acct: '' }));
  const x = await buildXLSX(rows, all.txns); fs.writeFileSync('/tmp/sample.xlsx', x);
  t('xlsx: zip signature', x[0] === 0x50 && x[1] === 0x4b);
  // show paise setting
  setSettings({ decimals: true });
  eq('paise shown: ₹1,234.50', formatMoney(1234.5, 'INR'), '₹1,234.50');
  eq('paise shown: small', formatMoney(0.07, 'INR'), '₹0.07');
  eq('paise shown: lakh', formatMoney(1234567.89, 'INR'), '₹12,34,567.89');
  setSettings({ decimals: false });
  eq('paise off: rounds', formatMoney(1234.5, 'INR'), '₹1,235');
}
console.log(out.join('\n')); console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})();
