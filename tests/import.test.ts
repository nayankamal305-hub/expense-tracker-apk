import { detectAutopays } from '../src/autopay';
import { acctPeriodStats } from '../src/accounts';
import { toPaiseDB, fromPaiseDB } from '../src/store';
import { searchMore } from '../src/moreSearch';
import { shareable } from '../src/shareRule';
import { newToken, isToken, parseInvite, inviteMessage } from '../src/invite';
import { readTableFile, planTable, isTableLayout, applyTablePlan, undoTablePlan, parseTableDate } from '../src/tableImport';
import * as XLSXT from 'xlsx';
import { emptyDB } from '../src/store';
import { setOwnNames } from '../src/parse';
import { rederiveNames } from '../src/repairLogic';
(async () => {
  setOwnNames(['Kamal Nayan']);
  const rows: any[][] = [['Date', 'Purpose', 'Income', 'Expense', 'Category', 'Description', 'Account'],
    ['18-01-2026', 'Asha Store', ' ', 2045, 'Clothing', '', 'Primary Account'],
    ['18-01-2026', 'Tea', ' ', 20, 'Food and Dining', 'cup', 'Primary Account'],
    ['18-01-2026', 'Tea', ' ', 20, 'Food and Dining', '', 'Primary Account'],
    ['17-01-2026', 'Kamal Nayan', 5000, ' ', 'Salary', '', 'Primary Account'],
    ['16-01-2026', 'Ravi', 700, ' ', 'Rice', '', 'Primary Account'],
    ['15-01-2026', 'No amount', ' ', ' ', 'Rice', '', ''],
    ['', 'No date', ' ', 10, 'Rice', '', ''],
    ['', '', '', '', '', '', '']];
  const ws = XLSXT.utils.aoa_to_sheet(rows); const wb = XLSXT.utils.book_new(); XLSXT.utils.book_append_sheet(wb, ws, 'new sheet');
  const bin: Uint8Array = XLSXT.write(wb, { type: 'buffer', bookType: 'biff8' }) as any; // real binary .xls
  const isCfb = bin[0] === 0xd0 && bin[1] === 0xcf;
  const back = await readTableFile({ name: 'a.xls', arrayBuffer: async () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer, text: async () => '' });
  const pl = planTable(back as any, emptyDB());
  const ok1 = isCfb && isTableLayout(back as any) && pl.found === 7 && pl.add.length === 5 && pl.skipped.noAmount === 1 && pl.skipped.noDate === 1 && pl.dupes === 0;
  console.log((ok1 ? 'PASS' : 'FAIL') + ' import .xls (binary CDFV2): found ' + pl.found + ', add ' + pl.add.length + ', skipped no-amount ' + pl.skipped.noAmount + ', no-date ' + pl.skipped.noDate);
  const by = (n: string, d?: string) => pl.add.filter((t) => t.merchant === n)[0];
  console.log((by('Asha Store').date === '2026-01-18' && by('Asha Store').kind === 'expense' && by('Asha Store').amount === 2045 && by('Kamal Nayan').kind === 'income' && by('Kamal Nayan').category === 'Salary' ? 'PASS' : 'FAIL') + ' import: dd-mm-yyyy dates, Income/Expense mapped, Purpose kept');
  console.log((pl.add.filter((t) => t.merchant === 'Tea').length === 2 && pl.add.filter((t) => t.merchant === 'Tea')[0].category === 'Food & Dining' ? 'PASS' : 'FAIL') + ' import: identical rows inside the file are both kept; "Food and Dining" maps to Food & Dining');
  console.log((pl.newCats.map((c) => c.name + (c.kind ? ':inc' : '')).sort().join() === 'Clothing,Rice:inc' ? 'PASS' : 'FAIL') + ' import: new categories with the right kind: ' + pl.newCats.map((c) => c.name + (c.kind ? ':inc' : '')).join());
  const d2 = applyTablePlan(emptyDB() as any, pl); const pl2 = planTable(back as any, d2);
  console.log((pl2.add.length === 0 && pl2.dupes === 5 ? 'PASS' : 'FAIL') + ' import: second import adds 0, skips 5 exact duplicates');
  const rd = rederiveNames(d2);
  console.log((rd.changes.length === 0 && d2.txns.find((t: any) => t.merchant === 'Kamal Nayan')!.kind === 'income' ? 'PASS' : 'FAIL') + ' import: name / transfer logic does not touch imported rows (Kamal Nayan stays income)');
  const u = undoTablePlan(d2, pl);
  console.log((u.txns.length === 0 && u.customCategories.length === 0 ? 'PASS' : 'FAIL') + ' import: undo removes rows and new categories');
  const shuf = [['Account', 'expense', 'Notes', 'Txn Date', 'INCOME', 'name', 'Category'], ['Cash', 99, 'n', '2026/02/03', '', 'Shop', 'Other']];
  const p3 = planTable(shuf as any, emptyDB());
  console.log((isTableLayout(shuf as any) && p3.add.length === 1 && p3.add[0].date === '2026-02-03' && p3.add[0].amount === 99 ? 'PASS' : 'FAIL') + ' import: other header names / column order');
  console.log((parseTableDate(46040) === '2026-01-18' && parseTableDate('3-Feb-26') === '2026-02-03' && parseTableDate('31/12/2025') === '2025-12-31' ? 'PASS' : 'FAIL') + ' import: excel serial, dd-Mon-yy, dd/mm/yyyy dates');
  console.log((isTableLayout([['Date', 'Narration', 'Debit', 'Credit', 'Balance'], ['01-01-2026', 'x', 5, '', 9]] as any) ? 'FAIL' : 'PASS') + ' bank statements (no Category column) still use the statement reader');
  setOwnNames([]);
})();

{
  const { buildBuckets, totalsOf, compact, byOptions } = require('../src/charts');
  const mk = (id: string, date: string, kind: string, amount: number) => ({ id, date, kind, amount, merchant: 'm', category: 'Other', createdAt: 1 });
  const tx: any[] = [mk('1', '2026-01-05', 'income', 1000), mk('2', '2026-01-05', 'expense', 300), mk('3', '2026-02-10', 'expense', 200), mk('4', '2026-03-31', 'expense', 50), mk('5', '2026-02-11', 'transfer', 9999), mk('6', '2025-12-31', 'expense', 7777)];
  const q = buildBuckets(tx, 'month', '2026-01-01', '2026-03-31');
  console.log((q.length === 3 && q[0].inc === 1000 && q[0].exp === 300 && q[1].exp === 200 && q[2].exp === 50 && q.every((b: any) => b.n >= 1) ? 'PASS' : 'FAIL') + ' charts: quarter by month, transfers and other years excluded');
  const w = buildBuckets(tx, 'week', '2026-01-01', '2026-03-31'); const d = buildBuckets(tx, 'day', '2026-01-01', '2026-01-31');
  console.log((w.length === 13 && d.length === 31 && d[4].exp === 300 && w[0].inc === 1000 ? 'PASS' : 'FAIL') + ' charts: 13 weeks in a quarter, 31 days in January, values land on the right day');
  const y = buildBuckets(tx, 'year', '2025-01-01', '2026-12-31'); const t = totalsOf(tx, '2026-01-01', '2026-12-31');
  console.log((y.length === 2 && y[0].exp === 7777 && t.inc === 1000 && t.exp === 550 && t.sav === 450 ? 'PASS' : 'FAIL') + ' charts: year buckets and totals, savings = income - expense');
  console.log((compact(1234) === '1.2k' && compact(150000) === '1.5L' && compact(25000000) === '2.5Cr' && byOptions('month').join() === 'day,week' ? 'PASS' : 'FAIL') + ' charts: Indian compact labels, group-by options');
  const big: any[] = Array.from({ length: 4000 }, (_, i) => mk('b' + i, `20${16 + (i % 11)}-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, i % 9 ? 'expense' : 'income', 100 + i));
  const t0 = Date.now(); for (let k = 0; k < 20; k++) buildBuckets(big, 'month', '2016-01-01', '2026-12-31'); const ms = (Date.now() - t0) / 20;
  console.log((ms < 20 ? 'PASS' : 'FAIL') + ' charts: 4000 rows grouped in ' + ms.toFixed(1) + ' ms per pass');
  (async () => {

    const since = Date.parse('2026-06-01T10:00:00');
    const base: any = { id: 'x', kind: 'expense', amount: 10, merchant: 'M', category: 'Other', date: '2026-06-01' };
    const oldImp = { ...base, source: 'import', createdAt: Date.parse('2016-03-04T12:00:00') };
    const futureImp = { ...base, source: 'import', date: '2026-12-01', createdAt: Date.parse('2026-12-01T12:00:00') };
    const nowImp = { ...base, source: 'import', createdAt: Date.now() };
    const offPeriod = { ...base, source: 'sms', createdAt: Date.parse('2026-05-20T09:00:00') };
    const onPeriod = { ...base, source: 'sms', createdAt: Date.parse('2026-06-02T09:00:00') };
    const inc = { ...onPeriod, kind: 'income' };
    const ok = !shareable(oldImp, since) && !shareable(futureImp, since) && !shareable(nowImp, since) && !shareable(offPeriod, since) && shareable(onPeriod, since) && !shareable(inc, since);
    console.log((ok ? 'PASS' : 'FAIL') + ' share rule: imported history (old, future-dated, created today) and OFF-period rows never go to Family; new ON-period expense does');
    // end to end on the importer: every planned row is source import, so none is shareable
    const csv = 'Date,Purpose,Income,Expense,Category\n18-01-2026,Asha Store,,2045,Clothing\n01-12-2026,Future Shop,,50,Food\n17-01-2016,Old Shop,,70,Rice\n';
    const bk9 = await readTableFile({ name: 'p.csv', arrayBuffer: async () => new ArrayBuffer(0), text: async () => csv });
    const pl9 = planTable(bk9 as any, emptyDB()); const d9 = applyTablePlan(emptyDB() as any, pl9);
    const anyShared = d9.txns.filter((t: any) => shareable(t, 0)).length;
    console.log((d9.txns.length > 0 && anyShared === 0 ? 'PASS' : 'FAIL') + ' share rule: ' + d9.txns.length + ' imported rows, ' + anyShared + ' shareable even with since=0');
    const und = undoTablePlan(d9 as any, pl9 as any);
    console.log((und.txns.length === 0 ? 'PASS' : 'FAIL') + ' import undo leaves no rows to share');
  })();
  (() => {
    const mk = (id: string, merchant: string, amount: number, date: string, orig?: string, source: any = 'sms', kind: any = 'expense'): any => ({ id, kind, amount, merchant, category: 'Other', date, orig, source, createdAt: 1 });
    const T = '2026-12-01';
    const tx = [
      mk('a1', 'Raise Securities', 333, '2026-09-01', 'Rs 333 debited via AutoPay mandate'), mk('a2', 'Raise Securities', 333, '2026-10-01'), mk('a3', 'Raise Securities', 333, '2026-11-01'),
      mk('b1', 'Gym', 1500, '2026-08-31'), mk('b2', 'Gym', 1500, '2026-09-30'), mk('b3', 'Gym', 1520, '2026-10-31'), mk('b4', 'Gym', 1500, '2026-11-30'),
      mk('c1', 'Chai', 20, '2026-10-03'), mk('c2', 'Chai', 20, '2026-11-20'),
      mk('d1', 'Old Mandate', 99, '2026-02-05', 'e-mandate debit'),
      mk('e1', 'Rent', 7000, '2026-09-05', undefined, 'manual'), mk('e2', 'Rent', 7000, '2026-10-05', undefined, 'manual'), mk('e3', 'Rent', 7000, '2026-11-05', undefined, 'manual'),
      mk('f1', 'Old Shop', 50, '2016-01-05', undefined, 'import'), mk('f2', 'Old Shop', 50, '2016-02-05', undefined, 'import'), mk('f3', 'Old Shop', 50, '2016-03-05', undefined, 'import'),
    ];
    const r = detectAutopays(tx, T); const by = (n: string) => r.find((x) => x.name === n);
    const ok1 = by('Raise Securities')?.kind === 'confirmed' && by('Raise Securities')?.next === '2026-12-01' && by('Raise Securities')?.running === true;
    const ok2 = by('Gym')?.kind === 'pattern' && by('Gym')?.next === '2026-12-31' && by('Gym')?.amountVaries === false;
    const ok3 = !by('Chai') && !by('Rent') && !by('Old Shop');
    const ok4 = by('Old Mandate')?.running === false && by('Old Mandate')?.next === null;
    console.log((ok1 ? 'PASS' : 'FAIL') + ' autopay: confirmed from text, next debit date');
    console.log((ok2 ? 'PASS' : 'FAIL') + ' autopay: monthly pattern on the last day of month, labelled pattern, ' + by('Gym')?.next);
    console.log((ok3 ? 'PASS' : 'FAIL') + ' autopay: 2 chai buys, manual rent and 2016 imports are not autopays');
    console.log((ok4 ? 'PASS' : 'FAIL') + ' autopay: named but stale one is "not seen lately" with no next date');
    const st = acctPeriodStats([mk('p1', 'A', 100, '2026-11-02'), mk('p2', 'B', 50, '2026-11-30', undefined, 'sms', 'income'), mk('p3', 'C', 70, '2026-10-31'), mk('p4', 'T', 999, '2026-11-10', undefined, 'sms', 'transfer')], '2026-11-01', '2026-11-30', 'month');
    console.log((st.spent === 100 && st.received === 50 && st.count === 2 && st.buckets.length === 2 ? 'PASS' : 'FAIL') + ' account period: Nov only, transfer left out');
    const q = acctPeriodStats([mk('p1', 'A', 100, '2026-11-02'), mk('p3', 'C', 70, '2026-10-31')], '2026-10-01', '2026-12-31', 'quarter');
    console.log((q.spent === 170 && q.buckets.map((b) => b.label).join() === 'Oct,Nov' ? 'PASS' : 'FAIL') + ' account period: quarter by month');
  })();
  (() => {
    const d: any = { ...emptyDB(), totalBudget: { category: 'Total', monthlyLimit: 25000.5, months: { '2026-12': 30000 } } };
    const disk = toPaiseDB(d); const back = fromPaiseDB(JSON.parse(JSON.stringify(disk)));
    console.log((disk.totalBudget.monthlyLimit === 2500050 && disk.totalBudget.months['2026-12'] === 3000000 && back.totalBudget.monthlyLimit === 25000.5 && back.totalBudget.months['2026-12'] === 30000 && !toPaiseDB(emptyDB()).totalBudget ? 'PASS' : 'FAIL') + ' total budget: saved as paise, read back as rupees');
  })();
  (() => {
    const base: any = { id: 'x', kind: 'expense', amount: 10, merchant: 'M', category: 'Other', source: 'sms' };
    const since = Date.parse('2026-11-01T00:00:00');
    const a = { ...base, date: '2026-11-10', createdAt: Date.parse('2026-11-10T10:00:00') };
    const b = { ...base, date: '2026-11-03', createdAt: Date.parse('2026-11-03T10:00:00') };
    const c = { ...base, date: '2026-11-20', source: 'import', createdAt: Date.parse('2026-11-20T10:00:00') };
    const e = { ...base, date: '2026-10-20', createdAt: Date.parse('2026-10-20T10:00:00') };
    const ok = shareable(a, since, '2026-11-05') && !shareable(b, since, '2026-11-05') && shareable(b, since, undefined) && !shareable(c, since, '2026-11-05') && !shareable(e, since, '2026-10-01') && shareable(e, Date.parse('2026-10-01T00:00:00'), '2026-10-01');
    console.log((ok ? 'PASS' : 'FAIL') + ' share rule: start date, imports never, earlier rows only after the member opts in');
  })();
  (() => {
    const d: any = { ...emptyDB(), groups: [{ id: 'g', name: 'Goa Trip', members: [] }], accounts: [{ id: 'a', name: 'Salary SBI', type: 'bank', balance: 1 }], trackers: [{ id: 't', name: 'Milk' }] };
    const menu = [{ label: 'Backup & restore', sub: 'Save', screen: 'backup' }];
    const has = (q: string, scr: string, title?: string) => searchMore(d, q, menu, ['Nayan family']).some((h) => h.screen === scr && (!title || h.title.includes(title)));
    const ok = has('backup', 'backup') && has('paise', 'settings') && has('dark', 'settings') && has('goa', 'shared', 'Goa Trip') && has('nayan', 'family') && has('salary', 'deposits') && has('akhbar', 'trackers') && has('pin', 'lock') && searchMore(d, 'zzzz', menu).length === 0 && has('start date', 'family');
    console.log((ok ? 'PASS' : 'FAIL') + ' more search: menu, inside-screen settings, group, account, family, Hinglish words');
  })();
  (() => {
    const t = newToken();
    const set = new Set<string>(); for (let i = 0; i < 500; i++) set.add(newToken());
    const msg = inviteMessage('group', 'Goa Trip', t);
    const ok = t.length === 20 && isToken(t) && set.size === 500
      && parseInvite(msg) === t
      && parseInvite('hello\nInvite: ETJOIN:' + t + '\nthanks') === t
      && parseInvite('  ' + t.toLowerCase() + ' ') === t
      && parseInvite('ETJOIN:ABC123') === null
      && parseInvite('random text') === null
      && !isToken('ABCDEF') && !isToken('ABC0EFGHIJKLMNOPQRST');
    console.log((ok ? 'PASS' : 'FAIL') + ' invite: 20-char tokens unique, picked out of a WhatsApp message, junk rejected');
  })();

}
