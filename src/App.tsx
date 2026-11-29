import { useEffect, useMemo, useRef, useState } from 'react';
import { DB, Txn, SplitShare } from './types';
import {
  loadDB,
  saveDB,
  postDueRecurring,
  todayStr,
  uid,
  fmtINR,
  ruleCategory,
  allCategories,
  categoryColor,
} from './store';
import { guessCategory } from './parse';
import { autoSync } from './autosync';
import { HomeScreen, AnalyseScreen, HistoryScreen, BillsScreen, MoreScreen, Ctx } from './screens';
import {
  SmsScreen,
  EmailScreen,
  ImportScreen,
  BackupScreen,
  RulesScreen,
  RecurringScreen,
  AccountsScreen,
  GoogleScreen,
  captureLocation,
  captureReceipt,
} from './moreScreens';

type Tab = 'home' | 'analyse' | 'history' | 'bills' | 'more';

export default function App() {
  const [db, setDb] = useState<DB>(() => postDueRecurring(loadDB()));
  const [tab, setTab] = useState<Tab>('home');
  const [screen, setScreen] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [prefill, setPrefill] = useState<Partial<Txn> | undefined>(undefined);
  const [editing, setEditing] = useState<Txn | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [undo, setUndo] = useState<Txn | null>(null);
  const dbRef = useRef(db);
  dbRef.current = db;

  // Daily auto-backup trigger: when the app opens and a day has passed since the last backup,
  // remind on the Backup screen (true background sync comes in the final build).
  useEffect(() => {
    saveDB(db);
  }, [db]);

  const update = (fn: (db: DB) => DB) => setDb((prev) => fn(prev));

  // Automatic sync: on open, when the app comes back to the front, and every 20 s while open.
  useEffect(() => {
    let busy = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await autoSync(dbRef.current);
        if (r.items.length > 0) {
          setDb((d) => ({
            ...d,
            review: [...r.items.filter((i) => !d.review.some((x) => x.raw === i.raw)), ...d.review],
            lastSync: new Date().toISOString(),
            lastSyncResult: `Auto-sync found ${r.items.length} new transaction(s)`,
          }));
        }
      } catch { /* ignore */ }
      busy = false;
    };
    run();
    const t = setInterval(run, 20000);
    const vis = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, []);

  const ctx: Ctx = {
    db,
    update,
    openAdd: (p) => { setPrefill(p); setEditing(null); setShowAdd(true); },
    openReview: () => setShowReview(true),
    openScreen: (s) => {
      if (s === 'bills') { setTab('bills'); setScreen(null); return; }
      setScreen(s);
    },
    editTxn: (t) => { setEditing(t); setPrefill(undefined); setShowAdd(true); },
    deleteTxn: (id) => {
      const gone = db.txns.find((t) => t.id === id);
      if (!gone) return;
      update((d) => ({ ...d, txns: d.txns.filter((t) => t.id !== id) }));
      setUndo(gone);
      setTimeout(() => setUndo((u) => (u && u.id === id ? null : u)), 6000);
    },
  };

  const moreCtx = { db, update, back: () => setScreen(null) };

  return (
    <div className="app">
      {screen === null && tab === 'home' && <HomeScreen ctx={ctx} />}
      {screen === null && tab === 'analyse' && <AnalyseScreen ctx={ctx} />}
      {screen === null && tab === 'history' && <HistoryScreen ctx={ctx} />}
      {screen === null && tab === 'bills' && <BillsScreen ctx={ctx} />}
      {screen === null && tab === 'more' && <MoreScreen ctx={ctx} />}

      {screen === 'sms' && <SmsScreen ctx={moreCtx} />}
      {screen === 'email' && <EmailScreen ctx={moreCtx} />}
      {screen === 'import' && <ImportScreen ctx={moreCtx} />}
      {screen === 'backup' && <BackupScreen ctx={moreCtx} />}
      {screen === 'rules' && <RulesScreen ctx={moreCtx} />}
      {screen === 'recurring' && <RecurringScreen ctx={moreCtx} />}
      {screen === 'accounts' && <AccountsScreen ctx={moreCtx} />}
      {screen === 'google' && <GoogleScreen ctx={moreCtx} />}

      <nav className="bottom-nav">
        <button className={tab === 'home' && screen === null ? 'nav-on' : ''} onClick={() => { setTab('home'); setScreen(null); }}>🏠<span>Home</span></button>
        <button className={tab === 'analyse' && screen === null ? 'nav-on' : ''} onClick={() => { setTab('analyse'); setScreen(null); }}>📊<span>Analyse</span></button>
        <button className="nav-add" onClick={() => { setPrefill(undefined); setEditing(null); setShowAdd(true); }}>+</button>
        <button className={tab === 'history' && screen === null ? 'nav-on' : ''} onClick={() => { setTab('history'); setScreen(null); }}>🕘<span>History</span></button>
        <button className={tab === 'more' || screen !== null ? 'nav-on' : ''} onClick={() => { setTab('more'); setScreen(null); }}>☰<span>More</span></button>
      </nav>

      {showAdd && (
        <AddSheet
          db={db}
          update={update}
          prefill={prefill}
          editing={editing}
          close={() => setShowAdd(false)}
        />
      )}

      {undo && (
        <div className="toast">
          Deleted {undo.merchant}
          <button onClick={() => { update((d) => ({ ...d, txns: [undo, ...d.txns] })); setUndo(null); }}>Undo</button>
        </div>
      )}

      {showReview && <ReviewQueue db={db} update={update} close={() => setShowReview(false)} />}
    </div>
  );
}

/* ---------- Add / edit transaction ---------- */

function AddSheet({ db, update, prefill, editing, close }: { db: DB; update: (fn: (db: DB) => DB) => void; prefill?: Partial<Txn>; editing: Txn | null; close: () => void }) {
  const [kind, setKind] = useState<'expense' | 'income'>(editing?.kind || prefill?.kind || 'expense');
  const [amount, setAmount] = useState(editing ? String(editing.amount) : prefill?.amount ? String(prefill.amount) : '');
  const [merchant, setMerchant] = useState(editing?.merchant || prefill?.merchant || '');
  const [category, setCategory] = useState(editing?.category || prefill?.category || 'Food & Dining');
  const [date, setDate] = useState(editing?.date || prefill?.date || todayStr());
  const [note, setNote] = useState(editing?.note || '');
  const [location, setLocation] = useState(editing?.location || '');
  const [locBusy, setLocBusy] = useState(false);
  const [splits, setSplits] = useState<SplitShare[]>(editing?.splits || []);
  const [splitName, setSplitName] = useState('');
  const [receipt, setReceipt] = useState<string | undefined>(editing?.receipt);
  const [autoRule, setAutoRule] = useState(false);
  const [repeat, setRepeat] = useState<'none' | 'monthly' | 'weekly' | 'yearly'>('none');
  const [msg, setMsg] = useState('');

  const cats = useMemo(() => {
    const base = kind === 'income'
      ? ['Salary', 'Business', 'Interest', 'Refund', 'Other Income']
      : allCategories(db).map((c) => c.name);
    return base;
  }, [kind, db]);

  // Merchant rule pre-fill
  useEffect(() => {
    if (!editing && merchant.trim()) {
      const rc = ruleCategory(db, merchant);
      if (rc && cats.includes(rc)) setCategory(rc);
    }
  }, [merchant]);

  function addSplit() {
    if (!splitName.trim()) return;
    const n = parseFloat(amount.replace(/[₹,\s]/g, ''));
    const total = isNaN(n) ? 0 : n;
    const count = splits.length + 1;
    const share = total > 0 ? Math.round((total / (count + 1)) * 100) / 100 : 0;
    setSplits([...splits, { name: splitName.trim(), share, settled: false }]);
    setSplitName('');
  }

  async function useMyLocation() {
    setLocBusy(true);
    try {
      const loc = await captureLocation();
      setLocation(loc);
    } catch {
      setMsg('Could not get your location. Type it instead, or allow Location permission for this app.');
    }
    setLocBusy(false);
  }

  async function attachReceipt() {
    const url = await captureReceipt();
    if (url) setReceipt(url);
    else setMsg('No photo chosen.');
  }

  function save() {
    const n = parseFloat(amount.replace(/[₹,\s]/g, ''));
    if (isNaN(n) || n <= 0) { setMsg('Enter a valid amount.'); return; }
    if (!merchant.trim()) { setMsg('Enter the shop / merchant name.'); return; }
    const txn: Txn = {
      id: editing?.id || uid(),
      kind,
      amount: n,
      merchant: merchant.trim().slice(0, 60),
      category,
      date,
      note: note.trim() || undefined,
      location: location.trim() || undefined,
      splits: splits.length > 0 ? splits : undefined,
      receipt,
      source: editing?.source || 'manual',
      createdAt: editing?.createdAt || Date.now(),
    };
    update((d) => {
      let next = { ...d };
      if (editing) next.txns = d.txns.map((t) => (t.id === editing.id ? txn : t));
      else next.txns = [txn, ...d.txns];
      if (autoRule && merchant.trim()) {
        const exists = d.rules.some((r) => r.merchant.toLowerCase() === merchant.trim().toLowerCase());
        if (!exists) next.rules = [...d.rules, { id: uid(), merchant: merchant.trim(), category }];
      }
      if (repeat !== 'none' && !editing) {
        const dom = Math.min(28, Number(date.slice(8)));
        const dd = new Date(date + 'T00:00:00');
        let nextDate = date;
        if (repeat === 'monthly') nextDate = `${dd.getFullYear()}-${String(dd.getMonth() + 2).padStart(2, '0')}-${String(dom).padStart(2, '0')}`;
        else if (repeat === 'weekly') nextDate = new Date(dd.getTime() + 7 * 86400000).toISOString().slice(0, 10);
        else nextDate = `${dd.getFullYear() + 1}-${String(dd.getMonth() + 1).padStart(2, '0')}-${String(dom).padStart(2, '0')}`;
        next.recurring = [...d.recurring, { id: uid(), name: txn.merchant, amount: n, kind, category, frequency: repeat, dayOfMonth: dom, nextDate, active: true }];
      }
      return next;
    });
    close();
  }

  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">{editing ? 'Edit transaction' : 'Add transaction'}</div>
        <div className="seg">
          <button className={kind === 'expense' ? 'seg-on' : ''} onClick={() => { setKind('expense'); if (!editing) setCategory('Food & Dining'); }}>Expense</button>
          <button className={kind === 'income' ? 'seg-on' : ''} onClick={() => { setKind('income'); if (!editing) setCategory('Salary'); }}>Income</button>
        </div>
        <input className="input big-amount" placeholder="Amount ₹" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        <input className="input" placeholder="Shop / merchant (e.g. Swiggy)" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <label className="check-row">
          <input type="checkbox" checked={autoRule} onChange={(e) => setAutoRule(e.target.checked)} />
          Always file {merchant.trim() || 'this shop'} under {category}
        </label>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="input" style={{ flex: 1 }} placeholder="Location (optional)" value={location} onChange={(e) => setLocation(e.target.value)} />
          <button className="btn-small" onClick={useMyLocation} disabled={locBusy}>{locBusy ? '…' : '📍 Use mine'}</button>
        </div>
        <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />

        <div className="card" style={{ margin: '8px 0' }}>
          <div className="card-title">👥 Split this {kind === 'expense' ? 'expense' : 'income'}</div>
          {splits.length === 0 && <div className="sub">Split with friends — add people and their share.</div>}
          {splits.map((s, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, padding: '4px 0' }}>
              <span>{s.name} — {fmtINR(s.share)} {s.settled ? '· settled ✓' : '· pending'}</span>
              <span>
                <button className="btn-small" onClick={() => setSplits(splits.map((x, j) => (j === i ? { ...x, settled: !x.settled } : x)))}>{s.settled ? 'Unsettle' : 'Settled'}</button>{' '}
                <button className="icon-btn" onClick={() => setSplits(splits.filter((_, j) => j !== i))}>✕</button>
              </span>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input className="input" style={{ flex: 1 }} placeholder="Person's name" value={splitName} onChange={(e) => setSplitName(e.target.value)} />
            <button className="btn-small" onClick={addSplit}>Add</button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button className="btn-small" onClick={attachReceipt}>🧾 {receipt ? 'Change receipt photo' : 'Add receipt photo'}</button>
          {receipt && <img src={receipt} alt="receipt" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8 }} />}
        </div>

        {!editing && (
          <select className="input" style={{ marginTop: 8 }} value={repeat} onChange={(e) => setRepeat(e.target.value as any)}>
            <option value="none">Repeat: never</option>
            <option value="monthly">Repeat: monthly</option>
            <option value="weekly">Repeat: weekly</option>
            <option value="yearly">Repeat: yearly</option>
          </select>
        )}

        {msg && <div className="notice">{msg}</div>}
        <button className="btn-primary" style={{ marginTop: 10 }} onClick={save}>{editing ? 'Save changes' : 'Add transaction'}</button>
        <button className="btn-ghost" onClick={close}>Cancel</button>
      </div>
    </div>
  );
}

/* ---------- Review queue ---------- */

function ReviewQueue({ db, update, close }: { db: DB; update: (fn: (db: DB) => DB) => void; close: () => void }) {
  const [cats, setCats] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');

  function confirmOne(id: string) {
    const item = db.review.find((r) => r.id === id);
    if (!item) return;
    const category = cats[id] || item.category;
    const txn: Txn = {
      id: uid(),
      kind: item.kind,
      amount: item.amount,
      merchant: item.merchant,
      category,
      date: item.date,
      source: item.source,
      createdAt: Date.now(),
    };
    update((d) => ({ ...d, txns: [txn, ...d.txns], review: d.review.filter((r) => r.id !== id) }));
  }

  function confirmAll() {
    const fresh = db.review.filter((i) => !i.duplicate);
    const dupes = db.review.length - fresh.length;
    const txns: Txn[] = fresh.map((item) => ({
      id: uid(),
      kind: item.kind,
      amount: item.amount,
      merchant: item.merchant,
      category: cats[item.id] || ruleCategory(db, item.merchant) || item.category,
      date: item.date,
      source: item.source,
      createdAt: Date.now(),
    }));
    update((d) => ({ ...d, txns: [...txns, ...d.txns], review: [] }));
    setMsg(`Confirmed ${txns.length} transactions into the ledger.${dupes ? ` Skipped ${dupes} possible duplicates.` : ''}`);
  }

  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">Review queue ({db.review.length})</div>
        <div className="sub">Nothing enters your ledger until you confirm it here. Duplicates are flagged and skipped by Confirm all.{db.review.length > 60 ? ` Showing the first 60 of ${db.review.length}; Confirm all handles every one.` : ''}</div>
        {msg && <div className="notice">{msg}</div>}
        {db.review.length === 0 ? (
          <div className="empty">Review queue is empty.</div>
        ) : (
          <>
            <button className="btn-primary" onClick={confirmAll}>Confirm all ({db.review.length})</button>
            <div style={{ maxHeight: '55vh', overflowY: 'auto', marginTop: 10 }}>
              {db.review.slice(0, 60).map((r) => (
                <div key={r.id} className="card" style={{ borderColor: r.duplicate ? '#ff4757' : '#222' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <b>{r.merchant}</b>
                    <b style={{ color: r.kind === 'income' ? '#2ed573' : '#fff' }}>{r.kind === 'income' ? '+' : '−'}{fmtINR(r.amount)}</b>
                  </div>
                  <div className="sub">{r.date} · {r.source}{r.duplicate ? ' · ⚠️ possible duplicate' : ''}</div>
                  <div className="sub" style={{ wordBreak: 'break-word' }}>{r.raw}</div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <select className="input" style={{ flex: 1 }} value={cats[r.id] || r.category} onChange={(e) => setCats({ ...cats, [r.id]: e.target.value })}>
                      {['Food & Dining', 'Groceries', 'Transport', 'Shopping', 'Entertainment', 'Bills & Utilities', 'Health', 'Education', 'Travel', 'Personal', 'Other', 'Salary', 'Business', 'Interest', 'Refund', 'Other Income', ...db.customCategories.map((c) => c.name)].map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <button className="btn-small" onClick={() => confirmOne(r.id)}>✓ Confirm</button>
                    <button className="icon-btn" onClick={() => update((d) => ({ ...d, review: d.review.filter((x) => x.id !== r.id) }))}>✕</button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        <button className="btn-ghost" onClick={close}>Close</button>
      </div>
    </div>
  );
}
