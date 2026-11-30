import { useEffect, useState } from 'react';
import { DB } from './types';
import { fmtINR } from './store';
import { findIncomeFixes, applyIncomeFixes, rederiveNames, applyRederived } from './repairLogic';

export function RepairScreen({ db, update, back }: { db: DB; update: (fn: (d: DB) => DB) => void; back: () => void }) {
  const [fixes, setFixes] = useState<ReturnType<typeof findIncomeFixes> | null>(null);
  useEffect(() => { const id = setTimeout(() => setFixes(findIncomeFixes(db)), 40); return () => clearTimeout(id); }, []); // screen opens at once, the check runs right after
  const [off, setOff] = useState<Set<string>>(new Set());
  const [done, setDone] = useState('');
  const [allMsg, setAllMsg] = useState('');
  if (!fixes) return <div className="screen"><button className="back-btn" onClick={back}>‹ Back</button><div className="greet">Repair names and transfers</div><div className="sub">Checking your saved messages…</div></div>;
  const chosen = fixes.filter((f) => !off.has(f.id));
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Repair names and transfers</div>
      <div className="card">
        <div className="card-title">Fix all names now</div>
        <div className="sub">Re-reads every saved SMS / email and sets the name written before RRN / Ref (expense and income). Names you typed yourself stay. Own-account moves become Transfer.</div>
        <button className="btn-primary" disabled={!!allMsg} onClick={() => {
          const r = rederiveNames(db); const un = r.unreadable;
          if (r.changes.length) update((d) => applyRederived(d, r.changes));
          setAllMsg(`${r.changes.length} names fixed.` + (un.noMessage ? ` ${un.noMessage} rows named Bhim/Help/Bank credit have no saved message, so they cannot be re-read.` : '') + (un.noName ? ` ${un.noName} rows have a message with no name before the reference (${un.sample.join(', ')}).` : ''));
        }}>Fix all names now</button>
        {allMsg && <div className="notice">{allMsg}</div>}
      </div>
      <div className="sub">Incomes whose name or category does not match their own SMS / email. Check the list, untick what is fine, then fix. Nothing changes until you tap Fix.</div>
      {fixes.length === 0 && <div className="empty">Nothing to repair. All income names match their messages.</div>}
      {fixes.map((f) => (
        <label key={f.id} className="card" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={!off.has(f.id)} onChange={() => setOff((s) => { const n = new Set(s); n.has(f.id) ? n.delete(f.id) : n.add(f.id); return n; })} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <b>{fmtINR(f.amount)}</b> · {f.date}
            <div className="sub">{f.toKind === 'transfer' ? <>{f.from}: → <b>Transfer</b> (excluded from income and spending)</> : <>{f.from} ({f.fromCat}) → <b>{f.to}</b> ({f.toCat}){f.toKind ? <> · now <b>{f.toKind}</b></> : null}</>}</div>
            <div className="sub">{f.why}</div>
          </span>
        </label>
      ))}
      {fixes.length > 0 && !done && <button className="btn-primary" disabled={!chosen.length} onClick={() => { update((d) => applyIncomeFixes(d, chosen)); setDone(`Fixed ${chosen.length} income${chosen.length === 1 ? '' : 's'}.`); }}>Fix {chosen.length}</button>}
      {done && <div className="notice">{done}</div>}
    </div>
  );
}
