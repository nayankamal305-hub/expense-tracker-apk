import {
  DB,
  Txn,
  DEFAULT_CATEGORIES,
  INCOME_CATEGORIES,
  DEFAULT_EMAIL_SENDERS,
  CustomCategory,
} from './types';

const KEY = 'et_data_v1';
export const WEB_CLIENT_ID = '905882545783-ncuv2ub0oo170bmmiq37m87uhlb0qksg.apps.googleusercontent.com';

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function todayStr(): string {
  const d = new Date();
  return toDateStr(d);
}

export function toDateStr(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** Formats money in the app currency (name kept from when it was INR only). */
export function fmtINR(n: number): string {
  return formatMoney(n);
}

export function emptyDB(): DB {
  return {
    v: 1,
    txns: [],
    budgets: [],
    bills: [],
    accounts: [],
    rules: [],
    recurring: [],
    review: [],
    customCategories: [],
    emailSenders: [...DEFAULT_EMAIL_SENDERS],
    googleEmail: null,
    lastSync: null,
    lastSyncResult: null,
    lastBackup: null,
    lastBackupResult: null,
    googleClientId: WEB_CLIENT_ID,
    autoBackup: true,
    backupTime: '02:00',
    gmailAccounts: [],
    groups: [],
    trackers: [],
  };
}

import { formatMoney } from './currency';
import { reparseSaved } from './parse';
import { nameKey, WEAK_NAME, acceptAllDetected, dedupeList, isDup, payeeKey, markSeen, nameForItem, mergeBackup, senderAllowed } from './dedupe';
import { setCurrency, getCurrency } from './currency';
import { setTheme, getTheme } from './theme';
import { getSettings, setSettings } from './settings';

const MIGRATIONS = ['fix_kind_v19b', 'fix_clean_v191', 'dedupe_v191', 'fix_names_v197', 'fix_names_v198', 'review_auto_v1915', 'ignore_v1911', 'acceptall_v1919', 'seen_v195', 'rescan_v1919'];
/** Data from a backup is already in the current format: none of the one-time upgrades may run on it (they would re-guess categories). */
export function markMigrated() { try { for (const k of MIGRATIONS) localStorage.setItem(k, '1'); } catch { /* ignore */ } }
/** Settings that live outside the ledger, saved inside every backup. */
export function withPrefs<T extends DB>(db: T): T { return { ...db, prefs: { currency: getCurrency(), theme: getTheme(), settings: getSettings() } }; }
export function restoreMerge(cur: DB, back: any): DB {
  const m = mergeBackup(cur as any, { ...back, groups: back.groups || [] }) as DB;
  markMigrated();
  try { if (back.prefs?.currency) setCurrency(back.prefs.currency); if (back.prefs?.theme) setTheme(back.prefs.theme); if (back.prefs?.settings) setSettings(back.prefs.settings); } catch { /* ignore */ }
  return { ...m, googleClientId: cur.googleClientId };
}
import { parseBankSMS, guessCategory as guessCategoryOf, badEmailReason } from './parse';
function loadLegacy(): DB {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) { markMigrated(); return emptyDB(); }
    const db = JSON.parse(raw) as DB;
    if (!db || db.v !== 1) { keepCorrupt(raw); return emptyDB(); }
    const out = { ...emptyDB(), ...db, googleClientId: WEB_CLIENT_ID, gmailAccounts: db.gmailAccounts || [], groups: db.groups || [], trackers: db.trackers || [] };
    if (!localStorage.getItem('fix_kind_v19b')) {
      // one-time: re-read saved SMS/email items with the corrected parser (wrong income/expense type, noisy payee names)
      out.txns = out.txns.map((t) => reparseSaved(t).item);
      out.review = out.review.map((t) => reparseSaved(t).item);
      localStorage.setItem('fix_kind_v19b', '1');
    }
    if (!localStorage.getItem('fix_clean_v191')) {
      const rc = <T extends { orig?: string }>(t: T): T => (t.orig ? { ...t, orig: cleanText(t.orig) } : t);
      out.txns = out.txns.map(rc);
      out.review = out.review.map(rc);
      localStorage.setItem('fix_clean_v191', '1');
    }
    if (!localStorage.getItem('dedupe_v191')) {
      const a = dedupeList(out.txns);
      out.txns = a.items;
      // review items that already exist in the ledger or twice inside the queue
      const r = dedupeList(out.review);
      out.review = r.items.filter((x) => !out.txns.some((t) => (t.source === 'sms' || t.source === 'email') && isDup(t, x)));
      localStorage.setItem('dedupe_v191', '1');
      localStorage.setItem(KEY, JSON.stringify(out));
    }
    if (!localStorage.getItem('fix_names_v197')) {
      out.txns = out.txns.map((t) => reparseSaved(t).item);
      out.review = out.review.map((t) => reparseSaved(t).item);
      localStorage.setItem('fix_names_v197', '1');
      localStorage.setItem(KEY, JSON.stringify(out));
    }
    if (!localStorage.getItem('fix_names_v198')) {
      // whole history: re-read the receiver from every saved SMS / email text with the current parser; keep names the user typed
      const flat = (x: string) => (x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const fixOne = <T extends { kind: any; merchant: string; category: string; orig?: string; source?: string; renamed?: boolean }>(t: T): T => {
        if (t.source === 'manual' || t.renamed || (t as any).userCat || !t.orig || (t.source !== 'sms' && t.source !== 'email')) return t;
        const p = parseBankSMS(t.orig);
        if (!p || !p.merchant || /^bank (debit|credit)$/i.test(p.merchant) || p.merchant === t.merchant) return t;
        const fromText = flat(t.orig).includes(flat(t.merchant)) || /^bank (debit|credit)$/i.test(t.merchant);
        if (!fromText) return { ...t, renamed: true }; // not taken from the message: the user typed it
        const wasGuess = t.category === guessCategoryOf(t.merchant, t.kind) || t.category === 'Other' || t.category === 'Other Income';
        return { ...t, merchant: p.merchant, category: wasGuess ? p.category : t.category };
      };
      out.txns = out.txns.map(fixOne);
      out.review = out.review.map(fixOne);
      localStorage.setItem('fix_names_v198', '1');
      localStorage.setItem(KEY, JSON.stringify(out));
    }
    // Name rules used to be re-applied to every saved row on each start: one rename of "Help" renamed every income with that name after a restart.
    // Rules now apply only to NEW alerts, and only if the user chose "rename all". Old rules came from the old bulk behaviour: dropped once.
    if (!localStorage.getItem('name_rules_reset_v1942')) {
      out.nameRules = {};
      localStorage.setItem('name_rules_reset_v1942', '1');
      localStorage.setItem(KEY, JSON.stringify(out));
    }
    if (!localStorage.getItem('review_auto_v1915')) {
      // no confirm step any more: what waits in Review goes into the ledger (flagged duplicates are dropped)
      const keep = out.review.filter((r: any) => !r.duplicate && !out.txns.some((t: any) => isDup(t, r)));
      const moved = keep.map((r: any) => { const { duplicate, ...rest } = r; return { ...rest, createdAt: rest.createdAt || Date.now() }; });
      out.txns = dedupeList([...moved, ...out.txns]).items;
      out.seen = markSeen(out.seen, out.txns);
      out.review = [];
      localStorage.setItem('review_auto_v1915', '1');
      localStorage.setItem(KEY, JSON.stringify(out));
    }
    if (!localStorage.getItem('ignore_v1911')) {
      // email imports that are not completed debits/credits (promos, OTPs, statements, reminders, failed/pending) move to "Ignored": restorable, never deleted
      const ign: NonNullable<DB['ignored']> = [...(out.ignored || [])];
      const bad = (t: any) => t.source === 'email' && !t.renamed && !senderAllowed(out.allowedSenders, t) && !!t.orig && !!badEmailReason(t.orig, t.origFrom || "");
      for (const t of out.txns as any[]) if (bad(t)) ign.push({ id: t.id, from: 'txns', why: badEmailReason(t.orig, t.origFrom || "") || '', item: t });
      for (const t of out.review as any[]) if (bad(t)) ign.push({ id: t.id, from: 'review', why: badEmailReason(t.orig, t.origFrom || "") || '', item: t });
      const ids = new Set(ign.map((x) => x.id));
      out.txns = out.txns.filter((t: any) => !ids.has(t.id));
      out.review = out.review.filter((t: any) => !ids.has(t.id));
      out.ignored = ign;
      localStorage.setItem('ignore_v1911', '1');
      localStorage.setItem(KEY, JSON.stringify(out));
    }
    if (!localStorage.getItem('acceptall_v1919')) {
      // one-time: everything detected before (pending + ignored that passes the better filter) goes into the transaction list
      const r = acceptAllDetected(out as any, (t: any) => !!badEmailReason(t.orig || '', t.origFrom || ''));
      out.txns = r.next.txns; out.review = r.next.review; out.ignored = r.next.ignored; out.seen = r.next.seen;
      out.lastSyncResult = `One-time restore: ${r.added} earlier transaction(s) added`;
      localStorage.setItem('acceptall_v1919', '1');
      localStorage.setItem(KEY, JSON.stringify(out));
    }
    if (!localStorage.getItem('seen_v195')) {
      out.txns = dedupeList(out.txns).items;
      out.seen = markSeen(out.seen, [...out.txns, ...out.review]);
      localStorage.setItem('seen_v195', '1');
      localStorage.setItem(KEY, JSON.stringify(out));
    }
    return out;
  } catch {
    // never lose data silently: keep the unreadable text under another key before the next save overwrites it
    try { const raw = localStorage.getItem(KEY); if (raw) keepCorrupt(raw); } catch { /* ignore */ }
    return emptyDB();
  }
}

/* ---------- storage format v2: every money value is an integer number of paise ----------
   The app works in rupees in memory; on disk (key et_data_v2) money is exact integer paise, so nothing drifts.
   The old rupee copy (key et_data_v1) is never changed or deleted after the move: it stays as the backup copy. */
const KEY2 = 'et_data_v2';
const toP = (x: any) => (typeof x === 'number' && isFinite(x) ? Math.round(x * 100) : x);
const toR = (x: any) => (typeof x === 'number' ? x / 100 : x);
function mapMoney(db: any, f: (x: any) => any): any {
  const sp = (a: any) => (Array.isArray(a) ? a.map((x: any) => ({ ...x, share: f(x.share) })) : a);
  const tx = (t: any) => (t && typeof t === 'object' ? { ...t, amount: f(t.amount), ...(t.splits ? { splits: sp(t.splits) } : {}) } : t);
  return {
    ...db,
    txns: (db.txns || []).map(tx),
    review: (db.review || []).map(tx),
    ignored: db.ignored ? db.ignored.map((g: any) => ({ ...g, item: tx(g.item) })) : db.ignored,
    budgets: (db.budgets || []).map((b: any) => ({ ...b, monthlyLimit: f(b.monthlyLimit), ...(b.months ? { months: Object.fromEntries(Object.entries(b.months).map(([k, v]) => [k, f(v)])) } : {}) })),
    bills: (db.bills || []).map((b: any) => ({ ...b, amount: f(b.amount), ...(b.minDue != null ? { minDue: f(b.minDue) } : {}) })),
    accounts: (db.accounts || []).map((a: any) => ({ ...a, balance: f(a.balance) })),
    recurring: (db.recurring || []).map((r: any) => ({ ...r, amount: f(r.amount) })),
    trackers: (db.trackers || []).map((t: any) => (t.price != null ? { ...t, price: f(t.price) } : t)),
    loans: db.loans ? db.loans.map((l: any) => ({ ...l, principal: f(l.principal), payments: (l.payments || []).map((p: any) => ({ ...p, interest: f(p.interest), principal: f(p.principal), added: f(p.added) })), ...(l.overrides ? { overrides: Object.fromEntries(Object.entries(l.overrides).map(([k, v]) => [k, f(v)])) } : {}) })) : db.loans,
    customCategories: (db.customCategories || []).map((c: any) => (c.budget != null ? { ...c, budget: f(c.budget) } : c)),
  };
}
export const toPaiseDB = (db: DB): any => ({ ...mapMoney(db, toP), v: 2 });
export const fromPaiseDB = (stored: any): DB => ({ ...mapMoney(stored, toR), v: 1 });
export function loadDB(): DB {
  try {
    const raw2 = localStorage.getItem(KEY2);
    if (raw2) {
      const st = JSON.parse(raw2);
      if (st && st.v === 2) {
        const db = fromPaiseDB(st);
        if (!localStorage.getItem('name_rules_reset_v1942')) { db.nameRules = {}; localStorage.setItem('name_rules_reset_v1942', '1'); } // old rules came from the bulk-rename behaviour
        return { ...emptyDB(), ...db, googleClientId: WEB_CLIENT_ID, gmailAccounts: db.gmailAccounts || [], groups: db.groups || [], trackers: db.trackers || [] };
      }
    }
  } catch {
    try { const r = localStorage.getItem(KEY2); if (r && !localStorage.getItem(KEY2 + '_unreadable')) localStorage.setItem(KEY2 + '_unreadable', r); } catch { /* ignore */ }
  }
  return loadLegacy(); // first start after the upgrade (or unreadable v2): read the old rupee copy; the next save writes the paise copy
}

function keepCorrupt(raw: string) {
  try { if (!localStorage.getItem(KEY + '_unreadable')) localStorage.setItem(KEY + '_unreadable', raw); } catch { /* ignore */ }
}

export function saveDB(db: DB): void {
  try { localStorage.setItem(KEY2, JSON.stringify(toPaiseDB(db))); }
  catch (e) { try { window.dispatchEvent(new CustomEvent('et-save-failed', { detail: String((e as any)?.message || e) })); } catch { /* ignore */ } }
}

export function allCategories(db: DB): { name: string; color: string }[] {
  const custom: { name: string; color: string }[] = db.customCategories.filter((c) => c.kind !== 'income').map((c) => ({
    name: c.name,
    color: c.color,
  }));
  return [...DEFAULT_CATEGORIES, ...custom];
}

/** Income categories: the built-in ones plus the ones the user added while on an income. */
export function incomeCategories(db: DB): string[] {
  return [...INCOME_CATEGORIES, ...db.customCategories.filter((c) => c.kind === 'income' && !INCOME_CATEGORIES.includes(c.name)).map((c) => c.name)];
}
export function categoriesFor(db: DB, kind: string): string[] {
  return kind === 'income' ? incomeCategories(db) : kind === 'transfer' ? ['Transfer'] : allCategories(db).map((c) => c.name);
}
export function categoryColor(db: DB, name: string): string {
  const found = allCategories(db).find((c) => c.name === name) || db.customCategories.find((c) => c.name === name);
  if (found) return found.color;
  if (INCOME_CATEGORIES.includes(name)) return '#2ed573';
  return '#8395a7';
}

export function isIncomeCategory(name: string, db?: DB): boolean {
  return INCOME_CATEGORIES.includes(name) || !!db?.customCategories.some((c) => c.kind === 'income' && c.name === name);
}

/** Remembered category for this exact name (same name only, never a part of another name). Rules belong to expenses. */
export function ruleCategory(db: DB, merchant: string, kind: string = 'expense'): string | null {
  if (kind !== 'expense') return null;
  const m = nameKey(merchant);
  if (!m) return null;
  for (const r of db.rules) if (r.merchant && nameKey(r.merchant) === m) return r.category;
  return null;
}

/** Period range for a given period + anchor date (YYYY-MM-DD). Returns [start, end] inclusive. */
export const monthStartDay = (): number => { const v = Math.round(Number(getSettings().monthStart) || 1); return v >= 2 && v <= 28 ? v : 1; };
export function periodRange(period: 'month' | 'quarter' | 'year' | 'all', anchor: string, db: DB): [string, string] {
  const d = parseDate(anchor);
  const y = d.getFullYear();
  const m = d.getMonth();
  if (period === 'month') {
    const S = monthStartDay();
    if (S > 1) { const st = d.getDate() >= S ? new Date(y, m, S) : new Date(y, m - 1, S); return [toDateStr(st), toDateStr(new Date(st.getFullYear(), st.getMonth() + 1, S - 1))]; }
    return [toDateStr(new Date(y, m, 1)), toDateStr(new Date(y, m + 1, 0))];
  }
  if (period === 'quarter') {
    const q = Math.floor(m / 3);
    return [toDateStr(new Date(y, q * 3, 1)), toDateStr(new Date(y, q * 3 + 3, 0))];
  }
  if (period === 'year') {
    return [`${y}-01-01`, `${y}-12-31`];
  }
  // all time: from earliest txn (or this month if none)
  if (db.txns.length === 0) return [toDateStr(new Date(y, m, 1)), toDateStr(new Date(y, m + 1, 0))];
  const dates = db.txns.map((t) => t.date).sort();
  return [dates[0], todayStr()];
}

/** Number of calendar months covered by a period (for budget scaling — the repaired rule). */
export function periodMonths(period: 'month' | 'quarter' | 'year' | 'all', anchor: string, db: DB): number {
  if (period === 'month') return 1;
  if (period === 'quarter') return 3;
  if (period === 'year') return 12;
  const [s, e] = periodRange('all', anchor, db);
  const sd = parseDate(s);
  const ed = parseDate(e);
  return Math.max(1, (ed.getFullYear() - sd.getFullYear()) * 12 + (ed.getMonth() - sd.getMonth()) + 1);
}

export function txnsInRange(db: DB, start: string, end: string): Txn[] {
  return db.txns.filter((t) => t.date >= start && t.date <= end);
}

export function shiftPeriod(anchor: string, period: 'month' | 'quarter' | 'year', dir: 1 | -1): string {
  const d = parseDate(anchor);
  if (period === 'month') {
    const S = monthStartDay();
    if (S > 1) { const st = d.getDate() >= S ? new Date(d.getFullYear(), d.getMonth(), S) : new Date(d.getFullYear(), d.getMonth() - 1, S); return toDateStr(new Date(st.getFullYear(), st.getMonth() + dir, S)); }
    return toDateStr(new Date(d.getFullYear(), d.getMonth() + dir, 1));
  }
  if (period === 'quarter') return toDateStr(new Date(d.getFullYear(), d.getMonth() + dir * 3, 1));
  return toDateStr(new Date(d.getFullYear() + dir, 0, 1));
}

export function periodLabel(period: 'month' | 'quarter' | 'year' | 'all', anchor: string): string {
  const d = parseDate(anchor);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (period === 'month') {
    const S = monthStartDay();
    if (S > 1) { const st = d.getDate() >= S ? new Date(d.getFullYear(), d.getMonth(), S) : new Date(d.getFullYear(), d.getMonth() - 1, S); const en = new Date(st.getFullYear(), st.getMonth() + 1, S - 1); return `${S} ${months[st.getMonth()]} - ${en.getDate()} ${months[en.getMonth()]} ${en.getFullYear()}`; }
    return `${months[d.getMonth()]} ${d.getFullYear()}`;
  }
  if (period === 'quarter') return `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`;
  if (period === 'year') return `${d.getFullYear()}`;
  return 'All time';
}

/** Post due recurring entries into the ledger (runs on app start). Returns new DB. */
export function postDueRecurring(db: DB): DB {
  const today = todayStr();
  let changed = false;
  const next = { ...db, txns: [...db.txns], recurring: db.recurring.map((r) => ({ ...r })) };
  for (const r of next.recurring) {
    if (!r.active) continue;
    while (r.nextDate <= today) {
      next.txns.push({
        id: uid(),
        kind: r.kind,
        amount: r.amount,
        merchant: r.name,
        category: r.category,
        date: r.nextDate,
        source: 'recurring',
        createdAt: Date.now(),
      });
      changed = true;
      const d = parseDate(r.nextDate);
      if (r.frequency === 'monthly') {
        // clamp to the last day of the next month (31st in a 30-day month posts on the 30th, never skips a month)
        const want = r.dayOfMonth || d.getDate();
        const last = new Date(d.getFullYear(), d.getMonth() + 2, 0).getDate();
        r.nextDate = toDateStr(new Date(d.getFullYear(), d.getMonth() + 1, Math.min(want, last)));
      }
      else if (r.frequency === 'weekly') r.nextDate = toDateStr(new Date(d.getTime() + 7 * 86400000));
      else r.nextDate = toDateStr(new Date(d.getFullYear() + 1, d.getMonth(), d.getDate()));
      if (r.nextDate <= today && r.frequency !== 'monthly' && r.frequency !== 'weekly' && r.frequency !== 'yearly') break;
    }
  }
  if (changed) saveDB(next);
  return next;
}

/** On-device summary from REAL numbers only (no AI worker in the APK). */
export function buildSummary(db: DB, period: 'month' | 'quarter' | 'year' | 'all', anchor: string): string {
  const [s, e] = periodRange(period, anchor, db);
  const tx = txnsInRange(db, s, e);
  const exp = tx.filter((t) => t.kind === 'expense');
  const inc = tx.filter((t) => t.kind === 'income');
  const spent = exp.reduce((a, t) => a + t.amount, 0);
  const earned = inc.reduce((a, t) => a + t.amount, 0);
  if (tx.length === 0) return `No transactions in ${periodLabel(period, anchor)}. Add your first expense with the + button, or sync from bank SMS / email to see a summary here.`;
  const byCat = new Map<string, number>();
  for (const t of exp) byCat.set(t.category, (byCat.get(t.category) || 0) + t.amount);
  const topCats = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const byShop = new Map<string, number>();
  for (const t of exp) byShop.set(t.merchant, (byShop.get(t.merchant) || 0) + t.amount);
  const topShops = [...byShop.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const biggest = [...exp].sort((a, b) => b.amount - a.amount)[0];
  const lines: string[] = [];
  lines.push(`In ${periodLabel(period, anchor)} you spent ${fmtINR(spent)} and earned ${fmtINR(earned)} — net ${earned - spent >= 0 ? '+' : ''}${fmtINR(earned - spent)}.`);
  if (topCats.length > 0) {
    lines.push(`Top categories: ${topCats.map(([c, a]) => `${c} ${fmtINR(a)} (${Math.round((a / spent) * 100)}%)`).join(', ')}.`);
  }
  if (topShops.length > 0) {
    lines.push(`Top shops: ${topShops.map(([m, a]) => `${m} ${fmtINR(a)}`).join(', ')}.`);
  }
  if (biggest) lines.push(`Biggest single expense: ${biggest.merchant} — ${fmtINR(biggest.amount)} on ${biggest.date}.`);
  const biggestCat = topCats[0];
  if (biggestCat && biggestCat[1] / spent > 0.4) {
    lines.push(`Tip: ${biggestCat[0]} is ${Math.round((biggestCat[1] / spent) * 100)}% of your spending — a small weekly cap there would save the most.`);
  } else {
    lines.push(`Tip: spending is spread out — set a monthly budget per category in Analyse to keep it that way.`);
  }
  return lines.join('\n');
}

export function monthKey(date: string): string {
  return date.slice(0, 7);
}

export function prevMonthKey(key: string): string {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function exportCSV(list: Txn[]): string {
  const txns = [...list].sort(cmpNewest); // newest first, by exact time
  // a leading = + - @ would be run as a formula by Excel / Sheets: prefix a quote
  const esc = (v: string) => '"' + String(/^[=+\-@\t\r]/.test(String(v)) ? "'" + v : v).replace(/"/g, '""') + '"';
  const rows = [['Date', 'Day', 'Time', 'Type', 'Merchant', 'Category', 'Amount (INR)', 'Location', 'Note'].join(',')];
  for (const t of txns) {
    rows.push([t.date, dayLabel(t.date).split(' ')[0], t.time || timeOf(t.createdAt), t.kind, esc(t.merchant), esc(t.category), String(t.amount), esc(t.location || ''), esc(t.note || '')].join(','));
  }
  return rows.join('\n');
}

export function fmtTime(t?: string): string {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (isNaN(h)) return '';
  const ap = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${ap}`;
}

export function timeOf(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Category memory: remember merchant -> category so it is applied from now on. */
export function learnRule(db: DB, merchant: string, category: string): DB {
  const m = merchant.trim();
  if (!m || m.length < 2 || WEAK_NAME.test(m)) return db; // a shared title like "Cash" or "Bank debit" must never become a rule for every item containing it
  const i = db.rules.findIndex((r) => r.merchant.toLowerCase() === m.toLowerCase());
  if (i >= 0) {
    if (db.rules[i].category === category) return db;
    const rules = db.rules.slice();
    rules[i] = { ...rules[i], category };
    return { ...db, rules };
  }
  return { ...db, rules: [...db.rules, { id: uid(), merchant: m, category }] };
}

export function budgetLimit(b: { monthlyLimit: number; months?: Record<string, number> }, monthKeyStr: string): number {
  return b.months && b.months[monthKeyStr] != null ? b.months[monthKeyStr] : b.monthlyLimit;
}

/** Newest first by real time: date, then the exact time (or the time it was added). */
export function cmpNewest(a: Txn, b: Txn): number {
  const ka = a.date + ' ' + (a.time || timeOf(a.createdAt));
  const kb = b.date + ' ' + (b.time || timeOf(b.createdAt));
  return kb.localeCompare(ka) || b.createdAt - a.createdAt;
}
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Mon 29 Nov · 8:15 PM" */
export function dayLabel(date: string, time?: string): string {
  const d = parseDate(date);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONS[d.getMonth()]}${time ? ' · ' + fmtTime(time) : ''}`;
}
/** The one main line of an SMS/email: the sentence that carries the amount, kept short. */
export function mainLine(orig: string): string {
  const clean = cleanText(orig).replace(/\b(rs|inr|no|ref|a\/c)\./gi, '$1');
  const parts = clean.split(/\n+|(?<=[.!?])\s+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const hit = parts.find((x) => /(?:rs\.?|inr|₹)\s*[\d,]+/i.test(x)) || parts[0] || '';
  return hit.length > 140 ? hit.slice(0, 137) + '…' : hit;
}

export function cmpReviewNewest(a: { date: string; time?: string }, b: { date: string; time?: string }): number {
  return (b.date + ' ' + (b.time || '00:00')).localeCompare(a.date + ' ' + (a.time || '00:00'));
}

const ENT: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: '-', mdash: '-', hellip: '...', copy: '(c)', reg: '(R)', rupee: '₹', zwnj: '', zwj: '' };
/** Turn email HTML (or plain text with leftover markup) into clean readable text. Never returns tags, entities or links. */
export function cleanText(input: string): string {
  let s = String(input || '');
  for (let pass = 0; pass < 3; pass++) {
    const before = s;
    s = s.replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(head|style|script|title)[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<\s*(br|\/p|\/div|\/tr|\/li|\/h\d|\/table)\b[^>]*>/gi, '\n')
      .replace(/<\s*\/t[dh]\s*>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      // a tag cut off in the middle (truncated notification / snippet): drop it up to the end
      .replace(/<\s*\/?[a-zA-Z][^<>]*$/g, ' ')
      .replace(/<(?:style|script|head)\b[\s\S]*$/i, ' ');
    s = s.replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ' '; } })
      .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ' '; } })
      .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : ' '));
    if (s === before || !/[<>]/.test(s)) break; // entity-escaped markup (&lt;td ...&gt;) gets another pass
  }
  s = s.replace(/[\u200b-\u200f\u2060\ufeff\u00ad\u034f]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[{][^{}]*[}]/g, ' ')
    // leftovers of attributes / inline CSS that lost their tag
    .replace(/\b(?:valign|align|style|class|width|height|cellpadding|cellspacing|border|bgcolor|colspan|href|src|target|role|dir)\s*=\s*"[^"]*"?/gi, ' ')
    .replace(/\b(?:font-family|font-size|font-weight|line-height|text-align|color|padding|margin|background(?:-color)?|border(?:-\w+)?|width|height|display|text-decoration)\s*:\s*[^;\n]{0,60};?/gi, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
  return s.trim();
}
