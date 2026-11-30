import { useMemo, useState } from 'react';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { DB } from './types';
import { allCategories, fmtINR, todayStr, toDateStr, parseDate } from './store';
import { summarize } from './accounts';
import { ExportFilter, filterTxns, toRows, totals, buildCSV, buildJSON, buildPDF, buildXLSX, buildCategoryPDF } from './exportCore';

type Fmt = 'csv' | 'xlsx' | 'pdf' | 'catpdf' | 'json';
const MIME: Record<Fmt, string> = { csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', catpdf: 'application/pdf', json: 'application/json' };
const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

export function ExportScreen({ db, back }: { db: DB; back: () => void }) {
  const today = todayStr();
  const first = (d: Date) => toDateStr(new Date(d.getFullYear(), d.getMonth(), 1));
  const [f, setF] = useState<ExportFilter>({ kind: 'all', cats: [], from: '', to: '', acct: '' });
  const [fmt, setFmt] = useState<Fmt>('csv');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const cats = useMemo(() => { const names = new Set(allCategories(db).map((c) => c.name)); db.txns.forEach((t) => names.add(t.category)); return [...names]; }, [db]);
  const accts = useMemo(() => summarize(db.txns, db.acctPrefs || {}), [db.txns, db.acctPrefs]);
  const { txns, accounts } = useMemo(() => filterTxns(db, f), [db, f]);
  const tt = totals(txns);
  const set = (p: Partial<ExportFilter>) => setF({ ...f, ...p });
  const preset = (k: string) => {
    const d = parseDate(today);
    if (k === 'month') set({ from: first(d), to: today });
    else if (k === 'last') { const a = new Date(d.getFullYear(), d.getMonth() - 1, 1); set({ from: toDateStr(a), to: toDateStr(new Date(d.getFullYear(), d.getMonth(), 0)) }); }
    else if (k === 'quarter') { const q = Math.floor(d.getMonth() / 3) * 3; set({ from: toDateStr(new Date(d.getFullYear(), q, 1)), to: today }); }
    else if (k === 'year') set({ from: `${d.getFullYear()}-01-01`, to: today });
    else set({ from: '', to: '' });
  };
  async function run() {
    if (!txns.length) { setMsg('Nothing matches these filters.'); return; }
    setBusy(true); setMsg('');
    try {
      const rows = toRows(txns, accounts);
      let bytes: Uint8Array;
      if (fmt === 'csv') bytes = new TextEncoder().encode('\ufeff' + buildCSV(rows));
      else if (fmt === 'json') bytes = new TextEncoder().encode(buildJSON(rows));
      else if (fmt === 'pdf') bytes = buildPDF(rows, txns, f);
      else if (fmt === 'catpdf') bytes = buildCategoryPDF(txns, accounts, f);
      else bytes = await buildXLSX(rows, txns);
      const name = `${fmt === 'catpdf' ? 'category-report' : 'expenses'}-${f.from || 'start'}-to-${f.to || today}.${fmt === 'catpdf' ? 'pdf' : fmt}`;
      try {
        await Filesystem.writeFile({ path: name, data: b64(bytes), directory: Directory.Cache });
        const uri = await Filesystem.getUri({ path: name, directory: Directory.Cache });
        await Share.share({ title: 'Expense export', url: uri.uri, dialogTitle: 'Save or share' });
        setMsg(`Exported ${rows.length} transactions as ${fmt.toUpperCase()}.`);
      } catch {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[fmt] })); a.download = name; a.click();
        setMsg(`Downloaded ${rows.length} transactions as ${fmt.toUpperCase()}.`);
      }
    } catch (e: any) { setMsg('Could not export: ' + String(e?.message || e).slice(0, 100)); }
    setBusy(false);
  }
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Export data</div>
      <div className="card">
        <div className="card-title">What to include</div>
        <div className="seg">{(['all', 'expense', 'income'] as const).map((k) => <button key={k} className={f.kind === k ? 'seg-on' : ''} onClick={() => set({ kind: k })}>{k === 'all' ? 'All' : k === 'expense' ? 'Expenses' : 'Income'}</button>)}</div>
        <div className="sub" style={{ marginTop: 8 }}>Dates</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '4px 0' }}>
          {[['month', 'This month'], ['last', 'Last month'], ['quarter', 'This quarter'], ['year', 'This year'], ['all', 'All time']].map(([k, l]) => <button key={k} className="chip" onClick={() => preset(k)}>{l}</button>)}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="input" style={{ minWidth: 0, flex: 1 }} type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="From" />
          <input className="input" style={{ minWidth: 0, flex: 1 }} type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label="To" />
        </div>
        <div className="sub" style={{ marginTop: 8 }}>Categories {f.cats.length ? `(${f.cats.length} chosen)` : '(all)'}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '4px 0' }}>
          {cats.map((c) => <button key={c} className={'chip' + (f.cats.includes(c) ? ' on' : '')} style={f.cats.includes(c) ? { background: 'var(--accent)', color: 'var(--onaccent)' } : undefined} onClick={() => set({ cats: f.cats.includes(c) ? f.cats.filter((x) => x !== c) : [...f.cats, c] })}>{c}</button>)}
          {f.cats.length > 0 && <button className="chip" onClick={() => set({ cats: [] })}>Clear</button>}
        </div>
        <div className="sub" style={{ marginTop: 8 }}>Account</div>
        <select className="input" value={f.acct} onChange={(e) => set({ acct: e.target.value })}>
          <option value="">All accounts</option>
          {accts.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
          <option value="__none">No account found</option>
        </select>
      </div>
      <div className="card">
        <div className="card-title">Format</div>
        <div className="seg" style={{ flexWrap: 'wrap' }}>{(['csv', 'xlsx', 'pdf', 'catpdf', 'json'] as Fmt[]).map((k) => <button key={k} className={fmt === k ? 'seg-on' : ''} onClick={() => setFmt(k)}>{k === 'xlsx' ? 'Excel' : k === 'catpdf' ? 'Category PDF' : k.toUpperCase()}</button>)}</div>
        <div className="sub" style={{ marginTop: 8 }}>{txns.length} transactions · spent {fmtINR(tt.expense)} · received {fmtINR(tt.income)}</div>
        <button className="btn-primary" disabled={busy} onClick={run}>{busy ? 'Working…' : 'Export'}</button>
        {msg && <div className="sub">{msg}</div>}
        <div className="sub" style={{ marginTop: 6 }}>PDF uses plain Latin text (names in other scripts show as ?). CSV and Excel keep all characters. Excel has a second sheet with totals by category.</div>
      </div>
    </div>
  );
}
