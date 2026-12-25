// Settle in parts (oldest bill first) and the pending-only split PDF, run against the real rules.
// Run with: npm test
import {
  paidOf, remainingOf, planSettle, applySettle, personSplitRows, personSplitSummary, settledConflict,
} from '../src/split';
import { rs, dmy, splitPdfModel, buildSplitPdfEn } from '../src/splitPdf';
import { buildPdfImages } from '../src/pdf';
import type { Txn } from '../src/types';

let pass = 0, fail = 0;
function check(ok: boolean, label: string, extra?: unknown) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra === undefined ? '' : ' -> ' + JSON.stringify(extra)}`);
}

const txn = (id: string, date: string, merchant: string, amount: number, shares: { name: string; share: number; settled?: boolean; paid?: number }[]): Txn => ({
  id, kind: 'expense', amount, merchant, category: 'Food & Dining', date, createdAt: Date.parse(date + 'T10:00:00Z'),
  splits: shares.map((s) => ({ name: s.name, share: s.share, settled: !!s.settled, ...(s.paid === undefined ? {} : { paid: s.paid }) })),
} as Txn);

/* ---------- 1. What has been paid, old data and new ---------- */
{
  check(paidOf({ share: 500, settled: true }) === 500, 'a share settled before part payments counts as fully paid');
  check(paidOf({ share: 500, settled: false }) === 0, 'an untouched share has nothing paid');
  check(paidOf({ share: 500, settled: false, paid: 200 }) === 200, 'a part payment is read as it is');
  check(paidOf({ share: 500, settled: true, paid: 900 }) === 500, 'paid never goes above the share');
  check(remainingOf({ share: 500, settled: false, paid: 200 }) === 300, 'remaining is share minus paid');
  check(remainingOf({ share: 500, settled: true }) === 0, 'a settled share has nothing remaining');
}

/* ---------- 2. Money received goes on the oldest bill first ---------- */
const txns: Txn[] = [
  txn('c', '2026-12-10', 'Metro Card', 600, [{ name: 'Ravi', share: 200 }]),
  txn('a', '2026-12-01', 'Big Bazaar', 1200, [{ name: 'Ravi', share: 500 }]),
  txn('b', '2026-12-05', 'Dominos', 900, [{ name: 'Ravi', share: 300 }, { name: 'Priya', share: 300 }]),
  txn('d', '2026-11-20', 'Old Cafe', 400, [{ name: 'Ravi', share: 100, settled: true }]),
];
{
  const rows = personSplitRows(txns, 'Ravi');
  const plan = planSettle(rows, 700);
  check(plan.lines.map((l) => l.txnId).join() === 'a,b', 'oldest first, settled bill skipped', plan.lines.map((l) => l.txnId));
  check(plan.lines[0].applied === 500 && plan.lines[0].closes, 'first bill cleared fully', plan.lines[0]);
  check(plan.lines[1].applied === 200 && !plan.lines[1].closes, 'second bill part paid', plan.lines[1]);
  check(plan.applied === 700 && plan.left === 0, 'whole amount placed', [plan.applied, plan.left]);
  check(rows.find((r) => r.id === 'a')!.remaining === 500 && rows.find((r) => r.id === 'b')!.remaining === 300, 'rows still show what is pending before the plan is applied');
}

/* ---------- 3. Applying a plan only touches the planned bills ---------- */
{
  const rows = personSplitRows(txns, 'Ravi');
  const plan = planSettle(rows, 700);
  const after = applySettle(txns, 'Ravi', plan.lines);
  const g = (id: string) => after.find((t) => t.id === id)!;
  check(g('a').splits![0].paid === 500 && g('a').splits![0].settled === true, 'cleared bill is settled at the full share', g('a').splits![0]);
  check(g('b').splits![0].paid === 200 && g('b').splits![0].settled === false, 'part paid bill stays open', g('b').splits![0]);
  check(g('b').splits![1].share === 300 && g('b').splits![1].paid === undefined, 'the other person on that bill is untouched');
  check(g('c').splits![0].paid === undefined, 'a bill below the plan is untouched');
  check(g('d').splits![0].settled === true, 'an already settled bill never changes');
  check(txns[1].splits![0].paid === undefined, 'the original list is not mutated');
  const sum = personSplitSummary(personSplitRows(after, 'Ravi'));
  check(sum.due === 300 && sum.settled === 800, 'person total: 300 still owed, 800 paid back', [sum.due, sum.settled]);
}

/* ---------- 4. More money than is owed ---------- */
{
  const rows = personSplitRows(txns, 'Ravi');
  const plan = planSettle(rows, 5000);
  check(plan.applied === 1000 && plan.left === 4000, 'only what is owed is recorded', [plan.applied, plan.left]);
  check(plan.lines.every((l) => l.closes), 'every bill closes');
  const zero = planSettle(rows, 0);
  check(zero.lines.length === 0 && zero.applied === 0, 'zero settles nothing');
  const neg = planSettle(rows, -50);
  check(neg.applied === 0 && neg.lines.length === 0, 'a negative amount settles nothing');
}

/* ---------- 5. A settled bill can never be edited to less than what is paid ---------- */
{
  const money = (n: number) => `Rs ${n}`;
  const before = [{ name: 'Ravi', phone: '', share: 500, settled: false, paid: 200 }];
  check(settledConflict(before, [{ name: 'Ravi', phone: '', share: 500, settled: false, paid: 200 }], money) === null, 'unchanged part payment is allowed');
  check(!!settledConflict(before, [{ name: 'Ravi', phone: '', share: 150, settled: false }], money), 'dropping the share below what is paid is blocked');
  check(!!settledConflict(before, [{ name: 'Ravi', phone: '', share: 600, settled: false }], money), 'changing a part-paid share at all is blocked');
  check(!!settledConflict(before, [], money), 'removing a person who has paid is blocked');
  check(settledConflict([{ name: 'Ravi', phone: '', share: 500, settled: true }], [{ name: 'Ravi', phone: '', share: 500, settled: true }], money) === null, 'the old settled rule still holds');
}

/* ---------- 6. The PDF says what he asked for ---------- */
{
  check(rs(1200) === 'Rs 1,200', 'money in English digits with Indian grouping', rs(1200));
  check(rs(125000) === 'Rs 1,25,000', 'lakh grouping', rs(125000));
  check(rs(99.5) === 'Rs 99.50', 'paise when there are any', rs(99.5));
  check(dmy('2026-12-05') === '05/12/2026', 'date as dd/mm/yyyy', dmy('2026-12-05'));

  const rows = personSplitRows(txns, 'Ravi');
  const m = splitPdfModel(rows, 'Ravi', '2026-12-25');
  check(m.lines.map((l) => l.date).join() === '2026-12-01,2026-12-05,2026-12-10', 'pending bills only, oldest first', m.lines.map((l) => l.date));
  check(m.totalPending === 1000 && m.balance === 1000 && m.paidSoFar === 100, 'totals: 1000 pending, 100 already settled', [m.totalPending, m.balance, m.paidSoFar]);
  check(m.from === '2026-12-01' && m.to === '2026-12-10', 'date range covers the pending bills', [m.from, m.to]);

  const pdf = buildSplitPdfEn(m);
  const head = String.fromCharCode(...pdf.subarray(0, 8));
  const tail = String.fromCharCode(...pdf.subarray(pdf.length - 6));
  const body = String.fromCharCode(...pdf.subarray(0, Math.min(pdf.length, 200000)));
  check(head === '%PDF-1.4', 'PDF header', head);
  check(tail.trim() === '%%EOF', 'PDF ends properly', tail);
  check(body.includes('Ravi') && body.includes('Rs 1,000') && body.includes('Big Bazaar'), 'name, balance and a bill are in it');
  check(body.includes('/F1 3 0 R'), 'uses the text font, so English stays selectable');

  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
  const img = buildPdfImages([{ jpeg, pw: 1190, ph: 1684, w: 595, h: 842 }, { jpeg, pw: 1190, ph: 1684, w: 595, h: 842 }], 'test');
  const s = String.fromCharCode(...img.subarray(0, img.length));
  check(String.fromCharCode(...img.subarray(0, 8)) === '%PDF-1.4', 'image PDF header');
  check((s.match(/\/Subtype \/Image/g) || []).length === 2, 'one image per page');
  check(s.includes('/Count 2') && s.includes('/DCTDecode'), 'two pages, JPEG images');
  check(/startxref\n\d+\n%%EOF$/.test(s), 'image PDF ends with a valid xref');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
