import { useEffect, useMemo, useRef, useState } from 'react';
import { curSym } from './currency';
import { DB, SplitGroup } from './types';
import { fmtINR, dayLabel, timeOf } from './store';
import { cloudGroupFor, shareGroup, joinGroup, joinedGroups, leaveJoined, loadGroup, balances, addGroupExpense, pushPayment, cloudSession, phone10, feedKey, shareGroupInvite, revokeGroupInvite, Joined, GroupData, GPay, GSplit } from './cloud';
import { Share } from '@capacitor/share';
import { inviteMessage, clipboardInvite, parseInvite } from './invite';
import { groupPersonRows } from './split';
import { useBack } from './extra';

type Ctx = { db: DB; update: (fn: (d: DB) => DB) => void; back: () => void };

function GroupView({ gid, me, code, onBack }: { gid: string; me: string; code?: string; onBack: () => void }) {
  const [d, setD] = useState<GroupData | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [add, setAdd] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const [m, setM] = useState(''); const [a, setA] = useState(''); const [n, setN] = useState('');
  const gidRef = useRef(gid);
  async function refresh() {
    try { setD(await loadGroup(gidRef.current)); setErr(''); } catch (e: any) { setErr(`Could not refresh: ${String(e?.message || e).slice(0, 120)}`); }
  }
  useEffect(() => { refresh(); const t = setInterval(refresh, 5 * 60 * 1000); return () => clearInterval(t); /* eslint-disable-next-line */ }, []);
  const bal = useMemo(() => (d ? balances(d) : null), [d]);
  const feed = useMemo(() => (d ? [...d.splits.map((s) => ({ s, p: null as GPay | null, k: feedKey(s.date, s.time, s.at) })), ...d.pays.map((p) => ({ s: null as GSplit | null, p, k: feedKey(p.date, undefined, p.at) }))].sort((x, y) => y.k.localeCompare(x.k)) : []), [d]);
  if (!d || !bal) return (<div className="screen"><button className="back-btn" onClick={onBack}>‹ Back</button><div className="empty">{err || 'Loading group…'}</div></div>);
  const nm = (id: string) => (id === me ? 'You' : d.people.find((p) => p.id === id)?.name || id);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await refresh(); } catch (e: any) { setErr(String(e?.message || e).slice(0, 120)); } setBusy(false); };
  const mine = bal.net[me] || 0;
  return (
    <div className="screen">
      <button className="back-btn" onClick={onBack}>‹ Back</button>
      <div className="greet">{d.name}</div>
      <div className="card">
        <div className="stat-label">{mine > 0.009 ? 'You are owed' : mine < -0.009 ? 'You owe' : 'You are all settled'}</div>
        <div className="stat-val" style={{ color: mine < -0.009 ? 'var(--neg)' : 'var(--accent)' }}>{fmtINR(Math.abs(mine))}</div>
        <div className="sub">{code ? `Group code ${code} · ` : ''}Updated {new Date(d.fetched).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · refreshes every 5 min</div>
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <button className="btn-small" disabled={busy} onClick={() => run(async () => {})}>↻ Refresh</button>
          <button className="btn-small" onClick={() => setAdd(!add)}>＋ Add expense</button>
        </div>
      </div>
      {add && (
        <div className="card">
          <div className="card-title">Add an expense (split equally, you paid)</div>
          <input className="input" placeholder="What for (e.g. Dinner)" value={m} onChange={(e) => setM(e.target.value)} />
          <input className="input" placeholder={`Amount ${curSym()}`} inputMode="decimal" value={a} onChange={(e) => setA(e.target.value)} />
          <input className="input" placeholder="Description (optional)" value={n} onChange={(e) => setN(e.target.value)} />
          <button className="btn-primary" disabled={busy} onClick={() => { const v = parseFloat(a); if (!m.trim() || !(v > 0)) { setErr('Enter what for and an amount.'); return; } run(async () => { await addGroupExpense(gid, d, me, m.trim(), v, n.trim()); setAdd(false); setM(''); setA(''); setN(''); }); }}>Save</button>
        </div>
      )}
      <div className="card">
        <div className="card-title">Who owes whom</div>
        {bal.pairs.length === 0 && <div className="sub">Nobody owes anything.</div>}
        {bal.pairs.map((p, i) => (
          <div key={i} className="kv"><span>{nm(p.from)} → {nm(p.to)}</span>
            <span><b>{fmtINR(p.amount)}</b>{(p.from === me || p.to === me) && <button className="btn-small" style={{ marginLeft: 8 }} disabled={busy} onClick={() => run(() => pushPayment(gid, p.from, p.to, p.amount, 'settled'))}>{p.from === me ? 'I paid' : 'Got it'}</button>}</span></div>
        ))}
      </div>
      <div className="card">
        <div className="card-title">Per person</div>
        <div className="sub" style={{ marginBottom: 4 }}>Tap a person to see every expense in this group with their part.</div>
        {d.people.map((p) => (
          <div key={p.id} className="kv" onClick={() => setPerson(p.id)} style={{ cursor: 'pointer' }}>
            <span>{nm(p.id)}<span className="sub"> · paid {fmtINR(bal.paid[p.id] || 0)} · share {fmtINR(bal.share[p.id] || 0)}</span></span>
            <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
              <b style={{ color: (bal.net[p.id] || 0) < -0.009 ? 'var(--neg)' : 'var(--pos)' }}>{(bal.net[p.id] || 0) >= 0 ? '+' : '−'}{fmtINR(Math.abs(bal.net[p.id] || 0))}</b>
              <span style={{ color: 'var(--muted)', marginLeft: 6 }}>›</span>
            </span>
          </div>
        ))}
      </div>
      <div className="card">
        <div className="card-title">History</div>
        {d.splits.length === 0 && d.pays.length === 0 && <div className="sub">No expenses yet.</div>}
        {feed.map((f) => f.s ? (
          <div key={f.s.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{f.s.merchant}</b><b>{fmtINR(f.s.amount)}</b></div>
            <div className="sub">{dayLabel(f.s.date, f.s.time)} · paid by {nm(f.s.payer)}</div>
            {f.s.note && <div className="sub" style={{ whiteSpace: 'pre-wrap' }}>{f.s.note}</div>}
            <div className="sub">{Object.entries(f.s.shares || {}).map(([id, v]) => `${nm(id)} ${fmtINR(v)}`).join(' · ')}</div>
          </div>
        ) : (
          <div key={f.p!.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>✓ {nm(f.p!.from)} paid {nm(f.p!.to)}</b><b>{fmtINR(f.p!.amount)}</b></div>
            <div className="sub">{dayLabel(f.p!.date, f.p!.at ? timeOf(f.p!.at) : undefined)}</div>
          </div>
        ))}
      </div>
      {err && <div className="notice">{err}</div>}
      {person && <GroupPersonSheet d={d} me={me} personId={person} nm={nm} onClose={() => setPerson(null)} />}
    </div>
  );
}

/** One person inside a shared group: their share of every expense, and the money that passed between you. */
function GroupPersonSheet({ d, me, personId, nm, onClose }: { d: GroupData; me: string; personId: string; nm: (id: string) => string; onClose: () => void }) {
  useBack(true, onClose);
  const rows = groupPersonRows(d, me, personId);
  const bills = rows.filter((r) => r.kind === 'split');
  const share = Math.round(bills.reduce((a, r) => a + r.amount, 0) * 100) / 100;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">{nm(personId)}</div>
        <div className="sub">Their part of {bills.length} expense{bills.length === 1 ? '' : 's'} in this group: {fmtINR(share)}</div>
        <div className="card">
          {rows.length === 0 && <div className="sub">Nothing split with them in this group yet.</div>}
          {rows.map((r) => (
            <div key={r.kind + r.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <b style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.kind === 'split' ? r.title : r.title === 'You paid' ? `You paid ${nm(personId)}` : `${nm(personId)} paid you`}</b>
                <b style={{ whiteSpace: 'nowrap' }}>{fmtINR(r.amount)}</b>
              </div>
              <div className="sub">{dayLabel(r.date, r.time || (r.at ? timeOf(r.at) : undefined))}{r.kind === 'split' && r.payer ? ` · paid by ${nm(r.payer)}` : ''}{r.note ? ` · ${r.note}` : ''}</div>
            </div>
          ))}
        </div>
        <button className="btn-ghost" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

export function SharedScreen({ ctx }: { ctx: Ctx }) {
  const { db } = ctx;
  const [joined, setJoined] = useState<Joined[]>([]);
  const [open, setOpen] = useState<{ gid: string; me: string; code?: string } | null>(null);
  const [join, setJoin] = useState(false);
  const [ph, setPh] = useState(''); const [code, setCode] = useState(''); const [tok, setTok] = useState('');
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [sure, setSure] = useState('');
  useEffect(() => { joinedGroups().then(setJoined); }, []);
  useEffect(() => { if (join) clipboardInvite().then((t) => { if (t) setTok(t); }); }, [join]);
  const sendInvite = async (g: SplitGroup) => {
    setBusy(true); setMsg('');
    try {
      const token = await shareGroupInvite(g);
      ctx.update((d) => ({ ...d, groups: d.groups.map((x) => (x.id === g.id ? { ...x, cloud: { ...x.cloud!, inviteToken: token } } : x)) }));
      const text = inviteMessage('group', g.name, token);
      try { await Share.share({ title: `Invite to ${g.name}`, text }); setMsg('Invite ready to send. Only people whose number you saved can join with it.'); }
      catch { try { await navigator.clipboard.writeText(text); setMsg('Invite copied. Paste it in WhatsApp. Only people whose number you saved can join with it.'); } catch { setMsg('Invite made, but sharing failed on this phone.'); } }
    } catch (e: any) { setMsg(`Could not make the invite: ${String(e?.message || e).slice(0, 140)}`); }
    setBusy(false);
  };
  const revokeInvite = async (g: SplitGroup) => {
    if (sure !== g.id) { setSure(g.id); return; }
    setSure(''); setBusy(true); setMsg('');
    try { await revokeGroupInvite(g); ctx.update((d) => ({ ...d, groups: d.groups.map((x) => (x.id === g.id ? { ...x, cloud: { ...x.cloud!, inviteToken: '' } } : x)) })); setMsg('Invite stopped. The old 4-digit code still works.'); }
    catch (e: any) { setMsg(`Could not stop the invite: ${String(e?.message || e).slice(0, 140)}`); }
    setBusy(false);
  };
  if (open) return <GroupView gid={open.gid} me={open.me} code={open.code} onBack={() => setOpen(null)} />;
  const owned = db.groups.filter((g) => g.cloud);
  const unshared = db.groups.filter((g) => !g.cloud);
  return (
    <div className="screen">
      <button className="back-btn" onClick={ctx.back}>‹ Back</button>
      <div className="greet">Shared groups</div>
      <div className="card"><div className="sub">Everyone in a shared group sees the same expenses, who owes whom, and the history. Invite friends on WhatsApp: the app picks up the invite on their phone, no code to type. The old 4-digit code still works too.</div></div>
      {owned.map((g) => (
        <div key={g.id}>
          <button className="menu-item" onClick={() => setOpen({ gid: g.cloud!.gid, me: 'owner', code: g.cloud!.code })}>
            <div><b>👥 {g.name}</b><div className="sub">Your group · code {g.cloud!.code} · {g.members.length + 1} people</div></div></button>
          <div style={{ display: 'flex', gap: 6, margin: '-4px 0 8px' }}>
            <button className="btn-small" disabled={busy} onClick={() => sendInvite(g)}>📤 Invite by WhatsApp</button>
            {g.cloud!.inviteToken ? <button className="btn-small" disabled={busy} onClick={() => revokeInvite(g)}>{sure === g.id ? 'Tap again: stop the invite' : 'Stop the invite'}</button> : null}
          </div>
        </div>
      ))}
      {joined.map((j) => (
        <button key={j.gid} className="menu-item" onClick={() => setOpen({ gid: j.gid, me: j.phone })}>
          <div><b>👥 {j.name}</b><div className="sub">Joined with code {j.code}</div></div></button>
      ))}
      {unshared.length > 0 && (
        <div className="card">
          <div className="card-title">Put a saved group online</div>
          {unshared.map((g) => (
            <div key={g.id} className="kv"><span>{g.name} · {g.members.filter((m) => phone10(m.phone).length === 10).length}/{g.members.length} have a phone number</span>
              <button className="btn-small" disabled={busy} onClick={async () => {
                setBusy(true); setMsg('');
                try { const c = await shareGroup(g); ctx.update((d) => ({ ...d, groups: d.groups.map((x) => (x.id === g.id ? { ...x, cloud: c } : x)) })); setMsg(`${g.name} is online. Code ${c.code}.`); }
                catch (e: any) { setMsg(`Could not share: ${String(e?.message || e).slice(0, 140)}`); }
                setBusy(false);
              }}>Share online</button></div>
          ))}
        </div>
      )}
      <button className="btn-primary" onClick={() => setJoin(!join)}>🔑 Join a group</button>
      {join && (
        <div className="card">
          <div className="sub">Copy the invite message you got on WhatsApp, then come here: the app fills the invite by itself. Use the number the group owner has saved for you.</div>
          <input className="input" placeholder="Your mobile number" inputMode="numeric" value={ph} onChange={(e) => setPh(e.target.value)} />
          {tok ? (
            <div className="kv" style={{ alignItems: 'center' }}><span>✅ Invite picked up from your copied message</span><button className="btn-small" onClick={() => setTok('')}>✕</button></div>
          ) : (
            <input className="input" placeholder="Paste the invite message, or the 4-digit code" value={code} onChange={(e) => { const v = e.target.value; const t = parseInvite(v); if (t) { setTok(t); setCode(''); } else setCode(v.replace(/[^0-9]/g, '').slice(0, 4)); }} />
          )}
          <button className="btn-primary" disabled={busy || (!tok && code.length !== 4)} onClick={async () => {
            setBusy(true); setMsg('');
            try { const j = await joinGroup(ph, tok || code); setJoined(await joinedGroups()); setJoin(false); setTok(''); setOpen({ gid: j.gid, me: j.phone }); }
            catch (e: any) { setMsg(String(e?.message || e).slice(0, 160)); }
            setBusy(false);
          }}>{busy ? 'Joining…' : 'Join'}</button>
        </div>
      )}
      {joined.length > 0 && <button className="btn-ghost" onClick={async () => { const j = joined[joined.length - 1]; await leaveJoined(j.gid); setJoined(await joinedGroups()); }}>Remove last joined group from this phone</button>}
      {msg && <div className="notice">{msg}</div>}
    </div>
  );
}
export { cloudSession };
