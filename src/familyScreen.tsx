import { useEffect, useMemo, useState } from 'react';
import { Share } from '@capacitor/share';
import { DB } from './types';
import { allCategories, fmtINR, dayLabel } from './store';
import { cloudSession } from './cloud';
import { FamMine, FamData, FamTx, FamKind, famMine, createFamily, joinFamily, leaveFamily, deleteFamily, loadFamily, cachedFamily, addFamTx, removeFamTx, setShare, setShareFrom, includeEarlier, newInviteCode, shareFamilyInvite, revokeFamilyInvite, setBudget, setMemberAdd, removeMember, flushOutbox, outboxSize, fromPaise, syncShared } from './familyApi';
import { inviteMessage, clipboardInvite, parseInvite } from './invite';

const money = (p: number) => fmtINR(fromPaise(p));
const errText = (e: any) => (e?.message === 'SIGN_IN_NEEDED' ? 'Sign in with Google first (More, Google account).' : e?.status === 403 ? 'Not allowed. Ask the group admin.' : String(e?.message || e || 'Failed. Check internet.'));

export function FamilyScreen({ db, back }: { db: DB; back: () => void }) {
  const [list, setList] = useState<FamMine[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [mode, setMode] = useState<'' | 'create' | 'join'>('');
  const [name, setName] = useState(''); const [kind, setKind] = useState<FamKind>('family'); const [bud, setBud] = useState(''); const [code, setCode] = useState('');
  const [agree, setAgree] = useState(false); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [picked, setPicked] = useState(false);
  const reload = () => famMine().then(setList);
  useEffect(() => { reload(); }, []);
  useEffect(() => { if (mode === 'join') clipboardInvite().then((t) => { if (t) { setCode(t); setPicked(true); } }); }, [mode]);
  const run = async (fn: () => Promise<any>) => { setBusy(true); setMsg(''); try { await fn(); await reload(); } catch (e) { setMsg(errText(e)); } setBusy(false); };

  const cur = list.find((f) => f.fid === open);
  if (cur) return <FamilyDetail db={db} mine={cur} back={() => { setOpen(null); reload(); }} />;

  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Family & function groups</div>
      <div className="sub">Share a home budget or a function budget with family. Your other data stays on your phone.</div>
      {list.length === 0 && <div className="empty">No group yet. Create one, or join with the invite code you got.</div>}
      {list.map((f) => (
        <button key={f.fid} className="menu-item" onClick={() => setOpen(f.fid)}>
          <div><div style={{ fontWeight: 600 }}>{f.kind === 'family' ? '🏠' : '🎉'} {f.name}</div><div className="sub">{f.kind === 'family' ? 'Family' : 'Function'} · {f.role === 'admin' ? 'you are admin' : 'member'}</div></div><span>›</span>
        </button>
      ))}
      <div style={{ display: 'flex', gap: 8, margin: '10px 0' }}>
        <button className="btn-primary" onClick={() => setMode(mode === 'create' ? '' : 'create')}>Create group</button>
        <button className="btn-primary" onClick={() => setMode(mode === 'join' ? '' : 'join')}>Join with code</button>
      </div>
      {mode === 'create' && (
        <div className="card">
          <div className="seg">
            <button className={kind === 'family' ? 'seg-on' : ''} onClick={() => setKind('family')}>Family (home)</button>
            <button className={kind === 'function' ? 'seg-on' : ''} onClick={() => setKind('function')}>Function / event</button>
          </div>
          <input className="input" placeholder={kind === 'family' ? 'Group name (e.g. Nayan Family)' : 'Function name (e.g. Sister wedding)'} value={name} onChange={(e) => setName(e.target.value)} />
          <input className="input" placeholder={kind === 'family' ? 'Monthly home budget' : 'Total function budget'} inputMode="decimal" value={bud} onChange={(e) => setBud(e.target.value.replace(/[^0-9.]/g, ''))} />
          <div className="sub">{kind === 'family' ? 'Everyone who joins will see all expenses each member adds or auto-reads from bank SMS and email (each member has an on/off switch).' : 'Members you invite can add expenses; you can switch a member\'s permission off any time.'} Data is stored on Google Firebase, not end-to-end encrypted.</div>
          <button className="btn-primary" disabled={busy || !name.trim()} onClick={() => run(async () => { const m = await createFamily(name.trim(), kind, Number(bud) || 0); setName(''); setBud(''); setMode(''); setOpen(m.fid); })}>{busy ? 'Creating…' : 'Create'}</button>
        </div>
      )}
      {mode === 'join' && (
        <div className="card">
          {picked && <div className="sub">✅ Invite picked up from your copied message. No code to type.</div>}
          <input className="input" placeholder="Paste the invite message, or the 6-letter code" autoCapitalize="characters" value={code} onChange={(e) => { const v = e.target.value; const t = parseInvite(v); if (t) { setCode(t); setPicked(true); } else { setCode(v.toUpperCase()); setPicked(false); } }} />
          <label className="sub" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            <span>I understand: in a Family group, my expenses (including those read from bank SMS and email) are shown to every member with my name. I can switch sharing off in the group any time; in a Function group only expenses I add there are shown.</span></label>
          <button className="btn-primary" disabled={busy || !agree || code.trim().length < 6} onClick={() => run(async () => { const m = await joinFamily(code); setCode(''); setAgree(false); setPicked(false); setMode(''); setOpen(m.fid); })}>{busy ? 'Joining…' : 'Join'}</button>
        </div>
      )}
      {msg && <div className="notice">{msg}</div>}
    </div>
  );
}

function FamilyDetail({ db, mine, back }: { db: DB; mine: FamMine; back: () => void }) {
  const [d, setD] = useState<FamData | null>(null);
  const [me, setMe] = useState('');
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [pending, setPending] = useState(0);
  const [amt, setAmt] = useState(''); const [shop, setShop] = useState(''); const [cat, setCat] = useState('Other'); const [note, setNote] = useState('');
  const [catF, setCatF] = useState(''); const [catMoreF, setCatMoreF] = useState(false); const [openTx, setOpenTx] = useState('');
  const [bud, setBud] = useState(''); const [share, setShr] = useState(mine.share); const [sfDate, setSfDate] = useState(mine.shareFrom || ''); const [code, setCode] = useState(mine.code); const [sure, setSure] = useState('');
  const isFn = mine.kind === 'function';
  const cats = useMemo(() => allCategories(db).map((c) => c.name), [db]);

  const refresh = async () => {
    setBusy(true);
    try {
      await syncShared(db); await flushOutbox();
      const x = await loadFamily(mine.fid, isFn); setD(x); setBud(String(fromPaise(x.info.budgetPaise) || '')); setCode(x.info.code); setMsg('');
    } catch (e: any) { setMsg(e?.status === 404 || e?.status === 403 ? 'This group was deleted or you were removed.' : 'Offline: showing the last saved copy. ' + (e?.message === 'SIGN_IN_NEEDED' ? 'Sign in with Google (More, Google account).' : '')); }
    setPending(await outboxSize()); setBusy(false);
  };
  useEffect(() => {
    cachedFamily(mine.fid).then((c) => { if (c) setD(c); });
    cloudSession(false).then((s) => setMe(s.uid)).catch(() => {});
    refresh(); const t = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60000);
    return () => clearInterval(t);
  }, []);

  const admin = mine.role === 'admin';
  const myMember = d?.members.find((m) => m.id === me);
  const canAdd = isFn ? (admin || !!myMember?.canAdd) : false;
  const sum = (l: FamTx[]) => l.reduce((a, t) => a + (t.kind === 'income' ? 0 : t.amountPaise), 0);
  const total = d ? sum(d.tx) : 0;
  const limit = d?.info.budgetPaise || 0;
  const per = useMemo(() => { const m = new Map<string, { name: string; p: number }>(); d?.tx.forEach((t) => { const e = m.get(t.by) || { name: t.byName, p: 0 }; e.p += t.kind === 'income' ? 0 : t.amountPaise; m.set(t.by, e); }); return [...m.values()].sort((a, b) => b.p - a.p); }, [d]);
  const byCat = useMemo(() => { const m = new Map<string, number>(); d?.tx.forEach((t) => { if (t.kind !== 'income') m.set(t.category, (m.get(t.category) || 0) + t.amountPaise); }); return [...m.entries()].sort((a, b) => b[1] - a[1]); }, [d]);
  const shown = useMemo(() => (d?.tx || []).filter((t) => !catF || t.category === catF), [d, catF]);
  const act = async (fn: () => Promise<any>, ok = '') => { setBusy(true); try { await fn(); if (ok) setMsg(ok); await refresh(); } catch (e) { setMsg(errText(e)); } setBusy(false); };

  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">{isFn ? '🎉' : '🏠'} {d?.info.name || mine.name}</div>
      <div className="sub">{isFn ? 'Function budget' : 'Family budget, this month'} · {admin ? 'you are admin' : 'member'}{busy ? ' · syncing…' : ''}{pending ? ` · ${pending} waiting to upload` : ''}</div>
      {msg && <div className="notice">{msg}</div>}
      <div className="card">
        <div className="stat-row">
          <div><div className="stat-label">Spent</div><div className="stat-val">{money(total)}</div></div>
          <div><div className="stat-label">{limit ? 'Left' : 'Budget'}</div><div className="stat-val">{limit ? money(limit - total) : 'not set'}</div></div>
        </div>
        {limit > 0 && <div style={{ height: 8, borderRadius: 4, background: 'rgba(255,255,255,.12)', marginTop: 8 }}><div style={{ height: 8, borderRadius: 4, width: `${Math.min(100, (total / limit) * 100)}%`, background: total > limit ? '#ff4757' : 'var(--accent, #c8f542)' }} /></div>}
        {limit > 0 && <div className="sub">{Math.round((total / limit) * 100)}% of {money(limit)}</div>}
      </div>
      {per.length > 0 && (
        <div className="card"><div className="card-title">Each member spent</div>
          {per.map((p) => <div key={p.name + p.p} className="kv"><span>{p.name}</span><b>{money(p.p)}</b></div>)}
        </div>
      )}
      {byCat.length > 0 && (
        <div className="card"><div className="card-title">Spent on what</div>
          {(catMoreF ? byCat : byCat.slice(0, 5)).map(([c, p]) => <button key={c} className="kv" style={{ background: 'none', border: 0, width: '100%', color: 'inherit', fontWeight: catF === c ? 700 : 400 }} onClick={() => setCatF(catF === c ? '' : c)}><span>{c}</span><b>{money(p)}</b></button>)}
          {byCat.length > 5 && <button className="btn-small btn-wide" onClick={() => setCatMoreF(!catMoreF)}>{catMoreF ? 'Less' : `More (${byCat.length - 5} more)`}</button>}
        </div>
      )}
      {!isFn && (
        <div className="card">
          <div className="card-title">Sharing</div>
          <div className="sub">{share ? 'ON: my expenses (also from bank SMS and email) show here with my name.' : 'OFF: new expenses stay private. Already shared ones stay in the group.'}</div>
          <div className="sub">{d?.info.shareFrom ? `Group start date: sharing counts only from ${dayLabel(d.info.shareFrom)}.` : 'No start date: sharing counts from the day each person turns it on.'} Old and imported rows are never shared.</div>
          <button className="btn-small" style={{ marginTop: 6 }} disabled={busy} onClick={async () => { const on = !share; setShr(on); await setShare(mine.fid, on); act(async () => { await syncShared(db); }, on ? 'Sharing started' : 'Sharing stopped'); }}>{share ? 'Stop sharing' : 'Start sharing'}</button>
          {share && d?.info.shareFrom && mine.since > Date.parse(d.info.shareFrom + 'T00:00:00') + 86400000 && (
            <div style={{ marginTop: 8 }}>
              <div className="sub">Your earlier expenses from {dayLabel(d.info.shareFrom)} up to the day you turned sharing on are still private.</div>
              <button className="btn-small" disabled={busy} onClick={() => { if (confirm(`Share my expenses made from ${d.info.shareFrom} onward with this group? Imported rows are never shared.`)) act(async () => { await includeEarlier(mine.fid, d.info.shareFrom!); await syncShared(db); }, 'Earlier expenses shared'); }}>Also share mine from {dayLabel(d.info.shareFrom)}</button>
            </div>
          )}
          {admin && d && (
            <div style={{ marginTop: 10 }}>
              <div className="stat-label">Admin: start date for everyone</div>
              <input className="input" type="date" value={sfDate} onChange={(e) => setSfDate(e.target.value)} />
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <button className="btn-small" disabled={busy || !sfDate} onClick={() => act(async () => { await setShareFrom(d.info, sfDate); }, 'Start date saved')}>Save start date</button>
                {d.info.shareFrom && <button className="btn-small" disabled={busy} onClick={() => act(async () => { await setShareFrom(d.info, ''); setSfDate(''); }, 'Start date removed')}>Remove date</button>}
              </div>
              <div className="sub">Each member's phone shares only expenses dated on or after this day. Members choose for themselves whether to include earlier ones.</div>
            </div>
          )}
        </div>
      )}
      {isFn && (
        <div className="card">
          <div className="card-title">Add an expense</div>
          {canAdd ? (<>
            <input className="input" placeholder="Amount" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ''))} />
            <input className="input" placeholder="What for (e.g. Tent, Catering)" value={shop} onChange={(e) => setShop(e.target.value)} />
            <select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c}>{c}</option>)}</select>
            <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button className="btn-primary" disabled={busy || !(Number(amt) > 0) || !shop.trim()} onClick={() => act(async () => { await addFamTx(mine.fid, shop.trim(), Number(amt), cat, note.trim()); setAmt(''); setShop(''); setNote(''); }, 'Added')}>Add</button>
          </>) : <div className="sub">The admin has not given you permission to add expenses.</div>}
        </div>
      )}
      <div className="card">
        <div className="card-title">{isFn ? 'All expenses' : 'This month'}</div>
        {byCat.length > 0 && <select className="input" value={catF} onChange={(e) => setCatF(e.target.value)}><option value="">All categories</option>{byCat.map(([c]) => <option key={c} value={c}>{c}</option>)}</select>}
        {d && shown.length === 0 && <div className="sub">Nothing yet.</div>}
        {shown.slice(0, 80).map((t) => (
          <div key={t.id}>
          <div className="kv" style={{ alignItems: 'center', gap: 8 }} onClick={() => setOpenTx(openTx === t.id ? '' : t.id)}>
            <span style={{ flex: 1, minWidth: 0 }}>{t.merchant}<div className="sub">{t.byName} · {dayLabel(t.date, t.time)} · {t.category}{t.note ? ` · ${t.note}` : ''}{t.split ? ' · split' : ''}</div></span>
            <b>{money(t.amountPaise)}</b>
            {(isFn && (admin || t.by === me)) && <button className="btn-small" onClick={(e) => { e.stopPropagation(); act(() => removeFamTx(mine.fid, t.id)); }}>✕</button>}
          </div>
          {openTx === t.id && <div className="sub" style={{ padding: '4px 0 8px' }}>
            <div>Paid by <b>{t.byName}</b> · {t.date}{t.time ? ' ' + t.time : ''} · {t.category}</div>
            {t.split ? <>
              <div>Split transaction: total <b>{money(t.split.total)}</b></div>
              <div>{t.byName} (paid, own share): {money(t.split.mine)}</div>
              {t.split.shares.map((x, i) => <div key={i}>{x.name}: {money(x.share)} {x.settled ? '✓ paid back' : 'pending'}</div>)}
            </> : <div>Not split.</div>}
          </div>}
          </div>
        ))}
        {d && shown.length > 80 && <div className="sub">Showing the latest 80 of {shown.length}.</div>}
        <button className="btn-small" onClick={refresh}>Refresh</button>
      </div>
      <div className="card">
        <div className="card-title">Members ({d?.members.length || 0})</div>
        {d?.members.map((m) => (
          <div key={m.id} className="kv" style={{ alignItems: 'center', gap: 8 }}>
            <span style={{ flex: 1 }}>{m.name}{m.role === 'admin' ? ' (admin)' : ''}{isFn && <div className="sub">{m.canAdd ? 'can add expenses' : 'view only'}</div>}</span>
            {admin && m.role !== 'admin' && <>
              {isFn && <button className="btn-small" onClick={() => act(() => setMemberAdd(mine.fid, m, !m.canAdd))}>{m.canAdd ? 'Stop adding' : 'Allow adding'}</button>}
              <button className="btn-small" onClick={() => { if (sure === m.id) act(() => removeMember(mine.fid, m.id)); else setSure(m.id); }}>{sure === m.id ? 'Tap again' : 'Remove'}</button>
            </>}
          </div>
        ))}
      </div>
      <div className="card">
        <div className="card-title">Invite</div>
        {admin && d && (
          <>
            <div className="sub">Easiest: send the invite on WhatsApp. The app picks it up on their phone, no code to type.</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
              <button className="btn-small" disabled={busy} onClick={() => act(async () => {
                const token = await shareFamilyInvite(d.info);
                const text = inviteMessage('family', d.info.name || mine.name, token);
                try { await Share.share({ title: `Invite to ${d.info.name || mine.name}`, text }); }
                catch { try { await navigator.clipboard.writeText(text); setMsg('Invite copied. Paste it in WhatsApp.'); } catch { /* cancelled */ } }
              })}>📤 Invite by WhatsApp</button>
              {!!d.info.inviteToken && <button className="btn-small" disabled={busy} onClick={() => { if (sure === 'inv') act(async () => { await revokeFamilyInvite(d.info); setSure(''); }, 'WhatsApp invite stopped. The code below still works.'); else setSure('inv'); }}>{sure === 'inv' ? 'Tap again: stop the WhatsApp invite' : 'Stop the WhatsApp invite'}</button>}
            </div>
            <div className="sub">Any phone that has the invite message can join. You can stop the invite here and remove a member below any time.</div>
          </>
        )}
        <div className="stat-label" style={{ marginTop: 6 }}>Invite code (old way)</div>
        <div className="stat-val" style={{ letterSpacing: 4 }}>{code}</div>
        <div className="sub">They open More, then Family & function budget, then Join.</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <button className="btn-small" onClick={async () => { try { await Share.share({ text: `Join "${d?.info.name || mine.name}" in my Expense Tracker app. Invite code: ${code}` }); } catch { /* cancelled */ } }}>Share code</button>
          {admin && <button className="btn-small" onClick={() => { if (sure === 'code') act(async () => { setCode(await newInviteCode(d!.info)); setSure(''); }, 'New code made. The old code no longer works.'); else setSure('code'); }}>{sure === 'code' ? 'Tap again: make new code' : 'New code'}</button>}
        </div>
      </div>
      {admin && d && (
        <div className="card">
          <div className="card-title">{isFn ? 'Total budget' : 'Monthly budget'}</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="input" style={{ flex: 1, minWidth: 0 }} inputMode="decimal" value={bud} onChange={(e) => setBud(e.target.value.replace(/[^0-9.]/g, ''))} />
            <button className="btn-small" onClick={() => act(() => setBudget(d.info, Number(bud) || 0), 'Budget saved')}>Save</button>
          </div>
        </div>
      )}
      <div className="card">
        {admin
          ? <button className="btn-small" onClick={() => { if (sure === 'del') act(async () => { await deleteFamily(mine.fid, d?.info.code || mine.code); back(); }); else setSure('del'); }}>{sure === 'del' ? 'Tap again: delete group for everyone' : 'Delete group'}</button>
          : <button className="btn-small" onClick={() => { if (sure === 'leave') act(async () => { await leaveFamily(mine.fid); back(); }); else setSure('leave'); }}>{sure === 'leave' ? 'Tap again to leave' : 'Leave group'}</button>}
      </div>
    </div>
  );
}
