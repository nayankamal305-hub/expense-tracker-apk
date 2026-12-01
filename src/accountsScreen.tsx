import { useMemo, useState } from 'react';
import { DB } from './types';
import { fmtINR, periodRange, periodLabel, shiftPeriod, todayStr } from './store';
import { summarize, AcctSummary, acctOf, assignAccounts, acctPeriodStats, AcctPeriodStats } from './accounts';
import type { Period, Txn } from './types';

function PeriodBar({ period, setPeriod, anchor, setAnchor }: { period: Period; setPeriod: (p: Period) => void; anchor: string; setAnchor: (a: string) => void }) {
  return (
    <>
      <div className="seg">
        {(['month', 'quarter', 'year', 'all'] as Period[]).map((p) => <button key={p} className={period === p ? 'seg-on' : ''} onClick={() => setPeriod(p)}>{p === 'all' ? 'All time' : p[0].toUpperCase() + p.slice(1)}</button>)}
      </div>
      {period !== 'all' && (
        <div className="period-nav">
          <button onClick={() => setAnchor(shiftPeriod(anchor, period as 'month' | 'quarter' | 'year', -1))}>‹</button>
          <span>{periodLabel(period, anchor)}</span>
          <button onClick={() => setAnchor(shiftPeriod(anchor, period as 'month' | 'quarter' | 'year', 1))}>›</button>
        </div>
      )}
    </>
  );
}

export function AutoAccountsScreen({ db, back, update }: { db: DB; back: () => void; update?: (fn: (d: DB) => DB) => void }) {
  const prefs = db.acctPrefs || {};
  const list = useMemo(() => summarize(db.txns, prefs), [db.txns, db.acctPrefs]);
  const hiddenList = useMemo(() => { const all = summarize(db.txns, Object.fromEntries(Object.entries(prefs).map(([k, v]) => [k, { ...v, hidden: false }]))); return all.filter((a) => prefs[a.key]?.hidden); }, [db.txns, db.acctPrefs]);
  const setPref = (key: string, p: { name?: string; hidden?: boolean; mergeInto?: string } | null) => update?.((d) => { const m = { ...(d.acctPrefs || {}) }; if (p) m[key] = { ...(m[key] || {}), ...p }; else delete m[key]; return { ...d, acctPrefs: m }; });
  const [sel, setSel] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>('month');
  const [anchor, setAnchor] = useState(todayStr());
  const [from, to] = useMemo(() => periodRange(period, anchor, db), [period, anchor, db.txns]);
  const byKey = useMemo(() => { const asg = assignAccounts(db.txns, prefs); const m = new Map<string, Txn[]>(); for (const t of db.txns) { const x = asg.get(t.id); if (!x) continue; const l = m.get(x.key) || []; l.push(t); m.set(x.key, l); } return m; }, [db.txns, db.acctPrefs]);
  const stats = useMemo(() => { const m = new Map<string, AcctPeriodStats>(); for (const a of list) m.set(a.key, acctPeriodStats(byKey.get(a.key) || [], from, to, period)); return m; }, [list, byKey, from, to, period]);
  const cur = list.find((a) => a.key === sel) || null;
  if (cur) return <AcctDetail a={cur} st={stats.get(cur.key)!} bar={<PeriodBar period={period} setPeriod={setPeriod} anchor={anchor} setAnchor={setAnchor} />} periodText={periodLabel(period, anchor)} period={period} others={list.filter((x) => x.key !== cur.key)} prefs={prefs} setPref={setPref} canEdit={!!update} back={() => setSel(null)} />;
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Accounts &amp; cards</div>
      <div className="sub">Found automatically from your bank SMS and emails (one account per bank, each credit card on its own). Tap one for details.</div>
      <PeriodBar period={period} setPeriod={setPeriod} anchor={anchor} setAnchor={setAnchor} />
      {list.length === 0 && <div className="empty">No account or card found yet. They appear as soon as a transaction mentions one, e.g. "A/c XX1234" or "card xx8094".</div>}
      {list.map((a) => (
        <div key={a.key} className="card" onClick={() => setSel(a.key)} style={{ cursor: 'pointer' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 700 }}>{a.kind === 'card' ? '💳' : '🏦'} {a.label}{a.digits && a.digits.length && a.kind === 'account' && !/••/.test(a.label) ? <span className="sub"> · ending {a.digits.join(', ')}</span> : null}</div>
            <div className="sub">{stats.get(a.key)!.count} txns ›</div>
          </div>
          {(() => { const st = stats.get(a.key)!; return (<>
          <div className="stat-row" style={{ marginTop: 6 }}>
            <div><div className="stat-label">Spent</div><div className="stat-val">{fmtINR(st.spent)}</div></div>
            <div><div className="stat-label">Received</div><div className="stat-val" style={{ color: 'var(--pos)' }}>{fmtINR(st.received)}</div></div>
          </div>
          <div className="sub" style={{ marginTop: 4 }}>{periodLabel(period, anchor)} · {st.count} txn{st.count === 1 ? '' : 's'} · Net {fmtINR(st.received - st.spent)}</div>
          </>); })()}
        </div>
      ))}
      {hiddenList.length > 0 && (
        <div className="card">
          <div className="card-title">Hidden</div>
          {hiddenList.map((a) => <div key={a.key} className="kv"><span>{a.label}</span><button className="btn-small" onClick={() => setPref(a.key, { hidden: false })}>Show again</button></div>)}
        </div>
      )}
      {Object.entries(prefs).some(([, v]) => v.mergeInto || v.name) && (
        <div className="card">
          <div className="card-title">Your edits</div>
          {Object.entries(prefs).filter(([, v]) => v.mergeInto || v.name).map(([k, v]) => <div key={k} className="kv"><span className="sub">{k.replace(/\|/g, ' ')}{v.name ? ` renamed "${v.name}"` : ''}{v.mergeInto ? ` merged into ${v.mergeInto.replace(/\|/g, ' ')}` : ''}</span><button className="btn-small" onClick={() => setPref(k, null)}>Undo</button></div>)}
        </div>
      )}
    </div>
  );
}

function AcctDetail({ st, bar, periodText, period, a, back, others, prefs, setPref, canEdit }: { st: AcctPeriodStats; bar: React.ReactNode; periodText: string; period: Period; a: AcctSummary; back: () => void; others: AcctSummary[]; prefs: NonNullable<DB['acctPrefs']>; setPref: (k: string, p: { name?: string; hidden?: boolean; mergeInto?: string } | null) => void; canEdit: boolean }) {
  const [name, setName] = useState(prefs[a.key]?.name || '');
  const [msg, setMsg] = useState('');
  const [mergeTo, setMergeTo] = useState('');
  const [lim, setLim] = useState(15);
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">{a.label}</div>
      {a.digits && a.digits.length > 0 && <div className="sub">One account per bank and one entry per credit card. Digits seen: {a.digits.join(', ')}</div>}
      {bar}
      <div className="card">
        <div className="card-title">{periodText}</div>
        <div className="stat-row">
          <div><div className="stat-label">Spent</div><div className="stat-val">{fmtINR(st.spent)}</div></div>
          <div><div className="stat-label">Received</div><div className="stat-val" style={{ color: 'var(--pos)' }}>{fmtINR(st.received)}</div></div>
          <div><div className="stat-label">Transactions</div><div className="stat-val">{st.count}</div></div>
        </div>
        <div className="sub" style={{ marginTop: 6 }}>Net {fmtINR(st.received - st.spent)}. All time on this account: spent {fmtINR(a.spent)}, received {fmtINR(a.received)}, {a.count} transactions.</div>
      </div>
      <div className="card">
        <div className="card-title">Spent and received, {period === 'month' ? 'by day' : 'by ' + (st.buckets.length && /^\d{4}$/.test(st.buckets[0].label) ? 'year' : 'month')}</div>
        {st.buckets.length === 0 && <div className="sub">Nothing in this period.</div>}
        {st.buckets.length > 0 && (() => { const mx = Math.max(1, ...st.buckets.map((x) => Math.max(x.spent, x.received))); return (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 120, marginTop: 8, minWidth: st.buckets.length > 12 ? st.buckets.length * 26 : undefined }}>
              {st.buckets.map((t) => (
                <div key={t.label} style={{ flex: 1, textAlign: 'center', minWidth: 18 }}>
                  <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 2, height: 90 }}>
                    <div title={'Spent ' + fmtINR(t.spent)} style={{ width: '45%', height: Math.max(t.spent > 0 ? 3 : 0, (t.spent / mx) * 88), background: 'var(--neg)', borderRadius: 3 }} />
                    <div title={'Received ' + fmtINR(t.received)} style={{ width: '45%', height: Math.max(t.received > 0 ? 3 : 0, (t.received / mx) * 88), background: 'var(--pos)', borderRadius: 3 }} />
                  </div>
                  <div className="sub" style={{ fontSize: 10 }}>{t.label}</div>
                </div>
              ))}
            </div>
          </div>); })()}
        <div className="sub">Red is spent, green is received.</div>
      </div>
      <div className="card">
        <div className="card-title">Top payees · {periodText}</div>
        {st.top.length === 0 && <div className="sub">No spending in this period.</div>}
        {st.top.map((p) => (
          <div key={p.name} className="kv"><span>{p.name} <span className="sub">· {p.n}x</span></span><b>{fmtINR(p.amount)}</b></div>
        ))}
      </div>
      {canEdit && (
        <div className="card">
          <div className="card-title">Edit</div>
          <input className="input" placeholder="Name (e.g. Salary account)" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          <button className="btn-small" onClick={() => { setPref(a.key, { name: name.trim() || undefined }); setMsg(name.trim() ? 'Renamed.' : 'Name reset.'); }}>Save name</button>
          {others.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div className="sub">Merge into another account or card. All its transactions then count under that one. You can undo it from the list.</div>
              <select className="input" value={mergeTo} onChange={(e) => setMergeTo(e.target.value)}>
                <option value="">Choose account…</option>
                {others.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
              <button className="btn-small" disabled={!mergeTo} onClick={() => { if (confirm('Merge this into the chosen account? No transaction is deleted.')) { setPref(a.key, { mergeInto: mergeTo }); back(); } }}>Merge</button>
            </div>
          )}
          <div style={{ marginTop: 10 }}>
            <div className="sub">Delete removes it from this list only. Your transactions are not deleted, and you can show it again from the Hidden section.</div>
            <button className="btn-small" style={{ color: 'var(--neg)' }} onClick={() => { if (confirm('Remove this account from the list? Transactions stay.')) { setPref(a.key, { hidden: true }); back(); } }}>Delete account</button>
          </div>
          {msg && <div className="sub" style={{ marginTop: 6 }}>{msg}</div>}
        </div>
      )}
      <div className="card">
        <div className="card-title">Transactions · {periodText}</div>
        {st.rows.length === 0 && <div className="sub">Nothing in this period.</div>}
        {st.rows.slice(0, lim).map((t) => (
          <div key={t.id} className="kv"><span>{t.merchant} <span className="sub">· {t.date}</span></span><b style={{ color: t.kind === 'income' ? 'var(--pos)' : undefined }}>{t.kind === 'income' ? '+' : '-'}{fmtINR(t.amount)}</b></div>
        ))}
        {st.rows.length > 15 && <button className="btn-small btn-wide" onClick={() => setLim(lim > 15 ? 15 : st.rows.length)}>{lim > 15 ? 'Show less' : `Show more (${st.rows.length - 15} more)`}</button>}
      </div>
    </div>
  );
}
