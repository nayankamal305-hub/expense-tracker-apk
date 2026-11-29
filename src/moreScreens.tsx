import { useEffect, useState } from 'react';
import { autoSync, askSmsPermission, smsPermission, notifAccess, SmsInbox } from './autosync';
import { DB, Txn } from './types';
import { fmtINR, saveDB, todayStr, uid } from './store';
import { parseBankSMS, toReviewItem, looksLikeBankSMS, parseCSVFile, parseExcelFile, parsePDFText } from './parse';
import { syncGmail, backupToDrive, restoreFromDrive  } from './google';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Geolocation } from '@capacitor/geolocation';

export interface MoreCtx {
  db: DB;
  update: (fn: (db: DB) => DB) => void;
  back: () => void;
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
    const item = toReviewItem(p, source, db.txns);
    ctx.update((d) => ({ ...d, review: [item, ...d.review] }));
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
      if (r.items.length) ctx.update((d) => ({ ...d, review: [...r.items, ...d.review] }));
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
  const [nAccess, setNAccess] = useState(false);
  useEffect(() => { notifAccess().then(setNAccess); }, []);

  async function checkNow() {
    setBusy(true);
    const r = await autoSync(db);
    if (r.items.length) ctx.update((d) => ({ ...d, review: [...r.items, ...d.review], lastSync: new Date().toISOString(), lastSyncResult: `Found ${r.items.length} new` }));
    setNAccess(r.notif);
    setMsg(`Checked: ${r.items.length} new transactions added to Review.`);
    setBusy(false);
  }

  async function syncNow() {
    setBusy(true);
    setMsg('');
    try {
      const res = await syncGmail(db);
      ctx.update((d) => ({
        ...d,
        review: [...res.items, ...d.review],
        lastSync: new Date().toISOString(),
        lastSyncResult: `Read ${res.read} bank emails — found ${res.found} transactions, ${res.found} added to Review`,
      }));
      setMsg(`Read ${res.read} bank emails — found ${res.found} transactions. They are in Review now; confirm them from the Home banner.`);
    } catch (e: any) {
      const m = String(e?.message || e);
      if (m === 'NOT_SIGNED_IN') setMsg('Not signed in with Google yet. Go to More → Google account, paste the Web client ID and sign in first.');
      else setMsg(`Sync failed: ${m}`);
    }
    setBusy(false);
  }

  return (
    <ScreenShell title="Email auto-sync" back={ctx.back}>
      <div className="card">
        <div className="card-title">Status</div>
        <div className="sub">Bank emails are read straight from the Gmail app on this phone. No Google sign-in, no API key, no setup in Google Cloud.</div>
        <div className="sub" style={{ marginTop: 6 }}>Notification access: <b>{nAccess ? 'ON' : 'OFF'}</b></div>
        {!nAccess && <button className="btn-primary" style={{ marginTop: 10 }} onClick={() => SmsInbox.openNotifSettings()}>Turn on notification access</button>}
        {!nAccess && <div className="sub" style={{ marginTop: 6 }}>Find "Expense Tracker" in the list and switch it on. If it is greyed out: App settings, three dots, "Allow restricted settings", then try again.</div>}
        {!nAccess && <button className="btn-small btn-wide" onClick={() => SmsInbox.openAppSettings()}>Open App settings</button>}
        <div className="sub" style={{ marginTop: 6 }}>Works for new bank emails and UPI app alerts from now on (Gmail must show notifications for your account).</div>
        <div className="sub">{db.lastSyncResult ? `Last sync: ${db.lastSyncResult}` : 'Never synced yet.'}</div>
        <button className="btn-primary" style={{ marginTop: 10 }} onClick={checkNow} disabled={busy}>{busy ? 'Checking…' : 'Check now'}</button>
      </div>
      <div className="card">
        <div className="card-title">Tracked email senders</div>
        <div className="sub">Only emails from these bank domains are read. Nothing enters the ledger until you confirm it in Review.</div>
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
      {msg && <div className="notice">{msg}</div>}
    </ScreenShell>
  );
}

/* ---------- Import ---------- */

export function ImportScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setBusy(true);
    setMsg('');
    try {
      let parsed: ReturnType<typeof parseCSVFile> = [];
      if (/\.csv$/i.test(f.name) || f.type.includes('csv')) {
        parsed = parseCSVFile(await f.text());
      } else if (/\.xlsx?$/i.test(f.name)) {
        parsed = parseExcelFile(await f.arrayBuffer());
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
        <div className="sub">PDF, CSV or Excel. Password-protected PDFs are not supported — export an unprotected copy or a CSV from your bank app. Parsed rows go to Review first; duplicates (same date + amount + shop) are flagged.</div>
        <label className="btn-primary" style={{ display: 'block', textAlign: 'center', marginTop: 10, cursor: 'pointer' }}>
          {busy ? 'Parsing…' : 'Choose statement file'}
          <input type="file" accept=".pdf,.csv,.xls,.xlsx" style={{ display: 'none' }} onChange={onFile} disabled={busy} />
        </label>
      </div>
      {msg && <div className="notice">{msg}</div>}
    </ScreenShell>
  );
}

/* ---------- Backup ---------- */

export function BackupScreen({ ctx }: { ctx: MoreCtx }) {
  const { db } = ctx;
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function backUpNow() {
    setBusy(true);
    setMsg('');
    try {
      const id = await backupToDrive(db);
      ctx.update((d) => ({ ...d, lastBackup: new Date().toISOString(), lastBackupResult: `Backup uploaded to Google Drive as expense-tracker-backup.json (${db.txns.length} transactions, ${db.bills.length} bills, ${db.accounts.length} accounts)` }));
      setMsg(`Backup uploaded to your Google Drive (appDataFolder, file id ${id.slice(0, 12)}…). Restore it on a new phone from this same screen.`);
    } catch (e: any) {
      const m = String(e?.message || e);
      if (m === 'NOT_SIGNED_IN') {
        // Local fallback: save JSON file and share it
        try {
          const json = JSON.stringify(db, null, 2);
          await Filesystem.writeFile({ path: 'expense-tracker-backup.json', data: btoa(unescape(encodeURIComponent(json))), directory: Directory.Documents });
          const uri = await Filesystem.getUri({ path: 'expense-tracker-backup.json', directory: Directory.Documents });
          await Share.share({ title: 'Expense Tracker backup', url: uri.uri, dialogTitle: 'Save backup file' });
          ctx.update((d) => ({ ...d, lastBackup: new Date().toISOString(), lastBackupResult: `Local backup file saved (${db.txns.length} transactions) — Drive backup needs Google sign-in` }));
          setMsg('Not signed in with Google, so the backup was saved as a file on this phone instead (expense-tracker-backup.json). For automatic daily backup to Google Drive, sign in first (More → Google account).');
        } catch (err: any) {
          setMsg(`Local backup failed: ${err?.message || err}`);
        }
      } else {
        setMsg(`Drive backup failed: ${m}`);
      }
    }
    setBusy(false);
  }

  async function shareBackup() {
    setBusy(true); setMsg('');
    try {
      const name = `expense-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const data = JSON.stringify(db);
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

  async function restoreNow() {
    setBusy(true);
    setMsg('');
    try {
      const remote = await restoreFromDrive();
      if (!remote) { setMsg('No backup found in your Google Drive yet.'); setBusy(false); return; }
      if (!confirm(`Restore backup? This REPLACES all current data (${db.txns.length} transactions) with the backup (${remote.txns.length} transactions).`)) { setBusy(false); return; }
      const merged = { ...remote, googleClientId: db.googleClientId };
      saveDB(merged);
      ctx.update(() => merged);
      setMsg(`Restored ${remote.txns.length} transactions from Google Drive.`);
    } catch (e: any) {
      setMsg(`Restore failed: ${String(e?.message || e)}`);
    }
    setBusy(false);
  }

  async function restoreFromFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      if (!json || json.v !== 1 || !Array.isArray(json.txns)) { setMsg('That file is not an Expense Tracker backup.'); return; }
      if (!confirm(`Restore backup from file? This REPLACES all current data with the file's ${json.txns.length} transactions.`)) return;
      const merged = { ...json, googleClientId: db.googleClientId };
      saveDB(merged);
      ctx.update(() => merged);
      setMsg(`Restored ${json.txns.length} transactions from file.`);
    } catch {
      setMsg('Could not read that backup file.');
    }
    e.target.value = '';
  }

  return (
    <ScreenShell title="Backup & restore" back={ctx.back}>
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
  const cats = ['Food & Dining', 'Groceries', 'Transport', 'Shopping', 'Entertainment', 'Bills & Utilities', 'Health', 'Education', 'Travel', 'Personal', 'Other', ...db.customCategories.map((c) => c.name)];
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
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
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
  const cats = ['Food & Dining', 'Groceries', 'Transport', 'Shopping', 'Entertainment', 'Bills & Utilities', 'Health', 'Education', 'Travel', 'Personal', 'Other', 'Salary', 'Other Income', ...db.customCategories.map((c) => c.name)];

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
          <input className="input" placeholder="Amount ₹" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="seg">
            <button className={kind === 'expense' ? 'seg-on' : ''} onClick={() => setKind('expense')}>Expense</button>
            <button className={kind === 'income' ? 'seg-on' : ''} onClick={() => setKind('income')}>Income</button>
          </div>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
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
              const n = parseFloat(amount.replace(/[₹,\s]/g, ''));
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
            <button className="icon-btn" onClick={() => ctx.update((d) => ({ ...d, accounts: d.accounts.filter((x) => x.id !== a.id) }))}>✕</button>
          </div>
          <button
            className="btn-small"
            style={{ marginTop: 6 }}
            onClick={() => {
              const v = prompt(`New balance for ${a.name} (₹)`, String(a.balance));
              if (v === null) return;
              const n = parseFloat(v.replace(/[₹,\s]/g, ''));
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
          <input className="input" placeholder="Balance ₹" inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} />
          <button
            className="btn-primary"
            onClick={() => {
              const n = parseFloat(balance.replace(/[₹,\s]/g, ''));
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

/* ---------- Google ---------- */

export function GoogleScreen({ ctx }: { ctx: MoreCtx }) {
  return (
    <ScreenShell title="Google account" back={ctx.back}>
      <div className="card">
        <div className="card-title">No Google setup needed</div>
        <div className="sub">Your Gmail account is already on this phone. This app reads new bank emails from the Gmail app's notifications, so there is no sign-in, no client ID and no API key.</div>
        <div className="sub" style={{ marginTop: 8 }}>Turn it on in More → Email auto-sync (notification access), and SMS in More → Add from bank SMS.</div>
      </div>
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
