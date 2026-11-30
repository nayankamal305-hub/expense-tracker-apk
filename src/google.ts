import { getSettings } from './settings';
import { Preferences } from '@capacitor/preferences';
import { noteBillText, trustedBillSender } from './bills';
import { parseBankSMS, toReviewItem, notTxnReason, trustedMailSender, BANK_DOMAINS, senderDomain } from './parse';
import { isDup, richness } from './dedupe';
import { DB, ReviewItem } from './types';
import { WEB_CLIENT_ID, timeOf, toDateStr, cleanText, withPrefs } from './store';
import { sameTxn } from './autosync';
import { nameFor, WEAK_NAME } from './dedupe';

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'profile',
  'email',
];

const PREF_ACCOUNTS = 'google_accounts_v2'; // { [email]: { token, exp } }
const PREF_LOGIN = 'google_login_email';
const PREF_LAST = 'gmail_last_v2'; // { [email]: epochMs }

interface Stored { token: string; exp: number }

async function readJSON<T>(key: string, def: T): Promise<T> {
  try { const r = await Preferences.get({ key }); return r.value ? JSON.parse(r.value) : def; } catch { return def; }
}
async function writeJSON(key: string, v: unknown) { await Preferences.set({ key, value: JSON.stringify(v) }); }

export async function getLoginEmail(): Promise<string | null> {
  const r = await Preferences.get({ key: PREF_LOGIN });
  return r.value || null;
}

/** Ask Google Play services for a fresh token of an already-authorised account (no screen). Null when the user has to sign in again. */
async function refreshSilently(email: string, stale?: string): Promise<string | null> {
  try {
    const { SmsInbox, isNative } = await import('./autosync');
    if (!isNative()) return null;
    const r = await SmsInbox.gmailToken({ email, stale: stale || '' });
    if (!r?.token) return null;
    const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
    a[email.toLowerCase()] = { token: r.token, exp: Date.now() + 50 * 60 * 1000 };
    await writeJSON(PREF_ACCOUNTS, a);
    return r.token;
  } catch { return null; }
}

export async function tokenState(email: string): Promise<'ok' | 'expired' | 'none'> {
  const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
  const s = a[email.toLowerCase()];
  if (!s) return 'none';
  if (s.exp > Date.now() + 600000) return 'ok';
  return (await refreshSilently(email)) ? 'ok' : s.exp > Date.now() + 30000 ? 'ok' : 'expired';
}

export async function getToken(email: string): Promise<string | null> {
  const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
  const s = a[email.toLowerCase()];
  if (s && s.exp > Date.now() + 600000) return s.token;
  if (!s) return null;
  const fresh = await refreshSilently(email);
  return fresh || (s.exp > Date.now() + 30000 ? s.token : null);
}

export interface MailLogRow { s: string; f: string; v: string }
export interface MailStatusRow { email: string; read: number; found: number; completed: number; error?: string; as?: string; log?: MailLogRow[] }
export interface MailStatus { at: number; rows: MailStatusRow[]; note?: string }
const PREF_STATUS = 'gmail_status_v1';
export async function getMailStatus(): Promise<MailStatus | null> { return readJSON<MailStatus | null>(PREF_STATUS, null); }
export async function setMailStatus(st: MailStatus): Promise<void> { await writeJSON(PREF_STATUS, st); }
export async function noteMailStatus(row: MailStatusRow, note?: string): Promise<void> {
  const cur = (await getMailStatus()) || { at: 0, rows: [] };
  const rows = [...cur.rows.filter((r) => r.email !== row.email), row];
  await setMailStatus({ at: Date.now(), rows, note: note ?? cur.note });
}

/** Gmail search that finds bank / card alerts from ANY sender (the sender list alone missed e.g. Slice, whose subject has no "debited"). */
/** Bank / card / UPI sender addresses, whatever tab (Primary, Updates, Promotions, Social) the mail lands in. */
export function gmailSenderQuery(senders: string[], sinceSec: number): string {
  const dom = [...new Set([...BANK_DOMAINS, ...senders.map((x) => x.toLowerCase().replace(/^.*@/, '').trim()).filter(Boolean)])];
  return `from:(${dom.join(' OR ')}) after:${sinceSec}`;
}
const doneIds = new Set<string>();
export function gmailQuery(senders: string[], sinceSec: number): string {
  const from = senders.map((s) => `from:${s} OR `).join('');
  return `(${from}subject:(debited OR credited OR transaction OR UPI OR spent OR withdrawn OR "credit card" OR "card alert") OR debited OR credited OR spent OR RRN OR UTR OR "Rs." OR INR OR ₹) after:${sinceSec}`;
}
/** Marketing mail talks about Rs/UPI too: a real alert states a money movement. */
/** Emails: use the day the mail arrived (same day the notification and SMS carry) unless the text names a clearly different day (statements). */
export function receivedDate(textDate: string, ts: number, text: string): string {
  const rec = toDateStr(new Date(ts));
  if (!/\d{1,2}[-\/](\d{1,2}|[A-Za-z]{3})[-\/]\d{2,4}/.test(text)) return rec;
  return Math.abs(Date.parse(textDate) - Date.parse(rec)) <= 86400000 * 1.5 ? rec : textDate;
}
export function looksLikeAlert(text: string): boolean {
  return /\b(debited|credited|spent|sent|paid|withdrawn|received|purchase[d]?|deducted|refund(?:ed)?)\b/i.test(text) || /\b(?:dr|cr)\./i.test(text);
}

/** Opens Google's own account chooser + consent screen. No keys are ever typed in the app. */
export async function googleSignIn(forceChooser: boolean): Promise<{ email: string; token: string }> {
  const { GoogleSignIn } = await import('@capawesome/capacitor-google-sign-in');
  await GoogleSignIn.initialize({ clientId: WEB_CLIENT_ID, scopes: GMAIL_SCOPES });
  if (forceChooser) { try { await GoogleSignIn.signOut(); } catch { /* ignore */ } }
  const res: any = await GoogleSignIn.signIn();
  if (!res.accessToken) throw new Error('NO_ACCESS_TOKEN');
  const email = String(res.email || '').toLowerCase();
  if (!email) throw new Error('NO_EMAIL');
  const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
  a[email] = { token: res.accessToken, exp: Date.now() + 55 * 60 * 1000 };
  await writeJSON(PREF_ACCOUNTS, a);
  void authorizeAccount(email); // one-time consent so later renewals are silent
  return { email, token: res.accessToken };
}

/** Login = the backup account. One only. */
export async function loginWithGoogle(): Promise<string> {
  const r = await googleSignIn(true);
  await Preferences.set({ key: PREF_LOGIN, value: r.email });
  return r.email;
}

export async function logoutGoogle(): Promise<void> {
  try { const { GoogleSignIn } = await import('@capawesome/capacitor-google-sign-in'); await GoogleSignIn.signOut(); } catch { /* ignore */ }
  await Preferences.remove({ key: PREF_LOGIN });
}

async function api(token: string, url: string, init?: RequestInit): Promise<any> {
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), 25000); // a hung request must never block the 60 s poll
  let res: Response;
  try { res = await fetch(url, { ...init, signal: ac.signal, headers: { Authorization: `Bearer ${token}`, ...(init?.headers || {}) } }); } finally { clearTimeout(tm); }
  if (res.status === 401) throw new Error('TOKEN_EXPIRED');
  if (!res.ok) throw new Error(`Google API ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return res.json();
}

function b64(s: string): string {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  try { return decodeURIComponent(escape(bin)); } catch { return bin; }
}

/** Full text of a Gmail message: walks every nested part, decodes base64url, fetches big bodies stored as attachments, picks the richer of plain/HTML. */
async function bodyOf(payload: any, token?: string, msgId?: string): Promise<string> {
  const plains: string[] = [];
  const htmls: string[] = [];
  const grab = async (p: any): Promise<string> => {
    if (p.body?.data) return b64(p.body.data);
    if (p.body?.attachmentId && token && msgId) {
      try {
        const a = await api(token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}/attachments/${p.body.attachmentId}`);
        if (a?.data) return b64(a.data);
      } catch { /* fall through */ }
    }
    return '';
  };
  const walk = async (p: any) => {
    if (!p) return;
    const mt = String(p.mimeType || '').toLowerCase();
    if (mt === 'text/plain') { const t = await grab(p); if (t) plains.push(t); }
    else if (mt === 'text/html') { const t = await grab(p); if (t) htmls.push(t); }
    for (const c of p.parts || []) await walk(c);
  };
  await walk(payload);
  if (!plains.length && !htmls.length && payload?.body?.data) {
    const t = b64(payload.body.data);
    (/<\w+[^>]*>/.test(t) ? htmls : plains).push(t);
  }
  const plain = cleanText(plains.join('\n'));
  const html = cleanText(htmls.join('\n'));
  const hasAmt = (x: string) => /(?:rs\.?|inr|₹)\s*[\d,]+/i.test(x);
  // HTML-only emails (like slice) often carry a one-line plain part without the details table: take the richer one
  if (html && (!plain || (hasAmt(html) && html.length > plain.length * 1.3) || (!hasAmt(plain) && hasAmt(html)))) return html;
  return plain || html;
}

export interface GmailUpgrade { id: string; orig: string; origFrom: string; merchant: string; category: string }
export interface GmailResult { email: string; read: number; found: number; items: ReviewItem[]; upgrades: GmailUpgrade[]; error?: string }

/** Read bank transaction emails of ONE signed-in account straight from the Gmail API. */
const PREF_RECONNECT = 'gmail_reconnect_v1';
export async function reconnectList(): Promise<string[]> { return readJSON<string[]>(PREF_RECONNECT, []); }
async function setReconnect(email: string, need: boolean) {
  const l = (await reconnectList()).filter((e) => e !== email.toLowerCase());
  if (need) l.push(email.toLowerCase());
  await writeJSON(PREF_RECONNECT, l);
}
/** Interactive sign-in (Google's own chooser) for an account whose token expired and could not be renewed silently. */
export async function reconnectAccount(): Promise<string> {
  const need = (await reconnectList())[0] || '';
  // best path: Google's one-time consent for exactly this account, after which token renewal is silent for good
  const ok = await authorizeAccount(need);
  if (ok) { await setReconnect(need, false); return need; }
  const r = await googleSignIn(false);
  await authorizeAccount(r.email);
  await setReconnect(r.email, false);
  return r.email;
}

/** Make sure Google Play services holds a long-lived grant for this account (shows Google's consent once if needed). */
export async function authorizeAccount(email: string): Promise<boolean> {
  try {
    const { SmsInbox, isNative } = await import('./autosync');
    if (!isNative() || !email) return false;
    let t: string | undefined;
    try { const r = await SmsInbox.gmailToken({ email }); t = r?.token; } catch { /* needs user */ }
    if (!t) { const r = await SmsInbox.authorizeInteractive({ email }); t = r?.token; }
    if (!t) return false;
    const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
    a[email.toLowerCase()] = { token: t, exp: Date.now() + 50 * 60 * 1000 };
    await writeJSON(PREF_ACCOUNTS, a);
    return true;
  } catch { return false; }
}

/** Sync with automatic recovery: a rejected (401) token is thrown away, a new one is requested silently and the read is retried once. */
export async function syncGmailAccount(db: DB, email: string, days?: number): Promise<GmailResult> {
  let r = await syncGmailOnce(db, email, days);
  if (r.error === 'SIGN_IN_NEEDED') {
    const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
    const stale = a[email.toLowerCase()]?.token;
    delete a[email.toLowerCase()];
    await writeJSON(PREF_ACCOUNTS, a);
    const fresh = await refreshSilently(email, stale);
    if (fresh) r = await syncGmailOnce(db, email, days);
  }
  if (r.error === 'SIGN_IN_NEEDED') await setReconnect(email, true); else await setReconnect(email, false);
  return r;
}

async function syncGmailOnce(db: DB, email: string, days?: number): Promise<GmailResult> {
  const token = await getToken(email);
  if (!token) { await noteMailStatus({ email, read: 0, found: 0, completed: 0, error: 'Google sign-in expired: tap Reconnect on the Home screen' }); return { email, read: 0, found: 0, items: [], upgrades: [], error: 'SIGN_IN_NEEDED' }; }
  const last = await readJSON<Record<string, number>>(PREF_LAST, {});
  const hasNotif = [...db.txns, ...db.review].some((t) => (t.origFrom || '').startsWith('Gmail notification'));
  let sinceMs = days ? Date.now() - days * 86400000 : last[email] ? last[email] - 3600000 : Date.now() - 30 * 86400000;
  if (!days && hasNotif) sinceMs = Math.min(sinceMs, Date.now() - 7 * 86400000); // re-read recent mail to complete notification-only items

    const q = gmailQuery(db.emailSenders, Math.floor(sinceMs / 1000));
  const items: ReviewItem[] = [];
  const upgrades: GmailUpgrade[] = [];
  let read = 0;
  const log: MailLogRow[] = [];
  let as = '';
  try {
    try { as = (await api(token, 'https://gmail.googleapis.com/gmail/v1/users/me/profile')).emailAddress || ''; } catch (e: any) { if (String(e?.message) === 'TOKEN_EXPIRED') throw e; as = 'no Gmail access: ' + String(e?.message || e).slice(0, 90); }
    const ids: string[] = [];
    for (const qq of [gmailSenderQuery(db.emailSenders, Math.floor(sinceMs / 1000)), q]) {
      let page = '';
      for (let pg = 0; pg < (days ? 4 : 1); pg++) {
        const list = await api(token, `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(qq)}&maxResults=${days ? 200 : 100}&includeSpamTrash=false${page ? '&pageToken=' + page : ''}`);
        for (const m of list.messages || []) if (!ids.includes(m.id)) ids.push(m.id);
        page = list.nextPageToken || '';
        if (!page) break;
      }
    }
    const known: { amount: number; date: string; merchant: string; raw?: string }[] = [...db.txns, ...db.review];
    for (const id of ids) {
      if (!days && doneIds.has(id)) continue;
      try {
        const msg = await api(token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`);
        read++;
        doneIds.add(id);
        const text = (await bodyOf(msg.payload, token, id)) || cleanText(msg.snippet || '');
        const subj = cleanText((msg.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === 'subject')?.value || '');
        const rawFrom = String((msg.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === 'from')?.value || '');
        const frm = cleanText((msg.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === 'from')?.value || '').slice(0, 40);
        const note = (v: string) => { if (log.length < 15) log.push({ s: subj.slice(0, 50), f: frm, v }); };
        noteBillText(`${subj}. ${text}`, rawFrom, Number(msg.internalDate) || Date.now(), trustedBillSender(rawFrom, db.emailSenders));
        const fromKey = (senderDomain(rawFrom) || cleanText(rawFrom).replace(/<.*$/, '').trim()).toLowerCase();
        const allowedFrom = (db.allowedSenders || []).some((a) => a && (fromKey.includes(a) || a.includes(fromKey)) && fromKey.length >= 3);
        if (!allowedFrom && !trustedMailSender(rawFrom, db.emailSenders)) { note('skipped: not a bank/UPI sender'); continue; }
        if (!allowedFrom && !looksLikeAlert(`${subj}. ${text}`)) { note('skipped: no money-movement words'); continue; }
        const why = allowedFrom ? null : notTxnReason(`${subj}. ${text}`);
        if (why) { note('skipped: ' + why); continue; }
        const p = parseBankSMS(`${subj}. ${text}`);
        if (!p) { note('skipped: could not read an amount'); continue; }
        const ts = Number(msg.internalDate) || Date.now();
        p.date = receivedDate(p.date, ts, `${subj}. ${text}`);
        const cand = toReviewItem(p, 'email', db.txns, { time: timeOf(ts), orig: `${subj}\n\n${text}`.slice(0, 6000), origFrom: `Email · ${email}` });
        (cand as any).fromKey = fromKey;
        let dupOf: any = ([...db.txns, ...db.review, ...items] as any[]).find((k) => k.raw === cand.raw || isDup(k, cand as any));
        // older items saved without their email text (or from a cut-off notification): match by amount + day and complete them
        if (!dupOf) dupOf = ([...db.txns, ...db.review] as any[]).find((k) => k.id && k.source !== 'manual' && (!k.orig || (k.origFrom || '').startsWith('Gmail notification')) && k.kind === cand.kind && Math.abs(k.amount - cand.amount) < 0.01 && Math.abs(Date.parse(k.date) - Date.parse(cand.date)) <= 86400000);
        if (dupOf) {
          // already captured (SMS / notification / earlier read): complete it with the real email when that is fuller
          if (dupOf.id && !upgrades.some((u) => u.id === dupOf.id) && richness(cand as any) > richness(dupOf) + 20 && dupOf.source !== 'manual') { note('completed an existing item with full details'); upgrades.push({ id: dupOf.id, orig: cand.orig || '', origFrom: cand.origFrom || '', merchant: p.merchant, category: p.category }); } else note('skipped: same payment already in the app (' + (dupOf.source || 'saved') + ')');
          continue;
        }
        const it = cand;
        note('NEW: ' + p.merchant + ' ' + p.amount);
        items.push(it);
        known.push(it);
      } catch (e: any) {
        if (String(e?.message) === 'TOKEN_EXPIRED') throw e;
      }
    }
    last[email] = Date.now();
    await writeJSON(PREF_LAST, last);
    await noteMailStatus({ email, read, found: items.length, completed: upgrades.length, as, log });
  } catch (e: any) {
    await noteMailStatus({ email, read, found: items.length, completed: upgrades.length, as, log, error: String(e?.message) === 'TOKEN_EXPIRED' ? 'Google sign-in expired: tap Reconnect on the Home screen' : String(e?.message || e).slice(0, 160) });
    return { email, read, found: items.length, items, upgrades, error: String(e?.message) === 'TOKEN_EXPIRED' ? 'SIGN_IN_NEEDED' : String(e?.message || e) };
  }
  return { email, read, found: items.length, items, upgrades };
}

const BACKUP_NAME = 'expense-tracker-backup.json';
const Q = encodeURIComponent(`name='${BACKUP_NAME}' and 'appDataFolder' in parents`);

async function loginToken(): Promise<string> {
  const email = await getLoginEmail();
  if (!email) throw new Error('NOT_SIGNED_IN');
  const t = await getToken(email);
  if (!t) throw new Error('SIGN_IN_NEEDED');
  return t;
}

/** Backup to the login account's hidden Drive app folder (one file, replaced each time). */
export async function backupToDrive(db: DB): Promise<string> {
  const token = await loginToken();
  const boundary = 'expense_tracker_backup_boundary';
  const metadata = { name: BACKUP_NAME, parents: ['appDataFolder'] };
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(withPrefs(db))}\r\n--${boundary}--`;
  const ex = await api(token, `https://www.googleapis.com/drive/v3/files?q=${Q}&spaces=appDataFolder&fields=files(id)`);
  const up = await api(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  });
  for (const f of ex.files || []) {
    try { await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }); } catch { /* ignore */ }
  }
  return up.id as string;
}

export async function restoreFromDrive(): Promise<DB | null> {
  const token = await loginToken();
  const found = await api(token, `https://www.googleapis.com/drive/v3/files?q=${Q}&spaces=appDataFolder&fields=files(id,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`);
  const file = (found.files || [])[0];
  if (!file) return null;
  const json = await api(token, `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`);
  if (!json || json.v !== 1 || !Array.isArray(json.txns)) throw new Error('INVALID_BACKUP');
  return json as DB;
}

/** Make sure the login account has a fresh token (tries Google silently, no chooser). */
export async function ensureLoginToken(): Promise<boolean> {
  const email = await getLoginEmail();
  if (!email) return false;
  if ((await tokenState(email)) === 'ok') return true;
  try { const r = await googleSignIn(false); return r.email === email; } catch { return false; }
}

/** Hand the native daily worker everything it needs (works with the app closed). */
export async function pushBackgroundConfig(db: DB): Promise<void> {
  try {
    const { SmsInbox, isNative } = await import('./autosync');
    if (!isNative()) return;
    const login = (await getLoginEmail()) || '';
    const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
    const accounts = Object.keys(a);
    if (login && db.txns.length > 0) await SmsInbox.writeSnapshot({ json: JSON.stringify(withPrefs(db)) });
    await SmsInbox.configureBackground({ login, enabled: db.autoBackup, backupTime: db.backupTime || '02:00', accounts, senders: db.emailSenders, mailEvery: getSettings().mailEvery });
  } catch { /* native only */ }
}

export async function bgStatus(): Promise<{ backupAt: number; mailOkAt: number; errBackup: string; errMail: string } | null> {
  try {
    const { SmsInbox, isNative } = await import('./autosync');
    if (!isNative()) return null;
    return await SmsInbox.bgStatus();
  } catch { return null; }
}

/** Apply upgrades from syncGmailAccount: notification-only items get the real full email text, payee and category. */
export function applyUpgrades(db: DB, ups: GmailUpgrade[]): DB {
  if (!ups.length) return db;
  const fix = <T extends { id: string; merchant: string; category: string; orig?: string; origFrom?: string }>(t: T): T => {
    const u = ups.find((x) => x.id === t.id);
    if (!u) return t;
    const generic = WEAK_NAME.test(t.merchant.trim()) || !!t.merchant && t.merchant.length > 38;
    const keep = (t as any).renamed || nameFor(db.nameRules, u.merchant) || nameFor(db.nameRules, t.merchant);
    return { ...t, orig: u.orig, origFrom: u.origFrom, merchant: keep && !generic ? t.merchant : generic || t.merchant !== u.merchant ? u.merchant : t.merchant, category: t.category === 'Other' || generic || t.category === 'Other Income' ? u.category : t.category };
  };
  return { ...db, txns: db.txns.map(fix), review: db.review.map(fix) };
}
