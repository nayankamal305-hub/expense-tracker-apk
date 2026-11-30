import Papa from 'papaparse';
import { DB, Txn, CustomCategory, DEFAULT_CATEGORIES, INCOME_CATEGORIES } from './types';
import { uid } from './store';

/** Spreadsheet import for "Date / Purpose / Income / Expense / Category / Description / Account" style exports from other expense apps (CSV, XLS, XLSX).
 *  Names are kept exactly as typed. The rows are marked as hand-named and hand-categorised so the alert-name and transfer logic never touches them. */
export type Cell = string | number | null | undefined;
export interface TablePlan {
  found: number; add: Txn[]; dupes: number; skipped: { noDate: number; noAmount: number; blank: number };
  newCats: CustomCategory[]; cols: Record<string, string>;
}
const norm = (x: Cell) => String(x ?? '').toLowerCase().replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const SYN: Record<string, string[]> = {
  date: ['date', 'txn date', 'transaction date', 'day', 'when'],
  name: ['purpose', 'name', 'merchant', 'payee', 'particulars', 'narration', 'title', 'item', 'paid to', 'to'],
  income: ['income', 'credit', 'deposit', 'received', 'cr', 'inflow', 'money in'],
  expense: ['expense', 'expenses', 'debit', 'withdrawal', 'spent', 'dr', 'outflow', 'money out', 'paid'],
  amount: ['amount', 'value', 'sum'],
  type: ['type', 'dr/cr', 'cr/dr', 'debit/credit', 'kind'],
  category: ['category', 'cat', 'head', 'group'],
  note: ['description', 'note', 'notes', 'remarks', 'memo', 'details', 'comment'],
  account: ['account', 'wallet', 'mode'],
};
/** Finds the header row (first 15 rows) and the column of every field, tolerant of other names and orders. */
export function detectHeader(rows: Cell[][]): { row: number; col: Record<string, number> } | null {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const h = (rows[r] || []).map(norm); const col: Record<string, number> = {}; const used = new Set<number>();
    for (const f of ['date', 'income', 'expense', 'category', 'name', 'amount', 'type', 'note', 'account']) {
      let i = -1;
      for (const s of SYN[f]) { i = h.findIndex((x, k) => !used.has(k) && x === s); if (i >= 0) break; }
      if (i < 0 && f !== 'name' && f !== 'type') for (const s of SYN[f]) { i = h.findIndex((x, k) => !used.has(k) && s.length > 3 && x.includes(s)); if (i >= 0) break; }
      if (i >= 0) { col[f] = i; used.add(i); }
    }
    if (col.name === undefined && col.note !== undefined) { col.name = col.note; delete col.note; } // only a description column: it is the name
    if (col.date !== undefined && ((col.income !== undefined && col.expense !== undefined) || (col.amount !== undefined && col.type !== undefined))) return { row: r, col };
  }
  return null;
}
/** True when the file has the Income + Expense (or Amount + Type) column layout; other statements keep using the bank-statement reader. */
export const isTableLayout = (rows: Cell[][]) => { const h = detectHeader(rows); return !!h && h.col.income !== undefined && h.col.expense !== undefined && h.col.category !== undefined; };

const pad = (n: number) => String(n).padStart(2, '0');
const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function parseTableDate(v: Cell): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') { if (v < 20000 || v > 80000) return null; const d = new Date(Math.round((v - 25569) * 86400000)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  const s = String(v).trim(); let m: RegExpMatchArray | null;
  const ok = (y: number, mo: number, d: number) => { if (y < 100) y += 2000; return y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(mo)}-${pad(d)}` : null; };
  if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) return ok(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-\/. ]([A-Za-z]{3})[a-z]*[-\/. ,]*(\d{2,4})/))) return MON[m[2].toLowerCase()] ? ok(+m[3], MON[m[2].toLowerCase()], +m[1]) : null;
  if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/))) { const a = +m[1], b = +m[2]; return b > 12 && a <= 12 ? ok(+m[3], a, b) : ok(+m[3], b, a); } // day first (India); month first only when it can only be that
  if (/^\d{5}$/.test(s)) return parseTableDate(+s);
  return null;
}
const money = (v: Cell): number => { if (typeof v === 'number') return isFinite(v) ? v : 0; const n = parseFloat(String(v ?? '').replace(/[₹,\s]|rs\.?|inr/gi, '')); return isFinite(n) ? n : 0; };
const ckey = (s: string) => s.toLowerCase().replace(/\s*&\s*|\s+and\s+/g, ' & ').replace(/\s+/g, ' ').trim();
const PALETTE = ['#ff9f43', '#2ed573', '#1e90ff', '#e67e22', '#eccc68', '#ff6b81', '#a55eea', '#ff4757', '#70a1ff', '#7bed9f', '#f368e0', '#e17055', '#00cec9', '#fdcb6e'];

export function planTable(rows: Cell[][], db: DB): TablePlan {
  const plan: TablePlan = { found: 0, add: [], dupes: 0, skipped: { noDate: 0, noAmount: 0, blank: 0 }, newCats: [], cols: {} };
  const hd = detectHeader(rows); if (!hd) return plan;
  const c = hd.col; plan.cols = Object.fromEntries(Object.entries(c).map(([k, i]) => [k, String(rows[hd.row][i])]));
  const have = (kind: 'income' | 'expense') => new Map<string, string>(
    (kind === 'income' ? [...INCOME_CATEGORIES, ...db.customCategories.filter((x) => x.kind === 'income').map((x) => x.name)] : [...DEFAULT_CATEGORIES.map((x) => x.name), ...db.customCategories.filter((x) => x.kind !== 'income').map((x) => x.name)]).map((n) => [ckey(n), n]));
  const cats = { income: have('income'), expense: have('expense') };
  const seen = new Map<string, number>(); // existing rows can each absorb one identical row of the file, so a second import adds nothing
  const key = (d: string, k: string, a: number, n: string) => `${d}|${k === 'income' ? 'i' : 'e'}|${Math.round(a * 100)}|${n.toLowerCase().replace(/\s+/g, ' ').trim()}`;
  for (const t of db.txns) { const k = key(t.date, t.kind, t.amount, t.merchant); seen.set(k, (seen.get(k) || 0) + 1); }
  const pick = (r: Cell[], f: string) => (c[f] === undefined ? '' : r[c[f]]);
  let base = 0;
  for (let i = hd.row + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    if (!r.some((x) => String(x ?? '').trim() !== '')) { plan.skipped.blank++; continue; }
    plan.found++;
    const date = parseTableDate(pick(r, 'date')); if (!date) { plan.skipped.noDate++; continue; }
    const parts: { kind: 'income' | 'expense'; amount: number }[] = [];
    if (c.income !== undefined && c.expense !== undefined) { const inc = Math.abs(money(pick(r, 'income'))), exp = Math.abs(money(pick(r, 'expense'))); if (inc > 0) parts.push({ kind: 'income', amount: inc }); if (exp > 0) parts.push({ kind: 'expense', amount: exp }); }
    else { const a = money(pick(r, 'amount')); const ty = norm(pick(r, 'type')); if (a !== 0) parts.push({ kind: /cr|credit|income|deposit|received/.test(ty) || (!ty && a > 0 && false) ? 'income' : 'expense', amount: Math.abs(a) }); }
    if (!parts.length) { plan.skipped.noAmount++; continue; }
    const name = String(pick(r, 'name') ?? '').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Imported entry';
    const note = String(pick(r, 'note') ?? '').trim().slice(0, 200);
    const catRaw = String(pick(r, 'category') ?? '').replace(/\s+/g, ' ').trim();
    for (const p of parts) {
      const k = key(date, p.kind, p.amount, name); const n = seen.get(k) || 0;
      if (n > 0) { seen.set(k, n - 1); plan.dupes++; continue; }
      let cat = p.kind === 'income' ? 'Other Income' : 'Other';
      if (catRaw) {
        const map = cats[p.kind]; const ex = map.get(ckey(catRaw));
        if (ex) cat = ex;
        else { cat = catRaw.slice(0, 40); map.set(ckey(cat), cat); plan.newCats.push({ name: cat, color: PALETTE[plan.newCats.length % PALETTE.length], ...(p.kind === 'income' ? { kind: 'income' as const } : {}) }); }
      }
      plan.add.push({ id: uid(), kind: p.kind, amount: p.amount, merchant: name, category: cat, date, ...(note ? { note } : {}), source: 'import', renamed: true, userCat: true, createdAt: Date.parse(date + 'T12:00:00') + base++ } as Txn);
    }
  }
  return plan;
}
export function applyTablePlan(db: DB, plan: TablePlan): DB {
  const have = new Set(db.customCategories.map((c) => c.kind + '|' + c.name.toLowerCase()));
  const cc = plan.newCats.filter((c) => !have.has(c.kind + '|' + c.name.toLowerCase()));
  return { ...db, customCategories: [...db.customCategories, ...cc], txns: [...plan.add, ...db.txns] };
}
export function undoTablePlan(db: DB, plan: TablePlan): DB {
  const ids = new Set(plan.add.map((t) => t.id)); const used = new Set(db.txns.filter((t) => !ids.has(t.id)).map((t) => t.category));
  const drop = new Set(plan.newCats.filter((c) => !used.has(c.name)).map((c) => c.kind + '|' + c.name));
  return { ...db, txns: db.txns.filter((t) => !ids.has(t.id)), customCategories: db.customCategories.filter((c) => !drop.has(c.kind + '|' + c.name)) };
}
/** One file in, rows of cells out: CSV by text, XLS / XLSX by the spreadsheet reader (loaded only when needed, works offline). */
export async function readTableFile(f: { name: string; arrayBuffer: () => Promise<ArrayBuffer>; text: () => Promise<string> }): Promise<Cell[][]> {
  if (/\.csv$/i.test(f.name)) return Papa.parse<string[]>(await f.text(), { skipEmptyLines: true }).data as Cell[][];
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
  for (const n of wb.SheetNames) { const rows = XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[n], { header: 1, raw: true, defval: '' }); if (detectHeader(rows)) return rows; }
  return XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
}
