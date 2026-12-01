import { useMemo, useState } from 'react';
import { DB } from './types';
import { fmtINR, todayStr } from './store';
import { detectAutopays, AutoPay } from './autopay';

const fmtD = (s: string) => new Date(s + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const ord = (n: number) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const every = (a: AutoPay) => (a.stepMonths === 0 ? `every ${WD[a.day]}` : a.stepMonths === 1 ? `on the ${ord(a.day)} of every month` : a.stepMonths === 3 ? `every 3 months, around the ${ord(a.day)}` : `once a year, around the ${ord(a.day)}`);

export function AutopayScreen({ db, back }: { db: DB; back: () => void }) {
  const today = todayStr();
  const list = useMemo(() => detectAutopays(db.txns, today), [db.txns, today]);
  const running = list.filter((a) => a.running); const stopped = list.filter((a) => !a.running);
  const conf = running.filter((a) => a.kind === 'confirmed').length;
  const [open, setOpen] = useState<string | null>(null);
  const [showStopped, setShowStopped] = useState(false);
  const monthly = running.filter((a) => a.stepMonths === 1).reduce((s, a) => s + a.amount, 0);
  const card = (a: AutoPay) => (
    <div key={a.key} className="card" onClick={() => setOpen(open === a.key ? null : a.key)} style={{ cursor: 'pointer' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontWeight: 700 }}>{a.name}</div>
        <div style={{ fontWeight: 700 }}>{fmtINR(a.amount)}{a.amountVaries ? '*' : ''}</div>
      </div>
      <div className="sub">{every(a)} · {a.kind === 'confirmed' ? 'AutoPay named in the alert' : 'Pattern, not confirmed as AutoPay'}</div>
      {a.running && a.next ? <div style={{ marginTop: 4 }}>Next debit: <b>{fmtD(a.next)}</b> <span className="sub">(expected, worked out from the last debit)</span></div> : <div className="sub" style={{ marginTop: 4 }}>No debit for a while, so no next date.</div>}
      <div className="sub">Last debit {fmtD(a.last)} · seen {a.count} time{a.count === 1 ? '' : 's'}</div>
      {open === a.key && (
        <div style={{ marginTop: 6 }}>
          <div className="card-title">Recent debits</div>
          {a.dates.map((d) => <div key={d} className="kv"><span>{fmtD(d)}</span></div>)}
          {a.amountVaries && <div className="sub">* Amount changes between debits. Shown: the latest.</div>}
        </div>
      )}
    </div>
  );
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">AutoPay</div>
      <div className="card">
        <div className="card-title">Summary</div>
        <div className="stat-row">
          <div><div className="stat-label">Running</div><div className="stat-val">{running.length}</div></div>
          <div><div className="stat-label">Named AutoPay</div><div className="stat-val">{conf}</div></div>
          <div><div className="stat-label">Monthly total</div><div className="stat-val">{fmtINR(monthly)}</div></div>
        </div>
        <div className="sub" style={{ marginTop: 6 }}>Found only from your real SMS, emails and imported rows. "Named AutoPay" means the bank text says AutoPay, auto-debit, mandate, NACH or standing instruction. The rest repeat on the same day each month with a similar amount, so they are a good guess, not proof. Next dates are expected dates, not bank confirmations.</div>
      </div>
      {running.length === 0 && <div className="empty">No running AutoPay found yet. It shows up here after a debit alert that says AutoPay or auto-debit, or a payee that repeats monthly on the same day.</div>}
      {running.map(card)}
      {stopped.length > 0 && (
        <>
          <button className="btn-small btn-wide" onClick={() => setShowStopped(!showStopped)}>{showStopped ? 'Hide' : 'Show'} not seen lately ({stopped.length})</button>
          {showStopped && stopped.map(card)}
        </>
      )}
    </div>
  );
}
