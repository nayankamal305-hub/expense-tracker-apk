import { useMemo, useState } from 'react';
import { DB, Loan } from './types';
import { fmtINR, todayStr, uid } from './store';
import { getSettings, setSettings, DEFAULT_LOAN_MSG } from './settings';
import { Share } from '@capacitor/share';
import { waNumber } from './extra';
import { computeLoan, splitPayment, addPayment, settleLoan, reopenLoan, summarizeLoans, buildLoanMessage, loansWithDue, postInterest, unpostInterest, statementText, monthlyPct } from './ledger';

/** Open WhatsApp with the message ready (one tap to send in WhatsApp). With no phone number, the share sheet opens instead. */
async function openWhatsApp(l: Loan, today: string): Promise<string> {
  const text = buildLoanMessage(l, today, getSettings().loanMsg || DEFAULT_LOAN_MSG, fmtINR);
  const n = waNumber(l.phone);
  if (!n) { try { await Share.share({ text, dialogTitle: `Send to ${l.name}` }); } catch { /* cancelled */ } return 'No phone number saved, so the share sheet opened. Pick WhatsApp.'; }
  window.open(`https://wa.me/${n}?text=${encodeURIComponent(text)}`, '_blank');
  return '';
}
const emptyLoan = (): Loan => ({ id: uid(), name: '', dir: 'lent', principal: 0, rate: 2, remind: true, rateUnit: getSettings().loanRate, compound: getSettings().loanCompound, start: todayStr(), payments: [] });

export function LedgerScreen({ db, update, back, showDue }: { db: DB; update: (fn: (d: DB) => DB) => void; back: () => void; showDue?: boolean }) {
  const loans = db.loans || [];
  const today = todayStr();
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<Loan | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [tpl, setTpl] = useState(getSettings().loanMsg || DEFAULT_LOAN_MSG); const [tplOpen, setTplOpen] = useState(false); const [wmsg, setWmsg] = useState('');
  const due = useMemo(() => loansWithDue(loans, today), [db.loans]);
  const sendTo = async (l: Loan) => { const m = await openWhatsApp(l, today); setWmsg(m); save({ ...l, lastMsg: today }); };
  const sum = useMemo(() => summarizeLoans(loans, today), [db.loans]);
  const save = (l: Loan) => update((d) => ({ ...d, loans: (d.loans || []).some((x) => x.id === l.id) ? d.loans!.map((x) => (x.id === l.id ? l : x)) : [l, ...(d.loans || [])] }));
  if (edit) return <LoanForm init={edit} isNew={!loans.some((x) => x.id === edit.id)} onCancel={() => setEdit(null)} onSave={(l) => { save(l); setEdit(null); }} />;
  const cur = loans.find((l) => l.id === sel);
  if (cur) return <LoanDetail loan={cur} db={db} update={update} save={save} back={() => setSel(null)} edit={() => setEdit(cur)} remove={() => { update((d) => ({ ...d, loans: (d.loans || []).filter((x) => x.id !== cur.id) })); setSel(null); }} />;
  const open = loans.filter((l) => !l.settledOn), done = loans.filter((l) => l.settledOn);
  const card = (l: Loan) => { const c = computeLoan(l, today); return (
    <div key={l.id} className="card" onClick={() => setSel(l.id)} style={{ cursor: 'pointer' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><div style={{ fontWeight: 700 }}>{l.name}</div><div className="sub">{l.dir === 'lent' ? 'You lent' : 'You borrowed'} ›</div></div>
      <div className="sub">{l.rate}% per {l.rateUnit} · {l.compound ? 'compound' : 'simple'} · since {l.start}</div>
      <div className="stat-row" style={{ marginTop: 6 }}>
        <div><div className="stat-label">Principal</div><div className="stat-val">{fmtINR(c.principalOut)}</div></div>
        <div><div className="stat-label">Interest due</div><div className="stat-val" style={{ color: l.dir === 'lent' ? 'var(--pos)' : 'var(--neg)' }}>{fmtINR(c.interestDue)}</div></div>
      </div>
      {c.accruing > 0 && <div className="sub">This month so far {fmtINR(c.accruing)} (not due yet)</div>}
    </div>); };
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Ledger &amp; interest</div>
      <div className="sub">Money you lent or borrowed, with monthly interest. Interest is worked out in whole paise.</div>
      <div className="card"><div className="stat-row">
        <div><div className="stat-label">To receive</div><div className="stat-val" style={{ color: 'var(--pos)' }}>{fmtINR(sum.toReceive)}</div><div className="sub">interest due {fmtINR(sum.intDueIn)}</div></div>
        <div><div className="stat-label">To pay</div><div className="stat-val" style={{ color: 'var(--neg)' }}>{fmtINR(sum.toPay)}</div><div className="sub">interest due {fmtINR(sum.intDueOut)}</div></div>
      </div></div>
      {due.length > 0 && (
        <div className="card" style={showDue ? { outline: '2px solid var(--accent)' } : undefined}>
          <div className="card-title">Interest due now ({due.length})</div>
          {due.map((l) => (<div key={l.id} className="kv" style={{ alignItems: 'center', gap: 8 }}><span style={{ flex: 1 }}>{l.name}<div className="sub">due {fmtINR(computeLoan(l, today).interestDue)}{l.lastMsg ? ` · message opened ${l.lastMsg}` : ''}</div></span><button className="btn-small" onClick={() => sendTo(l)}>WhatsApp</button></div>))}
          {due.length > 1 && <button className="btn-small" style={{ marginTop: 6 }} onClick={() => { const next = due.find((l) => l.lastMsg !== today) || due[0]; sendTo(next); }}>Send next ({due.filter((l) => l.lastMsg !== today).length} left today)</button>}
          <div className="sub" style={{ marginTop: 6 }}>WhatsApp opens with the message filled in. You tap Send in WhatsApp. The app cannot send it by itself.</div>
          {wmsg && <div className="sub">{wmsg}</div>}
        </div>
      )}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><div className="card-title">Reminder message</div><button className="btn-small" onClick={() => setTplOpen(!tplOpen)}>{tplOpen ? 'Hide' : 'Edit'}</button></div>
        {tplOpen && <>
          <textarea className="input" rows={8} value={tpl} onChange={(e) => setTpl(e.target.value)} />
          <div className="sub">You can use: {'{name} {principal} {original} {rate} {start} {months} {paid} {due} {total} {accruing}'}</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><button className="btn-small" onClick={() => setSettings({ loanMsg: tpl })}>Save message</button><button className="btn-small" onClick={() => { setTpl(DEFAULT_LOAN_MSG); setSettings({ loanMsg: DEFAULT_LOAN_MSG }); }}>Reset</button></div>
        </>}
      </div>
      <button className="btn-primary" onClick={() => setEdit(emptyLoan())}>+ New entry</button>
      {open.length === 0 && <div className="empty">No open entries. Add money you lent or borrowed to track its interest month by month.</div>}
      {open.map(card)}
      {done.length > 0 && <button className="btn-small" style={{ marginTop: 8 }} onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} settled ({done.length})</button>}
      {showDone && done.map(card)}
    </div>
  );
}

function LoanForm({ init, isNew, onSave, onCancel }: { init: Loan; isNew: boolean; onSave: (l: Loan) => void; onCancel: () => void }) {
  const [l, setL] = useState<Loan>(init);
  const [amt, setAmt] = useState(init.principal ? String(init.principal) : '');
  const [rate, setRate] = useState(String(init.rate));
  const ok = l.name.trim() && Number(amt) > 0 && Number(rate) >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(l.start);
  return (
    <div className="screen">
      <button className="back-btn" onClick={onCancel}>‹ Cancel</button>
      <div className="greet">{isNew ? 'New ledger entry' : 'Edit entry'}</div>
      <div className="card">
        <div className="seg" style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          <button className={l.dir === 'lent' ? 'btn-primary' : 'btn-small'} onClick={() => setL({ ...l, dir: 'lent' })}>I lent</button>
          <button className={l.dir === 'borrowed' ? 'btn-primary' : 'btn-small'} onClick={() => setL({ ...l, dir: 'borrowed' })}>I borrowed</button>
        </div>
        <input className="input" placeholder="Person or note" value={l.name} onChange={(e) => setL({ ...l, name: e.target.value })} />
        <input className="input" placeholder="Phone (optional)" inputMode="tel" value={l.phone || ''} onChange={(e) => setL({ ...l, phone: e.target.value })} />
        <input className="input" placeholder="Principal amount" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ''))} />
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="input" style={{ minWidth: 0, flex: 1 }} placeholder="Rate %" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))} />
          <select className="input" style={{ minWidth: 0, flex: 1 }} value={l.rateUnit} onChange={(e) => setL({ ...l, rateUnit: e.target.value as any })}><option value="month">per month</option><option value="year">per year</option></select>
        </div>
        <select className="input" value={l.compound ? 'c' : 's'} onChange={(e) => setL({ ...l, compound: e.target.value === 'c' })}><option value="s">Simple interest</option><option value="c">Compound (unpaid interest also earns)</option></select>
        <div className="sub">Start date</div>
        <input className="input" type="date" value={l.start} onChange={(e) => setL({ ...l, start: e.target.value })} />
        {l.dir === 'lent' && <label className="kv" style={{ alignItems: 'center' }}><span>Remind me on each due date<div className="sub">A notification opens WhatsApp with your message ready</div></span><input type="checkbox" checked={!!l.remind} onChange={(e) => setL({ ...l, remind: e.target.checked })} /></label>}
        <input className="input" placeholder="Note (optional)" value={l.note || ''} onChange={(e) => setL({ ...l, note: e.target.value })} />
        <div className="sub" style={{ marginTop: 6 }}>Interest is charged on the same day each month as the start date.</div>
      </div>
      <button className="btn-primary" disabled={!ok} onClick={() => onSave({ ...l, name: l.name.trim(), principal: Math.round(Number(amt) * 100) / 100, rate: Number(rate) })}>Save</button>
    </div>
  );
}

function LoanDetail({ loan, db, update, save, back, edit, remove }: { loan: Loan; db: DB; update: (fn: (d: DB) => DB) => void; save: (l: Loan) => void; back: () => void; edit: () => void; remove: () => void }) {
  const today = todayStr();
  const c = useMemo(() => computeLoan(loan, today), [loan]);
  const [amt, setAmt] = useState(''); const [kind, setKind] = useState<'both' | 'interest' | 'principal' | 'add'>('both');
  const [date, setDate] = useState(today); const [msg, setMsg] = useState(''); const [confirm, setConfirm] = useState('');
  const lent = loan.dir === 'lent';
  const pay = () => {
    const n = Math.round(Number(amt) * 100) / 100; if (!(n > 0)) return;
    if (kind === 'add') save(addPayment(loan, { date, interest: 0, principal: 0, added: n, note: lent ? 'More lent' : 'More borrowed' }));
    else { const sp = splitPayment(loan, n, date, kind); save(addPayment(loan, { date, ...sp })); }
    setAmt(''); setMsg('Saved');
  };
  const fixMonth = (ps: string, cur: number) => { const v = window.prompt('Interest for this month (leave empty to go back to the calculated amount)', String(cur)); if (v === null) return; const ov = { ...(loan.overrides || {}) }; if (v.trim() === '') delete ov[ps]; else if (Number(v) >= 0) ov[ps] = Math.round(Number(v) * 100) / 100; save({ ...loan, overrides: ov }); };
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">{loan.name}</div>
      <div className="sub">{lent ? 'You lent' : 'You borrowed'} {fmtINR(loan.principal)} on {loan.start} · {loan.rate}% per {loan.rateUnit} ({Math.round(monthlyPct(loan) * 10000) / 10000}% a month) · {loan.compound ? 'compound' : 'simple'}{loan.settledOn ? ` · settled ${loan.settledOn}` : ''}</div>
      <div className="card">
        <div className="stat-row">
          <div><div className="stat-label">Principal left</div><div className="stat-val">{fmtINR(c.principalOut)}</div></div>
          <div><div className="stat-label">Interest due</div><div className="stat-val">{fmtINR(c.interestDue)}</div></div>
        </div>
        <div className="kv"><span>Interest so far</span><b>{fmtINR(c.interestAccrued)}</b></div>
        <div className="kv"><span>Interest paid</span><b>{fmtINR(c.interestPaid)}</b></div>
        {c.accruing > 0 && <div className="kv"><span>This month so far (not due yet)</span><b>{fmtINR(c.accruing)}</b></div>}
        <div className="kv"><span>{lent ? 'They owe you' : 'You owe'} in total</span><b>{fmtINR(c.totalDue)}</b></div>
      </div>
      {!loan.settledOn && (
        <div className="card">
          <div className="card-title">{lent ? 'Money received' : 'Money paid'}</div>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as any)}>
            <option value="both">Payment (interest first, rest principal)</option>
            <option value="interest">Interest only</option><option value="principal">Principal only</option>
            <option value="add">{lent ? 'Lent more' : 'Borrowed more'} (adds principal)</option>
          </select>
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="input" style={{ minWidth: 0, flex: 1 }} placeholder="Amount" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ''))} />
            <input className="input" style={{ minWidth: 0, flex: 1 }} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          {Number(amt) > 0 && kind !== 'add' && (() => { const sp = splitPayment(loan, Math.round(Number(amt) * 100) / 100, date, kind); return <div className="sub">This payment: interest {fmtINR(sp.interest)} · principal {fmtINR(sp.principal)}</div>; })()}
          <button className="btn-primary" disabled={!(Number(amt) > 0)} onClick={pay}>Save</button>
          {msg && <div className="sub">{msg}</div>}
        </div>
      )}
      <div className="card">
        <div className="card-title">Month by month</div>
        {c.rows.length === 0 && <div className="sub">The first month is not complete yet.</div>}
        {c.rows.map((r) => (
          <div key={r.from} style={{ borderTop: '1px solid var(--line, rgba(255,255,255,.08))', padding: '8px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span style={{ whiteSpace: 'nowrap' }}>{r.from} → {r.to}</span><b>{fmtINR(r.interest)}</b></div>
            <div className="sub">{r.status === 'accruing' ? 'accruing, not due yet' : r.status === 'paid' ? 'paid' : r.status === 'part' ? `part paid ${fmtINR(r.paid)}` : 'due'}{r.fixed ? ' · set by you' : ''} · on {fmtINR(r.base)}</div>
            {r.status !== 'accruing' && (
              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <button className="btn-small" onClick={() => fixMonth(r.from, r.interest)}>Edit</button>
                {r.interest > 0 && (r.posted && db.txns.some((t) => t.id === r.posted)
                  ? <button className="btn-small" onClick={() => update((d) => unpostInterest(d, loan.id, r.from))}>Undo {lent ? 'income' : 'expense'}</button>
                  : <button className="btn-small" onClick={() => update((d) => postInterest(d, loan.id, r.from, today))}>Add to {lent ? 'income' : 'expenses'}</button>)}
              </div>
            )}
          </div>
        ))}
        {c.rows.some((r) => r.status !== 'accruing' && r.interest > 0 && !(r.posted && db.txns.some((t) => t.id === r.posted))) && (
          <button className="btn-small" style={{ marginTop: 8 }} onClick={() => update((d) => c.rows.reduce((acc, r) => (r.status !== 'accruing' && r.interest > 0 ? postInterest(acc, loan.id, r.from, today) : acc), d))}>Add all months to {lent ? 'income' : 'expenses'}</button>
        )}
      </div>
      {loan.payments.length > 0 && (
        <div className="card">
          <div className="card-title">Payment history</div>
          {[...loan.payments].sort((a, b) => b.date.localeCompare(a.date)).map((p) => (
            <div key={p.id} className="kv" style={{ alignItems: 'center', gap: 8 }}>
              <span style={{ flex: 1 }}>{p.date}<div className="sub">{p.added > 0 ? `More principal ${fmtINR(p.added)}` : `Paid ${fmtINR(p.interest + p.principal)}: interest ${fmtINR(p.interest)} · principal ${fmtINR(p.principal)}`}{p.note ? ` · ${p.note}` : ''}</div></span>
              <button className="btn-small" onClick={() => save({ ...loan, payments: loan.payments.filter((x) => x.id !== p.id) })}>Delete</button>
            </div>
          ))}
        </div>
      )}
      <div className="card">
        {!loan.settledOn
          ? <button className="btn-primary" onClick={() => { if (window.confirm(`Mark settled today? The part month is charged by days. Interest ${fmtINR(computeLoan({ ...loan, settledOn: today }, today).interestDue)} and principal ${fmtINR(c.principalOut)} are recorded as paid.`)) save(settleLoan(loan, today)); }}>Mark fully settled</button>
          : <button className="btn-small" onClick={() => save(reopenLoan(loan))}>Reopen</button>}
        <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
          {lent && <button className="btn-small" onClick={async () => { setMsg(await openWhatsApp(loan, today) || 'WhatsApp opened'); save({ ...loan, lastMsg: today }); }}>WhatsApp message</button>}
          {lent && <label className="sub" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!loan.remind} onChange={(e) => save({ ...loan, remind: e.target.checked })} />Remind on due dates</label>}
          <button className="btn-small" onClick={edit}>Edit entry</button>
          <button className="btn-small" onClick={async () => { const txt = statementText(loan, today, fmtINR); try { if ((navigator as any).share) await (navigator as any).share({ text: txt }); else { await navigator.clipboard.writeText(txt); setMsg('Statement copied'); } } catch { /* ignore */ } }}>Share statement</button>
          <button className="btn-small" onClick={() => { if (confirm === 'x') remove(); else setConfirm('x'); }}>{confirm ? 'Tap again to delete' : 'Delete'}</button>
        </div>
        {loan.lastMsg && <div className="sub">Message last opened {loan.lastMsg}</div>}
        {msg && <div className="sub">{msg}</div>}
      </div>
    </div>
  );
}
