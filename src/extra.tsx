import { useEffect, useMemo, useState } from 'react';
import { Share } from '@capacitor/share';
import { DB, SplitShare, SplitGroup, Txn } from './types';
import { INCOME_CATEGORIES } from './types';
import { cleanText, cmpNewest, allCategories, fmtINR, fmtTime, uid, categoryColor, dayLabel, timeOf } from './store';
import { shortDesc } from './parse';
import { CatIcon, NewCategorySheet } from './cat';
import { pushPayment, phone10 } from './cloud';
import { SmsInbox, isNative } from './autosync';
import { isDup, ingestFields, mergeBackup } from './dedupe';
import { getMailStatus, MailStatus, applyUpgrades, bgStatus, getLoginEmail, loginWithGoogle, logoutGoogle, googleSignIn, tokenState, syncGmailAccount, backupToDrive, restoreFromDrive, ensureLoginToken } from './google';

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
export function TxnDetail({ t, db, close, edit, applyGroup, applyPeople, setCat, update }: { update?: (fn: (d: DB) => DB) => void; setCat?: (t: Txn, cat: string) => void; applyPeople?: (t: Txn, c: { name: string; phone?: string }[]) => void; applyGroup?: (t: Txn, g: SplitGroup) => void; t: Txn; db: DB; close: () => void; edit: (t: Txn) => void }) {
  useBack(true, close);
  const [pick, setPick] = useState(false);
  const [cat, setCatState] = useState(t.category);
  const [newCat, setNewCat] = useState(false);
  const [full, setFull] = useState(false);
  const from = t.origFrom || (t.source === 'sms' ? 'SMS' : t.source === 'email' ? 'Email' : t.source === 'import' ? 'Imported' : t.source === 'recurring' ? 'Recurring' : 'Added by you');
  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">{t.merchant}</div>
        <div style={{ fontSize: 26, fontWeight: 800, color: t.kind === 'income' ? 'var(--pos)' : 'var(--text)' }}>{t.kind === 'income' ? '+' : '−'}{fmtINR(t.amount)}</div>
        <div className="sub" style={{ marginTop: 6 }}>
          <CatIcon db={db} name={cat} size={22} /> {cat}
        </div>
        {setCat && (
          <div className="card">
            <div className="card-title">Category</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {(t.kind === 'income' ? INCOME_CATEGORIES.map((n) => ({ name: n, color: '#86e8b8' })) : allCategories(db)).map((c) => (
                <button key={c.name} className={cat === c.name ? 'chip seg-on' : 'chip'} style={cat === c.name ? { background: 'var(--accent)', color: 'var(--onaccent)' } : undefined} onClick={() => { setCatState(c.name); setCat(t, c.name); }}>
                  <CatIcon db={db} name={c.name} size={20} /> {c.name}
                </button>
              ))}
              {update && <button className="chip" onClick={() => setNewCat(true)}>➕ New</button>}
            </div>
            {newCat && update && <NewCategorySheet db={db} update={update} close={() => setNewCat(false)} onCreated={(n) => { setCatState(n); setCat(t, n); }} />}
          </div>
        )}
        {!(t.splits && t.splits.length) && t.kind === 'expense' && applyGroup && (
          <div className="card" style={{ borderColor: 'var(--accent)' }}>
            <div className="card-title">👥 Split this {fmtINR(t.amount)}</div>
            <div className="sub">One tap splits equally. Friends get a WhatsApp with what they owe.</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {db.groups.map((g) => <button key={g.id} className="chip" onClick={() => applyGroup(t, g)}>👥 {g.name} ({g.members.length + 1}){g.cloud ? ' 🔗' : ''}</button>)}
              <button className="chip" onClick={() => setPick(true)}>＋ Pick friends</button>
            </div>
          </div>
        )}
        {pick && applyPeople && <ContactPicker chosen={[]} max={9} close={() => setPick(false)} onDone={(c) => { setPick(false); if (c.length) applyPeople(t, c); }} />}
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

export function SplitEditor({ db, update, amount, splits, setSplits, setGrp }: { setGrp?: (g: string | undefined) => void; db: DB; update: (fn: (d: DB) => DB) => void; amount: number; splits: SplitShare[]; setSplits: (s: SplitShare[]) => void }) {
  const [picker, setPicker] = useState(false);
  const [name, setName] = useState('');
  const [custom, setCustom] = useState(false);
  const people = splits.length + 1; // you + others
  const MAX_OTHERS = 9; // groups of 2 to 10 people including you

  function equalize(list: SplitShare[]): SplitShare[] {
    if (list.length === 0) return list;
    const each = round2(amount / (list.length + 1));
    return list.map((s) => ({ ...s, share: each }));
  }
  useEffect(() => { if (!custom && splits.length) setSplits(equalize(splits)); /* eslint-disable-next-line */ }, [amount]);

  function addPeople(c: { name: string; phone?: string }[]) {
    const have = new Set(splits.map((s) => s.name));
    const add = c.filter((x) => !have.has(x.name)).slice(0, MAX_OTHERS - splits.length).map((x) => ({ name: x.name, phone: x.phone, share: 0, settled: false, pub: splits.some((s) => s.pub) }));
    const next = [...splits, ...add];
    setSplits(custom ? next : equalize(next));
  }
  const others = splits.reduce((a, s) => a + s.share, 0);
  const mine = round2(amount - others);
  return (
    <div className="card" style={{ margin: '8px 0' }}>
      <div className="card-title">👥 Split with friends · {people} {people === 1 ? 'person' : 'people'} (max 10)</div>
      {db.groups.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
          {db.groups.map((g) => <button key={g.id} className="chip" onClick={() => { setSplits(equalize(g.members.slice(0, MAX_OTHERS).map((m) => ({ name: m.name, phone: m.phone, share: 0, settled: false, pub: !!g.cloud })))); setGrp?.(g.cloud?.gid); setCustom(false); }}>👥 {g.name} ({g.members.length + 1}){g.cloud ? ' 🔗' : ''}</button>)}
        </div>
      )}
      {splits.length > 0 && (
        <div className="seg" style={{ margin: '6px 0' }}>
          <button className={!custom ? 'seg-on' : ''} onClick={() => { setCustom(false); setSplits(equalize(splits)); }}>Equal</button>
          <button className={custom ? 'seg-on' : ''} onClick={() => setCustom(true)}>Custom amounts</button>
        </div>
      )}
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
          {custom ? (
            <input className="input" style={{ width: 84, margin: 0 }} inputMode="decimal" value={String(s.share)} onChange={(e) => setSplits(splits.map((x, j) => (j === i ? { ...x, share: parseFloat(e.target.value) || 0 } : x)))} />
          ) : <b>{fmtINR(s.share)}</b>}
          <button className="icon-btn" onClick={() => { const n = splits.filter((_, j) => j !== i); setSplits(custom ? n : equalize(n)); }}>✕</button>
        </div>
      ))}
      {splits.length > 0 && <div className="sub">Your share {fmtINR(mine)} · others owe you {fmtINR(others)}{mine < 0 ? ' (custom shares are more than the total)' : ''}</div>}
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


/* ---------- Public splits: running dues + prefilled WhatsApp message ---------- */
export function duesFor(db: DB, name: string, onlyPublic: boolean) {
  let total = 0; const items: string[] = []; let phone: string | undefined;
  for (const t of [...db.txns].sort(cmpNewest)) for (const s of t.splits || []) {
    if (s.name !== name || s.settled || s.share <= 0) continue;
    if (onlyPublic && !s.pub) continue;
    total += s.share; items.push(`${t.date.slice(5).split('-').reverse().join('/')} ${t.merchant} ${fmtINR(s.share)}`);
    phone = phone || s.phone;
  }
  return { total: round2(total), items, phone };
}
function waNumber(p?: string): string | null {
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
export function FriendsScreen({ ctx }: { ctx: { db: DB; update: (fn: (d: DB) => DB) => void; back: () => void; goShared?: () => void } }) {
  const { db } = ctx;
  const [msg, setMsg] = useState('');
  const owed = useMemo(() => {
    const m = new Map<string, { name: string; phone?: string; total: number; items: string[] }>();
    for (const t of [...db.txns].sort(cmpNewest)) for (const s of t.splits || []) {
      if (s.settled || s.share <= 0) continue;
      const e = m.get(s.name) || { name: s.name, phone: s.phone, total: 0, items: [] };
      e.total += s.share; e.items.push(`${t.merchant} ${fmtINR(s.share)} (${t.date})`);
      m.set(s.name, e);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [db.txns]);
  const grand = owed.reduce((a, o) => a + o.total, 0);
  function settle(name: string) {
    for (const t of db.txns) if (t.grp) for (const s of t.splits || []) if (s.name === name && !s.settled && s.share > 0 && s.pub) pushPayment(t.grp, phone10(s.phone), 'owner', s.share, `settled ${t.merchant}`);
    ctx.update((d) => ({ ...d, txns: d.txns.map((t) => (t.splits?.some((s) => s.name === name && !s.settled) ? { ...t, splits: t.splits.map((s) => (s.name === name ? { ...s, settled: true } : s)) } : t)) }));
  }
  async function remind(o: { name: string; total: number; items: string[] }) {
    const text = `Hi ${o.name.split(' ')[0]}, quick reminder: you owe me ${fmtINR(o.total)}.\n${o.items.slice(0, 8).join('\n')}`;
    try { await Share.share({ text, dialogTitle: `Remind ${o.name}` }); } catch { setMsg('Could not open share.'); }
  }
  return (
    <div className="screen">
      <button className="back-btn" onClick={ctx.back}>‹ Back</button>
      <div className="greet">Friends & settle up</div>
      <div className="card">
        <div className="stat-label">Friends owe you</div>
        <div className="stat-val" style={{ color: 'var(--accent)' }}>{fmtINR(grand)}</div>
        <div className="sub">Split any transaction with up to 9 people (add sheet, or tap a transaction, Edit). Tap Settled when a friend pays you back.</div>
      </div>
      {owed.length === 0 && <div className="empty">Nobody owes you anything right now.</div>}
      {owed.map((o) => (
        <div key={o.name} className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{o.name}</b><b>{fmtINR(o.total)}</b></div>
          <div className="sub">{o.items.length} unsettled {o.items.length === 1 ? 'split' : 'splits'}{duesFor(db, o.name, true).total < o.total ? ` · ${fmtINR(o.total - duesFor(db, o.name, true).total)} private` : ''}</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button className="btn-small" onClick={() => settle(o.name)}>✓ Settled</button>
            <button className="btn-small" onClick={() => remind(o)}>📤 Remind</button>
            {duesFor(db, o.name, true).total > 0 && <button className="btn-small" onClick={async () => { const d = duesFor(db, o.name, true); setMsg(await sendWhatsApp(o.name, d.total, d.items, d.phone)); }}>💬 WhatsApp due {fmtINR(duesFor(db, o.name, true).total)}</button>}
          </div>
        </div>
      ))}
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
        <div className="card-title">Login & backup account</div>
        <div className="sub">One account only. Your backup goes to this account's hidden app storage on Google Drive.</div>
        {login ? (
          <>
            <div style={{ margin: '8px 0' }}><b>{login}</b> · {states[login] === 'ok' ? 'connected' : 'tap Sign in again'}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {states[login] !== 'ok' && <button className="btn-small" disabled={busy} onClick={() => run(async () => { await loginWithGoogle(); })}>Sign in again</button>}
              <button className="btn-small" disabled={busy} onClick={() => run(async () => { const id = await backupToDrive(db); ctx.update((d) => ({ ...d, lastBackup: new Date().toISOString(), lastBackupResult: `Google Drive (${login}), ${db.txns.length} transactions` })); setMsg(`Backed up ${db.txns.length} transactions to Google Drive (${id.slice(0, 8)}…).`); })}>☁ Back up now</button>
              <button className="btn-small" disabled={busy} onClick={() => run(async () => {
                const r = await restoreFromDrive();
                if (!r) { setMsg('No backup found in this account yet.'); return; }
                ctx.update((d) => ({ ...mergeBackup(d, { ...r, groups: r.groups || [] } as any), googleClientId: d.googleClientId })); setMsg(`Merged the backup: ${r.txns.length} transactions in it. Existing ones are not added again.`);
              })}>⬇ Restore</button>
              <button className="btn-small" onClick={() => run(async () => { await logoutGoogle(); })}>Log out</button>
            </div>
          </>
        ) : (
          <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy} onClick={() => run(async () => { const e = await loginWithGoogle();
            let note = '';
            if (db.txns.length === 0) {
              try { const r = await restoreFromDrive(); if (r) { ctx.update((d) => ({ ...mergeBackup(d, { ...r, groups: r.groups || [] } as any), googleClientId: d.googleClientId })); note = ` Restored ${r.txns.length} transactions from your Google backup.`; } } catch { /* no backup yet */ }
            }
            setMsg(`Signed in as ${e}. It also reads this account's bank emails.${note}`); })}>{busy ? 'Opening Google…' : 'Sign in with Google'}</button>
        )}
      </div>
      <div className="card">
        <div className="card-title">Daily backup</div>
        <div className="sub">Like WhatsApp chat backup: once a day to your login account's hidden Google Drive storage. A new install restores from it right after you sign in (if the app is empty).</div>
        <label className="check-row" style={{ marginTop: 8 }}><input type="checkbox" checked={db.autoBackup} onChange={(ev) => ctx.update((d) => ({ ...d, autoBackup: ev.target.checked }))} /> Back up automatically every day</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
          <span className="sub">At</span>
          <input className="input" type="time" style={{ width: 130, margin: 0 }} value={db.backupTime} onChange={(ev) => ctx.update((d) => ({ ...d, backupTime: ev.target.value || '02:00' }))} />
        </div>
        <div className="sub" style={{ marginTop: 6 }}>{db.lastBackup ? `Last backup: ${db.lastBackupResult || db.lastBackup}` : 'No backup yet.'}</div>
        <BgLine />
        <div className="sub">Runs by itself in the background around that time, even when the app is closed (needs internet). If the line above shows a sign-in error, open this screen and sign in once. You can also tap Back up now.</div>
      </div>
      <div className="card">
        <div className="card-title">Gmail accounts to read bank emails (2-3)</div>
        <div className="sub">Add every Gmail where bank alerts arrive. Emails are read straight from Gmail, only from your tracked bank senders, into Review.</div>
        {[...(login ? [login] : []), ...db.gmailAccounts.filter((e) => e !== login)].map((e) => (
          <div key={e} className="kv"><span>{e}{e === login ? ' (login)' : ''} · {states[e] === 'ok' ? 'ready' : 'sign in again'}</span>
            {e !== login && <button className="icon-btn" onClick={() => ctx.update((d) => ({ ...d, gmailAccounts: d.gmailAccounts.filter((x) => x !== e) }))}>✕</button>}
          </div>
        ))}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          <button className="btn-small" disabled={busy || db.gmailAccounts.length >= 3} onClick={() => run(async () => { const r = await googleSignIn(true); if (r.email !== login && !db.gmailAccounts.includes(r.email)) ctx.update((d) => ({ ...d, gmailAccounts: [...d.gmailAccounts, r.email] })); setMsg(`Added ${r.email}.`); })}>+ Add Gmail account</button>
          <button className="btn-small" disabled={busy} onClick={() => run(() => syncAll())}>Fetch new emails</button>
          <button className="btn-small" disabled={busy} onClick={() => run(() => syncAll(365))}>Fetch last 12 months</button>
        </div>
        <div className="sub" style={{ marginTop: 8 }}>Google shows an "unverified app" screen the first time: tap Advanced, then Continue. This is a personal build, only approved test accounts can sign in. Google asks you to sign in again about once a week.</div>
      </div>
      {msg && <div className="notice" style={{ whiteSpace: 'pre-line' }}>{msg}</div>}
    </div>
  );
}

export function MailStatusCard({ db, update }: { db: DB; update: (fn: (d: DB) => DB) => void }) {
  const [st, setSt] = useState<MailStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [tick, setTick] = useState(0);
  const [loginNow, setLoginNow] = useState('');
  useEffect(() => { getMailStatus().then(setSt); getLoginEmail().then((e) => setLoginNow(e || '')); }, [tick]);
  const pending = [...db.txns, ...db.review].filter((t) => (t.origFrom || '').startsWith('Gmail notification')).length;
  async function syncNow() {
    setBusy(true); setMsg('');
    try {
      const login = await getLoginEmail();
      const accts = [...new Set([...(login ? [login] : []), ...db.gmailAccounts])];
      if (!accts.length) { setMsg('No Google account is signed in yet. Sign in under Google account first.'); }
      let found = 0, done = 0; const errs: string[] = [];
      for (const a of accts) {
        const r = await syncGmailAccount(db, a, 7);
        if (r.error) errs.push(`${a}: ${r.error === 'SIGN_IN_NEEDED' ? 'sign in again' : r.error}`);
        if (r.upgrades.length) update((d) => applyUpgrades(d, r.upgrades));
        if (r.items.length) update((d) => ({ ...d, ...ingestFields(d, r.items), lastSync: new Date().toISOString(), lastSyncResult: `Gmail API: ${r.found} new` }));
        found += r.found; done += r.upgrades.length;
      }
      if (accts.length) setMsg(errs.length ? `Problem: ${errs.join('; ')}` : `Done: ${found} new in Review, ${done} existing items completed with full details.`);
    } catch (e: any) { setMsg(`Problem: ${String(e?.message || e).slice(0, 160)}`); }
    setBusy(false); setTick((x) => x + 1);
  }
  return (
    <div className="card">
      <div className="card-title">Email sync status</div>
      <div className="sub">{st ? `Last email check: ${new Date(st.at).toLocaleString()}${st.note ? ' (' + st.note + ')' : ''}` : 'No email check has run yet.'}</div>
      {[...new Set([...(loginNow ? [loginNow] : []), ...db.gmailAccounts, ...(st?.rows.map((r) => r.email) || [])])].filter((e) => e.includes('@')).map((e) => {
        const r = st?.rows.find((x) => x.email === e);
        return (
          <div key={e} style={{ marginTop: 8, borderTop: '1px solid var(--border, #ddd)', paddingTop: 6 }}>
            <div className="sub"><b>{e}</b>{e === loginNow ? ' (signed in)' : ''}</div>
            {r ? <div className="sub">Gmail says this inbox is: {r.as || 'not checked yet'} · read {r.read}, {r.found} new, {r.completed} completed{r.error ? ` · Error: ${r.error}` : ''}</div> : <div className="sub">Not read yet. Tap Sync now.</div>}
            {(r?.log || []).map((l, i) => <div key={i} className="sub" style={{ fontSize: 11 }}>• {l.f} | {l.s} → {l.v}</div>)}
          </div>
        );
      })}
      <div className="sub" style={{ marginTop: 8 }}>The app reads only the Gmail account(s) listed here. Slice mail must arrive in one of them. Use "Add Gmail account" and choose the Gmail where bank mail arrives (ending 1657).</div>
      <div className="sub" style={{ marginTop: 4 }}>{pending > 0 ? `${pending} item(s) were added from a Gmail notification (amount and bank sender are already in your list). The full email details are filled in when the email is read.` : 'No items are waiting for full email details.'}</div>
      {msg && <div className="sub" style={{ marginTop: 4, whiteSpace: 'pre-line' }}>{msg}</div>}
      <button className="btn-primary" style={{ marginTop: 8 }} disabled={busy} onClick={syncNow}>{busy ? 'Checking…' : 'Sync now (last 7 days)'}</button>
      <button className="btn-small" style={{ marginTop: 8, marginLeft: 6 }} disabled={busy || db.gmailAccounts.length >= 3} onClick={async () => { setBusy(true); try { const r = await googleSignIn(true); if (r.email !== loginNow && !db.gmailAccounts.includes(r.email)) update((d) => ({ ...d, gmailAccounts: [...d.gmailAccounts, r.email] })); setMsg(`Added ${r.email}. Tap Sync now.`); } catch (e: any) { setMsg(`Problem: ${String(e?.message || e).slice(0, 140)}`); } setBusy(false); setTick((x) => x + 1); }}>+ Add Gmail account</button>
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
