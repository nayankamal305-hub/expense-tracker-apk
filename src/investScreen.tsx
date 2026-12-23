import { useEffect, useMemo, useState } from 'react';
import { DB } from './types';
import { fmtINR } from './store';
import { Holding, InvManual, InvRow, ManualType, RowKind, casStaleDays, isoToday, summarize, emptyInvest } from './invest';
import { getPan, getPdfPass, investState, refreshInvest, setPan, setPdfPass } from './investFetch';

const R = (paise: number | null | undefined) => (paise == null ? '—' : fmtINR(paise / 100));
const P = (pctv: number | null | undefined) => (pctv == null ? '' : `${pctv >= 0 ? '+' : ''}${pctv.toFixed(2)}%`);

function gainColor(v: number | null | undefined) {
  if (v == null || v === 0) return '#9a9a9a';
  return v > 0 ? '#2ed573' : '#ff6b81';
}

type Action = 'pan' | 'pass' | 'add' | 'addnps' | 'refresh';

function RowLine({ row, open, empty, onAction }: { row: InvRow; open: () => void; empty: { text: string; action: Action; btn: string } | null; onAction: (a: Action) => void }) {
  return (
    <div className="card" onClick={empty ? undefined : open} style={{ cursor: empty ? 'default' : 'pointer', opacity: empty ? 0.7 : 1, margin: '8px 0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{row.label}</div>
          <div className="sub" style={{ marginTop: 2 }}>
            {empty ? empty.text : `${row.holdings.length} ${row.holdings.length === 1 ? 'holding' : 'holdings'} · in ${R(row.investedP)}`}
          </div>
        </div>
        <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>{empty ? '—' : R(row.valueP)}</div>
          {!empty && <div style={{ fontSize: 12, fontWeight: 700, color: gainColor(row.gainP) }}>{P(row.gainPct)}</div>}
        </div>
      </div>
      {empty && (
        <button
          className="btn-small"
          style={{ marginTop: 8 }}
          onClick={(e) => { e.stopPropagation(); onAction(empty.action); }}
        >
          {empty.btn}
        </button>
      )}
    </div>
  );
}

function HoldingLine({ h, onEdit, onRemove }: { h: Holding; onEdit?: () => void; onRemove?: () => void }) {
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
          {(onEdit || onRemove) && (
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {onEdit && <button className="btn-small" onClick={onEdit}>Badlo</button>}
              {onRemove && <button className="btn-ghost" onClick={onRemove}>Hatao</button>}
            </div>
          )}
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

const FD_HINT: Record<string, string> = {
  SBM: 'SBM ka password: naam ke pehle 4 akshar capital + janm din-mahina (DDMM). Kamal Nayan, 04 October ho to KAMA0410.',
};

export function InvestScreen({ db, update }: { db: DB; update: (fn: (d: DB) => DB) => void }) {
  const st = investState(db);
  const sum = useMemo(() => summarize(st), [st]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [sheet, setSheet] = useState<RowKind | 'add' | 'pan' | null>(null);
  const [pass, setPass] = useState('');
  const [panInput, setPanInput] = useState(getPan());
  const [hasPass, setHasPass] = useState(!!getPdfPass());
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<{ name: string; type: ManualType; invested: string; current: string; grams: string; purity: '22K' | '24K' }>({ name: '', type: 'gold', invested: '', current: '', grams: '', purity: '24K' });
  const [npsInv, setNpsInv] = useState(st.nps?.investedP ? String(st.nps.investedP / 100) : '');
  const [npsValue, setNpsValue] = useState(st.nps?.valueP ? String(st.nps.valueP / 100) : '');

  const needPan = st.needPan ?? !getPan();
  const needPass = !!st.needPass || !!st.lockedBanks?.length;
  const casAge = st.casAt ? casStaleDays(st.casAt) : null;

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
    /* first open after install: fetch quietly. The first open after a PAN is saved is fetched even when
       today's run already happened, or the 6-hour guard would skip it and the tab would stay empty. */
    if (!st.lastRun) void run(false);
    else if (getPan() && !st.casAt) void run(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function savePan() {
    const v = panInput.trim().toUpperCase();
    if (v.length !== 10) { setMsg('PAN 10 akshar ka hota hai, jaise ABCDE1234F.'); return; }
    setPan(v);
    setMsg('PAN save ho gaya (sirf is phone par). Ab data laa raha hoon…');
    setSheet(null);
    void run(true);
  }

  function savePass() {
    const v = pass.trim();
    if (!v) return;
    setPdfPass(v);
    setHasPass(true);
    setPass('');
    setMsg('Password saved. Ab Refresh dabao, FD receipt padh lega.');
  }

  function openAdd(type?: ManualType) {
    setEditId(null);
    setForm({ name: '', type: type || 'gold', invested: '', current: '', grams: '', purity: '24K' });
    setSheet('add');
  }

  function openEdit(m: InvManual) {
    setEditId(m.id);
    setForm({
      name: m.name,
      type: m.type,
      invested: m.investedP ? String(m.investedP / 100) : '',
      current: m.currentP ? String(m.currentP / 100) : '',
      grams: m.grams ? String(m.grams) : '',
      purity: m.purity || '24K',
    });
    setSheet('add');
  }

  function addManual() {
    const name = form.name.trim() || TYPES.find((x) => x.t === form.type)?.label || 'Holding';
    const investedP = Math.round((parseFloat(form.invested) || 0) * 100);
    const currentP = form.current.trim() ? Math.round((parseFloat(form.current) || 0) * 100) : undefined;
    const grams = form.type === 'gold' ? parseFloat(form.grams) || 0 : undefined;
    if (!investedP && !currentP && !grams) { setMsg('Kuch number daalo.'); return; }
    const base: InvManual = {
      id: editId || `man|${Date.now()}`,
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
      const manual = editId ? s.manual.map((m) => (m.id === editId ? base : m)) : [...s.manual, base];
      return { ...d, invest: { ...s, manual } };
    });
    setForm({ name: '', type: 'gold', invested: '', current: '', grams: '', purity: '24K' });
    setEditId(null);
    setSheet(null);
    setMsg(editId ? 'Badal diya.' : 'Add ho gaya.');
  }

  function removeManual(id: string) {
    update((d) => {
      const s = d.invest || emptyInvest();
      return { ...d, invest: { ...s, manual: s.manual.filter((m) => m.id !== id) } };
    });
  }

  function saveNps() {
    const invP = Math.round((parseFloat(npsInv) || 0) * 100);
    const valP = Math.round((parseFloat(npsValue) || 0) * 100);
    if (!invP && !valP) { setMsg('NPS ka invested ya value daalo.'); return; }
    update((d) => {
      const s = d.invest || emptyInvest();
      return { ...d, invest: { ...s, nps: { ...(s.nps || {}), valueP: valP || invP, investedP: invP || valP, asOf: isoToday() } } };
    });
    setMsg('NPS save ho gaya.');
  }

  const rows = sum.rows;
  const shown = sheet && sheet !== 'add' && sheet !== 'pan' ? rows.find((r) => r.kind === sheet) : null;

  function emptyFor(kind: RowKind): { text: string; action: Action; btn: string } | null {
    const row = rows.find((r) => r.kind === kind);
    if (!row || row.holdings.length) return null;
    if (kind === 'mf') {
      if (needPan) return { text: 'CDSL statement se aata hai — pehle PAN daalo', action: 'pan', btn: 'PAN daalo' };
      return { text: st.casAt ? `CDSL statement ${st.casAt} mein koi MF nahi mila` : 'Abhi koi MF nahi mila', action: 'refresh', btn: 'Refresh' };
    }
    if (kind === 'eq') {
      if (needPan) return { text: 'Demat holdings ke liye PAN chahiye (CDSL statement)', action: 'pan', btn: 'PAN daalo' };
      if (!st.casAt) return { text: 'CDSL statement mail mein nahi mila — Refresh dabao', action: 'refresh', btn: 'Refresh' };
      return { text: `Statement ${st.casAt} mein koi stock ya ETF nahi mila`, action: 'refresh', btn: 'Refresh' };
    }
    if (kind === 'fd') {
      if (needPass) return { text: `FD receipt locked hai${st.lockedBanks?.length ? ' (' + st.lockedBanks.join(', ') + ')' : ''} — password daalo`, action: 'pass', btn: 'Password daalo' };
      return { text: 'Abhi koi FD receipt nahi mila', action: 'refresh', btn: 'Refresh' };
    }
    if (kind === 'nps') return { text: 'NPS ki value daalo', action: 'addnps', btn: 'NPS add karo' };
    if (kind === 'gold') return { text: 'Gold add karo (gram + kitna daala)', action: 'add', btn: '+ Gold add karo' };
    return { text: 'PPF, RD, NSC, cash — kuch bhi add karo', action: 'add', btn: '+ Add karo' };
  }

  function onAction(a: Action) {
    if (a === 'pan') setSheet('pan');
    else if (a === 'pass') setSheet('fd');
    else if (a === 'addnps') setSheet('nps');
    else if (a === 'add') openAdd();
    else void run(true);
  }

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

      {casAge != null && casAge > 45 && (
        <div className="card" style={{ borderColor: '#6b5b1f' }}>
          <div className="card-title">Demat units purane hain</div>
          <div className="sub">
            CDSL statement {st.casAt} ka hai ({casAge} din purana). Units usi din ke hain — uske baad kharida ya becha hua
            isme nahi hai. Naya CAS mail aate hi apne aap update ho jayega.
          </div>
        </div>
      )}

      {rows.map((r) => (
        <RowLine key={r.kind} row={r} open={() => setSheet(r.kind)} empty={emptyFor(r.kind)} onAction={onAction} />
      ))}

      <button className="btn-ghost" onClick={() => openAdd()}>+ Gold, PPF ya kuch aur add karo</button>

      <div className="card">
        <div className="card-title">PAN — demat statement ke liye</div>
        <div className="sub">
          {getPan() ? `PAN saved: ${getPan().slice(0, 2)}••••••${getPan().slice(-2)}` : 'PAN daalo to CDSL statement khulega aur har stock/ETF alag dikhega.'}
          {' '}PAN sirf is phone par rehta hai, backup file mein nahi jaata.
        </div>
        <input
          value={panInput}
          onChange={(e) => setPanInput(e.target.value.toUpperCase())}
          placeholder="ABCDE1234F"
          autoCapitalize="characters"
          style={{ width: '100%', marginTop: 8, padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff' }}
        />
        <button className="btn-small" style={{ marginTop: 8 }} onClick={savePan}>PAN save karo</button>
      </div>

      {(needPass || !hasPass) && (
        <div className="card">
          <div className="card-title">FD receipt ka password</div>
          <div className="sub">
            {(st.lockedBanks || []).map((b) => FD_HINT[b] || `${b}: bank ne jo password bheja ho wahi daalo.`).join(' ')}
            {!(st.lockedBanks || []).length ? 'Bank ka FD receipt PDF locked hota hai. SBM ka password: naam ke pehle 4 akshar (capital) + janm din aur mahina, jaise KAMA0410.' : ''}
          </div>
          <input value={pass} onChange={(e) => setPass(e.target.value)} placeholder="KAMA0410" style={{ width: '100%', marginTop: 8, padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff' }} />
          <button className="btn-small" style={{ marginTop: 8 }} onClick={savePass}>Save</button>
        </div>
      )}

      {shown && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">{shown.label}</div>
            {shown.holdings.length === 0 && (() => {
              const e = emptyFor(shown.kind);
              return (
                <div className="empty">
                  {e ? e.text : 'Abhi kuch nahi.'}
                  {e && <div style={{ marginTop: 8 }}><button className="btn-small" onClick={() => onAction(e.action)}>{e.btn}</button></div>}
                </div>
              );
            })()}
            {shown.holdings.map((h) => {
              const m = (st.manual || []).find((x) => x.id === h.key);
              return (
                <HoldingLine
                  key={h.key}
                  h={h}
                  onEdit={m ? () => openEdit(m) : undefined}
                  onRemove={m ? () => removeManual(m.id) : undefined}
                />
              );
            })}
            {shown.kind === 'nps' && (
              <div style={{ marginTop: 12 }}>
                <div className="sub">NPS ki value statement se daalo.</div>
                <input value={npsInv} onChange={(e) => setNpsInv(e.target.value)} placeholder="Kitna daala (Rs)" inputMode="decimal" style={{ width: '100%', marginTop: 8, padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff' }} />
                <input value={npsValue} onChange={(e) => setNpsValue(e.target.value)} placeholder="Aaj ki value (Rs)" inputMode="decimal" style={{ width: '100%', marginTop: 8, padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff' }} />
                <button className="btn-small" style={{ marginTop: 8 }} onClick={saveNps}>Save</button>
              </div>
            )}
            {shown.kind === 'eq' && shown.holdings.some((h) => h.approx) && (
              <div className="sub" style={{ marginTop: 10 }}>Ye Dhan ka total hai. PAN daalo to har symbol alag dikhega.</div>
            )}
            {shown.kind === 'eq' && !shown.holdings.some((h) => h.approx) && shown.holdings.length > 0 && (
              <div className="sub" style={{ marginTop: 10 }}>Units CDSL statement {st.casAt || ''} ke hain, price aaj ka.</div>
            )}
            <button className="btn-ghost" onClick={() => setSheet(null)}>Band karo</button>
          </div>
        </div>
      )}

      {sheet === 'pan' && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">PAN daalo</div>
            <div className="sub">CDSL statement (jo Dhan aur Groww ke holdings dikhata hai) PAN se khulta hai. PAN sirf is phone par rehta hai.</div>
            <input value={panInput} onChange={(e) => setPanInput(e.target.value.toUpperCase())} placeholder="ABCDE1234F" autoCapitalize="characters" style={{ width: '100%', marginTop: 10, padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff' }} />
            <button className="btn-primary" style={{ marginTop: 10 }} onClick={savePan}>Save</button>
            <button className="btn-ghost" onClick={() => setSheet(null)}>Cancel</button>
          </div>
        </div>
      )}

      {sheet === 'add' && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">{editId ? 'Holding badlo' : 'Add a holding'}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              {TYPES.map((t) => (
                <button key={t.t} className="chip" style={form.type === t.t ? { borderColor: '#c8f542', color: '#c8f542' } : undefined} onClick={() => setForm({ ...form, type: t.t })}>{t.label}</button>
              ))}
            </div>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Naam (jaise Sona, PPF account)" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff', marginBottom: 8 }} />
            <input value={form.invested} onChange={(e) => setForm({ ...form, invested: e.target.value })} placeholder="Kitna daala (Rs)" inputMode="decimal" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff', marginBottom: 8 }} />
            {form.type === 'gold' && (
              <>
                <input value={form.grams} onChange={(e) => setForm({ ...form, grams: e.target.value })} placeholder="Gram" inputMode="decimal" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff', marginBottom: 8 }} />
                <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                  {(['22K', '24K'] as const).map((p) => (
                    <button key={p} className="chip" style={form.purity === p ? { borderColor: '#c8f542', color: '#c8f542' } : undefined} onClick={() => setForm({ ...form, purity: p })}>{p}</button>
                  ))}
                </div>
              </>
            )}
            <input value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} placeholder={form.type === 'gold' ? 'Aaj ki value (Rs) — optional, khaali chhodo to gold rate se' : 'Aaj ki value (Rs) — optional'} inputMode="decimal" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #2c2c2c', background: '#101412', color: '#fff', marginBottom: 8 }} />
            <button className="btn-primary" onClick={addManual}>{editId ? 'Save' : 'Add'}</button>
            <button className="btn-ghost" onClick={() => { setSheet(null); setEditId(null); }}>Cancel</button>
          </div>
        </div>
      )}

      {(st.lastSteps || []).length > 0 && (
        <div className="card">
          <div className="card-title">Pichhli fetch</div>
          <div className="sub" style={{ whiteSpace: 'pre-wrap' }}>{(st.lastSteps || []).join('\n')}</div>
          <div className="sub" style={{ marginTop: 6 }}>
            {st.lastRun ? 'Kab: ' + new Date(st.lastRun).toLocaleString() : ''}
          </div>
        </div>
      )}

      {(st.manual.length > 0 || st.lots.length > 0 || st.fds.length > 0 || (st.demat || []).length > 0) && (
        <div className="sub" style={{ marginTop: 14, textAlign: 'center' }}>
          {(st.demat || []).length} demat · {st.mfH?.length || st.lots.length} MF · {st.fds.length} FD · {st.manual.length} manual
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
