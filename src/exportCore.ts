import { DB, Txn } from './types';
import { assignAccounts } from './accounts';
import { buildPdf, buildReport, PdfBlock } from './pdf';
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
/** Category-wise report: totals per category (expense and income, transfers left out), then every transaction of each category. */
export function buildCategoryPDF(txns: Txn[], accounts: Map<string, string>, f: ExportFilter): Uint8Array {
  const kinds: ('expense' | 'income')[] = f.kind === 'all' ? ['expense', 'income'] : [f.kind];
  const blocks: PdfBlock[] = [];
  const foot: string[] = [];
  const tt = totals(txns);
  const sumCols = [{ title: 'Category', w: 250 }, { title: 'Count', w: 60, right: true }, { title: '% of total', w: 80, right: true }, { title: 'Amount (Rs)', w: 133, right: true }];
  const lstCols = [{ title: 'Date', w: 64 }, { title: 'Merchant', w: 210 }, { title: 'Account', w: 140 }, { title: 'Amount (Rs)', w: 109, right: true }];
  const groups = new Map<string, { cat: string; kind: 'expense' | 'income'; paise: number; list: Txn[] }>();
  for (const t of txns) { if (t.kind !== 'expense' && t.kind !== 'income') continue; const k = t.kind + '|' + t.category; const g = groups.get(k) || { cat: t.category, kind: t.kind, paise: 0, list: [] }; g.paise += Math.round(t.amount * 100); g.list.push(t); groups.set(k, g); }
  for (const kind of kinds) {
    const gs = [...groups.values()].filter((g) => g.kind === kind).sort((a, b) => b.paise - a.paise);
    if (!gs.length) continue;
    const sum = gs.reduce((a, g) => a + g.paise, 0);
    const label = kind === 'expense' ? 'Expenses' : 'Income';
    blocks.push({ heading: `${label} by category`, cols: sumCols, rows: gs.map((g) => [g.cat, String(g.list.length), (sum ? (g.paise * 100 / sum).toFixed(1) : '0.0') + '%', p2(g.paise / 100)]), total: ['Total', String(gs.reduce((a, g) => a + g.list.length, 0)), '100%', p2(sum / 100)] });
    foot.push(`${kind === 'expense' ? 'Spent' : 'Received'}: Rs ${p2(sum / 100)}`);
  }
  for (const kind of kinds) {
    for (const g of [...groups.values()].filter((x) => x.kind === kind).sort((a, b) => b.paise - a.paise)) {
      const list = g.list.slice().sort(cmpNewest);
      blocks.push({ heading: `${kind === 'expense' ? 'Expense' : 'Income'}: ${g.cat} (${list.length}) Rs ${p2(g.paise / 100)}`, cols: lstCols, rows: list.map((t) => [t.date, t.merchant, accounts.get(t.id) || '', (kind === 'income' ? '+' : '-') + p2(t.amount)]), total: ['', 'Total', '', p2(g.paise / 100)] });
    }
  }
  if (kinds.length === 2) foot.push(`Net: Rs ${p2(tt.net)}`);
  const lines = [...describe(f).filter((l) => !l.startsWith('Categories') || f.cats.length), 'Transfers between your own accounts are not counted.'];
  return buildReport('Category-wise report', lines, blocks, foot);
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
