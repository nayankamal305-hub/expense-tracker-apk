import { Preferences } from '@capacitor/preferences';
import { parseBankSMS, toReviewItem } from './parse';
import { DB, ReviewItem } from './types';
import { WEB_CLIENT_ID, timeOf, toDateStr } from './store';
import { sameTxn } from './autosync';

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

export async function tokenState(email: string): Promise<'ok' | 'expired' | 'none'> {
  const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
  const s = a[email.toLowerCase()];
  if (!s) return 'none';
  return s.exp > Date.now() + 60000 ? 'ok' : 'expired';
}

export async function getToken(email: string): Promise<string | null> {
  const a = await readJSON<Record<string, Stored>>(PREF_ACCOUNTS, {});
  const s = a[email.toLowerCase()];
  return s && s.exp > Date.now() + 30000 ? s.token : null;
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
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init?.headers || {}) } });
  if (res.status === 401) throw new Error('TOKEN_EXPIRED');
  if (!res.ok) throw new Error(`Google API ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return res.json();
}

function b64(s: string): string {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  try { return decodeURIComponent(escape(bin)); } catch { return bin; }
}

function bodyOf(payload: any): string {
  let plain = '';
  let html = '';
  const walk = (p: any) => {
    if (!p) return;
    if (p.mimeType === 'text/plain' && p.body?.data && !plain) plain = b64(p.body.data);
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = b64(p.body.data);
    for (const c of p.parts || []) walk(c);
  };
  walk(payload);
  if (!plain && payload?.body?.data) plain = b64(payload.body.data);
  if (plain) return plain;
  return html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

export interface GmailResult { email: string; read: number; found: number; items: ReviewItem[]; error?: string }

/** Read bank transaction emails of ONE signed-in account straight from the Gmail API. */
export async function syncGmailAccount(db: DB, email: string, days?: number): Promise<GmailResult> {
  const token = await getToken(email);
  if (!token) return { email, read: 0, found: 0, items: [], error: 'SIGN_IN_NEEDED' };
  const last = await readJSON<Record<string, number>>(PREF_LAST, {});
  const sinceMs = days ? Date.now() - days * 86400000 : last[email] ? last[email] - 3600000 : Date.now() - 30 * 86400000;
  const senders = db.emailSenders.map((s) => `from:${s}`).join(' OR ');
  const q = `(${senders} OR subject:(debited OR credited OR transaction OR UPI)) after:${Math.floor(sinceMs / 1000)}`;
  const items: ReviewItem[] = [];
  let read = 0;
  try {
    const list = await api(token, `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(q)}&maxResults=${days ? 300 : 60}`);
    const ids: string[] = (list.messages || []).map((m: any) => m.id);
    const known: { amount: number; date: string; merchant: string; raw?: string }[] = [...db.txns, ...db.review];
    for (const id of ids) {
      try {
        const msg = await api(token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`);
        read++;
        const text = bodyOf(msg.payload) || msg.snippet || '';
        const subj = (msg.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === 'subject')?.value || '';
        const p = parseBankSMS(`${subj}. ${text}`);
        if (!p) continue;
        const ts = Number(msg.internalDate) || Date.now();
        p.date = toDateStr(new Date(ts));
        if (known.some((k) => k.raw === p.raw || sameTxn(k, p))) continue;
        const it = toReviewItem(p, 'email', db.txns, { time: timeOf(ts), orig: `${subj}\n\n${text}`.slice(0, 6000), origFrom: `Email · ${email}` });
        items.push(it);
        known.push(it);
      } catch (e: any) {
        if (String(e?.message) === 'TOKEN_EXPIRED') throw e;
      }
    }
    last[email] = Date.now();
    await writeJSON(PREF_LAST, last);
  } catch (e: any) {
    return { email, read, found: items.length, items, error: String(e?.message) === 'TOKEN_EXPIRED' ? 'SIGN_IN_NEEDED' : String(e?.message || e) };
  }
  return { email, read, found: items.length, items };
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
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(db)}\r\n--${boundary}--`;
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
    if (login && db.txns.length > 0) await SmsInbox.writeSnapshot({ json: JSON.stringify(db) });
    await SmsInbox.configureBackground({ login, enabled: db.autoBackup, backupTime: db.backupTime || '02:00', accounts, senders: db.emailSenders });
  } catch { /* native only */ }
}

export async function bgStatus(): Promise<{ backupAt: number; mailOkAt: number; errBackup: string; errMail: string } | null> {
  try {
    const { SmsInbox, isNative } = await import('./autosync');
    if (!isNative()) return null;
    return await SmsInbox.bgStatus();
  } catch { return null; }
}
