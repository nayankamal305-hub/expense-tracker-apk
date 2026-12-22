import { useEffect, useMemo, useState } from 'react';
import { DB } from './types';
import { fmtINR } from './store';
import { Holding, InvManual, InvRow, ManualType, RowKind, isoToday, summarize, emptyInvest } from './invest';
import { getPdfPass, investState, refreshInvest, setPdfPass } from './investFetch';

const R = (paise: number | null | undefined) => (paise == null ? '—' : fmtINR(paise / 100));
const P = (pctv: number | null | undefined) => (pctv == null ? '' : `${pctv >= 0 ? '+' : ''}${pctv.toFixed(2)}%`);

function gainColor(v: number | null | undefined) {
  if (v == null || v === 0) return '#9a9a9a';
  return v > 0 ? '#2ed573' : '#ff6b81';
}

function RowLine({ row, open }: { row: InvRow; open: () => void }) {
  const empty = row.holdings.length === 0;
  return (
    <div className="card" onClick={empty ? undefined : open} style={{ cursor: empty ? 'default' : 'pointer', opacity: empty ? 0.55 : 1, margin: '8px 0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{row.label}</div>
          <div className="sub" style={{ marginTop: 2 }}>
            {empty ? 'Nothing here yet' : `${row.holdings.length} ${row.holdings.length === 1 ? 'holding' : 'holdings'} · in ${R(row.investedP)}`}
          </div>
        </div>
        <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>{empty ? '—' : R(row.valueP)}</div>
          {!empty && <div style={{ fontSize: 12, fontWeight: 700, color: gainColor(row.gainP) }}>{P(row.gainPct)}</div>}
        </div>
      </div>
    </div>
  );
}

function HoldingLine({ h }: { h: Holding }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ padding: '10px 0', borderBottom: '1px solid #1e2420' }}>
      <div onClick={() => setOpen(!open)} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, cursor: 'pointer' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis' }}>{h.name}</div>
          {h.sub && <div className="sub" style={{ fontSize: 12 }}>{h.sub}</div>}
        </div>
        <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700 }}>{R(h.valueP)}</div>
          <div style={{ fontSize: 12, color: gainColor(h.gainP) }}>{h.gainP == null ? 'price nahi mila' : P(h.gainPct)}</div>
        </div>
      </div>
      {open && (
        <div style={{ marginTop: 8 }}>
          <div className="kv"><span>Invested</span><b>{R(h.investedP)}</b></div>
          <div className="kv"><span>Current value</span><b>{R(h.valueP)}</b></div>
          <div className="kv"><span>Gain</span><b style={{ color: gainColor(h.gainP) }}>{h.gainP == null ? '—' : R(h.gainP)}</b></div>
          {h.units != null && <div className="kv"><span>{h.kind === 'gold' ? 'Grams' : 'Units'}</span><b>{h.units}</b></div>}
          {h.priceDate && <div className="kv"><span>Price as on</span><b>{h.priceDate}{h.priceSrc ? ` · ${h.priceSrc}` : ''}</b></div>}
          {h.note && <div className="sub" style={{ marginTop: 6 }}>{h.note}</div>}
        </div>
      )}
    </div>
  );
}

const TYPES: { t: ManualType; label: string }[] = [
  { t: 'gold', label: 'Gold (grams)' },
  { t: 'ppf', label: 'PPF' },
  { t: 'rd', label: 'RD' },
  { t: 'nsc', label: 'NSC' },
  { t: 'cash', label: 'Cash' },
  { t: 'other', label: 'Other' },
];

export function InvestScreen({ db, update }: { db: DB; update: (fn: (d: DB) => DB) => void }) {
  const st = investState(db);
  const sum = useMemo(() => summarize(st), [st]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [sheet, setSheet] = useState<RowKind | 'add' | null>(null);
  const [pass, setPass] = useState('');
  const [hasPass, setHasPass] = useState(!!getPdfPass());
  const [form, setForm] = useState<{ name: string; type: ManualType; invested: string; current: string; grams: string; purity: '22K' | '24K' }>({ name: '', type: 'gold', invested: '', current: '', grams: '', purity: '24K' });
  const [npsValue, setNpsValue] = useState(st.nps?.valueP ? String(st.nps.valueP / 100) : '');

  async function run(force: boolean) {
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await refreshInvest(db, update, force);
      setMsg(r.msg);
    } catch (e: any) {
      setMsg(`Update nahi hua: ${e?.message || e}. Puraana data dikha rahe hain.`);
    }
    setBusy(false);
  }

  useEffect(() => {
    if (!st.lastRun) void run(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function savePass() {
    const v = pass.trim();
    if (!v) return;
    setPdfPass(v);
    setHasPass(true);
    setPass('');
    setMsg('Password saved. Refresh karo, FD receipt padh lega.');
  }

  function addManual() {
    const name = form.name.trim() || TYPES.find((x) => x.t === form.type)?.label || 'Holding';
    const investedP = Math.round((parseFloat(form.invested) || 0) * 100);
    const currentP = form.current.trim() ? Math.round((parseFloat(form.current) || 0) * 100) : undefined;
    const grams = form.type === 'gold' ? parseFloat(form.grams) || 0 : undefined;
    if (!investedP && !currentP && !grams) { setMsg('Kuch number daalo.'); return; }
    const m: InvManual = {
      id: `man|${Date.now()}`,
      name,
      type: form.type,
      investedP: investedP || currentP || 0,
      currentP,
      grams,
      purity: form.type === 'gold' ? form.purity : undefined,
      asOf: isoToday(),
    };
    update((d) => {
      const s = d.invest || emptyInvest();
      return { ...d, invest: { ...s, manual: [...s.manual, m] } };
    });
    setForm({ name: '', type: 'gold', invested: '', current: '', grams: '', purity: '24K' });
    setSheet(null);
    setMsg('Add ho gaya.');
  }

  function removeManual(id: string) {
    update((d) => {
      const s = d.invest || emptyInvest();
      return { ...d, invest: { ...s, manual: s.manual.filter((m) => m.id !== id) } };
    });
  }

  function saveNps() {
    const v = Math.round((parseFloat(npsValue) || 0) * 100);
    update((d) => {
      const s = d.invest || emptyInvest();
      return { ...d, invest: { ...s, nps: { ...(s.nps || {}), valueP: v || undefined, investedP: v || undefined, asOf: isoToday() } } };
    });
    setMsg(v ? 'NPS value saved.' : 'NPS value hata di.');
  }

  const rows = sum.rows;
  const shown = sheet && sheet !== 'add' ? rows.find((r) => r.kind === sheet) : null;

  return (
    <div className="screen">
      <div className="greet">Investments</div>
      <div className="sub">FD, mutual funds, stocks, NPS, gold — sab ek jagah</div>

      <div className="card hero" style={{ marginTop: 12 }}>
        <div className="stat-label">Total invested</div>
        <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: -0.5 }}>{R(sum.investedP)}</div>
        <div className="stat-row">
          <div>
            <div className="stat-label">Current value</div>
            <div className="stat-val">{R(sum.valueP)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="stat-label">Gain</div>
            <div className="stat-val" style={{ color: gainColor(sum.gainP) }}>{R(sum.gainP)} {P(sum.gainPct)}</div>
          </div>
        </div>
        <div className="sub" style={{ marginTop: 8 }}>
          {sum.asOn ? `As on ${sum.asOn}` : 'Abhi tak koi data nahi'}
          {sum.partial ? ` · ${sum.unpriced} holding ka price nahi mila, usme invested count hua` : ''}
        </div>
        {sum.xirrPct != null && <div className="sub">XIRR {sum.xirrPct.toFixed(1)}% a year</div>}
        <button className="btn-small" style={{ marginTop: 10 }} disabled={busy} onClick={() => void run(true)}>
          {busy ? 'Updating…' : 'Refresh'}
        </button>
      </div>

      {msg ? <div className="sub" style={{ margin: '0 4px 6px' }}>{msg}</div> : null}

      {rows.map((r) => (
        <RowLine key={r.kind} row={r} open={() => setSheet(r.kind)} />
      ))}

      <button className="btn-ghost" onClick={() => setSheet('add')}>+ Gold, PPF ya kuch aur add karo</button>

      {st.needPass && !hasPass && (
        <div className="card">
          <div className="card-title">FD receipt ka password</div>
          <div className="sub">Bank ka FD receipt PDF locked hota hai. SBM ka password: naam ke pehle 4 akshar (capital) + janm din aur mahina, jaise KAMA0410.</div>
          <input value={pass} onChange={(e) => setPass(e.target.value)} placeholder="KAMA0410" style={{ width: '100%', marginTop: 8, padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff' }} />
          <button className="btn-small" style={{ marginTop: 8 }} onClick={savePass}>Save</button>
        </div>
      )}

      {shown && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">{shown.label}</div>
            {shown.holdings.length === 0 && <div className="empty">Abhi kuch nahi. Refresh karo ya neeche se add karo.</div>}
            {shown.holdings.map((h) => <HoldingLine key={h.key} h={h} />)}
            {shown.kind === 'nps' && (
              <div style={{ marginTop: 12 }}>
                <div className="sub">NPS ki current value daal do (statement se).</div>
                <input value={npsValue} onChange={(e) => setNpsValue(e.target.value)} placeholder="jaise 4500" inputMode="decimal" style={{ width: '100%', marginTop: 8, padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff' }} />
                <button className="btn-small" style={{ marginTop: 8 }} onClick={saveNps}>Save</button>
              </div>
            )}
            {shown.kind === 'eq' && shown.holdings.some((h) => h.approx) && (
              <div className="sub" style={{ marginTop: 10 }}>Ye Dhan ka total hai. Har symbol alag dikhane ke liye demat statement chahiye, wo next build mein.</div>
            )}
            <button className="btn-ghost" onClick={() => setSheet(null)}>Band karo</button>
          </div>
        </div>
      )}

      {sheet === 'add' && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">Add a holding</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              {TYPES.map((t) => (
                <button key={t.t} className="chip" style={form.type === t.t ? { borderColor: '#c8f542', color: '#c8f542' } : undefined} onClick={() => setForm({ ...form, type: t.t })}>{t.label}</button>
              ))}
            </div>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Naam (jaise Sona, PPF account)" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff', marginBottom: 8 }} />
            <input value={form.invested} onChange={(e) => setForm({ ...form, invested: e.target.value })} placeholder="Kitna daala (Rs)" inputMode="decimal" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff', marginBottom: 8 }} />
            {form.type === 'gold' ? (
              <>
                <input value={form.grams} onChange={(e) => setForm({ ...form, grams: e.target.value })} placeholder="Gram" inputMode="decimal" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff', marginBottom: 8 }} />
                <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                  {(['22K', '24K'] as const).map((p) => (
                    <button key={p} className="chip" style={form.purity === p ? { borderColor: '#c8f542', color: '#c8f542' } : undefined} onClick={() => setForm({ ...form, purity: p })}>{p}</button>
                  ))}
                </div>
              </>
            ) : (
              <input value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} placeholder="Aaj ki value (Rs) — optional" inputMode="decimal" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff', marginBottom: 8 }} />
            )}
            <button className="btn-primary" onClick={addManual}>Add</button>
            <button className="btn-ghost" onClick={() => setSheet(null)}>Cancel</button>
          </div>
        </div>
      )}

      {(st.manual.length > 0 || st.lots.length > 0 || st.fds.length > 0) && (
        <div className="sub" style={{ marginTop: 14, textAlign: 'center' }}>
          {st.lots.length} allotment{st.lots.length === 1 ? '' : 's'} · {st.fds.length} FD · {st.manual.length} manual
        </div>
      )}
      {st.manual.length > 0 && (
        <div style={{ marginTop: 6 }}>
          {st.manual.map((m) => (
            <button key={m.id} className="btn-ghost" onClick={() => removeManual(m.id)}>Remove {m.name}</button>
          ))}
        </div>
      )}
    </div>
  );
}
