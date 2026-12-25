import { useEffect, useMemo, useRef, useState } from 'react';
import { Share } from '@capacitor/share';
import { DB, SplitShare, SplitGroup, Txn } from './types';
import { INCOME_CATEGORIES } from './types';
import { cleanText, cmpNewest, allCategories, incomeCategories, fmtINR, fmtTime, uid, categoryColor, dayLabel, timeOf, todayStr } from './store';
import { shortDesc } from './parse';
import { CatIcon, NewCategorySheet } from './cat';
import { pushPayment, phone10 } from './cloud';
import { SmsInbox, isNative } from './autosync';
import { isDup, ingestFields } from './dedupe';
import { restoreMerge } from './store';
import { Thumb, ReceiptViewer } from './receiptsScreen';
import { allocateSplit, detectMode, splitWeights, setupShares, personSplitRows, personSplitSummary, paidOf, remainingOf, planSettle, applySettle } from './split';
import { splitPdfModel, buildSplitPdf, shareSplitPdf } from './splitPdf';
import type { SplitLang } from './splitPdf';
import { formatMoney } from './currency';
import type { SplitMode, SplitChoice } from './split';
import { getMailStatus, MailStatus, applyUpgrades, bgStatus, getLoginEmail, loginWithGoogle, logoutGoogle, googleSignIn, tokenState, syncGmailAccount, backupToDrive, restoreFromDrive, ensureLoginToken, reconnectList, reconnectAccount } from './google';

/* ---------- hardware back button: last opened layer closes first ---------- */
const stack: { id: number; fn: () => void }[] = [];
let nextId = 1;
export function useBack(active: boolean, fn: () => void) {
  useEffect(() => {
    if (!active) return;
    const id = nextId++;
    stack.push({ id, fn });
    return () => { const i = stack.findIndex((s) => s.id === id); if (i >= 0) stack.splice(i, 1); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
export function handleBack(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.fn();
  return true;
}

/* ---------- Transaction detail with the original SMS / email ---------- */
export function TxnDetail({ t, db, close, edit, applyGroup, applyPeople, setCat, update }: { update?: (fn: (d: DB) => DB) => void; setCat?: (t: Txn, cat: string) => void; applyPeople?: (t: Txn, c: { name: string; phone?: string }[], r?: SplitChoice) => void; applyGroup?: (t: Txn, g: SplitGroup, r?: SplitChoice) => void; t: Txn; db: DB; close: () => void; edit: (t: Txn) => void }) {
  const [rv, setRv] = useState(false);
  useBack(true, close);
  const [pick, setPick] = useState(false);
  // the friends just picked (or the group just tapped) wait here until the split type is chosen
  const [setup, setSetup] = useState<{ members: { name: string; phone?: string }[]; group?: SplitGroup } | null>(null);
  const [cat, setCatState] = useState(t.category);
  const [newCat, setNewCat] = useState(false);
  const [catMore, setCatMore] = useState(false);
  const [full, setFull] = useState(false);
  const from = t.origFrom || (t.source === 'sms' ? 'SMS' : t.source === 'email' ? 'Email' : t.source === 'import' ? 'Imported' : t.source === 'recurring' ? 'Recurring' : 'Added by you');
  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">{t.merchant}</div>
        <div style={{ fontSize: 26, fontWeight: 800, color: t.kind === 'income' ? 'var(--pos)' : 'var(--text)' }}>{t.kind === 'transfer' ? '⇄ ' : t.kind === 'income' ? '+' : '−'}{fmtINR(t.amount)}</div>
        <div className="sub" style={{ marginTop: 6 }}>
          <CatIcon db={db} name={cat} size={22} /> {cat}
        </div>
        {setCat && t.kind !== 'transfer' && (
          <div className="card">
            <div className="card-title">Category</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {(() => { const all = t.kind === 'income' ? incomeCategories(db).map((n) => ({ name: n, color: categoryColor(db, n) })) : allCategories(db); if (catMore || all.length <= 6) return all; const top = all.slice(0, 5); const cur = all.find((c) => c.name === cat); return cur && !top.some((c) => c.name === cur.name) ? [...top, cur] : top; })().map((c) => (
                <button key={c.name} className={cat === c.name ? 'chip seg-on' : 'chip'} style={cat === c.name ? { background: 'var(--accent)', color: 'var(--onaccent)' } : undefined} onClick={() => { setCatState(c.name); setCat(t, c.name); }}>
                  <CatIcon db={db} name={c.name} size={20} /> {c.name}
                </button>
              ))}
              {!catMore && (t.kind === 'income' ? incomeCategories(db).length : allCategories(db).length) > 6 && <button className="chip" onClick={() => setCatMore(true)}>More</button>}
              {catMore && <button className="chip" onClick={() => setCatMore(false)}>Less</button>}
              {update && <button className="chip" onClick={() => setNewCat(true)}>➕ New</button>}
            </div>
            {newCat && update && <NewCategorySheet kind={t.kind === 'income' ? 'income' : 'expense'} db={db} update={update} close={() => setNewCat(false)} onCreated={(n) => { setCatState(n); setCat(t, n); }} />}
          </div>
        )}
        {!(t.splits && t.splits.length) && t.kind === 'expense' && applyGroup && (
          <div className="card" style={{ borderColor: 'var(--accent)' }}>
            <div className="card-title">👥 Split this {fmtINR(t.amount)}</div>
            <div className="sub">Pick the people, then choose how to split: Equal, Full, Ratio or Custom.</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {db.groups.map((g) => <button key={g.id} className="chip" onClick={() => setSetup({ members: g.members.slice(0, 9).map((m) => ({ name: m.name, phone: m.phone })), group: g })}>👥 {g.name} ({g.members.length + 1}){g.cloud ? ' 🔗' : ''}</button>)}
              <button className="chip" onClick={() => setPick(true)}>＋ Pick friends</button>
            </div>
          </div>
        )}
        {pick && applyPeople && <ContactPicker chosen={[]} max={9} close={() => setPick(false)} onDone={(c) => { setPick(false); if (c.length) setSetup({ members: c }); }} />}
        {setup && <SplitSetup amount={t.amount} members={setup.members} onClose={() => setSetup(null)} onSave={(r) => { const s = setup; setSetup(null); if (s.group) applyGroup?.(t, s.group, r); else applyPeople?.(t, s.members, r); }} />}
        <div className="card">
          <div className="kv"><span>Date</span><b>{dayLabel(t.date, t.time || timeOf(t.createdAt))}</b></div>
          <div className="kv"><span>Source</span><b>{from}</b></div>
          {t.location && <div className="kv"><span>Location</span><b>{t.location}</b></div>}
          {t.note && <div className="kv"><span>Note</span><b>{t.note}</b></div>}
        </div>
        {t.splits && t.splits.length > 0 && (
          <div className="card">
            <div className="card-title">Split with {t.splits.length} {t.splits.length === 1 ? 'person' : 'people'}</div>
            {t.splits.map((s, i) => <div key={i} className="kv"><span>{s.name}</span><b>{fmtINR(s.share)} {s.settled ? '✓' : 'pending'} {s.pub ? '📣' : '🔒'}</b></div>)}
          </div>
        )}
        <div className="card">
          <div className="card-title">{t.orig ? `Original ${t.source === 'email' ? 'email' : 'message'}` : 'Original text'}</div>
          {t.orig ? <div><div className="orig" style={{ whiteSpace: 'pre-line' }}>{shortDesc(t)}</div><button className="btn-small" style={{ marginTop: 6 }} onClick={() => setFull(!full)}>{full ? 'Hide original message' : 'Show original message'}</button>{full && <div className="sub" style={{ marginTop: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{cleanText(t.orig)}</div>}</div> : <div className="sub">No original text saved for this entry (added by hand, or imported before v1.4).</div>}
        </div>
        {t.receipt && <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}><Thumb rec={t.receipt} size={56} onClick={() => setRv(true)} /><span className="sub">Receipt photo, tap to view and zoom</span></div>}
        {rv && t.receipt && <ReceiptViewer rec={t.receipt} title={t.merchant} onClose={() => setRv(false)} />}
        <button className="btn-primary" onClick={() => { close(); edit(t); }}>Edit</button>
        <button className="btn-ghost" onClick={close}>Close</button>
      </div>
    </div>
  );
}

/* ---------- Contacts + group split ---------- */
interface Contact { name: string; phone: string }

function ContactPicker({ chosen, max, onDone, close }: { chosen: string[]; max: number; onDone: (c: Contact[]) => void; close: () => void }) {
  useBack(true, close);
  const [list, setList] = useState<Contact[]>([]);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Record<string, Contact>>({});
  const [err, setErr] = useState('');
  const [limit, setLimit] = useState(40);
  useEffect(() => {
    (async () => {
      if (!isNative()) { setErr('Contacts are available in the installed app.'); return; }
      try {
        let r: any;
        try { r = await SmsInbox.getContacts(); } catch {
          const p = await SmsInbox.requestPermissions();
          if (p.contacts !== 'granted') { setErr('Allow Contacts access to pick friends. You can still type names.'); return; }
          r = await SmsInbox.getContacts();
        }
        setList(r.contacts || []);
      } catch (e: any) { setErr(String(e?.message || e)); }
    })();
  }, []);
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return list.filter((c) => !k || c.name.toLowerCase().includes(k));
  }, [list, q]);
  const count = Object.keys(sel).length;
  return (
    <div className="sheet-backdrop" style={{ zIndex: 130 }} onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">Pick friends ({count}/{max})</div>
        {err && <div className="notice">{err}</div>}
        <input className="input" placeholder="Search contacts" value={q} onChange={(e) => { setQ(e.target.value); setLimit(40); }} />
        <div style={{ maxHeight: '48vh', overflowY: 'auto' }}>
          {shown.slice(0, limit).map((c) => {
            const on = !!sel[c.name];
            const already = chosen.includes(c.name);
            return (
              <button key={c.name} className="menu-item" disabled={already} style={{ opacity: already ? 0.4 : 1 }} onClick={() => {
                const n = { ...sel };
                if (on) delete n[c.name]; else if (count < max) n[c.name] = c;
                setSel(n);
              }}>
                <div><div style={{ fontWeight: 600 }}>{c.name}</div><div className="sub">{c.phone}</div></div>
                <span>{on ? '☑' : '☐'}</span>
              </button>
            );
          })}
          {shown.length > limit && <button className="btn-small btn-wide" onClick={() => setLimit(limit + 60)}>Show more</button>}
        </div>
        <button className="btn-primary" style={{ marginTop: 10 }} onClick={() => onDone(Object.values(sel))}>Add {count} {count === 1 ? 'person' : 'people'}</button>
        <button className="btn-ghost" onClick={close}>Cancel</button>
      </div>
    </div>
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function SplitEditor({ db, update, amount, splits, setSplits, setGrp, mode0, parts0, you0, onSplitMode }: { setGrp?: (g: string | undefined) => void; db: DB; update: (fn: (d: DB) => DB) => void; amount: number; splits: SplitShare[]; setSplits: (s: SplitShare[]) => void; mode0?: SplitMode; parts0?: number[]; you0?: number; onSplitMode?: (m: SplitMode, parts: number[], you: number) => void }) {
  const [picker, setPicker] = useState(false);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<SplitMode>(() => mode0 || detectMode(splits, amount));
  const [parts, setParts] = useState<number[]>(() => splits.map((_, i) => parts0?.[i] ?? 1));
  const [youParts, setYouParts] = useState(you0 ?? 1);
  const opened = useRef(true);
  const people = splits.length + 1; // you + others
  const MAX_OTHERS = 9; // groups of 2 to 10 people including you

  // remember the mode and ratio parts on the transaction, so reopening it shows the same thing
  useEffect(() => { onSplitMode?.(mode, parts, youParts); /* eslint-disable-next-line */ }, [mode, parts, youParts]);

  // people added or removed: keep the ratio parts list the same length
  useEffect(() => { setParts((p) => (p.length === splits.length ? p : splits.map((_, i) => p[i] ?? 1))); }, [splits.length]);

  function apply(list: SplitShare[], m: SplitMode, ps: number[], you = youParts): SplitShare[] {
    if (m === 'custom' || list.length === 0) return list;
    const { friends } = allocateSplit(amount, splitWeights(m, list.length, ps, you));
    return list.map((s, i) => ({ ...s, share: friends[i] ?? 0 }));
  }

  // the amount changed while the sheet is open: equal / full / ratio follow it, custom amounts stay as typed
  useEffect(() => {
    if (opened.current) { opened.current = false; return; } // opening a saved split never recalculates it
    if (mode === 'custom' || splits.length === 0) return;
    setSplits(apply(splits, mode, parts));
    // eslint-disable-next-line
  }, [amount]);

  function pickMode(m: SplitMode) {
    if (m === 'full' && splits.length !== 1) return; // full needs exactly one friend
    if (m === 'ratio' && mode === 'custom') {
      const ps = splits.map(() => 1);
      setParts(ps); setYouParts(1); setMode('ratio'); setSplits(apply(splits, 'ratio', ps, 1));
      return;
    }
    setMode(m);
    setSplits(apply(splits, m, parts));
  }

  function addPeople(c: { name: string; phone?: string }[]) {
    const have = new Set(splits.map((s) => s.name));
    const add = c.filter((x) => !have.has(x.name)).slice(0, MAX_OTHERS - splits.length).map((x) => ({ name: x.name, phone: x.phone, share: 0, settled: false, pub: splits.some((s) => s.pub) }));
    const next = [...splits, ...add];
    const ps = [...parts, ...add.map(() => 1)];
    const m: SplitMode = mode === 'full' && next.length > 1 ? 'equal' : mode;
    setParts(ps); setMode(m);
    setSplits(m === 'custom' ? next : apply(next, m, ps));
  }

  function removeAt(i: number) {
    const next = splits.filter((_, j) => j !== i);
    const ps = parts.filter((_, j) => j !== i);
    setParts(ps);
    setSplits(mode === 'custom' ? next : apply(next, mode, ps));
  }

  function setPart(i: number, v: number) {
    const ps = parts.map((x, j) => (j === i ? Math.min(99, Math.max(1, Math.round(v) || 1)) : x));
    setParts(ps);
    setSplits(apply(splits, 'ratio', ps));
  }

  function setYou(v: number) {
    const y = Math.min(99, Math.max(1, Math.round(v) || 1));
    setYouParts(y);
    setSplits(apply(splits, 'ratio', parts, y));
  }

  // split amounts show paise whenever they are not whole rupees, so 33.33 never reads as 33
  const fmtSplit = (n: number) => formatMoney(n, undefined, Math.round(Math.abs(n) * 100) % 100 !== 0);
  const others = round2(splits.reduce((a, s) => a + s.share, 0));
  const mine = round2(amount - others);
  return (
    <div className="card" style={{ margin: '8px 0' }}>
      <div className="card-title">👥 Split with friends · {people} {people === 1 ? 'person' : 'people'} (max 10)</div>
      {db.groups.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
          {db.groups.map((g) => <button key={g.id} className="chip" onClick={() => { const list = g.members.slice(0, MAX_OTHERS).map((m) => ({ name: m.name, phone: m.phone, share: 0, settled: false, pub: !!g.cloud })); const ps = list.map(() => 1); setParts(ps); setYouParts(1); setMode('equal'); setSplits(apply(list, 'equal', ps)); setGrp?.(g.cloud?.gid); }}>👥 {g.name} ({g.members.length + 1}){g.cloud ? ' 🔗' : ''}</button>)}
        </div>
      )}
      {splits.length > 0 && (
        <div className="seg" style={{ margin: '6px 0' }}>
          <button className={mode === 'equal' ? 'seg-on' : ''} onClick={() => pickMode('equal')}>Equal</button>
          {splits.length === 1 && <button className={mode === 'full' ? 'seg-on' : ''} onClick={() => pickMode('full')}>Full</button>}
          <button className={mode === 'ratio' ? 'seg-on' : ''} onClick={() => pickMode('ratio')}>Ratio</button>
          <button className={mode === 'custom' ? 'seg-on' : ''} onClick={() => pickMode('custom')}>Custom</button>
        </div>
      )}
      {mode === 'full' && splits.length === 1 && <div className="sub">Full: the whole {fmtSplit(amount)} is {splits[0].name}'s, your share {fmtSplit(0)}.</div>}
      {mode === 'ratio' && splits.length > 0 && <div className="sub">Ratio: type parts, 2:1:1 splits {fmtSplit(amount)} as {fmtSplit(amount / 2)} / {fmtSplit(amount / 4)} / {fmtSplit(amount / 4)}. You are counted too.</div>}
      {splits.length > 0 && (
        <div style={{ margin: '6px 0' }}>
          <div className="seg" style={{ margin: '6px 0' }}>
            <button className={!splits.some((s) => s.pub) ? 'seg-on' : ''} onClick={() => setSplits(splits.map((s) => ({ ...s, pub: false })))}>🔒 Private</button>
            <button className={splits.some((s) => s.pub) ? 'seg-on' : ''} onClick={() => setSplits(splits.map((s) => ({ ...s, pub: true })))}>📣 Public</button>
          </div>
          <div className="sub">{splits.some((s) => s.pub) ? 'Public: after saving you can send each friend a WhatsApp with their running due.' : 'Private: only you see this split. Nobody is messaged.'}</div>
        </div>
      )}
      {splits.map((s, i) => (
        <div key={i} className="split-row">
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</span>
          {mode === 'ratio' && (
            <input className="input" style={{ width: 46, margin: 0, textAlign: 'center', padding: '4px 2px' }} inputMode="numeric" value={String(parts[i] ?? 1)} onChange={(e) => setPart(i, parseInt(e.target.value.replace(/[^0-9]/g, '') || '1', 10))} />
          )}
          {mode === 'custom' ? (
            <input className="input" style={{ width: 84, margin: 0 }} inputMode="decimal" value={String(s.share)} onChange={(e) => setSplits(splits.map((x, j) => (j === i ? { ...x, share: parseFloat(e.target.value) || 0 } : x)))} />
          ) : <b>{fmtSplit(s.share)}</b>}
          <button className="icon-btn" onClick={() => removeAt(i)}>✕</button>
        </div>
      ))}
      {mode === 'ratio' && splits.length > 0 && (
        <div className="split-row">
          <span style={{ flex: 1, minWidth: 0 }}>You</span>
          <input className="input" style={{ width: 46, margin: 0, textAlign: 'center', padding: '4px 2px' }} inputMode="numeric" value={String(youParts)} onChange={(e) => setYou(parseInt(e.target.value.replace(/[^0-9]/g, '') || '1', 10))} />
          <b>{fmtSplit(mine)}</b>
          <span style={{ width: 28 }} />
        </div>
      )}
      {splits.length > 0 && <div className="sub">Your share {fmtSplit(mine)} · others owe you {fmtSplit(others)}{mine < 0 ? ' (custom shares are more than the total)' : ''}</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
        <button className="btn-small" disabled={splits.length >= MAX_OTHERS} onClick={() => setPicker(true)}>📇 Pick from contacts</button>
        {splits.length >= 1 && <button className="btn-small" onClick={() => {
          const n = prompt('Save these people as a group. Group name:');
          if (n && n.trim()) update((d) => ({ ...d, groups: [...d.groups, { id: uid(), name: n.trim(), members: splits.map((s) => ({ name: s.name, phone: s.phone })) }] }));
        }}>💾 Save as group</button>}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <input className="input" style={{ flex: 1, margin: 0 }} placeholder="Or type a name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-small" onClick={() => { if (name.trim()) { addPeople([{ name: name.trim() }]); setName(''); } }}>Add</button>
      </div>
      {picker && <ContactPicker chosen={splits.map((s) => s.name)} max={MAX_OTHERS - splits.length} close={() => setPicker(false)} onDone={(c) => { addPeople(c); setPicker(false); }} />}
    </div>
  );
}

/* ---------- Split setup: the type of split is chosen right after the people are picked ---------- */
export function SplitSetup({ amount, members, onClose, onSave }: { amount: number; members: { name: string; phone?: string }[]; onClose: () => void; onSave: (r: SplitChoice) => void }) {
  useBack(true, onClose);
  const [mode, setMode] = useState<SplitMode>('equal');
  const [parts, setParts] = useState<number[]>(() => members.map(() => 1));
  const [youParts, setYouParts] = useState(1);
  const [custom, setCustom] = useState<number[]>(() => members.map(() => 0));
  const money = (n: number) => formatMoney(n, undefined, Math.round(Math.abs(n) * 100) % 100 !== 0);
  const { shares, mine } = setupShares(amount, mode, members.length, parts, youParts, custom);
  const canFull = members.length === 1; // the whole bill on one friend needs exactly one friend
  const part = (v: string) => Math.min(99, Math.max(1, parseInt(v.replace(/[^0-9]/g, '') || '1', 10)));
  const pubNote = members.some((m) => phone10(m.phone).length === 10) ? ' Friends with a number can be sent a WhatsApp with what they owe.' : '';
  return (
    <div className="sheet-backdrop" style={{ zIndex: 140 }} onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">👥 Split {money(amount)} · {members.length + 1} people</div>
        <div className="sub" style={{ marginTop: -2 }}>How should it be split?</div>
        <div className="seg" style={{ margin: '6px 0 8px' }}>
          <button className={mode === 'equal' ? 'seg-on' : ''} onClick={() => setMode('equal')}>Equal</button>
          {canFull && <button className={mode === 'full' ? 'seg-on' : ''} onClick={() => setMode('full')}>Full</button>}
          <button className={mode === 'ratio' ? 'seg-on' : ''} onClick={() => setMode('ratio')}>Ratio</button>
          <button className={mode === 'custom' ? 'seg-on' : ''} onClick={() => setMode('custom')}>Custom</button>
        </div>
        {members.map((m, i) => (
          <div key={i} className="split-row">
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.name}</span>
            {mode === 'ratio' && <input className="input" style={{ width: 46, margin: 0, textAlign: 'center', padding: '4px 2px' }} inputMode="numeric" value={String(parts[i] ?? 1)} onChange={(e) => setParts(parts.map((x, j) => (j === i ? part(e.target.value) : x)))} />}
            {mode === 'custom' ? <input className="input" style={{ width: 84, margin: 0 }} inputMode="decimal" value={String(custom[i] ?? 0)} onChange={(e) => setCustom(custom.map((x, j) => (j === i ? parseFloat(e.target.value.replace(/[^0-9.]/g, '')) || 0 : x)))} /> : <b>{money(shares[i] ?? 0)}</b>}
            <span style={{ width: 28 }} />
          </div>
        ))}
        <div className="split-row">
          <span style={{ flex: 1, minWidth: 0 }}>You</span>
          {mode === 'ratio' && <input className="input" style={{ width: 46, margin: 0, textAlign: 'center', padding: '4px 2px' }} inputMode="numeric" value={String(youParts)} onChange={(e) => setYouParts(part(e.target.value))} />}
          <b>{money(mine)}</b>
          <span style={{ width: 28 }} />
        </div>
        <div className="sub" style={{ marginTop: 6 }}>
          {mode === 'equal' && `Equal: everyone pays the same, ${money(shares[0] ?? 0)} each.`}
          {mode === 'full' && canFull && `Full: the whole ${money(amount)} is ${members[0].name}'s, your share ${money(0)}.`}
          {mode === 'ratio' && 'Ratio: type parts like 2:1:1. You are counted too.'}
          {mode === 'custom' && `Custom: type each person's exact amount.${mine < 0 ? ' (the friends amounts are more than the total)' : ''}`}
          {pubNote}
        </div>
        <button className="btn-primary" style={{ marginTop: 10 }} onClick={() => onSave({ mode, shares, parts, you: youParts })}>Save split</button>
        <button className="btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/* ---------- Public splits: running dues + prefilled WhatsApp message ---------- */
export function duesFor(db: DB, name: string, onlyPublic: boolean) {
  let total = 0; const items: string[] = []; let phone: string | undefined;
  for (const t of [...db.txns].sort(cmpNewest)) for (const s of t.splits || []) {
    if (s.name !== name || s.share <= 0) continue;
    const rem = remainingOf(s);
    if (!(rem > 0)) continue;
    if (onlyPublic && !s.pub) continue;
    total += rem; items.push(`${t.date.slice(5).split('-').reverse().join('/')} ${t.merchant} ${fmtINR(rem)}`);
    phone = phone || s.phone;
  }
  return { total: round2(total), items, phone };
}
export function waNumber(p?: string): string | null {
  if (!p) return null;
  let d = p.replace(/[^\d+]/g, '');
  const plus = d.startsWith('+'); d = d.replace(/\D/g, '');
  if (!plus && d.length === 10) d = '91' + d;
  if (!plus && d.length === 11 && d.startsWith('0')) d = '91' + d.slice(1);
  return d.length >= 11 ? d : null;
}
export function dueMessage(name: string, total: number, items: string[]) {
  const shown = items.slice(0, 10); // newest first
  const more = items.length - shown.length;
  return `Hi ${name.split(' ')[0]}, your running due to me is ${fmtINR(total)}.\n${shown.join('\n')}${more > 0 ? `\n(+${more} earlier)` : ''}\nTotal due: ${fmtINR(total)}`;
}
export async function sendWhatsApp(name: string, total: number, items: string[], phone?: string, footer = ''): Promise<string> {
  const text = dueMessage(name, total, items) + footer;
  const n = waNumber(phone);
  if (!n) { try { await Share.share({ text, dialogTitle: `Send to ${name}` }); } catch { /* cancelled */ } return `${name} has no phone number saved, so I opened the share sheet. Pick WhatsApp and the contact.`; }
  window.open(`https://wa.me/${n}?text=${encodeURIComponent(text)}`, '_blank');
  return '';
}

export function WaSheet({ db, names, close }: { db: DB; names: string[]; close: () => void }) {
  const [msg, setMsg] = useState('');
  useBack(true, close);
  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">Tell your friends their due</div>
        <div className="sub">Public split saved. One tap opens WhatsApp with the message already written; you press send.</div>
        {names.map((n) => {
          const d = duesFor(db, n, true);
          return (
            <div key={n} className="card" style={{ margin: '8px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{n}</b><b>{fmtINR(d.total)}</b></div>
              <div className="sub" style={{ whiteSpace: 'pre-wrap' }}>{d.items.slice(0, 5).join('\n')}</div>
              <button className="btn-primary" onClick={async () => { const g = db.groups.find((x) => x.cloud && x.members.some((m) => m.name === n)); setMsg(await sendWhatsApp(n, d.total, d.items, d.phone, g ? `\n\nSee every expense in the app: More > Shared groups > Join a group. Group "${g.name}", code ${g.cloud!.code}, with your own number.` : '')); }}>Send on WhatsApp</button>
            </div>
          );
        })}
        {msg && <div className="notice">{msg}</div>}
        <button className="btn-ghost" onClick={close}>Not now</button>
      </div>
    </div>
  );
}

/* ---------- Friends: who owes what, settle up ---------- */
type FriendLine = { name: string; phone?: string; due: number; dueCount: number; settled: number; settledCount: number; total: number; count: number };

/** One friend in the list: their due, what was split in all, and a tap for every expense. */
function FriendCard({ p, db, open, settle, remind, wa }: { p: FriendLine; db: DB; open: () => void; settle: () => void; remind: () => void; wa: () => void }) {
  const pub = duesFor(db, p.name, true).total;
  const priv = Math.max(0, round2(p.due - pub));
  return (
    <div className="card" onClick={open} style={{ cursor: 'pointer' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <b style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</b>
        <b style={{ color: p.due > 0 ? 'var(--accent)' : 'var(--muted)', whiteSpace: 'nowrap' }}>{p.due > 0 ? fmtINR(p.due) : 'settled ✓'}</b>
      </div>
      <div className="sub">
        {p.dueCount > 0 ? `${p.dueCount} split${p.dueCount === 1 ? '' : 's'} pending` : 'All paid back'} · {p.count} split{p.count === 1 ? '' : 's'} in all · {fmtINR(p.total)} their part{priv > 0 ? ` · ${fmtINR(priv)} private` : ''} · tap for every expense ›
      </div>
      {p.due > 0 && (
        <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
          <button className="btn-small" onClick={settle}>✓ Settled</button>
          <button className="btn-small" onClick={remind}>📤 Remind</button>
          {pub > 0 && <button className="btn-small" onClick={wa}>💬 WhatsApp due {fmtINR(pub)}</button>}
        </div>
      )}
    </div>
  );
}

export function FriendsScreen({ ctx }: { ctx: { db: DB; update: (fn: (d: DB) => DB) => void; back: () => void; goShared?: () => void; openDetail?: (t: Txn) => void } }) {
  const { db } = ctx;
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [settleFor, setSettleFor] = useState<string | null>(null);
  const people = useMemo<FriendLine[]>(() => {
    const m = new Map<string, FriendLine>();
    for (const t of db.txns) for (const s of t.splits || []) {
      if (!(s.share > 0)) continue;
      const e = m.get(s.name) || { name: s.name, phone: s.phone, due: 0, dueCount: 0, settled: 0, settledCount: 0, total: 0, count: 0 };
      const rem = remainingOf(s);
      const back = paidOf(s);
      if (rem > 0) { e.due += rem; e.dueCount++; }
      if (back > 0) { e.settled += back; e.settledCount++; }
      e.total += s.share; e.count++;
      if (!e.phone && s.phone) e.phone = s.phone;
      m.set(s.name, e);
    }
    return [...m.values()].map((o) => ({ ...o, due: round2(o.due), settled: round2(o.settled), total: round2(o.total) }));
  }, [db.txns]);
  const owing = people.filter((p) => p.due > 0).sort((a, b) => b.due - a.due);
  const done = people.filter((p) => !(p.due > 0)).sort((a, b) => b.settled - a.settled);
  const grand = round2(owing.reduce((a, o) => a + o.due, 0));
  async function remind(o: { name: string; total: number; items: string[] }) {
    const text = `Hi ${o.name.split(' ')[0]}, quick reminder: you owe me ${fmtINR(o.total)}.\n${o.items.slice(0, 8).join('\n')}`;
    try { await Share.share({ text, dialogTitle: `Remind ${o.name}` }); } catch { setMsg('Could not open share.'); }
  }
  if (open) return <PersonSplits db={db} update={ctx.update} name={open} back={() => setOpen(null)} openDetail={ctx.openDetail} />;
  return (
    <div className="screen">
      <button className="back-btn" onClick={ctx.back}>‹ Back</button>
      <div className="greet">Friends & settle up</div>
      <div className="card">
        <div className="stat-label">Friends owe you</div>
        <div className="stat-val" style={{ color: 'var(--accent)' }}>{fmtINR(grand)}</div>
        <div className="sub">Tap a person to see every expense you split with them: the bill, their part and your part.</div>
      </div>
      {people.length === 0 && <div className="empty">Nobody owes you anything right now.</div>}
      {owing.map((o) => (
        <FriendCard key={o.name} p={o} db={db} open={() => setOpen(o.name)} settle={() => setSettleFor(o.name)} remind={() => remind({ name: o.name, total: o.due, items: duesFor(db, o.name, false).items })} wa={async () => { const d = duesFor(db, o.name, true); setMsg(await sendWhatsApp(o.name, d.total, d.items, d.phone)); }} />
      ))}
      {done.length > 0 && (
        <div>
          <div className="card-title" style={{ marginTop: 14 }}>All settled ({done.length})</div>
          {done.map((o) => (
            <FriendCard key={o.name} p={o} db={db} open={() => setOpen(o.name)} settle={() => setSettleFor(o.name)} remind={() => remind({ name: o.name, total: 0, items: [] })} wa={() => { /* nothing left to ask for */ }} />
          ))}
        </div>
      )}
      <button className="btn-primary" onClick={() => ctx.goShared?.()}>👥 Shared groups (friends see everything)</button>
      {db.groups.length > 0 && (
        <div className="card">
          <div className="card-title">Saved groups</div>
          {db.groups.map((g) => (
            <div key={g.id} className="kv"><span>{g.name} · {g.members.length + 1} people</span>
              <button className="icon-btn" onClick={() => ctx.update((d) => ({ ...d, groups: d.groups.filter((x) => x.id !== g.id) }))}>✕</button></div>
          ))}
        </div>
      )}
      {msg && <div className="notice">{msg}</div>}
      {settleFor && <SettleSheet db={db} update={ctx.update} name={settleFor} close={() => setSettleFor(null)} done={(m) => setMsg(m)} />}
    </div>
  );
}

/* ---------- Settle: an amount received, spread over that person's oldest bills first ---------- */
export function SettleSheet({ db, update, name, close, done }: { db: DB; update: (fn: (d: DB) => DB) => void; name: string; close: () => void; done: (msg: string) => void }) {
  const rows = useMemo(() => personSplitRows(db.txns, name), [db.txns, name]);
  const due = useMemo(() => rows.reduce((a, r) => a + Math.round(r.remaining * 100), 0) / 100, [rows]);
  const [val, setVal] = useState(due ? String(due) : '');
  useBack(true, close);
  const amt = Math.max(0, Math.round((Number(val) || 0) * 100) / 100);
  const plan = useMemo(() => planSettle(rows, amt), [rows, amt]);
  const first = name.split(' ')[0];
  const left = Math.max(0, Math.round((due - plan.applied) * 100) / 100);
  const openCount = rows.filter((r) => r.remaining > 0).length;
  function save() {
    const lines = plan.lines.filter((l) => l.applied > 0);
    if (!lines.length) return;
    for (const l of lines) {
      const t = db.txns.find((x) => x.id === l.txnId);
      const sh = t?.splits?.find((x) => x.name === name);
      if (t?.grp && sh?.pub) pushPayment(t.grp, phone10(sh.phone), 'owner', l.applied, `settled ${t.merchant}`);
    }
    update((d) => ({ ...d, txns: applySettle(d.txns, name, lines) }));
    done(`${fmtINR(plan.applied)} settled with ${first}.${left > 0 ? ` ${fmtINR(left)} still pending.` : ' Nothing pending now.'}`);
    close();
  }
  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">Settle with {first}</div>
        <div className="sub">
          {due > 0
            ? `${fmtINR(due)} pending across ${openCount} bill${openCount === 1 ? '' : 's'}. Type what came back; the oldest bill clears first.`
            : 'Nothing is pending.'}
        </div>
        <input className="input" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" aria-label="Amount received" style={{ marginTop: 10, fontSize: 20, fontWeight: 700 }} />
        <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
          {due > 0 && <button className="chip" onClick={() => setVal(String(due))}>Full {fmtINR(due)}</button>}
          {[100, 500, 1000, 2000].filter((n) => n < due).map((n) => <button key={n} className="chip" onClick={() => setVal(String(n))}>{fmtINR(n)}</button>)}
        </div>
        {plan.lines.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div className="sub">Goes on these bills, oldest first</div>
            {plan.lines.map((l) => (
              <div key={l.txnId} className="kv" style={{ padding: '6px 0' }}>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.merchant} · {dayLabel(l.date)}</span>
                <span style={{ whiteSpace: 'nowrap' }}>{fmtINR(l.applied)} {l.closes ? '· full' : `· ${fmtINR(Math.round((l.share - l.paidAfter) * 100) / 100)} left`}</span>
              </div>
            ))}
          </div>
        )}
        {plan.left > 0 && <div className="notice">{fmtINR(plan.left)} is more than {first} owes, so only {fmtINR(plan.applied)} is recorded.</div>}
        <div className="sub" style={{ marginTop: 10 }}>{left > 0 ? `${fmtINR(left)} will still be pending.` : due > 0 ? 'This clears everything.' : ''}</div>
        <button className="btn-primary" style={{ marginTop: 10 }} disabled={!(plan.applied > 0)} onClick={save}>Settle {fmtINR(plan.applied)}</button>
        <button className="btn-ghost" onClick={close}>Cancel</button>
      </div>
    </div>
  );
}

/* ---------- One person: every expense that was split with them ---------- */
export function PersonSplits({ db, update, name, back, openDetail }: { db: DB; update: (fn: (d: DB) => DB) => void; name: string; back: () => void; openDetail?: (t: Txn) => void }) {
  const rows = useMemo(() => personSplitRows(db.txns, name), [db.txns, name]);
  const sum = useMemo(() => personSplitSummary(rows), [rows]);
  const [msg, setMsg] = useState('');
  const [hideSettled, setHideSettled] = useState(false);
  const [settling, setSettling] = useState(false);
  const [pdfAsk, setPdfAsk] = useState(false);
  const [busy, setBusy] = useState('');
  useBack(true, back);
  const pub = duesFor(db, name, true);
  async function makePdf(lang: SplitLang) {
    setPdfAsk(false);
    setBusy('pdf');
    setMsg('');
    try {
      const m = splitPdfModel(rows, name, todayStr());
      if (!m.lines.length) { setMsg('Nothing pending, so there is nothing to send.'); setBusy(''); return; }
      const bytes = await buildSplitPdf(m, lang);
      const fn = `split-${(name || 'person').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${m.from}-to-${m.to}-${lang}.pdf`;
      const r = await shareSplitPdf(bytes, fn);
      setMsg(r || 'PDF ready. Choose WhatsApp in the share sheet.');
    } catch (e: any) {
      setMsg('Could not make the PDF: ' + String(e?.message || e).slice(0, 90));
    }
    setBusy('');
  }
  const list = hideSettled ? rows.filter((r) => !r.settled) : rows;
  const first = name.split(' ')[0];
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">{name}</div>
      <div className="card">
        <div className="stat-label">{sum.due > 0 ? 'Owes you' : 'All settled'}</div>
        <div className="stat-val" style={{ color: sum.due > 0 ? 'var(--accent)' : 'var(--muted)' }}>{fmtINR(sum.due)}</div>
        <div className="sub">
          {sum.dueCount} of {sum.count} split{sum.count === 1 ? '' : 's'} pending
          {sum.settled > 0 ? ` · ${fmtINR(sum.settled)} already paid back` : ''}
          {` · ${fmtINR(sum.total)} their part in all`}
        </div>
        {sum.due > 0 && (
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <button className="btn-small" onClick={() => setSettling(true)}>✓ Settle</button>
            <button className="btn-small" disabled={busy === 'pdf'} onClick={() => setPdfAsk(true)}>{busy === 'pdf' ? 'PDF…' : '📄 PDF'}</button>
            {pub.total > 0 && <button className="btn-small" onClick={async () => setMsg(await sendWhatsApp(name, pub.total, pub.items, pub.phone))}>💬 WhatsApp due {fmtINR(pub.total)}</button>}
          </div>
        )}
      </div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <div className="card-title" style={{ margin: 0 }}>Every split with {first} ({rows.length})</div>
          {sum.settledCount > 0 && <button className="btn-small" onClick={() => setHideSettled(!hideSettled)}>{hideSettled ? `Show paid (${sum.settledCount})` : 'Hide paid'}</button>}
        </div>
        {rows.length === 0 && <div className="sub">No splits with {first} yet.</div>}
        {list.map((r) => {
          const t = db.txns.find((x) => x.id === r.id);
          return (
            <div key={r.id} className="txn-row" onClick={() => { if (t && openDetail) openDetail(t); }}>
              <CatIcon db={db} name={r.category} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.merchant}</span>
                  <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{fmtINR(r.share)}</span>
                </div>
                <div className="txn-meta">
                  {dayLabel(r.date, r.time)} · bill {fmtINR(r.amount)} · your part {fmtINR(r.mine)} · {r.remaining <= 0 ? 'paid back ✓' : r.paid > 0 ? `${fmtINR(r.paid)} paid · ${fmtINR(r.remaining)} pending` : 'pending'}{r.pub ? ' · 📣' : ' · 🔒'}
                </div>
              </div>
              {openDetail && <span style={{ color: 'var(--muted)', alignSelf: 'center' }}>›</span>}
            </div>
          );
        })}
        {list.length > 0 && <div className="sub" style={{ marginTop: 8 }}>Tap any expense to open it: original SMS or email, category, split and edit.</div>}
      </div>
      {msg && <div className="notice">{msg}</div>}
      {settling && <SettleSheet db={db} update={update} name={name} close={() => setSettling(false)} done={(m) => setMsg(m)} />}
      {pdfAsk && (
        <div className="sheet-backdrop" onClick={() => setPdfAsk(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">PDF language</div>
            <div className="sub">Only the bills still pending, with the date, amount, place, their share and your share. Amounts stay in English digits.</div>
            <button className="btn-primary" style={{ marginTop: 10 }} onClick={() => void makePdf('hi')}>हिंदी में</button>
            <button className="btn-primary" style={{ marginTop: 8 }} onClick={() => void makePdf('en')}>In English</button>
            <button className="btn-ghost" onClick={() => setPdfAsk(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Google: login (= backup account) + Gmail accounts to read ---------- */
export function GoogleScreen({ ctx }: { ctx: { db: DB; update: (fn: (d: DB) => DB) => void; back: () => void } }) {
  const { db } = ctx;
  const [login, setLogin] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function refresh() {
    const l = await getLoginEmail(); setLogin(l);
    const s: Record<string, string> = {};
    for (const e of [...(l ? [l] : []), ...db.gmailAccounts]) s[e] = await tokenState(e);
    setStates(s);
  }
  useEffect(() => { refresh(); /* eslint-disable-next-line */ }, [db.gmailAccounts.length]);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setMsg(''); try { await fn(); } catch (e: any) { setMsg(`Google said: ${String(e?.message || e).slice(0, 200)}`); } setBusy(false); refresh(); };

  async function syncAll(days?: number) {
    const accts = [...new Set([...(login ? [login] : []), ...db.gmailAccounts])];
    let total = 0; const notes: string[] = [];
    for (const a of accts) {
      const r = await syncGmailAccount(db, a, days);
      if (r.error === 'SIGN_IN_NEEDED') { notes.push(`${a}: tap "Sign in again"`); continue; }
      if (r.error) { notes.push(`${a}: ${r.error}`); continue; }
      if (r.upgrades.length) ctx.update((d) => applyUpgrades(d, r.upgrades));
      total += r.found; notes.push(`${a}: read ${r.read}, ${r.found} new`);
      if (r.items.length) ctx.update((d) => ({ ...d, ...ingestFields(d, r.items), lastSync: new Date().toISOString(), lastSyncResult: `Gmail API: ${r.found} new` }));
    }
    setMsg(`${total} new transactions in Review.\n${notes.join('\n')}`);
  }
  return (
    <div className="screen">
      <button className="back-btn" onClick={ctx.back}>‹ Back</button>
      <div className="greet">Google account</div>
      <MailStatusCard db={db} update={ctx.update} />
      <div className="card">
        <div className="card-title">Backup</div>
        {login ? (
          <>
            <div className="sub">{login} · {states[login] === 'ok' ? 'connected' : 'needs reconnect'} · backs up by itself every day</div>
            <div className="sub">{db.lastBackup ? `Last backup: ${db.lastBackupResult || db.lastBackup}` : 'No backup yet.'}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {states[login] !== 'ok' && <button className="btn-primary" disabled={busy} onClick={() => run(async () => { await loginWithGoogle(); })}>Reconnect</button>}
              <button className="btn-small" disabled={busy} onClick={() => run(async () => { const id = await backupToDrive(db); ctx.update((d) => ({ ...d, lastBackup: new Date().toISOString(), lastBackupResult: `Google Drive (${login}), ${db.txns.length} transactions` })); setMsg(`Backed up ${db.txns.length} transactions.`); void id; })}>Back up now</button>
              <button className="btn-small" disabled={busy} onClick={() => run(async () => {
                const r = await restoreFromDrive();
                if (!r) { setMsg('No backup found yet.'); return; }
                ctx.update((d) => restoreMerge(d, r)); setMsg(`Restored: ${r.txns.length} transactions merged, no duplicates.`);
              })}>Restore</button>
            </div>
          </>
        ) : (
          <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy} onClick={() => run(async () => { const e = await loginWithGoogle();
            let note = '';
            if (db.txns.length === 0) {
              try { const r = await restoreFromDrive(); if (r) { ctx.update((d) => restoreMerge(d, r)); note = ` Restored ${r.txns.length} transactions.`; } } catch { /* no backup yet */ }
            }
            setMsg(`Signed in as ${e}.${note}`); })}>{busy ? 'Opening Google…' : 'Sign in with Google'}</button>
        )}
      </div>
      {msg && <div className="notice" style={{ whiteSpace: 'pre-line' }}>{msg}</div>}
    </div>
  );
}

export function MailStatusCard({ db, update }: { db: DB; update: (fn: (d: DB) => DB) => void }) {
  const [st, setSt] = useState<MailStatus | null>(null);
  const [need, setNeed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [loginNow, setLoginNow] = useState('');
  useEffect(() => {
    const f = () => { getMailStatus().then(setSt); getLoginEmail().then((e) => setLoginNow(e || '')); reconnectList().then(setNeed); };
    f(); const t = setInterval(f, 5000); return () => clearInterval(t);
  }, []);
  const accts = [...new Set([...(loginNow ? [loginNow] : []), ...db.gmailAccounts])].filter((e) => e.includes('@'));
  async function reconnect(add: boolean) {
    setBusy(true);
    try {
      if (add) { const r = await googleSignIn(true); if (r.email !== loginNow && !db.gmailAccounts.includes(r.email) && db.gmailAccounts.length < 3) update((d) => ({ ...d, gmailAccounts: [...d.gmailAccounts, r.email] })); } else await reconnectAccount();
      window.dispatchEvent(new Event('et-gmail-now'));
    } catch { /* cancelled */ }
    setBusy(false);
  }
  return (
    <div className="card">
      <div className="card-title">Email</div>
      {accts.length === 0 && <div className="sub">No Gmail connected yet.</div>}
      {accts.map((e) => {
        const bad = need.includes(e.toLowerCase());
        return <div key={e} className="sub" style={{ marginTop: 4 }}>{bad ? '⚠' : '✓'} {e} · {bad ? 'needs reconnect' : 'checked automatically'}</div>;
      })}
      {st && !need.length && <div className="sub" style={{ marginTop: 4 }}>Last check {new Date(st.at).toLocaleTimeString()}</div>}
      {need.length > 0 && <button className="btn-primary" style={{ marginTop: 8 }} disabled={busy} onClick={() => reconnect(false)}>Reconnect Gmail</button>}
      {db.gmailAccounts.length < 3 && <button className="link-danger" style={{ color: 'var(--muted)', marginTop: 6 }} disabled={busy} onClick={() => reconnect(true)}>+ Add another Gmail</button>}
    </div>
  );
}

function BgLine() {
  const [s, setS] = useState<any>(null);
  useEffect(() => { bgStatus().then(setS); }, []);
  if (!s) return null;
  const f = (t: number) => (t ? new Date(t).toLocaleString() : 'not yet');
  return (
    <div className="sub" style={{ marginTop: 4 }}>
      Background (app closed): backup {f(s.backupAt)}{s.errBackup ? ` (${s.errBackup === 'SIGN_IN_NEEDED' ? 'open Google screen and sign in once' : s.errBackup})` : ''} · email check {f(s.mailOkAt)}{s.errMail ? ` (${s.errMail})` : ''}
    </div>
  );
}
