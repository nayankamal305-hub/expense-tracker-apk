import { Preferences } from '@capacitor/preferences';
import { parseBankSMS, toReviewItem } from './parse';
import { DB, Txn } from './types';

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'profile',
  'email',
];

const PREF_TOKEN = 'google_access_token';
const PREF_EMAIL = 'google_email';

export const GOOGLE_SETUP_STEPS = [
  '1. Open Google Cloud Console (console.cloud.google.com) and create a free project (or use an existing one).',
  '2. Enable the Gmail API and Google Drive API for that project (APIs & Services > Library).',
  '3. Go to APIs & Services > Credentials > Create Credentials > OAuth client ID.',
  '4. Create a WEB application client — copy its Client ID and paste it in this app (More > Google account > Client ID).',
  '5. In the same project create an ANDROID client: package name com.aryavarta.expensetracker, SHA-1 of the signing key (debug keystore for this test APK).',
  '6. Then tap "Sign in with Google" here — Gmail sync and Drive backup will work. Google Sign-In is 100% free.',
];

export async function getStoredToken(): Promise<string | null> {
  const r = await Preferences.get({ key: PREF_TOKEN });
  return r.value || null;
}

export async function getStoredEmail(): Promise<string | null> {
  const r = await Preferences.get({ key: PREF_EMAIL });
  return r.value || null;
}

export async function signInWithGoogle(clientId: string): Promise<{ email: string; accessToken: string }> {
  if (!clientId) throw new Error('NO_CLIENT_ID');
  const { GoogleSignIn } = await import('@capawesome/capacitor-google-sign-in');
  await GoogleSignIn.initialize({ clientId, scopes: GMAIL_SCOPES });
  const res = await GoogleSignIn.signIn();
  if (!res.accessToken) throw new Error('NO_ACCESS_TOKEN');
  await Preferences.set({ key: PREF_TOKEN, value: res.accessToken });
  if (res.email) await Preferences.set({ key: PREF_EMAIL, value: res.email });
  return { email: res.email || '', accessToken: res.accessToken };
}

export async function signOutGoogle(): Promise<void> {
  try {
    const { GoogleSignIn } = await import('@capawesome/capacitor-google-sign-in');
    await GoogleSignIn.signOut();
  } catch {
    // ignore
  }
  await Preferences.remove({ key: PREF_TOKEN });
  await Preferences.remove({ key: PREF_EMAIL });
}

async function gmailFetch(token: string, path: string): Promise<any> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Gmail API ${res.status}: ${t.slice(0, 200)}`);
  }
  return res.json();
}

/** Read bank emails and return parsed transactions (review queue, never direct to ledger). */
export async function syncGmail(db: DB): Promise<{ read: number; found: number; items: ReturnType<typeof toReviewItem>[] }> {
  const token = await getStoredToken();
  if (!token) throw new Error('NOT_SIGNED_IN');
  const senders = db.emailSenders.map((s) => `from:${s}`).join(' OR ');
  const q = encodeURIComponent(`(${senders}) newer_than:30d`);
  const list = await gmailFetch(token, `/users/me/messages?q=${q}&maxResults=25`);
  const ids: string[] = (list.messages || []).map((m: any) => m.id);
  let read = 0;
  const items: ReturnType<typeof toReviewItem>[] = [];
  for (const id of ids) {
    try {
      const msg = await gmailFetch(token, `/users/me/messages/${id}?format=full`);
      read++;
      const snippet: string = msg.snippet || '';
      const parts: any[] = msg.payload?.parts || [];
      let bodyText = snippet;
      for (const p of parts) {
        if (p.mimeType === 'text/plain' && p.body?.data) {
          bodyText = atob(p.body.data.replace(/-/g, '+').replace(/_/g, '/'));
          break;
        }
      }
      const parsed = parseBankSMS(bodyText);
      if (parsed) items.push(toReviewItem(parsed, 'email', db.txns));
    } catch {
      // skip one bad message
    }
  }
  return { read, found: items.length, items };
}

async function driveFetch(token: string, path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`https://www.googleapis.com${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers || {}) },
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Drive API ${res.status}: ${t.slice(0, 200)}`);
  }
  return res.json();
}

/** Upload backup JSON to the app's hidden appDataFolder on Google Drive. */
export async function backupToDrive(db: DB): Promise<string> {
  const token = await getStoredToken();
  if (!token) throw new Error('NOT_SIGNED_IN');
  const payload = JSON.stringify(db, null, 2);
  const boundary = '-------expense-tracker-backup';
  const metadata = { name: 'expense-tracker-backup.json', parents: ['appDataFolder'] };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${payload}\r\n--${boundary}--`;
  // Replace an existing backup first (search by name in appDataFolder)
  try {
    const existing = await driveFetch(
      token,
      `/drive/v3/files?q=${encodeURIComponent("name='expense-tracker-backup.json' and 'appDataFolder' in parents")}&spaces=appDataFolder&fields=files(id)`
    );
    for (const f of existing.files || []) {
      await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
  } catch {
    // ignore search failure, upload anyway
  }
  const up = await driveFetch(token, '/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return up.id as string;
}

/** Download the latest backup JSON from appDataFolder. Returns null if none exists. */
export async function restoreFromDrive(): Promise<DB | null> {
  const token = await getStoredToken();
  if (!token) throw new Error('NOT_SIGNED_IN');
  const found = await driveFetch(
    token,
    `/drive/v3/files?q=${encodeURIComponent("name='expense-tracker-backup.json' and 'appDataFolder' in parents")}&spaces=appDataFolder&fields=files(id,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`
  );
  const file = (found.files || [])[0];
  if (!file) return null;
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive download ${res.status}`);
  const json = await res.json();
  if (!json || json.v !== 1 || !Array.isArray(json.txns)) throw new Error('INVALID_BACKUP');
  return json as DB;
}
