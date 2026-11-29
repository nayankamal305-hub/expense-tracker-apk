/* Sign-in for the app: Google (name + email) or email + password through Firebase Auth (free Spark plan).
   Passwords are only ever sent to Firebase, which stores a salted hash. Nothing secret is stored on the phone except Firebase's refresh token. */
export interface Profile { name: string; email: string; method: 'google' | 'password' }
const KEY = 'et_profile';
const API_KEY = 'AIzaSyAma0gxsn3TDGrq1ubCZN7femnckCTLb3I'; // public Firebase client key by design
const IDT = 'https://identitytoolkit.googleapis.com/v1/accounts';
const WEB_CLIENT = '905882545783-ncuv2ub0oo170bmmiq37m87uhlb0qksg.apps.googleusercontent.com';

export function getProfile(): Profile | null {
  try { const p = JSON.parse(localStorage.getItem(KEY) || 'null'); return p && p.name ? p : null; } catch { return null; }
}
export function setProfile(p: Profile) { localStorage.setItem(KEY, JSON.stringify(p)); window.dispatchEvent(new Event('et-profile')); }
export function firstName(n: string) { return (n || '').trim().split(/\s+/)[0] || 'there'; }
function nameFromEmail(e: string) { const n = e.split('@')[0].replace(/[._\d]+/g, ' ').trim(); return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'there'; }

async function call(path: string, body: any): Promise<any> {
  const r = await fetch(`${IDT}:${path}?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(friendly(j?.error?.message || `HTTP ${r.status}`));
  return j;
}
function friendly(m: string): string {
  if (/EMAIL_EXISTS/.test(m)) return 'This email already has an account. Use Sign in.';
  if (/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND/.test(m)) return 'Wrong email or password.';
  if (/WEAK_PASSWORD/.test(m)) return 'Password must be at least 6 characters.';
  if (/OPERATION_NOT_ALLOWED|CONFIGURATION_NOT_FOUND/.test(m)) return 'Email sign-in is not switched on yet for this app (developer setup: Firebase Authentication > Email/Password).';
  if (/TOO_MANY_ATTEMPTS/.test(m)) return 'Too many tries. Wait a few minutes and try again.';
  if (/INVALID_EMAIL/.test(m)) return 'That email address looks wrong.';
  return m.replace(/_/g, ' ').toLowerCase();
}

export async function googleLogin(): Promise<Profile> {
  const { GoogleSignIn } = await import('@capawesome/capacitor-google-sign-in');
  await GoogleSignIn.initialize({ clientId: WEB_CLIENT, scopes: ['profile', 'email'] });
  const res: any = await GoogleSignIn.signIn();
  const email = String(res.email || '');
  const name = String(res.givenName || res.name || res.displayName || '').trim() || nameFromEmail(email);
  const p: Profile = { name, email, method: 'google' };
  setProfile(p); return p;
}

/** Step 1 of sign-up: creates the account (Firebase hashes the password) and emails a verification link. Returns the idToken to poll with. */
export async function signUp(name: string, email: string, password: string): Promise<string> {
  const j = await call('signUp', { email, password, returnSecureToken: true });
  await call('update', { idToken: j.idToken, displayName: name, returnSecureToken: false }).catch(() => {});
  await call('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: j.idToken });
  return j.idToken;
}
export async function resendVerify(idToken: string) { await call('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken }); }
/** Step 2: after tapping the link in the email. */
export async function finishSignUp(idToken: string, fallbackName: string): Promise<Profile> {
  const j = await call('lookup', { idToken });
  const u = j.users?.[0];
  if (!u?.emailVerified) throw new Error('Email not verified yet. Open the email from Firebase, tap the link, then try again.');
  const p: Profile = { name: u.displayName || fallbackName || nameFromEmail(u.email), email: u.email, method: 'password' };
  setProfile(p); return p;
}
export async function passwordLogin(email: string, password: string): Promise<Profile | { needVerify: string }> {
  const j = await call('signInWithPassword', { email, password, returnSecureToken: true });
  const l = await call('lookup', { idToken: j.idToken });
  const u = l.users?.[0];
  if (!u?.emailVerified) { await call('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: j.idToken }).catch(() => {}); return { needVerify: j.idToken }; }
  const p: Profile = { name: u.displayName || nameFromEmail(email), email, method: 'password' };
  setProfile(p); return p;
}
export async function forgotPassword(email: string) { await call('sendOobCode', { requestType: 'PASSWORD_RESET', email }); }
export function signOutLocal() { localStorage.removeItem(KEY); window.dispatchEvent(new Event('et-profile')); }
