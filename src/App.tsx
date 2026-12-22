import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { rederiveNames, applyRederived } from './repairLogic';
// rarely used screens load only when opened: smaller start-up work and less memory
const CurrencyScreen = lazy(() => import('./currencyScreen').then((m) => ({ default: m.CurrencyScreen })));
const AutoAccountsScreen = lazy(() => import('./accountsScreen').then((m) => ({ default: m.AutoAccountsScreen })));
const AutopayScreen = lazy(() => import('./autopayScreen').then((m) => ({ default: m.AutopayScreen })));
const LedgerScreen = lazy(() => import('./ledgerScreen').then((m) => ({ default: m.LedgerScreen })));
const FamilyScreen = lazy(() => import('./familyScreen').then((m) => ({ default: m.FamilyScreen })));
const RepairScreen = lazy(() => import('./repairScreen').then((m) => ({ default: m.RepairScreen })));
const ExportScreen = lazy(() => import('./exportScreen').then((m) => ({ default: m.ExportScreen })));
const SettingsScreen = lazy(() => import('./settingsScreen').then((m) => ({ default: m.SettingsScreen })));
import { curSym, getCurrency } from './currency';
import { syncShared, flushOutbox } from './familyApi';
import { scheduleLoanReminders, registerLoanTap } from './loanRemind';
import { ReceiptsScreen, pickReceipt, Thumb, ReceiptViewer } from './receiptsScreen';
import { deleteReceipt, saveReceipt } from './receipts';
import { catIcon, NewCategorySheet } from './cat';
import { DB, Txn, SplitShare, SplitGroup } from './types';
import {
  loadDB,
  saveDB,
  postDueRecurring,
  todayStr,
  uid,
  cmpReviewNewest,
  dayLabel,
  fmtINR,
  ruleCategory,
  allCategories, categoriesFor,
  categoryColor,
  learnRule,
  timeOf,
  toDateStr as todayStrOf,
} from './store';
import { guessCategory, shortDesc } from './parse';
import { payeeKey, isDup, ingestFields, applyPayeeRename, undoRename, NameChange, applyPayeeCategory, undoCategoryChange, CatChange } from './dedupe';
import { App as CapApp } from '@capacitor/app';
import { LockSettings } from './lock';
import { getSettings } from './settings';
import { TrackerScreen, registerTrackerActions } from './tracker';
import { SharedScreen } from './shared';
import { pushTxn, dropTxn, shareGroup, phone10 } from './cloud';
import { TxnDetail, WaSheet, SplitEditor, FriendsScreen, GoogleScreen, handleBack, useBack } from './extra';
import { allocateSplit, settledConflict } from './split';
import type { SplitChoice } from './split';
import { formatMoney } from './currency';
import { noteMailStatus, applyUpgrades, syncGmailAccount, getLoginEmail, tokenState, backupToDrive, ensureLoginToken, pushBackgroundConfig } from './google';
import { autoSync, SmsInbox } from './autosync';
import { drainBills, addBills, reconcileBills } from './bills';
import { HomeScreen, AnalyseScreen, HistoryScreen, BillsScreen, MoreScreen, Ctx } from './screens';
import { InvestScreen } from './investScreen';
import {
  SmsScreen,
  EmailScreen,
  ImportScreen,
  BackupScreen,
  RulesScreen,
  RecurringScreen,
  AccountsScreen,
  captureLocation,
  captureReceipt,
} from './moreScreens';

type Tab = 'home' | 'analyse' | 'history' | 'bills' | 'invest' | 'more';

export default function App() {
  const [db, setDb] = useState<DB>(() => postDueRecurring(loadDB()));
  const [tab, setTab] = useState<Tab>(getSettings().startTab as Tab);
  const [ptr, setPtr] = useState<{ pull: number; busy: boolean }>({ pull: 0, busy: false });
  const [ptrMsg, setPtrMsg] = useState('');
  const [cur, setCurKey] = useState(getCurrency());
  useEffect(() => { const f = () => setCurKey(getCurrency()); window.addEventListener('et-currency', f); return () => window.removeEventListener('et-currency', f); }, []);
  const [screen, setScreen] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [prefill, setPrefill] = useState<Partial<Txn> | undefined>(undefined);
  const [editing, setEditing] = useState<Txn | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [undo, setUndo] = useState<Txn | null>(null);
  const [catToast, setCatToast] = useState<{ text: string; revert: () => void; action?: { label: string; run: () => void } } | null>(null);
  const catTimer = useRef<any>(null);
  /** A category change applies to THIS transaction only. If other items carry the very same name, the toast offers "apply to all"; nothing else changes unless that is tapped. */
  function showToast(t: { text: string; revert: () => void; action?: { label: string; run: () => void } }, ms = 8000) {
    if (catTimer.current) clearTimeout(catTimer.current);
    setCatToast(t);
    catTimer.current = setTimeout(() => setCatToast(null), ms);
  }
  function changePayeeCat(srcId: string, merchant: string, kind: string, cat: string) {
    // a named payer / sender: the category applies to every transaction with that exact name. A generic bank name (e.g. "Slice bank credit") changes only this one.
    const before = dbRef.current; const prevRules = before.rules;
    const r = applyPayeeCategory(before, srcId, merchant, kind, cat, learnRule, true);
    update((d) => applyPayeeCategory(d, srcId, merchant, kind, cat, learnRule, true).db);
    if (r.others === 0) { showToast({ text: 'Category set for this transaction.', revert: () => setCatToast(null) }, 3500); return; }
    showToast({ text: `Category set for ${r.others + 1} transactions named ${merchant}.`, revert: () => { update((d) => undoCategoryChange(d, r.changes, prevRules)); setCatToast(null); } });
  }
  function renamePayee(srcId: string, oldName: string, newName: string) {
    const before = dbRef.current;
    const r = applyPayeeRename(before, srcId, oldName, newName, false);
    if (r.matches === 0) return;
    showToast({
      text: `Renamed this transaction only. ${r.matches} other "${oldName}" transaction${r.matches === 1 ? '' : 's'} not changed.`,
      revert: () => setCatToast(null),
      action: { label: `Rename all ${r.matches}`, run: () => {
        const b2 = dbRef.current; const all = applyPayeeRename(b2, srcId, oldName, newName, true); const prevRules = b2.nameRules;
        update((d) => applyPayeeRename(d, srcId, oldName, newName, true).db);
        showToast({ text: `Renamed ${all.others} other transaction${all.others === 1 ? '' : 's'} to ${newName}.`, revert: () => { update((d) => undoRename(d, all.changes, prevRules)); setCatToast(null); } });
      } },
    });
  }
  const [detail, setDetail] = useState<Txn | null>(null);
  const [waNames, setWaNames] = useState<string[]>([]);
  const dbRef = useRef(db);
  dbRef.current = db;
  // one-time, after the first screen is drawn: names of saved SMS / emails are re-read with the "text before RRN" rule (hand-edited names stay). Undo is offered.
  useEffect(() => {
    if (localStorage.getItem('names_rederive_v1954') || !db.txns.length) return;
    const id = setTimeout(() => {
      // repeat until a pass changes nothing (max 4), once per build
      const before = new Map(dbRef.current.txns.map((t) => [t.id, t]));
      let cur = dbRef.current; let last = rederiveNames(cur); let n = 0;
      while (last.changes.length && n < 4) { cur = applyRederived(cur, last.changes); last = rederiveNames(cur); n++; }
      try { localStorage.setItem('names_rederive_v1954', '1'); localStorage.setItem('names_check_v1954', JSON.stringify({ passes: n + 1, ...last.unreadable, at: Date.now() })); } catch { /* ignore */ }
      const changed = cur.txns.filter((t) => before.get(t.id) !== t);
      const curMap = new Map(changed.map((t) => [t.id, t]));
      const prev = new Map(changed.map((t) => [t.id, before.get(t.id)!]));
      if (!changed.length) return;
      update((d) => ({ ...d, txns: d.txns.map((t) => curMap.get(t.id) || t) }));
      const left = last.unreadable.noMessage + last.unreadable.noName;
      showToast({ text: `Re-read ${changed.length} names from your alerts.${left ? ` ${left} still have no readable sender (see More, Repair).` : ' All names read.'}`, revert: () => { update((d) => ({ ...d, txns: d.txns.map((t) => (prev.has(t.id) ? { ...prev.get(t.id)!, renamed: true } : t)) })); setCatToast(null); } }, 15000);
    }, 1500);
    return () => clearTimeout(id);
  }, [db.txns.length > 0]);

  // Daily auto-backup trigger: when the app opens and a day has passed since the last backup,
  // remind on the Backup screen (true background sync comes in the final build).
  useEffect(() => {
    // save shortly after the last change (less CPU and battery), and always when the app goes to the background
    const t = setTimeout(() => saveDB(db), 600);
    const flush = () => saveDB(dbRef.current);
    const vis = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('pagehide', flush);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis); window.removeEventListener('pagehide', flush); };
  }, [db]);

  const update = (fn: (db: DB) => DB) => setDb((prev) => fn(prev));
  // move old picture-string receipts into the receipt store once (keeps the main data small and fast)
  useEffect(() => { const old = db.txns.filter((t) => t.receipt && t.receipt.startsWith('data:')); if (!old.length) return; let on = true; (async () => { for (const t of old.slice(0, 5)) { try { const ref = await saveReceipt(t.receipt!); if (!on) return; setDb((p) => ({ ...p, txns: p.txns.map((x) => (x.id === t.id && x.receipt === t.receipt ? { ...x, receipt: ref } : x)) })); } catch { /* keep the old copy */ } } })(); return () => { on = false; }; }, [db.txns]);

  // Hardware back: close the top sheet/dialog, then a sub-screen, then go to Home; exit only from Home.
  useBack(screen !== null, () => setScreen(null));
  // tab history: Back returns to the tab you came from, then Home, then exits
  const tabHist = useRef<Tab[]>([]);
  const prevTab = useRef<Tab>(tab);
  const goingBack = useRef(false);
  useEffect(() => {
    if (goingBack.current) { goingBack.current = false; prevTab.current = tab; return; }
    if (prevTab.current !== tab) { tabHist.current.push(prevTab.current); if (tabHist.current.length > 20) tabHist.current.shift(); prevTab.current = tab; }
  }, [tab]);
  useBack(screen === null && tab !== 'home', () => {
    let to: Tab = 'home';
    while (tabHist.current.length) { const x = tabHist.current.pop()!; if (x !== tab) { to = x; break; } }
    goingBack.current = true; setTab(to);
  });
  useEffect(() => {
    let h: { remove: () => void } | null = null;
    CapApp.addListener('backButton', () => { if (!handleBack()) CapApp.exitApp(); }).then((x) => { h = x; }).catch(() => {});
    return () => { h?.remove(); };
  }, []);

  // family groups: send my new / changed / deleted expenses a moment after each change (only the difference), and retry the queue
  useEffect(() => { const t = setTimeout(() => { syncShared(db).catch(() => {}); }, 4000); return () => clearTimeout(t); }, [db.txns]);
  useEffect(() => { const f = () => { flushOutbox().catch(() => {}); }; window.addEventListener('online', f); return () => window.removeEventListener('online', f); }, []);
  useEffect(() => { registerTrackerActions((fn) => setDb(fn)); registerLoanTap(() => { setScreen('ledger'); setDueFocus(true); }); }, []);
  const [dueFocus, setDueFocus] = useState(false);
  useEffect(() => { scheduleLoanReminders(db.loans || []); }, [JSON.stringify((db.loans || []).map((l) => [l.id, l.remind, l.settledOn, l.payments.length, l.principal, l.rate, l.start]))]);

  // Keep the native background worker (closed-app backup + email fetch) up to date
  useEffect(() => {
    const t = setTimeout(() => { pushBackgroundConfig(dbRef.current); }, 4000);
    return () => clearTimeout(t);
  }, [db]);

  // Daily Google Drive backup at the user's time (when the app is open)
  useEffect(() => {
    let busy = false;
    const run = async () => {
      const d = dbRef.current;
      if (busy || !d.autoBackup || d.txns.length === 0) return;
      const now = new Date();
      const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const today = todayStr();
      const lastDay = d.lastBackup ? todayStrOf(new Date(d.lastBackup)) : '';
      if (lastDay === today || hm < d.backupTime) return;
      busy = true;
      try {
        if (!(await getLoginEmail()) || !(await ensureLoginToken())) { busy = false; return; }
        await backupToDrive(dbRef.current);
        setDb((x) => ({ ...x, lastBackup: new Date().toISOString(), lastBackupResult: `Auto backup to Google Drive, ${x.txns.length} transactions` }));
      } catch { /* try again next minute */ }
      busy = false;
    };
    const t = setInterval(run, 60000);
    const first = setTimeout(run, 6000);
    const vis = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); clearTimeout(first); document.removeEventListener('visibilitychange', vis); };
  }, []);

  // Gmail API sync (all signed-in accounts) every minute while open
  const [mailEvery, setMailEvery] = useState(getSettings().mailEvery);
  useEffect(() => { const f = () => { setMailEvery(getSettings().mailEvery); pushBackgroundConfig(dbRef.current); }; window.addEventListener('et-settings', f); return () => window.removeEventListener('et-settings', f); }, []);
  useEffect(() => {
    let busy = false, busyAt = 0;
    const run = async () => {
      if (busy && Date.now() - busyAt < 150000) return; // a stuck run never blocks the next poll for more than 2.5 minutes
      busy = true; busyAt = Date.now();
      try {
        const login = await getLoginEmail();
        const accts = [...new Set([...(login ? [login] : []), ...dbRef.current.gmailAccounts])];
        const full = !localStorage.getItem('gmail_backfill_v198') && accts.length > 0; // once: read the last 12 months to complete old items
        let fullOk = true;
        for (const acc of accts) {
          const r = await syncGmailAccount(dbRef.current, acc, full ? 365 : undefined);
          if (r.error) fullOk = false;
          if (r.upgrades.length) setDb((d) => applyUpgrades(d, r.upgrades));
          if (r.items.length) setDb((d) => ({ ...d, ...ingestFields(d, r.items), lastSync: new Date().toISOString(), lastSyncResult: `Gmail API: ${r.items.length} new from ${acc}` }));
        }
        if (full && fullOk) localStorage.setItem('gmail_backfill_v198', '1');
      } catch (e: any) { await noteMailStatus({ email: 'Gmail', read: 0, found: 0, completed: 0, error: String(e?.message || e).slice(0, 140) }); }
      busy = false;
    };
    const first = setTimeout(run, 1500);
    const every = mailEvery;
    const t = every > 0 ? setInterval(run, every * 60000) : undefined;
    let lastRun = Date.now();
    const vis = () => { if (document.visibilityState === 'visible' && every > 0 && Date.now() - lastRun > every * 60000) { lastRun = Date.now(); run(); } };
    document.addEventListener('visibilitychange', vis);
    const now = () => { setTimeout(run, 4000); setTimeout(run, 30000); };
    window.addEventListener('et-gmail-now', now);
    const manual = (e: any) => { e.detail?.jobs?.push(run()); };
    window.addEventListener('et-sync-now', manual);
    return () => { window.removeEventListener('et-sync-now', manual); clearTimeout(first); if (t) clearInterval(t); document.removeEventListener('visibilitychange', vis); window.removeEventListener('et-gmail-now', now); };
  }, [mailEvery]);

  // bills found in SMS / email ("Rs X due on date") go to Bills & dues; a matching payment marks them paid
  useEffect(() => {
    const t = setInterval(() => {
      const f = drainBills();
      setDb((d) => { const a = f.length ? addBills(d, f) : d; return reconcileBills(a); });
    }, 3000);
    return () => clearInterval(t);
  }, []);

  // Automatic sync: on open, when the app comes back to the front, and every 10 s while open, plus instantly when the phone queues a new SMS or notification.
  useEffect(() => {
    let busy = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await autoSync(dbRef.current);
        if ((r.upgrades || []).length) setDb((d) => applyUpgrades(d, r.upgrades || []));
        if (r.items.some((i) => (i.origFrom || '').startsWith('Gmail notification'))) window.dispatchEvent(new Event('et-gmail-now'));
        if (r.items.length > 0) {
          setDb((d) => ({
            ...d,
            ...ingestFields(d, r.items),
            lastSync: new Date().toISOString(),
            lastSyncResult: `Auto-sync found ${r.items.length} new transaction(s)`,
          }));
        }
      } catch { /* ignore */ }
      busy = false;
    };
    const first = setTimeout(run, 1200); // right after the first paint
    const t = setInterval(run, 10000);
    const vis = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', vis);
    const manual = (e: any) => { e.detail?.jobs?.push(run()); };
    window.addEventListener('et-sync-now', manual);
    // real time: the phone tells the app the moment an SMS or notification is queued
    let sub: any = null;
    try { Promise.resolve((SmsInbox as any).addListener('queued', () => { setTimeout(run, 200); })).then((h: any) => { sub = h; }).catch(() => {}); } catch { /* web */ }
    return () => { clearTimeout(first); clearInterval(t); document.removeEventListener('visibilitychange', vis); window.removeEventListener('et-sync-now', manual); try { sub?.remove?.(); } catch { /* ignore */ } };
  }, []);

  // Pull down at the top of Home / Analyse / History: full sync (SMS + Gmail)
  const tabRef = useRef(tab); const screenRef = useRef<any>(null);
  tabRef.current = tab; screenRef.current = screen;
  useEffect(() => {
    let y0 = -1, pull = 0, busy = false;
    const ok = () => screenRef.current === null && ['home', 'analyse', 'history'].includes(tabRef.current) && !document.querySelector('.sheet-backdrop') && (window.scrollY || document.documentElement.scrollTop || 0) <= 0;
    const ts = (e: TouchEvent) => { y0 = !busy && ok() && e.touches.length === 1 ? e.touches[0].clientY : -1; pull = 0; };
    const tm = (e: TouchEvent) => { if (y0 < 0) return; const dy = e.touches[0].clientY - y0; if (dy > 0 && ok()) { pull = Math.min(110, dy * 0.55); setPtr({ pull, busy: false }); } else if (dy <= 0) { pull = 0; setPtr({ pull: 0, busy: false }); } };
    const te = async () => {
      if (y0 < 0) return;
      y0 = -1;
      if (pull < 50) { pull = 0; setPtr({ pull: 0, busy: false }); return; }
      busy = true; setPtr({ pull: 54, busy: true });
      const t0 = Date.now();
      try {
        const jobs: Promise<any>[] = [];
        window.dispatchEvent(new CustomEvent('et-sync-now', { detail: { jobs } }));
        await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 45000))]);
        const left = 700 - (Date.now() - t0); if (left > 0) await new Promise((r) => setTimeout(r, left));
        setPtrMsg('Synced just now');
      } catch { setPtrMsg('Could not sync, try again'); }
      busy = false; pull = 0; setPtr({ pull: 0, busy: false });
      setTimeout(() => setPtrMsg(''), 2500);
    };
    document.addEventListener('touchstart', ts, { passive: true });
    document.addEventListener('touchmove', tm, { passive: true });
    document.addEventListener('touchend', te);
    document.addEventListener('touchcancel', te);
    return () => { document.removeEventListener('touchstart', ts); document.removeEventListener('touchmove', tm); document.removeEventListener('touchend', te); document.removeEventListener('touchcancel', te); };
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
    openDetail: (t) => setDetail(t),
    deleteTxn: (id) => {
      const gone = dbRef.current.txns.find((t) => t.id === id);
      if (!gone) return;
      update((d) => ({ ...d, txns: d.txns.filter((t) => t.id !== id) }));
      if (gone.grp) dropTxn(db, gone);
      setUndo(gone);
      setTimeout(() => setUndo((u) => (u && u.id === id ? null : u)), 6000);
    },
  };


  async function doSplit(t0: Txn, g0: SplitGroup, pick?: SplitChoice) {
    const t = db.txns.find((x) => x.id === t0.id) || t0;
    let g = g0; let note = '';
    if (!g.cloud && g.members.some((m) => phone10(m.phone).length === 10)) {
      try { const c = await shareGroup(g); g = { ...g, cloud: c }; const gg = g; update((d) => ({ ...d, groups: d.groups.map((x) => (x.id === gg.id ? gg : x)) })); }
      catch { note = 'Could not put the group online (check internet / Google sign-in). Split saved on this phone.'; }
    }
    const mem = g.members.slice(0, 9);
    // the shares chosen in the split setup win; without a choice the bill is split equally as before
    const { friends } = allocateSplit(t.amount, [1, ...mem.map(() => 1)]);
    const shares = pick && pick.shares.length === mem.length ? pick.shares.map((n) => Math.round((isFinite(n) ? n : 0) * 100) / 100) : friends;
    const pub = !!g.cloud || mem.some((m) => phone10(m.phone).length === 10);
    const nt: Txn = { ...t, splits: mem.map((m, i) => ({ name: m.name, phone: m.phone, share: shares[i] ?? 0, settled: false, pub })), splitMode: pick?.mode, splitParts: pick?.mode === 'ratio' ? pick.parts : undefined, splitYou: pick?.mode === 'ratio' ? pick.you : undefined, grp: g.cloud?.gid };
    update((d) => ({ ...d, txns: d.txns.map((x) => (x.id === t.id ? nt : x)) }));
    if (g.cloud) { const gg = g; pushTxn({ ...db, groups: db.groups.some((x) => x.id === gg.id) ? db.groups.map((x) => (x.id === gg.id ? gg : x)) : [...db.groups, gg] }, nt); }
    setDetail(null);
    if (note) alert(note);
    if (pub) setTimeout(() => setWaNames(mem.map((m) => m.name)), 250);
  }
  const moreCtx = { db, update, back: () => setScreen(null), goGoogle: () => setScreen('google'), goShared: () => setScreen('shared'), openDetail: (t: Txn) => setDetail(t) };

  return (
    <div className="app" key={cur}>
      {screen === null && tab === 'home' && <HomeScreen ctx={ctx} />}
      {screen === null && tab === 'analyse' && <AnalyseScreen ctx={ctx} />}
      {screen === null && tab === 'history' && <HistoryScreen ctx={ctx} />}
      {screen === null && tab === 'bills' && <BillsScreen ctx={ctx} />}
      {screen === null && tab === 'invest' && <InvestScreen db={db} update={update} />}
      {screen === null && tab === 'more' && <MoreScreen ctx={ctx} />}

      {screen === 'sms' && <SmsScreen ctx={moreCtx} />}
      {screen === 'email' && <EmailScreen ctx={moreCtx} />}
      {screen === 'import' && <ImportScreen ctx={moreCtx} />}
      {screen === 'receipts' && <ReceiptsScreen db={db} update={update} back={() => setScreen(null)} openTxn={(t) => { setScreen(null); setDetail(t); }} />}
      <Suspense fallback={<div className="screen"><div className="sub">Loading…</div></div>}>
      {screen === 'repair' && <RepairScreen db={db} update={update} back={() => setScreen(null)} />}
      {screen === 'family' && <FamilyScreen db={db} back={() => setScreen(null)} />}
      {screen === 'ledger' && <LedgerScreen db={db} update={update} showDue={dueFocus} back={() => { setScreen(null); setDueFocus(false); }} />}
      {screen === 'accounts' && <AutoAccountsScreen db={db} update={update} back={() => setScreen(null)} />}
      {screen === 'autopay' && <AutopayScreen db={db} back={() => setScreen(null)} />}
      {screen === 'currency' && <CurrencyScreen back={() => setScreen(null)} />}
      {screen === 'lock' && <LockSettings back={() => setScreen(null)} />}
      {screen === 'export' && <ExportScreen db={db} back={() => setScreen(null)} />}
      {screen === 'settings' && <SettingsScreen back={() => setScreen(null)} go={(k) => setScreen(k)} />}
      </Suspense>
      {screen === 'backup' && <BackupScreen ctx={moreCtx} />}
      {screen === 'rules' && <RulesScreen ctx={moreCtx} />}
      {screen === 'recurring' && <RecurringScreen ctx={moreCtx} />}
      {screen === 'deposits' && <AccountsScreen ctx={moreCtx} />}
      {screen === 'google' && <GoogleScreen ctx={moreCtx} />}
      {screen === 'trackers' && <TrackerScreen ctx={moreCtx} />}
      {screen === 'friends' && <FriendsScreen ctx={moreCtx} />}
      {screen === 'shared' && <SharedScreen ctx={moreCtx} />}

      {(ptr.pull > 0 || ptr.busy) && <div className="ptr" style={{ transform: `translate(-50%, ${ptr.pull - 36}px)`, opacity: Math.min(1, ptr.pull / 40) }}><span className={ptr.busy || ptr.pull >= 50 ? 'ptr-spin' : ''} style={ptr.busy ? undefined : { transform: `rotate(${ptr.pull * 4}deg)` }} /></div>}
      {ptrMsg && <div className="toast">{ptrMsg}</div>}
      <nav className="bottom-nav">
        <button className={tab === 'home' && screen === null ? 'nav-on' : ''} onClick={() => { setTab('home'); setScreen(null); }}>🏠<span>Home</span></button>
        <button className={tab === 'analyse' && screen === null ? 'nav-on' : ''} onClick={() => { setTab('analyse'); setScreen(null); }}>📊<span>Analyse</span></button>
        <button className="nav-add" onClick={() => { setPrefill(undefined); setEditing(null); setShowAdd(true); }}>+</button>
        <button className={tab === 'history' && screen === null ? 'nav-on' : ''} onClick={() => { setTab('history'); setScreen(null); }}>🕘<span>History</span></button>
        <button className={tab === 'invest' && screen === null ? 'nav-on' : ''} onClick={() => { setTab('invest'); setScreen(null); }}>💼<span>Invest</span></button>
        <button className={tab === 'more' || screen !== null ? 'nav-on' : ''} onClick={() => { setTab('more'); setScreen(null); }}>☰<span>More</span></button>
      </nav>

      {waNames.length > 0 && <WaSheet db={db} names={waNames} close={() => setWaNames([])} />}

      {showAdd && (
        <AddSheet
          db={db}
          update={update}
          prefill={prefill}
          editing={editing}
          onPublic={(n) => setWaNames(n)}
          onCat={changePayeeCat}
          onRename={renamePayee}
          close={() => setShowAdd(false)}
        />
      )}

      {catToast && (
        <div className="toast">
          {catToast.text}
          {catToast.action && <button onClick={catToast.action.run}>{catToast.action.label}</button>}
          <button onClick={catToast.revert}>{catToast.action ? 'OK' : 'Undo'}</button>
        </div>
      )}

      {undo && (
        <div className="toast">
          Deleted {undo.merchant}
          <button onClick={() => { update((d) => ({ ...d, txns: [undo, ...d.txns] })); setUndo(null); }}>Undo</button>
        </div>
      )}

      {detail && <TxnDetail t={detail} db={db} update={update} setCat={(t, cat) => changePayeeCat(t.id, t.merchant, t.kind, cat)} applyGroup={(t, g, r) => doSplit(t, g, r)} applyPeople={(t, c, r) => {
        const g: SplitGroup = { id: uid(), name: c.map((x) => x.name.split(' ')[0]).slice(0, 3).join(', '), members: c.slice(0, 9) };
        update((d) => ({ ...d, groups: [...d.groups, g] }));
        doSplit(t, g, r);
      }} close={() => setDetail(null)} edit={(t) => { setEditing(t); setPrefill(undefined); setShowAdd(true); }} />}

      {showReview && <ReviewQueue db={db} update={update} onCat={changePayeeCat} close={() => setShowReview(false)} />}
    </div>
  );
}

/* ---------- Add / edit transaction ---------- */

function AddSheet({ db, update, prefill, editing, close, onPublic, onCat, onRename }: { onRename?: (id: string, oldName: string, newName: string) => void; onCat?: (id: string, merchant: string, kind: string, cat: string) => void; onPublic?: (names: string[]) => void; db: DB; update: (fn: (db: DB) => DB) => void; prefill?: Partial<Txn>; editing: Txn | null; close: () => void }) {
  const [kind, setKind] = useState<'expense' | 'income' | 'transfer'>(editing?.kind || prefill?.kind || 'expense');
  const [amount, setAmount] = useState(editing ? String(editing.amount) : prefill?.amount ? String(prefill.amount) : '');
  const [merchant, setMerchant] = useState(editing?.merchant || prefill?.merchant || '');
  const [category, setCategory] = useState(editing?.category || prefill?.category || 'Food & Dining');
  const [date, setDate] = useState(editing?.date || prefill?.date || todayStr());
  const [note, setNote] = useState(editing?.note || '');
  const [location, setLocation] = useState(editing?.location || '');
  const [locBusy, setLocBusy] = useState(false);
  const [splits, setSplits] = useState<SplitShare[]>(editing?.splits || []);
  const [splitMode, setSplitMode] = useState<'equal' | 'full' | 'ratio' | 'custom' | undefined>(editing?.splitMode);
  const [splitParts, setSplitParts] = useState<number[] | undefined>(editing?.splitParts);
  const [splitYou, setSplitYou] = useState<number | undefined>(editing?.splitYou);
  const [grp, setGrp] = useState<string | undefined>(editing?.grp);
  const [receipt, setReceipt] = useState<string | undefined>(editing?.receipt);
  const [viewR, setViewR] = useState(false);
  useBack(true, close);
  const [repeat, setRepeat] = useState<'none' | 'monthly' | 'weekly' | 'yearly'>('none');
  const [msg, setMsg] = useState('');
  const [newCat, setNewCat] = useState(false);

  const cats = useMemo(() => {
    const l = categoriesFor(db, kind);
    return editing && editing.kind === kind && !l.includes(editing.category) ? [editing.category, ...l] : l;
  }, [kind, db]);

  // Merchant rule pre-fill
  useEffect(() => {
    if (!editing && merchant.trim()) {
      const rc = ruleCategory(db, merchant, kind);
      if (rc && cats.includes(rc)) setCategory(rc);
    }
  }, [merchant]);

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
    const url = await pickReceipt();
    if (url) { if (receipt && receipt !== editing?.receipt) deleteReceipt(receipt); setReceipt(url); }
    else setMsg('No photo chosen.');
  }

  function save() {
    const n = parseFloat(amount.replace(/[^\d.]/g, ''));
    if (isNaN(n) || n <= 0) { setMsg('Enter a valid amount.'); return; }
    if (!merchant.trim()) { setMsg('Enter the shop / merchant name.'); return; }
    const settledBlock = settledConflict(editing?.splits, splits, (n) => formatMoney(n, undefined, Math.round(Math.abs(n) * 100) % 100 !== 0));
    if (settledBlock) { setMsg(settledBlock); return; }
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
      splitMode: splits.length > 0 ? splitMode : undefined,
      splitParts: splits.length > 0 ? splitParts : undefined,
      splitYou: splits.length > 0 ? splitYou : undefined,
      grp: splits.length > 0 ? grp : undefined,
      receipt,
      time: editing?.time || prefill?.time || timeOf(Date.now()),
      orig: editing?.orig,
      origFrom: editing?.origFrom,
      source: editing?.source || 'manual',
      createdAt: editing?.createdAt || Date.now(),
      renamed: editing && merchant.trim() !== editing.merchant ? true : editing?.renamed,
    };
    update((d) => {
      let next = { ...d };
      if (editing) next.txns = d.txns.map((t) => (t.id === editing.id ? txn : t));
      else next.txns = [txn, ...d.txns];
      if (kind === 'expense' && merchant.trim()) next = learnRule(next, merchant, category); // category memory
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
    if (splits.length > 0 && grp) pushTxn(db, txn);
    if (editing && merchant.trim() && merchant.trim() !== editing.merchant) setTimeout(() => onRename?.(editing.id, editing.merchant, merchant.trim().slice(0, 60)), 60);
    if (editing && merchant.trim() && category !== editing.category) setTimeout(() => onCat?.(editing.id, merchant.trim(), kind, category), 160);
    close();
    const pubNames = splits.filter((s) => s.pub && !s.settled && s.share > 0).map((s) => s.name);
    if (pubNames.length) setTimeout(() => onPublic?.(pubNames), 250);
  }

  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">{editing ? 'Edit transaction' : 'Add transaction'}</div>
        <div className="seg">
          <button className={kind === 'expense' ? 'seg-on' : ''} onClick={() => { setKind('expense'); if (!editing) setCategory('Food & Dining'); }}>Expense</button>
          <button className={kind === 'income' ? 'seg-on' : ''} onClick={() => { setKind('income'); if (!editing) setCategory('Salary'); }}>Income</button>
          <button className={kind === 'transfer' ? 'seg-on' : ''} onClick={() => { setKind('transfer'); setCategory('Transfer'); }}>Transfer</button>
        </div>
        <input className="input big-amount" placeholder={`Amount ${curSym()}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        <input className="input" placeholder="Shop / merchant (e.g. Swiggy)" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
        <select className="input" value={category} onChange={(e) => { if (e.target.value === '__new') setNewCat(true); else setCategory(e.target.value); }}>
          {cats.map((c) => <option key={c} value={c}>{catIcon(db, c)} {c}</option>)}
          <option value="__new">➕ New category…</option>
        </select>
        {newCat && <NewCategorySheet kind={kind === 'income' ? 'income' : 'expense'} db={db} update={update} close={() => setNewCat(false)} onCreated={(n) => setCategory(n)} />}
        <div className="sub" style={{ margin: '-4px 0 8px' }}>Remembered: {merchant.trim() || 'this shop'} will always go under {category} from now on.</div>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="input" style={{ flex: 1 }} placeholder="Location (optional)" value={location} onChange={(e) => setLocation(e.target.value)} />
          <button className="btn-small" onClick={useMyLocation} disabled={locBusy}>{locBusy ? '…' : '📍 Use mine'}</button>
        </div>
        <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />

        <SplitEditor db={db} update={update} amount={parseFloat(amount.replace(/[^\d.]/g, '')) || 0} splits={splits} setSplits={setSplits} setGrp={setGrp} mode0={splitMode} parts0={splitParts} you0={splitYou} onSplitMode={(m, ps, y) => { setSplitMode(m); setSplitParts(ps); setSplitYou(y); }} />

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button className="btn-small" onClick={attachReceipt}>🧾 {receipt ? 'Change receipt photo' : 'Add receipt photo'}</button>
          {receipt && <Thumb rec={receipt} size={44} onClick={() => setViewR(true)} />}
          {receipt && <button className="btn-small" onClick={() => { if (receipt !== editing?.receipt) deleteReceipt(receipt); setReceipt(undefined); }}>Remove</button>}
        </div>

        {!editing && (
          <select className="input" style={{ marginTop: 8 }} value={repeat} onChange={(e) => setRepeat(e.target.value as any)}>
            <option value="none">Repeat: never</option>
            <option value="monthly">Repeat: monthly</option>
            <option value="weekly">Repeat: weekly</option>
            <option value="yearly">Repeat: yearly</option>
          </select>
        )}

        {viewR && receipt && <ReceiptViewer rec={receipt} title={merchant || "Receipt"} onClose={() => setViewR(false)} />}
        {msg && <div className="notice">{msg}</div>}
        <button className="btn-primary" style={{ marginTop: 10 }} onClick={save}>{editing ? 'Save changes' : 'Add transaction'}</button>
        <button className="btn-ghost" onClick={close}>Cancel</button>
      </div>
    </div>
  );
}

/* ---------- Review queue ---------- */

function ReviewQueue({ db, update, close, onCat }: { db: DB; update: (fn: (db: DB) => DB) => void; close: () => void; onCat: (id: string, merchant: string, kind: string, cat: string) => void }) {
  useBack(true, close);
  const [cats, setCats] = useState<Record<string, string>>({});
  const [newCatFor, setNewCatFor] = useState<string | null>(null);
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
      time: item.time,
      orig: item.orig,
      origFrom: item.origFrom,
      source: item.source,
      createdAt: Date.now(),
    };
    update((d) => {
      let n = { ...d, txns: [txn, ...d.txns], review: d.review.filter((r) => r.id !== id) };
      if (item.kind === 'expense' && (category !== item.category || ruleCategory(d, item.merchant) !== category)) n = learnRule(n, item.merchant, category);
      return n;
    });
  }

  function confirmAll() {
    const fresh = db.review.filter((i) => !i.duplicate);
    const dupes = db.review.length - fresh.length;
    const txns: Txn[] = fresh.map((item) => ({
      id: uid(),
      kind: item.kind,
      amount: item.amount,
      merchant: item.merchant,
      category: cats[item.id] || ruleCategory(db, item.merchant, item.kind) || item.category,
      date: item.date,
      time: item.time,
      orig: item.orig,
      origFrom: item.origFrom,
      source: item.source,
      createdAt: Date.now(),
    }));
    update((d) => {
      let n = { ...d, txns: [...txns, ...d.txns], review: [] as typeof d.review };
      for (const item of fresh) { const c = cats[item.id]; if (c && item.kind === 'expense') n = learnRule(n, item.merchant, c); }
      return n;
    });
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
            {newCatFor && <NewCategorySheet kind={db.review.find((x) => x.id === newCatFor)?.kind === 'income' ? 'income' : 'expense'} db={db} update={update} close={() => setNewCatFor(null)} onCreated={(n) => { const r = db.review.find((x) => x.id === newCatFor); if (r) { setCats((c) => { const m = { ...c, [r.id]: n }; return m; }); onCat(r.id, r.merchant, r.kind, n); } }} />}
            <button className="btn-primary" onClick={confirmAll}>Confirm all ({db.review.length})</button>
            <div style={{ maxHeight: '55vh', overflowY: 'auto', marginTop: 10 }}>
              {[...db.review].sort(cmpReviewNewest).slice(0, 60).map((r) => (
                <div key={r.id} className="card" style={{ borderColor: r.duplicate ? '#ff4757' : 'var(--line)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <b>{r.merchant}</b>
                    <b style={{ color: r.kind === 'income' ? 'var(--pos)' : 'var(--text)' }}>{r.kind === 'transfer' ? '⇄ ' : r.kind === 'income' ? '+' : '−'}{fmtINR(r.amount)}</b>
                  </div>
                  <div className="sub">{dayLabel(r.date, r.time)} · {r.source}{r.duplicate ? ' · ⚠️ possible duplicate' : ''}</div>
                  <div className="sub" style={{ wordBreak: 'break-word', whiteSpace: 'pre-line' }}>{shortDesc(r)}</div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <select className="input" style={{ flex: 1 }} value={cats[r.id] || ruleCategory(db, r.merchant, r.kind) || r.category} onChange={(e) => { if (e.target.value === '__new') { setNewCatFor(r.id); return; } setCats((c) => { const n = { ...c, [r.id]: e.target.value }; return n; }); onCat(r.id, r.merchant, r.kind, e.target.value); }}>
                      {(() => { const base = categoriesFor(db, r.kind); const cur = cats[r.id] || ruleCategory(db, r.merchant, r.kind) || r.category; return base.includes(cur) ? base : [cur, ...base]; })().map((c) => (
                        <option key={c} value={c}>{catIcon(db, c)} {c}</option>
                      ))}
                      <option value="__new">➕ New category…</option>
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
