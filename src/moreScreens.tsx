import { useEffect, useState } from 'react';
import { curSym } from './currency';
import { catIcon } from './cat';
import { badEmailReason } from './parse';
import { autoSync, askSmsPermission, smsPermission, notifAccess, SmsInbox } from './autosync';
import { DB, Txn } from './types';
import { fmtINR, saveDB, todayStr, uid, timeOf, restoreMerge, withPrefs } from './store';
import { applyUpgrades } from './google';
import { MailStatusCard } from './extra';
import { isDup, acceptAllDetected, restoreIgnoredSender, senderAllowed } from './dedupe';
import { parseBankSMS, toReviewItem, looksLikeBankSMS, parseCSVFile, parseExcelFile, parsePDFText } from './parse';
import { readTableFile, isTableLayout, planTable, applyTablePlan, undoTablePlan, TablePlan } from './tableImport';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Geolocation } from '@capacitor/geolocation';

export interface MoreCtx {
  db: DB;
  update: (fn: (db: DB) => DB) => void;
  back: () => void;
  goGoogle?: () => void;
}

function ScreenShell({ title, children, back }: { title: string; children: React.ReactNode; back: () => void }) {
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">{title}</div>
      {children}
    </div>
  );
}

/* ---------- SMS ---------- */

export function SmsScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  function addParsed(p: ReturnType<typeof parseBankSMS>, source: 'sms') {
    if (!p) return;
    const item = toReviewItem(p, source, db.txns, { time: timeOf(Date.now()) });
    ctx.update((d) => (d.review.some((x) => isDup(x, item)) || d.txns.some((x) => isDup(x, item)) ? d : { ...d, review: [item, ...d.review] }));
  }

  function pasteParse() {
    const p = parseBankSMS(text);
    if (!p) { setMsg('Could not find an amount in that SMS. Paste a full bank SMS (e.g. "Rs. 450 debited…").'); return; }
    addParsed(p, 'sms');
    setMsg(`Added to Review: ${p.merchant} — ${fmtINR(p.amount)} (${p.kind}). Confirm it from the Review banner on Home.`);
    setText('');
  }

  const [perm, setPerm] = useState('...');
  const [notif, setNotif] = useState(false);
  useEffect(() => { smsPermission().then(setPerm); notifAccess().then(setNotif); }, []);

  async function grant() {
    const r = await askSmsPermission();
    setPerm(r);
    if (r !== 'granted') setMsg('SMS permission is blocked. On Android 13+ a sideloaded app is "restricted": open App settings below, tap the three dots (top right) and choose "Allow restricted settings", then come back and tap Allow SMS again.');
    else readInbox();
  }

  async function readInbox() {
    setBusy(true);
    setMsg('');
    try {
      const r = await autoSync(db, true);
      if ((r.upgrades || []).length) ctx.update((d) => applyUpgrades(d, r.upgrades || []));
      if (r.items.length) ctx.update((d) => ({ ...d, review: [...r.items.filter((i) => !d.review.some((x) => isDup(x, i)) && !d.txns.some((x) => isDup(x, i))), ...d.review] }));
      setPerm(r.permission);
      setMsg(r.permission !== 'granted'
        ? 'SMS permission is not granted yet. Tap "Allow SMS access" first.'
        : `Scanned ${r.scanned} messages (whole inbox history): ${r.items.length} new bank transactions added to Review.${r.error ? ' (' + r.error + ')' : ''}`);
    } catch (e: any) {
      setMsg(`Inbox reading failed: ${e?.message || e}. You can still paste an SMS below.`);
    }
    setBusy(false);
  }

  return (
    <ScreenShell title="Add from bank SMS" back={ctx.back}>
      <div className="card">
        <div className="card-title">📱 Read from phone inbox (real SMS)</div>
        <div className="sub">Automatic: new bank SMS are picked up as they arrive (even with the app closed) and put in Review. Nothing enters the ledger until you confirm it.</div>
        <div className="sub" style={{ marginTop: 6 }}>SMS permission: <b>{perm}</b></div>
        {perm !== 'granted' && <button className="btn-primary" style={{ marginTop: 10 }} onClick={grant}>Allow SMS access</button>}
        {perm !== 'granted' && <button className="btn-small btn-wide" onClick={() => SmsInbox.openAppSettings()}>Open App settings (for "Allow restricted settings")</button>}
        <button className="btn-primary" style={{ marginTop: 10 }} onClick={readInbox} disabled={busy}>
          {busy ? 'Reading inbox…' : 'Scan whole SMS history again'}
        </button>
      </div>
      <div className="card">
        <div className="card-title">✏️ Paste one SMS</div>
        <textarea className="input" rows={4} placeholder={'Paste a bank SMS here, e.g.\nRs. 450.00 debited from A/c **1234 on 29-Nov-26 to SWIGGY. Avl Bal Rs. 12,340.'} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn-primary" style={{ marginTop: 8 }} onClick={pasteParse}>Parse & add to Review</button>
      </div>
      {msg && <div className="notice">{msg}</div>}
    </ScreenShell>
  );
}

/* ---------- Email ---------- */

export function EmailScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [newSender, setNewSender] = useState('');
  const [newSmsSender, setNewSmsSender] = useState('');
  const [nAccess, setNAccess] = useState(false);
  useEffect(() => { notifAccess().then(setNAccess); }, []);

  async function checkNow() {
    setBusy(true);
    const r = await autoSync(db);
    if ((r.upgrades || []).length) ctx.update((d) => applyUpgrades(d, r.upgrades || []));
    if (r.items.length) ctx.update((d) => ({ ...d, review: [...r.items.filter((i) => !d.review.some((x) => isDup(x, i)) && !d.txns.some((x) => isDup(x, i))), ...d.review], lastSync: new Date().toISOString(), lastSyncResult: `Found ${r.items.length} new` }));
    setNAccess(r.notif);
    setMsg(`Checked: ${r.items.length} new transactions added to Review.`);
    setBusy(false);
  }

  return (
    <ScreenShell title="Email auto-sync" back={ctx.back}>
      <MailStatusCard db={db} update={ctx.update} />
      <IgnoredCard db={db} update={ctx.update} />
      <div className="card">
        <div className="sub">New bank emails and SMS are added automatically. Pull down on Home to refresh any time.</div>
        <div className="sub" style={{ marginTop: 4 }}>{db.lastSyncResult ? `Last: ${db.lastSyncResult}` : 'Waiting for the first transaction.'}</div>
        {(() => { let d: any = null; try { d = JSON.parse(localStorage.getItem('et_sms_diag') || 'null'); } catch { /* ignore */ } return d ? <div className="sub" style={{ marginTop: 6, fontSize: 11 }}>SMS check {new Date(d.at).toLocaleTimeString()}: access {d.perm}, notification access {d.notif ? 'on' : 'off'}, inbox read {d.inbox}, live {d.queued}, bank-like {d.bankLike}, parsed {d.parsed}, added {d.added}{d.err ? `, error ${d.err}` : ''}</div> : null; })()}
        {!nAccess && <div className="sub" style={{ marginTop: 6 }}>Notification access is off, so UPI app alerts and Gmail notifications are missed.</div>}
        {!nAccess && <button className="btn-primary" style={{ marginTop: 8 }} onClick={() => SmsInbox.openNotifSettings()}>Turn on notification access</button>}
      </div>
      <div className="card">
        <div className="card-title">Tracked email senders</div>
        <div className="sub">Only emails from these bank domains are read.</div>
        {db.emailSenders.map((s) => (
          <div key={s} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0' }}>
            <span>{s}</span>
            <button className="icon-btn" onClick={() => ctx.update((d) => ({ ...d, emailSenders: d.emailSenders.filter((x) => x !== s) }))}>✕</button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <input className="input" style={{ flex: 1 }} placeholder="Add sender domain (e.g. yesbank.in)" value={newSender} onChange={(e) => setNewSender(e.target.value)} />
          <button className="btn-small" onClick={() => { const v = newSender.trim().toLowerCase(); if (v && !db.emailSenders.includes(v)) ctx.update((d) => ({ ...d, emailSenders: [...d.emailSenders, v] })); setNewSender(''); }}>Add</button>
        </div>
      </div>
      <div className="card">
        <div className="card-title">SMS senders</div>
        <div className="sub">Add a sender id (e.g. SBIUPI, HDFCBK) to read SMS only from those senders. Empty list reads every bank-like SMS automatically.</div>
        {(db.smsSenders || []).map((s) => (
          <div key={s} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0' }}>
            <span>{s}</span>
            <button className="icon-btn" onClick={() => ctx.update((d) => ({ ...d, smsSenders: (d.smsSenders || []).filter((x) => x !== s) }))}>✕</button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <input className="input" style={{ flex: 1 }} placeholder="Add SMS sender (e.g. SBIUPI)" value={newSmsSender} onChange={(e) => setNewSmsSender(e.target.value)} />
          <button className="btn-small" onClick={() => { const v = newSmsSender.trim().toUpperCase(); if (v && !(db.smsSenders || []).includes(v)) ctx.update((d) => ({ ...d, smsSenders: [...(d.smsSenders || []), v] })); setNewSmsSender(''); }}>Add</button>
        </div>
      </div>
      {msg && <div className="notice">{msg}</div>}
    </ScreenShell>
  );
}

/* ---------- Import ---------- */

export function ImportScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<TablePlan | null>(null);
  const [added, setAdded] = useState<TablePlan | null>(null);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setBusy(true);
    setMsg(''); setPlan(null); setAdded(null);
    try {
      let parsed: ReturnType<typeof parseCSVFile> = [];
      if (/\.(csv|xls|xlsx)$/i.test(f.name)) {
        const rows = await readTableFile(f);
        if (isTableLayout(rows)) { // Date / Purpose / Income / Expense / Category layout: preview first, then add everything
          const pl = planTable(rows, db); setPlan(pl);
          setMsg(`${pl.found} found, ${pl.add.length} will be added.`);
          setBusy(false); e.target.value = ''; return;
        }
      }
      if (/\.csv$/i.test(f.name) || f.type.includes('csv')) {
        parsed = parseCSVFile(await f.text());
      } else if (/\.xlsx?$/i.test(f.name)) {
        parsed = await parseExcelFile(await f.arrayBuffer());
      } else if (/\.pdf$/i.test(f.name)) {
        const pdfjs: any = await import('pdfjs-dist');
        const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const buf = await f.arrayBuffer();
        const pdf = await pdfjs.getDocument({ data: buf }).promise;
        let text = '';
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          text += content.items.map((it: any) => it.str).join('\n') + '\n';
        }
        parsed = parsePDFText(text);
      } else {
        setMsg('Unsupported file. Use a PDF, CSV or Excel statement.');
        setBusy(false);
        return;
      }
      const items = parsed.map((p) => toReviewItem(p, 'import', db.txns));
      const dupes = items.filter((i) => i.duplicate).length;
      ctx.update((d) => ({ ...d, review: [...items, ...d.review] }));
      setMsg(`Parsed ${parsed.length} transactions from ${f.name} — added to Review${dupes ? ` (${dupes} flagged as possible duplicates)` : ''}. Confirm them from the Home banner.`);
    } catch (err: any) {
      setMsg(`Import failed: ${err?.message || err}. Try a CSV export from your bank if the PDF does not parse.`);
    }
    setBusy(false);
    e.target.value = '';
  }

  return (
    <ScreenShell title="Import statement" back={ctx.back}>
      <div className="card">
        <div className="card-title">Import a bank / app statement</div>
        <div className="sub">PDF, CSV or Excel (xls, xlsx). A sheet with Date, Purpose, Income, Expense, Category columns is added in full after a preview, with names exactly as in the file. Password-protected PDFs are not supported — export an unprotected copy or a CSV from your bank app. Parsed rows go to Review first; duplicates (same date + amount + shop) are flagged.</div>
        <label className="btn-primary" style={{ display: 'block', textAlign: 'center', marginTop: 10, cursor: 'pointer' }}>
          {busy ? 'Parsing…' : 'Choose statement file'}
          <input type="file" accept=".pdf,.csv,.xls,.xlsx" style={{ display: 'none' }} onChange={onFile} disabled={busy} />
        </label>
      </div>
      {plan && (
        <div className="card">
          <div className="card-title">{plan.found} found, {plan.add.length} will be added</div>
          <div className="sub">{plan.dupes ? `${plan.dupes} already in the app (same date, name and amount), skipped. ` : ''}{plan.skipped.noDate + plan.skipped.noAmount ? `${plan.skipped.noDate} without a readable date and ${plan.skipped.noAmount} without an amount, skipped. ` : ''}{plan.newCats.length ? `${plan.newCats.length} new categor${plan.newCats.length === 1 ? 'y' : 'ies'} will be created (${plan.newCats.slice(0, 6).map((c) => c.name).join(', ')}${plan.newCats.length > 6 ? ', …' : ''}). ` : ''}Names stay exactly as in the file. Nothing is changed until you tap Add.</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn-primary" disabled={!plan.add.length} onClick={() => { ctx.update((d) => applyTablePlan(d, plan)); setAdded(plan); setPlan(null); setMsg(`Added ${plan.add.length} transactions.`); }}>Add {plan.add.length}</button>
            <button className="btn-small" onClick={() => { setPlan(null); setMsg(''); }}>Cancel</button>
          </div>
        </div>
      )}
      {added && <div className="card"><button className="btn-small" onClick={() => { ctx.update((d) => undoTablePlan(d, added)); setMsg(`Undone: ${added.add.length} imported transactions removed.`); setAdded(null); }}>Undo this import ({added.add.length})</button></div>}
      {msg && <div className="notice">{msg}</div>}
    </ScreenShell>
  );
}

/* ---------- Backup ---------- */

export function BackupScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function shareBackup() {
    setBusy(true); setMsg('');
    try {
      const name = `expense-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const data = JSON.stringify(withPrefs(db));
      try {
        const r = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache, encoding: 'utf8' as any });
        await Share.share({ title: 'Expense Tracker backup', url: r.uri, dialogTitle: 'Save backup file' });
      } catch {
        const blob = new Blob([data], { type: 'application/json' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
      }
      ctx.update((d) => ({ ...d, lastBackup: new Date().toISOString(), lastBackupResult: `${db.txns.length} transactions, ${new Date().toLocaleString()}` }));
      setMsg(`Backup ready: ${db.txns.length} transactions.`);
    } catch (e: any) { setMsg(`Backup failed: ${String(e?.message || e)}`); }
    setBusy(false);
  }

  async function restoreFromFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      if (!json || json.v !== 1 || !Array.isArray(json.txns)) { setMsg('That file is not an Expense Tracker backup.'); return; }
      if (!confirm(`Merge the backup file (${json.txns.length} transactions) into the app? Transactions already here are not added again.`)) return;
      const merged = restoreMerge(db, json) as any;
      saveDB(merged);
      ctx.update(() => merged);
      setMsg(`Merged the backup file. Nothing was added twice.`);
    } catch {
      setMsg('Could not read that backup file.');
    }
    e.target.value = '';
  }

  return (
    <ScreenShell title="Backup & restore" back={ctx.back}>
      <div className="card">
        <div className="card-title">Backup to your Google account</div>
        <div className="sub">{db.lastBackup ? `Last backup: ${db.lastBackupResult || db.lastBackup}` : 'Your login account keeps one backup you can restore from anywhere.'}</div>
        <button className="btn-primary" style={{ marginTop: 10 }} onClick={() => ctx.goGoogle?.()}>Open Google account</button>
      </div>
      <div className="card">
        <div className="card-title">Backup file</div>
        <div className="sub">Saves all your data as one file. Send it to WhatsApp, Drive or Gmail so you can restore after a reinstall or on a new phone.</div>
        <button className="btn-primary" style={{ marginTop: 10 }} onClick={shareBackup} disabled={busy}>{busy ? 'Working…' : 'Share backup file'}</button>
      </div>
      <div className="card">
        <div className="card-title">Restore</div>
        <label className="btn-primary" style={{ textAlign: 'center', cursor: 'pointer' }}>
          Restore from backup file
          <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={restoreFromFile} />
        </label>
      </div>
      {msg && <div className="notice">{msg}</div>}
    </ScreenShell>
  );
}

/* ---------- Rules ---------- */

export function RulesScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [merchant, setMerchant] = useState('');
  const [category, setCategory] = useState('Food & Dining');
  const cats = ['Food & Dining', 'Groceries', 'Transport', 'Fuel', 'Shopping', 'Entertainment', 'Bills & Utilities', 'Health', 'Education', 'Travel', 'Personal', 'Other', ...db.customCategories.map((c) => c.name)];
  return (
    <ScreenShell title="Auto-categorise rules" back={ctx.back}>
      <div className="card">
        <div className="sub">Set a category once for a shop — every future payment there files itself under that category (SMS, email, import or manual).</div>
        {db.rules.length === 0 && <div className="sub" style={{ marginTop: 8 }}>No rules yet. Example: Swiggy → Food & Dining.</div>}
        {db.rules.map((r) => (
          <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0' }}>
            <span><b>{r.merchant}</b> → {r.category}</span>
            <button className="icon-btn" onClick={() => ctx.update((d) => ({ ...d, rules: d.rules.filter((x) => x.id !== r.id) }))}>✕</button>
          </div>
        ))}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
          <input className="input" placeholder="Shop name (e.g. Swiggy)" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {cats.map((c) => <option key={c} value={c}>{catIcon(db, c)} {c}</option>)}
          </select>
          <button className="btn-primary" onClick={() => { if (!merchant.trim()) return; ctx.update((d) => ({ ...d, rules: [...d.rules, { id: uid(), merchant: merchant.trim(), category }] })); setMerchant(''); }}>Add rule</button>
        </div>
      </div>
    </ScreenShell>
  );
}

/* ---------- Recurring ---------- */

export function RecurringScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [category, setCategory] = useState('Bills & Utilities');
  const [freq, setFreq] = useState<'monthly' | 'weekly' | 'yearly'>('monthly');
  const [day, setDay] = useState('1');
  const [showForm, setShowForm] = useState(false);
  const cats = ['Food & Dining', 'Groceries', 'Transport', 'Fuel', 'Shopping', 'Entertainment', 'Bills & Utilities', 'Health', 'Education', 'Travel', 'Personal', 'Other', 'Salary', 'Other Income', ...db.customCategories.map((c) => c.name)];

  return (
    <ScreenShell title="Recurring & subscriptions" back={ctx.back}>
      {db.recurring.length === 0 && <div className="empty">No recurring entries yet. Add salary, rent, Netflix and they will post themselves into the ledger on schedule.</div>}
      {db.recurring.map((r) => (
        <div key={r.id} className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 700 }}>{r.name}</div>
              <div className="sub">{r.kind} · {fmtINR(r.amount)} · {r.frequency}{r.frequency === 'monthly' ? ` · day ${r.dayOfMonth}` : ''} · next {r.nextDate}</div>
            </div>
            <button className="btn-small" onClick={() => ctx.update((d) => ({ ...d, recurring: d.recurring.map((x) => (x.id === r.id ? { ...x, active: !x.active } : x)) }))}>{r.active ? 'On ✓' : 'Off'}</button>
          </div>
          <button className="link-danger" onClick={() => ctx.update((d) => ({ ...d, recurring: d.recurring.filter((x) => x.id !== r.id) }))}>Delete</button>
        </div>
      ))}
      {showForm ? (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input className="input" placeholder="Name (e.g. Netflix, Rent, Salary)" value={name} onChange={(e) => setName(e.target.value)} />
          <input className="input" placeholder={`Amount ${curSym()}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="seg">
            <button className={kind === 'expense' ? 'seg-on' : ''} onClick={() => setKind('expense')}>Expense</button>
            <button className={kind === 'income' ? 'seg-on' : ''} onClick={() => setKind('income')}>Income</button>
          </div>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {cats.map((c) => <option key={c} value={c}>{catIcon(db, c)} {c}</option>)}
          </select>
          <select className="input" value={freq} onChange={(e) => setFreq(e.target.value as any)}>
            <option value="monthly">Monthly</option>
            <option value="weekly">Weekly</option>
            <option value="yearly">Yearly</option>
          </select>
          {freq === 'monthly' && <input className="input" placeholder="Day of month (1–28)" inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value)} />}
          <button
            className="btn-primary"
            onClick={() => {
              const n = parseFloat(amount.replace(/[^\d.]/g, ''));
              if (!name.trim() || isNaN(n)) return;
              const d = new Date();
              const dom = Math.min(28, Math.max(1, parseInt(day) || 1));
              let next = todayStr();
              if (freq === 'monthly') next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(dom).padStart(2, '0')}`;
              if (next < todayStr()) next = `${d.getFullYear()}-${String(d.getMonth() + 2).padStart(2, '0')}-${String(dom).padStart(2, '0')}`;
              ctx.update((dd) => ({ ...dd, recurring: [...dd.recurring, { id: uid(), name: name.trim(), amount: n, kind, category, frequency: freq, dayOfMonth: dom, nextDate: next, active: true }] }));
              setName(''); setAmount(''); setShowForm(false);
            }}
          >
            Add recurring
          </button>
        </div>
      ) : (
        <button className="btn-primary" onClick={() => setShowForm(true)}>+ Add recurring</button>
      )}
    </ScreenShell>
  );
}

/* ---------- Accounts ---------- */

export function AccountsScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [name, setName] = useState('');
  const [type, setType] = useState<'bank' | 'card' | 'wallet' | 'fd'>('bank');
  const [balance, setBalance] = useState('');
  const [showForm, setShowForm] = useState(false);
  const total = db.accounts.reduce((a, x) => a + x.balance, 0);

  return (
    <ScreenShell title="Accounts & deposits" back={ctx.back}>
      <div className="card">
        <div className="card-title">Total balance</div>
        <div style={{ fontSize: 26, fontWeight: 800 }}>{fmtINR(total)}</div>
      </div>
      {db.accounts.length === 0 && <div className="empty">No accounts yet.</div>}
      {db.accounts.map((a) => (
        <div key={a.id} className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 700 }}>{a.name}</div>
              <div className="sub">{a.type === 'fd' ? 'Fixed deposit' : a.type} · {fmtINR(a.balance)}</div>
            </div>
            <button className="icon-btn" onClick={() => { if (confirm(`Delete ${a.name}? Its balance leaves the total. Transactions are not touched.`)) ctx.update((d) => ({ ...d, accounts: d.accounts.filter((x) => x.id !== a.id) })); }}>✕</button>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            <button className="btn-small" onClick={() => { const v = prompt('Account name', a.name); if (v && v.trim()) ctx.update((d) => ({ ...d, accounts: d.accounts.map((x) => (x.id === a.id ? { ...x, name: v.trim().slice(0, 40) } : x)) })); }}>Rename</button>
            <button className="btn-small" onClick={() => { const t = prompt('Type: bank, card, wallet or fd', a.type); if (t && ['bank', 'card', 'wallet', 'fd'].includes(t.trim().toLowerCase())) ctx.update((d) => ({ ...d, accounts: d.accounts.map((x) => (x.id === a.id ? { ...x, type: t.trim().toLowerCase() as any } : x)) })); }}>Change type</button>
            {db.accounts.length > 1 && (
              <select className="btn-small" value="" onChange={(e) => { const to = e.target.value; if (!to) return; const tgt = db.accounts.find((x) => x.id === to); if (tgt && confirm(`Merge ${a.name} into ${tgt.name}? The balances are added together.`)) ctx.update((d) => ({ ...d, accounts: d.accounts.filter((x) => x.id !== a.id).map((x) => (x.id === to ? { ...x, balance: Math.round((x.balance + a.balance) * 100) / 100 } : x)) })); }}>
                <option value="">Merge into…</option>
                {db.accounts.filter((x) => x.id !== a.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            )}
          </div>
          <button
            className="btn-small"
            style={{ marginTop: 6 }}
            onClick={() => {
              const v = prompt(`New balance for ${a.name} (${curSym()})`, String(a.balance));
              if (v === null) return;
              const n = parseFloat(v.replace(/[^\d.]/g, ''));
              if (isNaN(n)) return;
              ctx.update((d) => ({ ...d, accounts: d.accounts.map((x) => (x.id === a.id ? { ...x, balance: n } : x)) }));
            }}
          >
            Update balance
          </button>
        </div>
      ))}
      {showForm ? (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input className="input" placeholder="Account name (e.g. SBI Savings)" value={name} onChange={(e) => setName(e.target.value)} />
          <select className="input" value={type} onChange={(e) => setType(e.target.value as any)}>
            <option value="bank">Bank account</option>
            <option value="card">Credit card</option>
            <option value="wallet">Wallet / UPI</option>
            <option value="fd">Fixed deposit</option>
          </select>
          <input className="input" placeholder={`Balance ${curSym()}`} inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} />
          <button
            className="btn-primary"
            onClick={() => {
              const n = parseFloat(balance.replace(/[^\d.]/g, ''));
              if (!name.trim() || isNaN(n)) return;
              ctx.update((d) => ({ ...d, accounts: [...d.accounts, { id: uid(), name: name.trim(), type, balance: n }] }));
              setName(''); setBalance(''); setShowForm(false);
            }}
          >
            Add account
          </button>
        </div>
      ) : (
        <button className="btn-primary" onClick={() => setShowForm(true)}>+ Add account</button>
      )}
    </ScreenShell>
  );
}

/* ---------- Geolocation helper (used by the add sheet) ---------- */

export async function captureLocation(): Promise<string> {
  try {
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 10000 });
    const lat = pos.coords.latitude.toFixed(4);
    const lng = pos.coords.longitude.toFixed(4);
    try {
      const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`);
      const j = await res.json();
      const place = [j.city, j.locality, j.principalSubdivision].filter(Boolean).join(', ');
      if (place) return place;
    } catch {
      // fall through to coords
    }
    return `${lat}, ${lng}`;
  } catch {
    throw new Error('LOCATION_FAILED');
  }
}

/* ---------- Receipt photo helper ---------- */

export async function captureReceipt(): Promise<string | null> {
  try {
    const photo = await Camera.getPhoto({ quality: 70, resultType: CameraResultType.DataUrl, source: CameraSource.Prompt });
    return photo.dataUrl || null;
  } catch {
    return null;
  }
}

export type { Txn };

function IgnoredCard({ db, update }: { db: DB; update: (fn: (d: DB) => DB) => void }) {
  const [open, setOpen] = useState(false);
  const list = db.ignored || [];
  const scan = () => update((d) => {
    const ign = [...(d.ignored || [])];
    const bad = (t: any) => t.source === 'email' && !t.renamed && !senderAllowed(d.allowedSenders, t) && !!t.orig && !!badEmailReason(t.orig, t.origFrom || "");
    for (const t of d.txns as any[]) if (bad(t)) ign.push({ id: t.id, from: 'txns', why: badEmailReason(t.orig, t.origFrom || "") || '', item: t });
    for (const t of d.review as any[]) if (bad(t)) ign.push({ id: t.id, from: 'review', why: badEmailReason(t.orig, t.origFrom || "") || '', item: t });
    const ids = new Set(ign.map((x) => x.id));
    return { ...d, txns: d.txns.filter((t) => !ids.has(t.id)), review: d.review.filter((t) => !ids.has(t.id)), ignored: ign };
  });
  const [note, setNote] = useState('');
  const restore = (id: string) => { const n = restoreIgnoredSender(db, id).count; setNote(n > 1 ? `Restored ${n} emails from the same sender. This sender is allowed from now on.` : 'Restored. This sender is allowed from now on.'); update((d) => restoreIgnoredSender(d, id).db); };
  return (
    <div className="card">
      <div className="card-title">Ignored emails ({list.length})</div>
      <div className="sub">Emails that are not real payments (offers, OTPs, statements, reminders, failed or pending) are kept here, not imported. Nothing is deleted: tap Restore to bring one back.</div>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <button className="btn-small" onClick={scan}>Clean up now</button>
        {list.length > 0 && <button className="btn-small" onClick={() => { if (confirm(`Add all ${list.length} ignored items to your transactions? This includes offers and reminders the filter rejected.`)) update((d) => acceptAllDetected(d as any, () => false, true).next as any); }}>Add all to transactions</button>}
        {list.length > 0 && <button className="btn-small" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} list</button>}
      </div>
      {note && <div className="sub" style={{ marginTop: 6 }}>{note}</div>}
      {open && list.map((x) => (
        <div key={x.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--line)' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{x.item.merchant} · {fmtINR(x.item.amount)}</div>
            <div className="sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.why} · {String(x.item.orig || '').slice(0, 60)}</div>
          </div>
          <button className="btn-small" onClick={() => restore(x.id)}>Restore</button>
        </div>
      ))}
    </div>
  );
}
