// Run with: npm test  (bundles with esbuild, runs with node, no extra packages)
import { isOwnLoose, senderName, parseBankSMS, detectKind, notTxnReason, looksLikeBankSMS, smsSenderAllowed, setOwnNames, reparseSaved, toReviewItem } from '../src/parse';
import { balances, GroupData, enc, dec } from '../src/cloud';
import { formatMoney } from '../src/currency';
import { toPaiseDB, fromPaiseDB, loadDB, saveDB, periodRange, postDueRecurring, exportCSV, emptyDB, periodMonths } from '../src/store';
import { isDup, dedupeList, mergeBackup } from '../src/dedupe';
import { summarize, assignAccounts } from '../src/accounts';
import { filterTxns, toRows, totals, buildCSV, buildPDF, buildXLSX, buildJSON } from '../src/exportCore';
import { setSettings } from '../src/settings';
import { computeLoan, addMonths, buildLoanMessage, loansWithDue, upcomingDue, splitPayment, addPayment, settleLoan, summarizeLoans, postInterest, unpostInterest } from '../src/ledger';
import { applyPayeeRename, applyPayeeCategory, nameForItem } from '../src/dedupe';
import { findIncomeFixes, applyIncomeFixes, rederiveNames, applyRederived } from '../src/repairLogic';
import { learnRule } from '../src/store';
import { cleanText } from '../src/store';
import { allocateSplit, splitWeights, detectMode, allocPaise, settledConflict, setupShares, personSplitRows, personSplitSummary, groupPersonRows } from '../src/split';
import { periodRange as trPeriod, periodOf as trPeriodOf, periodStats as trStats, clampStartDay, isPausedOn } from '../src/trackerPeriod';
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
// SBI UPI "Dear UPI user" layout: amount after "debited by", date ddMonYY with no separators, payee after "trf to" (synthetic numbers)
const u1 = 'Dear UPI user A/C X1234 debited by 55.00 on date 03Oct26 trf to METRO Refno 123000111222 If not u? call-1800000000 for other services-18001234-SBI';
const u1p = parseBankSMS(u1);
t('sbi upi debit parsed', !!u1p && u1p.kind === 'expense' && u1p.amount === 55, JSON.stringify(u1p));
eq('sbi upi debit payee and date', [u1p?.merchant, u1p?.date], ['Metro', '2026-10-03']);
t('sbi upi debit passes the inbox gates', looksLikeBankSMS(u1, 'JK-SBIUPI-S') && !notTxnReason(u1));
const u2 = 'Dear UPI user A/C X1234 credited by 500.00 on date 04Oct26 trf from RAMESH KUMAR Refno 123000111333 If not u? call-1800000000 for other services-18001234-SBI';
const u2p = parseBankSMS(u2);
t('sbi upi credit parsed', !!u2p && u2p.kind === 'income' && u2p.amount === 500, JSON.stringify(u2p));
eq('sbi upi credit payer and date', [u2p?.merchant, u2p?.date], ['Ramesh Kumar', '2026-10-04']);
// tracker periods with a custom month start day
eq('tracker day 1 is the calendar month', trPeriod('2026-02', 1), ['2026-02-01', '2026-02-28']);
eq('tracker day 5 period crosses the year', trPeriod('2026-12', 5), ['2026-12-05', '2027-01-04']);
eq('tracker day 28 period in february', trPeriod('2027-01', 28), ['2027-01-28', '2027-02-27']);
eq('tracker periodOf before and after start day', [trPeriodOf('2026-12-04', 5), trPeriodOf('2026-12-05', 5), trPeriodOf('2026-12-04', 1)], ['2026-11', '2026-12', '2026-12']);
eq('tracker start day clamp', [clampStartDay(0), clampStartDay(31), clampStartDay('7'), clampStartDay(undefined)], [1, 1, 7, 1]);
{
  const tk: any = { start: '2026-11', startDay: 5, price: 80, times: ['13:00', '20:00'], log: { '2026-11-04': ['y', 'y'], '2026-11-05': ['y', null], '2026-11-30': ['y', 'y'], '2026-12-04': ['y', 'n'], '2026-12-05': ['y', 'y'] } };
  const a = trStats(tk, '2026-11', '2026-12-04');
  eq('tracker period Nov 5 to Dec 4 counts', [a.from, a.to, a.days.length, a.units, a.cost], ['2026-11-05', '2026-12-04', 30, 4, 320]);
  const b = trStats(tk, '2026-12', '2026-12-05');
  eq('tracker new period starts on the 5th, later days stay off', [b.units, b.days.filter((d) => !d.off).length], [2, 1]);
  const c = trStats({ ...tk, startDay: 1, start: '2026-11' }, '2026-11', '2026-12-04');
  eq('tracker day 1 matches old calendar-month count', [c.days.length, c.units], [30, 5]);
}
// --- tracker pause: a stretch away from home (tiffin not taken, no reminder, nothing charged)
{
  const tk: any = { start: '2026-12', startDay: 1, price: 100, times: ['13:00', '20:00'], log: { '2026-12-01': ['y', 'y'], '2026-12-02': ['n', 'n'], '2026-12-03': ['y', null], '2026-12-05': ['y', 'y'], '2026-12-08': ['y', null] }, pause: [{ from: '2026-12-03', to: '2026-12-09' }] };
  const s = trStats(tk, '2026-12', '2026-12-10');
  eq('pause: taken days stay taken, marked days inside the pause still count', [s.units, s.cost], [6, 600]);
  eq('pause: only unmarked days inside the stretch are paused', s.pausedDays, 4);
  eq('pause: missed days unchanged', s.missedDays, 1);
  eq('pause: a paused day is neither missed nor not-marked', s.days.find((d) => d.key === '2026-12-04')!.paused, true);
  eq('pause: days outside the stretch are not paused', [s.days.find((d) => d.key === '2026-12-02')!.paused, s.days.find((d) => d.key === '2026-12-10')!.paused], [false, false]);
}
{
  const away: any = { start: '2026-12', startDay: 1, price: 80, times: ['13:00'], log: { '2026-12-01': ['y'] }, pause: [{ from: '2026-12-02', to: '2026-12-31' }] };
  const s2 = trStats(away, '2026-12', '2026-12-31');
  eq('pause: a whole month away keeps only the days actually taken', [s2.units, s2.cost, s2.pausedDays, s2.missedDays], [1, 80, 30, 0]);
}
{
  const back: any = { start: '2026-12', startDay: 1, price: 80, times: ['13:00'], log: {}, pause: [{ from: '2026-12-10', to: '2026-12-13' }] };
  const s3 = trStats(back, '2026-12', '2026-12-14');
  eq('pause: the day after the pause counts again', [s3.pausedDays, s3.days.find((d) => d.key === '2026-12-14')!.paused], [4, false]);
}
t('pause: stretch boundaries are inclusive', !isPausedOn([{ from: '2026-12-03', to: '2026-12-09' }], '2026-12-02') && isPausedOn([{ from: '2026-12-03', to: '2026-12-09' }], '2026-12-03') && isPausedOn([{ from: '2026-12-03', to: '2026-12-09' }], '2026-12-09') && !isPausedOn([{ from: '2026-12-03', to: '2026-12-09' }], '2026-12-10'));
t('pause: open ended stays paused until resumed', isPausedOn([{ from: '2026-12-20', to: null }], '2027-03-01') && !isPausedOn([{ from: '2026-12-20', to: null }], '2026-12-19'));
t('pause: no pause field means nothing paused', !isPausedOn(undefined, '2026-12-05') && !isPausedOn([], '2026-12-05'));
// user-chosen SMS senders: empty list keeps auto behaviour, a non-empty list restricts to those ids
t('sms sender filter empty allows all', smsSenderAllowed('JK-SBIUPI-S', []) && smsSenderAllowed('VM-RANDOM', []));
t('sms sender filter matches chosen id', smsSenderAllowed('JK-SBIUPI-S', ['SBIUPI']) && smsSenderAllowed('AX-HDFCBK', ['sbiupi', 'hdfcbk']));
t('sms sender filter blocks others', !smsSenderAllowed('VM-LMNOPQ', ['SBIUPI']) && !smsSenderAllowed('', ['SBIUPI']));
t('sms sender filter ignores short entries', !smsSenderAllowed('VM-AXISBK', ['SBIUPI', 'ax']) && smsSenderAllowed('VM-AX', ['ax']));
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
  // --- ledger / interest
  const L: any = { id: 'l1', name: 'Ravi', dir: 'lent', principal: 10000, rate: 2, rateUnit: 'month', compound: false, start: '2026-01-31', payments: [] };
  eq('addMonths clamps to month end', [addMonths('2026-01-31', 1), addMonths('2026-01-31', 2), addMonths('2026-11-30', 3)], ['2026-02-28', '2026-03-31', '2027-02-28']);
  const c1 = computeLoan(L, '2026-05-15');
  eq('simple 2%/month: 3 full months', [c1.rows.filter((r) => r.status !== 'accruing').length, c1.interestAccrued, c1.interestDue], [3, 600, 600]);
  t('part month is accruing, not due', c1.accruing > 0 && c1.rows[c1.rows.length - 1].status === 'accruing' && c1.totalDue === 10600, JSON.stringify(c1.accruing));
  eq('yearly 24% equals 2% a month', computeLoan({ ...L, rate: 24, rateUnit: 'year' }, '2026-04-30').interestAccrued, 600);
  const cc = computeLoan({ ...L, compound: true }, '2026-04-30');
  eq('compound 3 months on 10000 @2%', cc.interestAccrued, 612.08);
  const sp = splitPayment(L, 1000, '2026-04-30', 'both');
  eq('payment: interest first, rest principal', sp, { interest: 600, principal: 400 });
  const L2 = addPayment(L, { date: '2026-04-30', ...sp });
  const c2 = computeLoan(L2, '2026-04-30');
  eq('after payment', [c2.interestDue, c2.principalOut, c2.totalDue], [0, 9600, 9600]);
  const c3 = computeLoan(addPayment(L, { date: '2026-02-28', interest: 200, principal: 0 }), '2026-04-30');
  eq('part interest payment keeps rest due', [c3.interestDue, c3.rows.map((r) => r.status).join()], [400, 'paid,due,due']);
  const small = splitPayment(L, 150, '2026-04-30', 'both');
  eq('payment below interest due is all interest', small, { interest: 150, principal: 0 });
  const two = addPayment(addPayment(L, { date: '2026-04-30', ...small }), { date: '2026-05-02', ...splitPayment(addPayment(L, { date: '2026-04-30', ...small }), 1000, '2026-05-02', 'both') });
  eq('two payments are two entries, interest cleared first', [two.payments.length, two.payments[1].interest, two.payments[1].principal], [2, 450, 550]);
  const L3 = addPayment(L, { date: '2026-02-28', interest: 0, principal: 5000 });
  eq('principal paid in Feb cuts March interest', computeLoan(L3, '2026-03-31').rows.map((r) => r.interest), [200, 100]);
  const fx = computeLoan({ ...L, overrides: { '2026-02-28': 250 } }, '2026-03-31');
  eq('user can fix a month', [fx.rows[1].interest, fx.rows[1].fixed, fx.interestAccrued], [250, true, 450]);
  const sl = settleLoan(L, '2026-02-15'); const cs = computeLoan(sl, '2026-06-01');
  eq('settle charges part month by days, then nothing is left', [cs.principalOut, cs.interestDue, cs.settled], [0, 0, true]);
  t('settle part month interest is below a full month', cs.interestPaid > 0 && cs.interestPaid < 200, String(cs.interestPaid));
  eq('integer paise only', [0.1 + 0.2, computeLoan({ ...L, principal: 333.33, rate: 1.5 }, '2026-02-28').interestAccrued * 100 % 1 === 0], [0.30000000000000004, true]);
  const sm = summarizeLoans([L, { ...L, id: 'l2', dir: 'borrowed' }, { ...L, id: 'l3', settledOn: '2026-02-01' }], '2026-03-31');
  eq('summary skips settled', [sm.toReceive, sm.toPay], [10400, 10400]);
  const d0 = { ...emptyDB(), loans: [L] };
  const d1 = postInterest(d0, 'l1', '2026-01-31', '2026-04-30');
  const d1b = postInterest(d1, 'l1', '2026-01-31', '2026-04-30');
  eq('post interest adds one income entry, only once', [d1.txns.length, d1b.txns.length, d1.txns[0].kind, d1.txns[0].amount, d1.txns[0].category], [1, 1, 'income', 200, 'Interest']);
  eq('post for borrowed is an expense', postInterest({ ...d0, loans: [{ ...L, dir: 'borrowed' }] }, 'l1', '2026-01-31', '2026-04-30').txns[0].kind, 'expense');
  eq('remove posted entry', unpostInterest(d1, 'l1', '2026-01-31').txns.length, 0);
  const pd = fromPaiseDB(toPaiseDB({ ...d0, loans: [addPayment({ ...L, principal: 1234.56 }, { date: '2026-02-01', interest: 1.1, principal: 2.2 })] }));
  eq('ledger money survives paise round trip', [pd.loans![0].principal, pd.loans![0].payments[0].interest, pd.loans![0].payments[0].principal], [1234.56, 1.1, 2.2]);
  eq('ledger survives backup merge', mergeBackup(emptyDB(), d0 as any).loans?.length, 1);
  const msg = buildLoanMessage(addPayment(L, { date: '2026-04-30', interest: 200, principal: 0 }), '2026-05-15', 'Hi {name}\n{months}\nPaid {paid} Due {due} Total {total} {rate} {zzz}', (n) => 'R' + n);
  t('whatsapp message has the details', msg.includes('Hi Ravi') && msg.includes('R400 (due)') === false && msg.includes('Paid R200 Due R400 Total R10400 2% per month {zzz}') && msg.includes('2026-01-31 to 2026-02-28: R200 (paid)'), msg);
  eq('due list only has lent entries with interest due', loansWithDue([L, { ...L, id: 'b', dir: 'borrowed' }, { ...L, id: 'n', start: '2026-05-10' }], '2026-05-15').map((x) => x.id), ['l1']);
  eq('upcoming due date after the next month ends', upcomingDue({ ...L, start: '2026-03-10' }, '2026-04-20'), ['2026-05-10', '2026-06-10']);
  eq('no upcoming reminder once settled', upcomingDue({ ...L, settledOn: '2026-02-01' }, '2026-04-20'), []);
  // custom month start
  setSettings({ monthStart: 25 });
  eq('month starts on 25th (after 25)', periodRange('month', '2026-11-27', emptyDB()), ['2026-11-25', '2026-12-24']);
  eq('month starts on 25th (before 25)', periodRange('month', '2026-11-10', emptyDB()), ['2026-10-25', '2026-11-24']);
  setSettings({ monthStart: 1 });
  eq('month start 1 is the calendar month', periodRange('month', '2026-02-10', emptyDB()), ['2026-02-01', '2026-02-28']);
  // show paise setting
  setSettings({ decimals: true });
  eq('paise shown: ₹1,234.50', formatMoney(1234.5, 'INR'), '₹1,234.50');
  eq('paise shown: small', formatMoney(0.07, 'INR'), '₹0.07');
  eq('paise shown: lakh', formatMoney(1234567.89, 'INR'), '₹12,34,567.89');
  setSettings({ decimals: false });
  eq('paise off: rounds', formatMoney(1234.5, 'INR'), '₹1,235');
}

// --- income naming: one edit must never spread to other payers (synthetic messages, no real data)
{
  const M = {
    a: 'Rs 50.00 credited to A/c XX1234 on 30-11-26 by UPI Ref 633012345678 from PRATHAM KUMAR. Avl Bal Rs 1000',
    b: 'Rs 89.00 credited to A/c XX1234 on 30-Nov-26. Info: UPI-633012345679-RAHUL SHARMA-rahul@okaxis. Avl bal Rs 500',
    c: 'Rs 25 received from Priya Singh via PhonePe. UPI Ref 633012345680',
    d: 'Rs 51.00 credited to A/c XX1234 on 01-12-26 by UPI Ref 633012345681 from PRATHAM KUMAR. Avl Bal Rs 900',
    e: 'Refund of Rs 109 for your Myntra order has been credited to your account XX1234. Ref 633012345682',
    f: 'Salary credited Rs 25000 to A/c XX1234 on 30-11-26',
    g: 'Rs.39 Cr to A/c XX1234 on 30-11-26. Bank credit.',
  } as Record<string, string>;
  const mk = (k: string, merchant: string, category: string): any => ({ id: k, kind: 'income', amount: 1, merchant, category, date: '2026-11-30', orig: M[k], source: 'sms', createdAt: 1 });
  eq('parse: payer after UPI Ref', parseBankSMS(M.a)!.merchant, 'Pratham Kumar');
  eq('parse: refund text -> Refund category', parseBankSMS(M.e)!.category, 'Refund');
    eq('parse: salary text', [parseBankSMS(M.f)!.merchant, parseBankSMS(M.f)!.category], ['Salary', 'Salary']);
  eq('parse: person credit is not Refund', parseBankSMS(M.c)!.category, 'Other Income');
  eq('parse: no name stays Bank credit', parseBankSMS(M.g)!.merchant, 'Bank credit');
  // the broken state: every income called "Cash" with category Refund
  const bad: any = { ...emptyDB(), txns: Object.keys(M).map((k) => mk(k, 'Cash', 'Refund')) };
  const good: any = { ...emptyDB(), txns: [mk('a', 'Pratham Kumar', 'Other Income'), mk('b', 'Rahul Sharma', 'Other Income'), mk('c', 'Priya Singh', 'Other Income'), mk('d', 'Pratham Kumar', 'Other Income'), mk('e', 'Refund', 'Refund'), mk('f', 'Salary', 'Salary'), mk('g', 'Bank credit', 'Other Income')] };
  const r1 = applyPayeeRename(good, 'a', 'Pratham Kumar', 'Pratham', true);
  const rd = applyPayeeRename(good, 'a', 'Pratham Kumar', 'Pratham');
  eq('default rename touches no other row, but reports 1 match', [rd.others, rd.matches, rd.db.txns.filter((x: any) => x.merchant === 'Pratham').length], [0, 1, 0]);
  eq('rename Pratham income: only the same name follows', r1.db.txns.filter((x: any) => x.merchant === 'Pratham').map((x: any) => x.id), ['d']);
  t('rename: other names untouched', ['b', 'c', 'e', 'f', 'g'].every((k, i) => r1.db.txns.find((x: any) => x.id === k)!.merchant === ['Rahul Sharma', 'Priya Singh', 'Refund', 'Salary', 'Bank credit'][i]));
  const r0 = applyPayeeRename(bad, 'a', 'Cash', 'Pratham');
  eq('renaming a shared "Cash" title changes nothing else', r0.others, 0);
  eq('rule saved only for the exact payer', Object.keys(r1.db.nameRules || {}).sort(), ['pratham kumar'.replace(/ /g, '')].sort());
  const r2 = applyPayeeCategory(bad, 'c', 'Priya Singh', 'income', 'Business', learnRule, true);
  eq('category on one payer: only that payer', r2.db.txns.filter((x: any) => x.category === 'Business').map((x: any) => x.id), ['c']);
  eq('no income rule learned', r2.db.rules.length, 0);
  const r3 = applyPayeeRename({ ...bad, txns: [mk('x', 'Cash', 'Refund')].map((x) => ({ ...x, orig: undefined })).concat(bad.txns) }, 'x', 'Cash', 'Mom');
  t('manual-like income (no message): changes only itself', r3.others === 0);
  eq('future income from a renamed payer', nameForItem(r1.db.nameRules, { merchant: 'Bank credit', orig: M.d, kind: 'income' }), 'Pratham');
  eq('future income from another payer', nameForItem(r1.db.nameRules, { merchant: 'Bank credit', orig: M.b, kind: 'income' }), null);
  // repair
  const fixes = findIncomeFixes(bad);
  eq('repair finds the 7 wrong rows', fixes.length, 7);
  const fixed = applyIncomeFixes(bad, fixes);
  eq('repair restores names', fixed.txns.map((x: any) => x.merchant), ['Pratham Kumar', 'Rahul Sharma', 'Priya Singh', 'Pratham Kumar', 'Refund', 'Salary', 'Bank credit']);
  eq('repair restores categories', fixed.txns.map((x: any) => x.category), ['Other Income', 'Other Income', 'Other Income', 'Other Income', 'Refund', 'Salary', 'Other Income']);
  eq('repair on a clean list finds nothing', findIncomeFixes(fixed).length, 0);
  // expenses: a shared name like "Cash" is not learned as a rule
  eq('learnRule ignores "Cash"', learnRule(emptyDB(), 'Cash', 'Food & Dining').rules.length, 0);
}

// --- Slice / SBI formats (anonymized samples)
{
  const g = (x: string) => { const r = parseBankSMS(x); return r ? [r.kind, r.amount, r.merchant, r.category] : null; };
  eq('slice email: debit to BHIM', g('₹196 debited from your slice account xx0000 via UPI. Transaction date 30-Nov-26 To BHIM RRN 100000000001'), ['expense', 196, 'BHIM', 'Other']);
  eq('slice email: received from NPCI BHIM', g('You have received ₹50 via UPI in your slice bank account xx0000. Avl. Bal. ₹3,880.11 Transaction date 30-Nov-26 From NPCI BHIM RRN 100000000003'), ['income', 50, 'NPCI BHIM', 'Other Income']);
  eq('slice email: card spend To', g('₹200 spent on your slice credit card xx0001 via UPI. Transaction date 30-Nov-26 To Sample tadka hotel RRN 100000000004'), ['expense', 200, 'Sample tadka hotel', 'Food & Dining']);
  eq('sbi interest credit', g('Your A/C XXXXX000000 has credit for MML INTEREST of Rs 39.00 on 30/11/26. Avl Bal Rs 39.56.-SBI'), ['income', 39, 'MML INTEREST', 'Interest']);
  eq('slice sms: sent to person', g('Rs. 3,400 sent from a/c xx0000 on 30-Nov-26 to Sample Person (UPI Ref: 100000000005). Not you? Call 08000000000 - slice')?.slice(0, 3), ['expense', 3400, 'Sample Person']);
  eq('slice sms: card spend at', g('Rs. 514 spent on your credit card xx0001 at Sample ekveera pharmacy on 30-Nov-26 (UPI Ref: 100000000006). Not you? Call 080-0000-0000 - slice'), ['expense', 514, 'Sample ekveera pharmacy', 'Health']);
  eq('slice sms: put on hold is not a transaction', g('Rs. 1,120.44 in your slice account xx0000 have been put on hold following a cybercrime complaint linked to your account. For complaint status, call 1930. -slice'), null);
  eq('slice sms: received from person', g('Rs. 500 received in slice A/c xx0000 on 13-Nov-26 from SAMPLE BHUSHAN via UPI (Ref ID: 100000000008). Avl. Bal. Rs. 2,585.43 - slice')?.slice(0, 3), ['income', 500, 'Sample Bhushan']);
  eq('slice sms: received, no sender', g('Received Rs. 39 on 30-Nov-26 in your A/c xx0000 via UPI (Ref ID. 100000000010). Avl. Bal. Rs. 7,486.11 - slice')?.slice(0, 3), ['income', 39, 'Slice bank credit']);
  eq('slice email: credit with no sender', g('Rs 52 credited to your slice account xx0000 via UPI. Best, Team slice. To talk to us, drop an email to help@slice.bank.in')?.slice(0, 3), ['income', 52, 'Slice bank credit']);
  eq('slice email: credit from a business keeps its name', g('Rs 52 credited to your slice account xx0000 via UPI. From Acme Traders RRN 100000000011 Best, Team slice help@slice.bank.in')?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('email credit: From NAME, RRN next line', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Acme Traders\nRRN 100000000012\n\nTransaction date 01-Dec-26\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('email credit: From: NAME', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom: Acme Traders\n\nTransaction date 01-Dec-26\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('email credit: From and NAME on separate lines', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom\nAcme Traders\nRRN 100000000013\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('email credit: NAME then VPA', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Acme Traders (acme@okbank)\nRRN 100000000014\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('email credit: NAME then date, no RRN', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Acme Traders Transaction date 01-Dec-26\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('email credit: html table', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\n<table><tr><td>From</td><td>Acme Traders</td></tr><tr><td>RRN</td><td>100000000015</td></tr></table>\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('email credit: SBI style', g('Your a/c XX0000 is credited by Rs.52 on 01-12-26 by transfer from ACME TRADERS (Ref No 100000000016). -SBI')?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('rrn rule: many From words', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nReceived From your bank. From Acme Traders\nRRN 100000000021\n\nTransaction date 01-Dec-26\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('rrn rule: name alone on the line above RRN', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nAcme Traders\nRRN 100000000022\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('rrn rule: From and RRN on one line', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Acme Traders RRN 100000000023 Transaction date 01-Dec-26\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('rrn rule: blank line between', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Acme Traders\n\nRRN: 100000000024\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders']);
  eq('rrn rule: From twice in the name line', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Acme Traders from Pune RRN 100000000025\nBest,\nTeam slice\nTo talk to us, drop an email to help@slice.bank.in'))?.slice(0, 3), ['income', 52, 'Acme Traders from Pune']);
  eq('rrn full name: long multi-word', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Sri Venkateswara Agro Industries and General Traders Private Limited\nRRN 1000000031\nBest,\nTeam slice'))?.slice(0, 3), ['income', 52, 'Sri Venkateswara Agro Industries and General Traders Private Limited']);
  eq('rrn full name: name over two lines', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Sri Venkateswara Agro\nIndustries Pvt. Ltd.\nRRN 1000000032\nBest,\nTeam slice'))?.slice(0, 3), ['income', 52, 'Sri Venkateswara Agro Industries Pvt. Ltd.']);
  eq('rrn full name: alert truncates with dots', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom Sri Venkateswara Agro Indus...\nRRN 1000000033\nBest,\nTeam slice'))?.slice(0, 3), ['income', 52, 'Sri Venkateswara Agro Indus...']);
  eq('rrn full name: dots and ampersand', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom M.S. Rao & Sons (Pune)\nRRN 1000000034\nBest,\nTeam slice'))?.slice(0, 3), ['income', 52, 'M.S. Rao & Sons (Pune)']);
  eq('rrn full name: ALL CAPS long', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom SRI VENKATESWARA AGRO INDUSTRIES\nRRN 1000000035\nBest,\nTeam slice'))?.slice(0, 3), ['income', 52, 'Sri Venkateswara Agro Industries']);
  eq('rrn full name: From on a separate line', g(cleanText('₹52 credited to your slice account\n\nHi Kamal,\n\n₹52 credited to your slice account xx0000 via UPI.\nFrom\nSri Venkateswara Agro Industries\nRRN 1000000036\nBest,\nTeam slice'))?.slice(0, 3), ['income', 52, 'Sri Venkateswara Agro Industries']);
  eq('rrn expense: To NAME', g(cleanText('₹196 debited from your slice account\n\nHi Kamal,\n\n₹196 debited from your slice account xx9457 via UPI.\nTo Sri Venkateswara Agro Industries Pvt. Ltd.\nRRN 1000000041\nTransaction date 30-Nov-26\nBest,\nTeam slice'))?.slice(0, 3), ['expense', 196, 'Sri Venkateswara Agro Industries Pvt. Ltd.']);
  eq('rrn expense: BHIM stays', g(cleanText('₹196 debited from your slice account\n\nHi Kamal,\n\n₹196 debited from your slice account xx9457 via UPI.\nTo BHIM\nRRN 1000000042\nTransaction date 30-Nov-26\nBest,\nTeam slice'))?.slice(0, 3), ['expense', 196, 'BHIM']);
  eq('rrn expense: two-line To name', g(cleanText('₹196 debited from your slice account\n\nHi Kamal,\n\n₹196 debited from your slice account xx9457 via UPI.\nTo Shree Ganesh\nGeneral Stores\nRRN 1000000043\nTransaction date 30-Nov-26\nBest,\nTeam slice'))?.slice(0, 3), ['expense', 196, 'Shree Ganesh General Stores']);
  setOwnNames(['Kamal Nayan']);
  t('own name Kamal before RRN stays normal (lone name)', !(parseBankSMS(cleanText('₹300 credited to your slice account\n\nHi Kamal,\n\n₹300 credited to your slice account xx9457 via UPI.\nFrom Kamal\nRRN 1000000051'))?.transfer));
  t('own name NAYAN before RRN stays normal (lone name)', !(parseBankSMS(cleanText('₹300 credited to your slice account\n\nHi Kamal,\n\n₹300 credited to your slice account xx9457 via UPI.\nFrom NAYAN\nRRN 1000000051'))?.transfer));
  t('own name Kamal Nayan before RRN becomes Transfer', parseBankSMS(cleanText('₹300 credited to your slice account\n\nHi Kamal,\n\n₹300 credited to your slice account xx9457 via UPI.\nFrom Kamal Nayan\nRRN 1000000051'))?.transfer === true);
  t('own name KAMAL NAYAN before RRN becomes Transfer', parseBankSMS(cleanText('₹300 credited to your slice account\n\nHi Kamal,\n\n₹300 credited to your slice account xx9457 via UPI.\nFrom KAMAL NAYAN\nRRN 1000000051'))?.transfer === true);
  t('another Kamal Sharma is not own', !parseBankSMS(cleanText('₹300 credited to your slice account\n\nHi Kamal,\n\n₹300 credited to your slice account xx9457 via UPI.\nFrom Kamal Sharma\nRRN 1000000052'))?.transfer);
  eq('sms ref rule: slice SMS received from NAME, UPI Ref', g('Rs 103 received in slice A/c xx0000 from Acme Traders on 01-Dec-26 (UPI Ref: 100000000061). Avl Bal Rs 500 - slice')?.slice(0, 3), ['income', 103, 'Acme Traders']);
  eq('sms ref rule: slice SMS sent to NAME, UPI Ref', g('Rs. 3,400 sent from a/c xx0000 on 30-Nov-26 to Sample Person Pvt. Ltd. (UPI Ref: 100000000005). Not you? Call 08000000000 - slice')?.slice(0, 3), ['expense', 3400, 'Sample Person Pvt. Ltd.']);
  eq('sms ref rule: SBI debit trf to NAME Refno', g('Dear UPI user A/C X0000 debited by 250.0 on date 01Dec26 trf to ACME TRADERS PVT LTD Refno 100000000062. If not u? call 1800 -SBI')?.slice(0, 3), ['expense', 250, 'Acme Traders Pvt Ltd']);
  eq('sms ref rule: SBI credit from NAME Ref No', g('Your A/C XXXXX0000 Credited INR 500.00 on 01/12/26 -Deposit by transfer from ACME TRADERS. Ref No 100000000063 -SBI')?.slice(0, 3), ['income', 500, 'Acme Traders']);
  eq('sms ref rule: UTR format', g('Rs 200 credited to A/c XX0000 from Ravi Stores UTR 100000000064')?.slice(0, 3), ['income', 200, 'Ravi Stores']);
  eq('sms ref rule: name with two words and ID', g('Rs 75 received from Sri Venkateswara Agro Industries via UPI Ref ID 100000000066 in your slice A/c xx0000')?.slice(0, 3), ['income', 75, 'Sri Venkateswara Agro Industries']);
  setOwnNames(['Kamal Nayan']); t('sms own name before Ref becomes Transfer', parseBankSMS('Rs 90 received in slice A/c xx0000 from KAMAL NAYAN (UPI Ref: 100000000067). - slice')?.transfer === true); setOwnNames([]);
  setOwnNames([]);
}

{
  const mk = (id: string, kind: string, merchant: string, category: string): any => ({ id, kind, amount: 1, merchant, category, date: '2026-11-30', source: 'sms', createdAt: 1 });
  const db: any = { ...emptyDB(), txns: [mk('1', 'expense', 'Sample Kumar', 'Other'), mk('2', 'expense', 'Sample Kumar', 'Other'), mk('3', 'expense', 'Sample Person', 'Other'), mk('4', 'income', 'Sample Kumar', 'Other Income'), mk('5', 'income', 'Npci Bhim', 'Other Income')] };
  const r0 = applyPayeeCategory(db, '1', 'Sample Kumar', 'expense', 'Food & Dining', learnRule);
  eq('default category change: only the edited row, 1 other match reported, no rule learned', [r0.db.txns.map((x: any) => x.category), r0.matches, r0.db.rules.length], [['Food & Dining', 'Other', 'Other', 'Other Income', 'Other Income'], 1, 0]);
  const r = applyPayeeCategory(db, '1', 'Sample Kumar', 'expense', 'Food & Dining', learnRule, true);
  eq('category for one name: same-name expenses follow', r.db.txns.map((x: any) => x.category), ['Other', 'Food & Dining', 'Other', 'Other Income', 'Other Income'].map((c, i) => (i === 1 ? 'Food & Dining' : c)).map((c, i) => (i === 0 ? r.db.txns[0].category : c)));
  t('category for one name: other names and incomes untouched', r.db.txns[2].category === 'Other' && r.db.txns[3].category === 'Other Income' && r.db.txns[4].category === 'Other Income');
}

// --- Transfer type: own-account moves are not income or spending
{
  setOwnNames(['Sample Owner']);
  const A = 'Rs. 1,138 received in slice A/c xx0000 on 14-Nov-26 from SAMPLE OWNER via UPI (Ref ID: 100000000009). Avl. Bal. Rs. 3,223.82 - slice';
  const B = 'Rs. 2,000 sent from a/c xx0000 on 15-Nov-26 to Sample Owner (UPI Ref: 100000000007). Not you? Call 08000000000 - slice';
  const C = 'Rs. 500 received in slice A/c xx0000 on 13-Nov-26 from SAMPLE BHUSHAN via UPI (Ref ID: 100000000008). Avl. Bal. Rs. 2,585.43 - slice';
  const D = 'Rs. 700 sent from a/c xx0000 on 15-Nov-26 to own account xx1111 (UPI Ref: 100000000011). Not you? Call 08000000000 - slice';
  const g = (x: string) => { const r = parseBankSMS(x)!; return [r.kind, !!r.transfer, r.merchant, r.category]; };
  eq('own name received -> transfer', g(A), ['income', true, 'Sample Owner', 'Transfer']);
  eq('own name sent -> transfer', g(B), ['expense', true, 'Sample Owner', 'Transfer']);
  eq('other person stays income', g(C), ['income', false, 'Sample Bhushan', 'Other Income']);
  t('"own account" text -> transfer', !!parseBankSMS(D)!.transfer);
  eq('review item carries kind transfer', toReviewItem(parseBankSMS(A)!, 'sms', [], { orig: A }).kind, 'transfer');
  const tx = (id: string, kind: any, amount: number, merchant: string, category: string, orig?: string): any => ({ id, kind, amount, merchant, category, date: '2026-11-14', orig, source: 'sms', createdAt: 1 });
  const db: any = { ...emptyDB(), txns: [tx('1', 'income', 1138, 'Sample Owner', 'Other Income', A), tx('2', 'expense', 2000, 'Sample Owner', 'Other', B), tx('3', 'income', 500, 'Sample Bhushan', 'Other Income', C), tx('4', 'expense', 300, 'Sample Shop', 'Shopping'), tx('5', 'transfer', 900, 'Sample Owner', 'Transfer')] };
  const tt = totals(db.txns);
  eq('totals ignore transfers', [tt.expense, tt.income], [2300, 1638]);
  const fx = findIncomeFixes(db);
  eq('repair proposes the 2 own-account rows', fx.map((f) => [f.id, f.toKind]), [['1', 'transfer'], ['2', 'transfer']]);
  const fixed = applyIncomeFixes(db, fx);
  eq('repair moves them to Transfer', fixed.txns.map((x: any) => x.kind), ['transfer', 'transfer', 'income', 'expense', 'transfer']);
  const tt2 = totals(fixed.txns);
  eq('totals after repair', [tt2.expense, tt2.income], [300, 500]);
  eq('repair keeps names and sets category', fixed.txns.slice(0, 2).map((x: any) => [x.merchant, x.category]), [['Sample Owner', 'Transfer'], ['Sample Owner', 'Transfer']]);
  eq('repair is idempotent', findIncomeFixes(fixed).length, 0);
  eq('re-read of saved texts never undoes a transfer', reparseSaved(fixed.txns[0]).changed, false);
  setOwnNames([]);
}
// --- split allocation: Equal / Full / Ratio, always in whole paise
{
  const paise = (n: number) => Math.round(n * 100);
  const e2 = allocateSplit(100, splitWeights('equal', 2, [1, 1], 1));
  eq('split equal Rs100 / 2 friends', [e2.friends.map(paise), paise(e2.mine)], [[3333, 3333], 3334]);
  const e3 = allocateSplit(100, splitWeights('equal', 3, [1, 1, 1], 1));
  eq('split equal Rs100 / 3 friends', [e3.friends.map(paise), paise(e3.mine)], [[2500, 2500, 2500], 2500]);
  const tiny = allocateSplit(0.02, splitWeights('equal', 3, [1, 1, 1], 1));
  t('split 2 paise between 4 people: exact total, nothing negative', paise(tiny.mine) >= 0 && tiny.friends.every((x) => paise(x) >= 0) && paise(tiny.mine) + tiny.friends.reduce((a, x) => a + paise(x), 0) === 2, JSON.stringify([tiny.mine, tiny.friends]));
  const r = allocateSplit(100, splitWeights('ratio', 2, [1, 1], 2));
  eq('split ratio 2:1:1 on Rs100', [r.friends.map(paise), paise(r.mine)], [[2500, 2500], 5000]);
  const r2 = allocateSplit(1000, splitWeights('ratio', 2, [1, 1], 1));
  eq('split ratio 1:1:1 on Rs1000', [r2.friends.map(paise), paise(r2.mine)], [[33333, 33333], 33334]);
  const f = allocateSplit(250, splitWeights('full', 1, [1], 1));
  eq('split full Rs250 on one friend', [f.friends.map(paise), paise(f.mine)], [[25000], 0]);
  let bad = '';
  for (let cents = 1; cents <= 1000 && !bad; cents++) {
    for (let n = 1; n <= 9 && !bad; n++) {
      const ws = [splitWeights('equal', n, [], 1), splitWeights('ratio', n, Array.from({ length: n }, (_, i) => (i % 3) + 1), 2), splitWeights('full', n, [], 1)];
      for (const w of ws) {
        const a = allocateSplit(cents / 100, w);
        const all = [paise(a.mine), ...a.friends.map(paise)];
        if (all.some((x) => x < 0) || all.reduce((x, y) => x + y, 0) !== cents || all.some((x) => x > cents)) { bad = `${cents}p / ${n} friends / ${w.join(':')} = ${all.join(',')}`; break; }
      }
    }
  }
  t('split sweep 1 paise..Rs10 x 1..9 friends (equal, ratio, full): exact total, no negative, no share above the amount', bad === '', bad);
  eq('detect saved split mode: equal', detectMode([{ share: 25 }, { share: 25 }, { share: 25 }], 100), 'equal');
  eq('detect saved split mode: full', detectMode([{ share: 250 }], 250), 'full');
  eq('detect saved split mode: custom', detectMode([{ share: 50 }, { share: 25 }, { share: 25 }], 100), 'custom');
  eq('detect saved split mode: 50/50 is equal', detectMode([{ share: 50 }], 100), 'equal');
  eq('allocPaise: zero weights never divide by zero', allocPaise(1000, [0, 0]), [0, 0]);
}

// --- split setup: the type chosen right after picking people gives the same numbers the editor uses
{
  const paise = (n: number) => Math.round(n * 100);
  const eq0 = setupShares(900, 'equal', 2, [1, 1], 1);
  eq('setup equal Rs900 / 2 friends', [eq0.shares.map(paise), paise(eq0.mine)], [[30000, 30000], 30000]);
  const full = setupShares(900, 'full', 1, [1], 1);
  eq('setup full Rs900 on one friend: your share 0', [full.shares.map(paise), paise(full.mine)], [[90000], 0]);
  const ratio = setupShares(900, 'ratio', 2, [1, 1], 2);
  eq('setup ratio 2:1:1 on Rs900', [ratio.shares.map(paise), paise(ratio.mine)], [[22500, 22500], 45000]);
  const custom = setupShares(900, 'custom', 2, [1, 1], 1, [300, 200]);
  eq('setup custom 300 + 200 leaves 400 for you', [custom.shares.map(paise), paise(custom.mine)], [[30000, 20000], 40000]);
  const over = setupShares(900, 'custom', 2, [1, 1], 1, [600, 400]);
  t('setup custom over the total shows a negative share for you, nothing invented', paise(over.mine) === -10000, String(over.mine));
  const none = setupShares(900, 'equal', 0, [], 1);
  t('setup with no friends picked leaves the whole bill with you', paise(none.mine) === 90000 && none.shares.length === 0, JSON.stringify(none));
}

// --- settled shares: an edit must never change or drop money already paid
{
  const m = (n: number) => 'Rs' + n.toFixed(2);
  const before = [{ name: 'Ravi', phone: '', share: 50, settled: true }, { name: 'Priya', phone: '', share: 25, settled: false }];
  t('settled guard: unchanged split is allowed', settledConflict(before, before.map((x) => ({ ...x })), m) === null, String(settledConflict(before, before.map((x) => ({ ...x })), m)));
  t('settled guard: changing a settled amount is blocked', (settledConflict(before, [{ name: 'Ravi', phone: '', share: 60, settled: true }, { name: 'Priya', phone: '', share: 20, settled: false }], m) || '').includes('Ravi'), 'not blocked');
  t('settled guard: removing a settled person is blocked', (settledConflict(before, [{ name: 'Priya', phone: '', share: 25, settled: false }], m) || '').includes('Ravi'), 'not blocked');
  t('settled guard: changing an unsettled amount is allowed', settledConflict(before, [{ name: 'Ravi', phone: '', share: 50, settled: true }, { name: 'Priya', phone: '', share: 30, settled: false }], m) === null, 'blocked');
  t('settled guard: adding a person is allowed', settledConflict(before, [...before, { name: 'Asha', phone: '', share: 10, settled: false }], m) === null, 'blocked');
  t('settled guard: an old split with no settled shares is always editable', settledConflict([{ name: 'Ravi', phone: '', share: 50, settled: false }], [{ name: 'Ravi', phone: '', share: 70, settled: false }], m) === null, 'blocked');
  t('settled guard: nothing stored yet, nothing to block', settledConflict(undefined, [{ name: 'Ravi', phone: '', share: 50, settled: true }], m) === null, 'blocked');

// --- One person, every split with them
const mkT = (o: any) => ({ id: o.id, kind: 'expense', amount: o.amount, merchant: o.merchant || 'Shop', category: o.category || 'Food', date: o.date, time: o.time, createdAt: o.createdAt || 0, splits: o.splits } as any);
const ptxns = [
  mkT({ id: 'a', amount: 900, date: '2026-12-10', time: '20:15', merchant: 'Zomato', splits: [{ name: 'Ravi', share: 300, settled: false, pub: true, phone: '9876543210' }, { name: 'Priya', share: 300, settled: false }] }),
  mkT({ id: 'b', amount: 500, date: '2026-12-12', time: '09:05', merchant: 'Ola', splits: [{ name: 'Ravi', share: 500, settled: true, pub: true }] }),
  mkT({ id: 'c', amount: 200, date: '2026-12-14', merchant: 'Tea', splits: [{ name: 'Ravi', share: 100, settled: false }] }),
  mkT({ id: 'd', amount: 400, date: '2026-12-15', merchant: 'NoSplit' }),
];
const ravi = personSplitRows(ptxns as any, 'Ravi');
eq('person rows: only that person splits, newest first', ravi.map((r) => r.id), ['c', 'b', 'a']);
eq('person rows: their part and your part of the same bill', ravi.map((r) => [r.share, r.mine]), [[100, 100], [500, 0], [300, 300]]);
eq('person rows: bill amount kept', ravi.map((r) => r.amount), [200, 500, 900]);
eq('person rows: settled state carried', ravi.map((r) => r.settled), [false, true, false]);
eq('person rows: a 0 share is not their expense', personSplitRows([mkT({ id: 'z', amount: 300, date: '2026-12-01', splits: [{ name: 'Ravi', share: 0, settled: false }, { name: 'Priya', share: 300, settled: false }] })] as any, 'Ravi').length, 0);
eq('person rows: unknown person has nothing', personSplitRows(ptxns as any, 'Nobody').length, 0);
const rs = personSplitSummary(ravi);
eq('person summary: due only unsettled', [rs.due, rs.dueCount], [400, 2]);
eq('person summary: settled total', [rs.settled, rs.settledCount], [500, 1]);
eq('person summary: total and count', [rs.total, rs.count], [900, 3]);
eq('person summary: paise safe', personSplitSummary([{ id: 'x', date: '2026-12-01', createdAt: 0, merchant: 'm', category: 'c', amount: 100, share: 33.33, mine: 33.34, settled: false }]).due, 33.33);

// --- One person inside a shared group
const gd = {
  splits: [
    { id: 's1', payer: 'owner', merchant: 'Dinner', amount: 900, date: '2026-12-11', time: '21:00', note: '', shares: { owner: 300, '9000000001': 300, '9000000002': 300 } },
    { id: 's2', payer: '9000000001', merchant: 'Cab', amount: 300, date: '2026-12-12', shares: { owner: 150, '9000000001': 150 } },
  ],
  pays: [{ id: 'p1', from: '9000000001', to: 'owner', amount: 200, date: '2026-12-13' }, { id: 'p2', from: '9000000002', to: 'owner', amount: 50, date: '2026-12-13' }],
};
const gRows = groupPersonRows(gd as any, 'owner', '9000000001');
eq('group person rows: their shares and our payment, newest first', gRows.map((r) => r.id), ['p1', 's2', 's1']);
eq('group person rows: amounts are their part', gRows.filter((r) => r.kind === 'split').map((r) => r.amount), [150, 300]);
eq('group person rows: someone else payment is not included', gRows.some((r) => r.id === 'p2'), false);
eq('group person rows: a person with no share has nothing', groupPersonRows(gd as any, 'owner', '9000000003').length, 0);
}

console.log(out.join('\n')); console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})();

{
  const ml = 'Received \u20b950 in your slice account. Hi Kamal, You have received \u20b950 via UPI in your slice bank account xx9457. Avl Bal \u20b97,346.83\nTransaction date\n29-Nov-26\nFrom\nPrathmesh Ganesh Sikwal\nRRN\n633370725113\nFrom Bhim';
  const nm = (x: string) => parseBankSMS(x)?.merchant;
  console.log((nm(ml) === 'Prathmesh Ganesh Sikwal' ? 'PASS' : 'FAIL') + ' real Slice email: From / name / RRN / number on separate lines, trailing From Bhim ignored');
  console.log((nm(ml.replace(/\n/g, ' ')) === 'Prathmesh Ganesh Sikwal' ? 'PASS' : 'FAIL') + ' same mail flattened to one line (notification)');
}

{
  const split = { total: 30000, mine: 10000, shares: [{ name: 'Asha', share: 10000, settled: false }, { name: 'Ravi', share: 10000, settled: true }] };
  console.log((JSON.stringify(dec(enc({ split })).split) === JSON.stringify(split) ? 'PASS' : 'FAIL') + ' family split details survive cloud encoding');
}

{
  const H = 'Received \u20b950 in your slice account. Hi Kamal, You have received \u20b950 via UPI in your slice bank account xx9457. Avl Bal \u20b97,346.83';
  const cases: [string, string, string][] = [
    ['rrn line layout', H + '\nTransaction date\n29-Nov-26\nFrom\nAsha Rao\nRRN\n633370725113\nFrom Bhim', 'Asha Rao'],
    ['flattened with rrn', (H + ' Transaction date 29-Nov-26 From Asha Rao RRN 633370725113 From Bhim'), 'Asha Rao'],
    ['no rrn in the copy', H + '\nTransaction date\n29-Nov-26\nFrom\nAsha Rao\nFrom Bhim', 'Asha Rao'],
    ['received from', 'Rs 50.00 received from Asha Rao on 29-11-26 in A/c xx1234', 'Asha Rao'],
    ['UPI/CR info', 'Your a/c credited Rs 50. Info: UPI/CR/123456789012/ASHA RAO/HDFC', 'Asha Rao'],
    ['from VPA (name)', 'Credited Rs 50 from VPA asha@okaxis (Asha Rao) on 29-11-26', 'Asha Rao'],
    ['sender label', 'Credit alert. Sender: Asha Rao. Amount Rs 50', 'Asha Rao'],
    ['only the app word', H + '\nTransaction date\n29-Nov-26\nFrom Bhim', ''],
  ];
  for (const [nme, txt, want] of cases) { const got = senderName(txt, true); console.log((got === want ? 'PASS' : 'FAIL') + ' senderName ' + nme + (got === want ? '' : ' :: got "' + got + '"')); }
  const mk = (id: string, merchant: string, orig: string | undefined, extra: any = {}) => ({ id, kind: 'income', amount: 50, merchant, category: 'Cashback', date: '2026-11-29', source: 'email', createdAt: 1, orig, ...extra });
  const db2: any = { ...emptyDB(), txns: [
    mk('a', 'Bhim', cases[0][1], { renamed: true }), mk('b', 'Bhim', cases[2][1]), mk('c', 'Bhim', cases[3][1]), mk('d', 'Bhim', cases[4][1]),
    mk('e', 'Bhim', undefined, { note: cases[5][1] }), mk('f', 'Bhim', undefined), mk('g', 'Bhim', cases[7][1]), mk('h', 'Bhim', cases[0][1].replace('Asha Rao', 'Ravi K'), { renamed: true }),
    mk('i', 'My Landlord', cases[0][1], { renamed: true }),
  ] };
  const r1 = rederiveNames(db2); const d3 = applyRederived(db2, r1.changes); const r2 = rederiveNames(d3);
  const nm = (id: string) => d3.txns.find((x: any) => x.id === id).merchant;
  console.log((['a', 'b', 'c', 'd', 'e'].every((i) => nm(i) === 'Asha Rao') && nm('h') === 'Ravi K' ? 'PASS' : 'FAIL') + ' bulk: layouts a-e and h named from their text');
  console.log((nm('f') === 'Bhim' && nm('g') === 'Bhim' && nm('i') === 'My Landlord' ? 'PASS' : 'FAIL') + ' bulk: no message / no name stays Bhim, hand-typed name stays');
  console.log((r1.changes.length === 6 && r2.changes.length === 0 && r2.unreadable.noMessage === 1 && r2.unreadable.noName === 1 ? 'PASS' : 'FAIL') + ' counts: pass1 changed ' + r1.changes.length + ', pass2 changed ' + r2.changes.length + ', no message ' + r2.unreadable.noMessage + ', no name ' + r2.unreadable.noName);
}

{
  setOwnNames(['Kamal Nayan']);
  const yes = ['Kamal Nayan', 'KAMAL NAYAN', 'Nayan Kamal', 'KAMAL NAYAN KUMAR', 'Mr Kamal Nayan Kumar', 'kamal  nayan'];
  const no = ['Kamal', 'Nayan', 'KAMAL', 'Kamal Sharma', 'Nayan Patel', 'Kamala Devi', 'Prathmesh Ganesh Sikwal', 'Kamal Traders', 'Bhim'];
  console.log((yes.every((n) => isOwnLoose(n)) ? 'PASS' : 'FAIL') + ' own-name includes: ' + yes.filter((n) => !isOwnLoose(n)).join('|'));
  console.log((no.every((n) => !isOwnLoose(n)) ? 'PASS' : 'FAIL') + ' own-name ambiguous/other stay normal: wrongly matched ' + no.filter((n) => isOwnLoose(n)).join('|'));
  const mk = (id: string, merchant: string, kind: string, source = 'sms') => ({ id, kind, amount: 100, merchant, category: kind === 'income' ? 'Other Income' : 'Other', date: '2026-11-29', source, createdAt: 1, orig: 'x' });
  const dbx: any = { ...emptyDB(), txns: [mk('1', 'Nayan Kamal', 'income'), mk('2', 'KAMAL NAYAN KUMAR', 'expense'), mk('3', 'Kamal Sharma', 'expense'), mk('4', 'Kamal', 'income', 'manual'), mk('5', 'Kamal', 'expense', 'email')] };
  const r = rederiveNames(dbx); const d2 = applyRederived(dbx, r.changes);
  const k = (id: string) => (d2.txns.find((x: any) => x.id === id) as any).kind;
  console.log((k('1') === 'transfer' && k('2') === 'transfer' && k('5') === 'expense' && k('3') === 'expense' && k('4') === 'income' ? 'PASS' : 'FAIL') + ' past rows: includes-match to Transfer, Kamal Sharma and manual rows untouched; totals ignore transfers');
  const tt = totals(d2.txns as any); console.log((tt.income === 100 && tt.expense === 200 ? 'PASS' : 'FAIL') + ' totals (manual Kamal income + Kamal Sharma expense only) income ' + tt.income + ' expense ' + tt.expense + ' (Kamal Sharma and lone Kamal are normal now)');
  setOwnNames([]);
}

{
  setOwnNames(['Kamal Nayan']);
  const orig = 'Received \u20b9100 in your slice account. Transaction date 29-Nov-26 From Kamal RRN 633370725113 From Bhim';
  const orig2 = 'Rs 250.00 debited from A/c xx1234 on 29-11-26. Sent to Nayan Ref No 123456789012. Avl Bal Rs 500';
  const row = (id: string, merchant: string, o: string) => ({ id, kind: 'transfer', amount: 100, merchant, category: 'Transfer', userCat: true, date: '2026-11-29', source: 'email', createdAt: 1, orig: o });
  const dbr: any = { ...emptyDB(), txns: [row('a', 'Kamal', orig), row('b', 'Nayan', orig2), row('c', 'Kamal Nayan', orig.replace('From Kamal', 'From Kamal Nayan')), { ...row('d', 'Kamal', 'Info: self transfer to own account From Kamal RRN 123456789012'), }] };
  const r = rederiveNames(dbr); const d2 = applyRederived(dbr, r.changes); const g = (id: string) => d2.txns.find((x: any) => x.id === id) as any;
  console.log((g('a').kind === 'income' && g('a').category !== 'Transfer' && g('b').kind === 'expense' && g('c').kind === 'transfer' ? 'PASS' : 'FAIL') + ' revert: lone Kamal back to income, lone Nayan back to expense (' + g('a').kind + '/' + g('a').category + ', ' + g('b').kind + '/' + g('b').category + '), full name stays Transfer');
  console.log((g('d').kind === 'transfer' ? 'PASS' : 'FAIL') + ' revert: alert that says own account stays Transfer');
  setOwnNames([]);
}

