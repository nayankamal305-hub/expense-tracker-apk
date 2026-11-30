import { DB, Txn } from './types';
import { assignAccounts } from './accounts';
import { buildPdf } from './pdf';
import { cmpNewest, timeOf } from './store';

export interface ExportFilter { kind: 'all' | 'expense' | 'income'; cats: string[]; from: string; to: string; acct: string }
export interface ExportRow { date: string; time: string; type: string; merchant: string; category: string; account: string; amount: string; note: string; location: string }
const p2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const csvCell = (v: string) => '"' + (/^[=+\-@\t\r]/.test(v) ? "'" + v : v).replace(/"/g, '""') + '"';

export function filterTxns(db: DB, f: ExportFilter): { txns: Txn[]; accounts: Map<string, string> } {
  const asg = assignAccounts(db.txns, db.acctPrefs || {});
  const accounts = new Map<string, string>(); for (const [id, v] of asg) accounts.set(id, v.label);
  const txns = db.txns.filter((t) => {
    if (f.kind !== 'all' && t.kind !== f.kind) return false;
    if (f.cats.length && !f.cats.includes(t.category)) return false;
    if (f.from && t.date < f.from) return false;
    if (f.to && t.date > f.to) return false;
    if (f.acct) { const a = asg.get(t.id); if (f.acct === '__none') { if (a) return false; } else if (!a || a.key !== f.acct) return false; }
    return true;
  }).sort(cmpNewest);
  return { txns, accounts };
}
export function toRows(txns: Txn[], accounts: Map<string, string>): ExportRow[] {
  return txns.map((t) => ({ date: t.date, time: t.time || timeOf(t.createdAt), type: t.kind, merchant: t.merchant, category: t.category, account: accounts.get(t.id) || '', amount: p2(t.amount), note: t.note || '', location: t.location || '' }));
}
export function totals(txns: Txn[]) {
  let e = 0, i = 0; // integer paise: exact
  for (const t of txns) { const p = Math.round(t.amount * 100); if (t.kind === 'expense') e += p; else if (t.kind === 'income') i += p; }
  return { expense: e / 100, income: i / 100, net: (i - e) / 100 };
}
export function describe(f: ExportFilter): string[] {
  return [`Type: ${f.kind === 'all' ? 'all' : f.kind}`, `Categories: ${f.cats.length ? f.cats.join(', ') : 'all'}`, `Dates: ${f.from || 'start'} to ${f.to || 'today'}`, `Account: ${f.acct ? (f.acct === '__none' ? 'no account' : f.acct.replace(/\|/g, ' ')) : 'all'}`];
}
export function buildCSV(rows: ExportRow[]): string {
  const head = ['Date', 'Time', 'Type', 'Merchant', 'Category', 'Account', 'Amount', 'Note', 'Location'].join(',');
  return [head, ...rows.map((r) => [r.date, r.time, r.type, csvCell(r.merchant), csvCell(r.category), csvCell(r.account), r.amount, csvCell(r.note), csvCell(r.location)].join(','))].join('\r\n');
}
export function buildJSON(rows: ExportRow[]): string { return JSON.stringify(rows.map((r) => ({ ...r, amount: Number(r.amount) })), null, 2); }
export function buildPDF(rows: ExportRow[], txns: Txn[], f: ExportFilter): Uint8Array {
  const tt = totals(txns);
  const lines = [...describe(f), `${rows.length} transactions`];
  const cols = [{ title: 'Date', w: 62 }, { title: 'Merchant', w: 160 }, { title: 'Category', w: 100 }, { title: 'Account', w: 110 }, { title: 'Amount (Rs)', w: 91, right: true }];
  const body = rows.map((r) => [r.date, r.merchant, r.category, r.account, (r.type === 'income' ? '+' : '-') + r.amount]);
  return buildPdf('Expense report', lines, cols, body, [`Spent: Rs ${p2(tt.expense)}`, `Received: Rs ${p2(tt.income)}`, `Net: Rs ${p2(tt.net)}`]);
}
export async function buildXLSX(rows: ExportRow[], txns: Txn[]): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const head = ['Date', 'Time', 'Type', 'Merchant', 'Category', 'Account', 'Amount', 'Note', 'Location'];
  const safe = (v: string) => (/^[=+\-@]/.test(v) ? "'" + v : v);
  const aoa = [head, ...rows.map((r) => [r.date, r.time, r.type, safe(r.merchant), safe(r.category), safe(r.account), Number(r.amount), safe(r.note), safe(r.location)])];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Transactions');
  const byCat = new Map<string, { e: number; i: number; n: number }>();
  for (const t of txns) { const c = byCat.get(t.category) || { e: 0, i: 0, n: 0 }; const p = Math.round(t.amount * 100); if (t.kind === 'expense') c.e += p; else if (t.kind === 'income') c.i += p; c.n++; byCat.set(t.category, c); }
  const sum = [['Category', 'Spent', 'Received', 'Count'], ...[...byCat.entries()].sort((a, b) => b[1].e - a[1].e).map(([k, v]) => [safe(k), v.e / 100, v.i / 100, v.n])];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sum), 'By category');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}
