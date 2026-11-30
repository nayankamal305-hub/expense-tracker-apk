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
