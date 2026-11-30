import { useMemo, useState } from 'react';
import { DB } from './types';
import { fmtINR } from './store';
import { summarize, AcctSummary } from './accounts';

export function AutoAccountsScreen({ db, back }: { db: DB; back: () => void }) {
  const list = useMemo(() => summarize(db.txns), [db.txns]);
  const [sel, setSel] = useState<string | null>(null);
  const cur = list.find((a) => a.key === sel) || null;
  if (cur) return <AcctDetail a={cur} back={() => setSel(null)} />;
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Accounts &amp; cards</div>
      <div className="sub">Found automatically from your bank SMS and emails (one account per bank, each credit card on its own). Tap one for details.</div>
      {list.length === 0 && <div className="empty">No account or card found yet. They appear as soon as a transaction mentions one, e.g. "A/c XX1234" or "card xx8094".</div>}
      {list.map((a) => (
        <div key={a.key} className="card" onClick={() => setSel(a.key)} style={{ cursor: 'pointer' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 700 }}>{a.kind === 'card' ? '💳' : '🏦'} {a.label}{a.digits && a.digits.length && a.kind === 'account' && !/••/.test(a.label) ? <span className="sub"> · ending {a.digits.join(', ')}</span> : null}</div>
            <div className="sub">{a.count} txns ›</div>
          </div>
          <div className="stat-row" style={{ marginTop: 6 }}>
            <div><div className="stat-label">Total spent</div><div className="stat-val">{fmtINR(a.spent)}</div></div>
            <div><div className="stat-label">Total received</div><div className="stat-val" style={{ color: 'var(--pos)' }}>{fmtINR(a.received)}</div></div>
          </div>
          <div className="sub" style={{ marginTop: 4 }}>Net {fmtINR(a.received - a.spent)} · this month: spent {fmtINR(a.spentMonth)}, received {fmtINR(a.receivedMonth)}</div>
          <div className="stat-row" style={{ display: 'none' }}>
            <div><div className="stat-label">Spent (month)</div><div className="stat-val">{fmtINR(a.spentMonth)}</div></div>
            <div><div className="stat-label">Received (month)</div><div className="stat-val" style={{ color: 'var(--pos)' }}>{fmtINR(a.receivedMonth)}</div></div>
          </div>
        </div>
      ))}
    </div>
  );
}

function AcctDetail({ a, back }: { a: AcctSummary; back: () => void }) {
  const max = Math.max(1, ...a.trend.map((t) => t.spent));
  const mn = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short' });
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">{a.label}</div>
      {a.digits && a.digits.length > 0 && <div className="sub">One account per bank and one entry per credit card. Digits seen: {a.digits.join(', ')}</div>}
      <div className="card">
        <div className="stat-row">
          <div><div className="stat-label">Spent</div><div className="stat-val">{fmtINR(a.spent)}</div></div>
          <div><div className="stat-label">Received</div><div className="stat-val" style={{ color: 'var(--pos)' }}>{fmtINR(a.received)}</div></div>
          <div><div className="stat-label">Transactions</div><div className="stat-val">{a.count}</div></div>
        </div>
        <div className="sub" style={{ marginTop: 6 }}>This month: spent {fmtINR(a.spentMonth)}, received {fmtINR(a.receivedMonth)}, {a.countMonth} transactions.</div>
      </div>
      <div className="card">
        <div className="card-title">Spending, last 6 months</div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 110, marginTop: 8 }}>
          {a.trend.map((t) => (
            <div key={t.month} style={{ flex: 1, textAlign: 'center' }}>
              <div title={fmtINR(t.spent)} style={{ height: Math.max(3, (t.spent / max) * 80), background: 'var(--accent)', borderRadius: 4 }} />
              <div className="sub" style={{ fontSize: 10 }}>{mn(t.month)}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="card">
        <div className="card-title">Top payees</div>
        {a.top.length === 0 && <div className="sub">No spending yet.</div>}
        {a.top.map((p) => (
          <div key={p.name} className="kv"><span>{p.name} <span className="sub">· {p.n}x</span></span><b>{fmtINR(p.amount)}</b></div>
        ))}
      </div>
      <div className="card">
        <div className="card-title">Latest</div>
        {a.recent.map((t) => (
          <div key={t.id} className="kv"><span>{t.merchant} <span className="sub">· {t.date}</span></span><b style={{ color: t.kind === 'income' ? 'var(--pos)' : undefined }}>{t.kind === 'income' ? '+' : '-'}{fmtINR(t.amount)}</b></div>
        ))}
      </div>
    </div>
  );
}
