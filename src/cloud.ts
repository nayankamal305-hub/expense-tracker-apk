import { Preferences } from '@capacitor/preferences';
import { DB, SplitGroup, Txn } from './types';
import { uid, timeOf } from './store';
import { newToken, isToken } from './invite';

/* Friend sync: Firebase (free Spark plan). The key below is a public client key by design; access is controlled by the Firestore rules. */
const API_KEY = 'AIzaSyAma0gxsn3TDGrq1ubCZN7femnckCTLb3I';
const PROJECT = 'expensetracker-516218';
export const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const PREF_FB = 'fb_session_v1';
const PREF_JOINED = 'joined_groups_v1';

export const WEB_CLIENT = '905882545783-ncuv2ub0oo170bmmiq37m87uhlb0qksg.apps.googleusercontent.com';

interface Session { idToken: string; refreshToken: string; uid: string; exp: number; email: string; name: string }
let mem: Session | null = null;

export const phone10 = (p?: string) => (p || '').replace(/\D/g, '').slice(-10);
const round2 = (n: number) => Math.round(n * 100) / 100;

async function readPref<T>(k: string, d: T): Promise<T> { try { const r = await Preferences.get({ key: k }); return r.value ? JSON.parse(r.value) : d; } catch { return d; } }
async function writePref(k: string, v: unknown) { await Preferences.set({ key: k, value: JSON.stringify(v) }); }

export async function jfetch(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, init);
  const txt = await r.text();
  let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { /* ignore */ }
  if (!r.ok) { const e: any = new Error(j?.error?.message || `HTTP ${r.status}`); e.status = r.status; throw e; }
  return j;
}

async function fromGoogle(accessToken: string, email: string, name: string): Promise<Session> {
  const j = await jfetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ postBody: `access_token=${accessToken}&providerId=google.com`, requestUri: 'http://localhost', returnSecureToken: true }),
  });
  const s: Session = { idToken: j.idToken, refreshToken: j.refreshToken, uid: j.localId, exp: Date.now() + (parseInt(j.expiresIn || '3600', 10) - 120) * 1000, email: (j.email || email || '').toLowerCase(), name: j.displayName || name || '' };
  mem = s; await writePref(PREF_FB, s); return s;
}

/** One Google sign-in (name and email only). After that the session refreshes silently. */
export async function cloudSession(interactive = true): Promise<Session> {
  let s = mem || (await readPref<Session | null>(PREF_FB, null));
  if (s && s.exp > Date.now()) { mem = s; return s; }
  if (s?.refreshToken) {
    try {
      const j = await jfetch(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(s.refreshToken)}` });
      s = { ...s, idToken: j.id_token, refreshToken: j.refresh_token, exp: Date.now() + (parseInt(j.expires_in || '3600', 10) - 120) * 1000 };
      mem = s; await writePref(PREF_FB, s); return s;
    } catch { /* fall through to a fresh sign-in */ }
  }
  if (!interactive) throw new Error('SIGN_IN_NEEDED');
  const { GoogleSignIn } = await import('@capawesome/capacitor-google-sign-in');
  await GoogleSignIn.initialize({ clientId: WEB_CLIENT, scopes: ['profile', 'email'] });
  const res: any = await GoogleSignIn.signIn();
  if (!res.accessToken) throw new Error('NO_ACCESS_TOKEN');
  return fromGoogle(res.accessToken, String(res.email || ''), String(res.name || res.displayName || ''));
}

/* ---- Firestore REST helpers ---- */
export function enc(v: any): any {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, enc(x)])) } };
}
export function dec(v: any): any {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)]));
  return null;
}
export const decDoc = (d: any): any => ({ id: String(d.name).split('/').pop() as string, ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, x]) => [k, dec(x)])) });

async function fs(method: string, path: string, body?: any): Promise<any> {
  const s = await cloudSession(false);
  return jfetch(`${FS}/${path}`, { method, headers: { Authorization: `Bearer ${s.idToken}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify({ fields: enc(body).mapValue.fields }) : undefined });
}
export async function fsSet(path: string, data: any) { return fs('PATCH', path, data); }
export async function fsGet(path: string) { return decDoc(await fs('GET', path)); }
export async function fsDel(path: string) { try { await fs('DELETE', path); } catch { /* ignore */ } }
export async function fsList(path: string): Promise<any[]> {
  const out: any[] = [];
  let tok = '';
  for (let i = 0; i < 10; i++) {
    const j = await fs('GET', `${path}?pageSize=300${tok ? `&pageToken=${tok}` : ''}`);
    (j?.documents || []).forEach((d: any) => out.push(decDoc(d)));
    if (!j?.nextPageToken) break; tok = j.nextPageToken;
  }
  return out;
}

/* ---- Owner side ---- */
export function newCode(): string { return String(Math.floor(Math.random() * 10000)).padStart(4, '0'); }

export async function ownerName(): Promise<string> {
  const s = await cloudSession(true);
  return (s.name || s.email.split('@')[0] || 'Owner').split(' ')[0];
}

/** Put a saved group online: 4-digit code, one invite per member phone. Returns the cloud info to save on the group. */
export async function shareGroup(g: SplitGroup): Promise<{ gid: string; code: string }> {
  const s = await cloudSession(true);
  const gid = g.cloud?.gid || uid() + uid();
  const code = g.cloud?.code || newCode();
  const people = g.members.filter((m) => phone10(m.phone).length === 10).map((m) => ({ phone: phone10(m.phone), name: m.name }));
  await fsSet(`groups/${gid}`, { owner: s.uid, ownerName: (s.name || s.email.split('@')[0]).split(' ')[0], name: g.name, code, people, created: Date.now() });
  for (const p of people) { try { await fsSet(`invites/${p.phone}_${code}`, { gid, groupName: g.name, ownerName: s.name || '' }); } catch { /* already there */ } }
  return { gid, code };
}

export function cloudGroupFor(db: DB, gid?: string): SplitGroup | undefined { return gid ? db.groups.find((g) => g.cloud?.gid === gid) : undefined; }

/** Owner only: one long invite token for the whole group. Joining still needs a phone number the owner saved, like the 4-digit code did. */
export async function shareGroupInvite(g: SplitGroup): Promise<string> {
  const gid = g.cloud!.gid;
  const token = g.cloud!.inviteToken || newToken();
  const s = await cloudSession(true);
  const phones = g.members.map((m) => phone10(m.phone)).filter((p) => p.length === 10);
  await fsSet(`groups/${gid}`, { inviteToken: token });
  for (const p of phones) { try { await fsSet(`invites/${p}_${token}`, { gid, groupName: g.name, ownerName: s.name || '' }); } catch { /* already there */ } }
  return token;
}

/** Owner only: the invite stops working (the old 4-digit code keeps working). */
export async function revokeGroupInvite(g: SplitGroup): Promise<void> {
  const token = g.cloud?.inviteToken; if (!token) return;
  const gid = g.cloud!.gid;
  const phones = g.members.map((m) => phone10(m.phone)).filter((p) => p.length === 10);
  for (const p of phones) await fsDel(`invites/${p}_${token}`);
  await fsSet(`groups/${gid}`, { inviteToken: '' });
}

/** Push one split transaction to its group. Best effort, never throws. */
export async function pushTxn(db: DB, t: Txn): Promise<boolean> {
  try {
    const g = cloudGroupFor(db, t.grp);
    if (!g || !t.splits?.length || !t.splits.every((s) => s.pub) || t.kind !== 'expense') return false;
    const shares: Record<string, number> = {};
    let others = 0;
    for (const s of t.splits) { const p = phone10(s.phone); if (p.length !== 10) return false; shares[p] = round2(s.share); others += s.share; }
    shares.owner = round2(t.amount - others);
    await fsSet(`groups/${g.cloud!.gid}/splits/${t.id}`, { payer: 'owner', merchant: t.merchant, amount: t.amount, date: t.date, note: t.note || '', shares, at: t.createdAt, time: t.time || timeOf(t.createdAt) });
    return true;
  } catch { return false; }
}
export async function dropTxn(db: DB, t: Txn) { const g = cloudGroupFor(db, t.grp); if (g) await fsDel(`groups/${g.cloud!.gid}/splits/${t.id}`); }
export async function pushPayment(gid: string, from: string, to: string, amount: number, note = '') {
  try { await fsSet(`groups/${gid}/payments/${uid()}`, { from, to, amount: round2(amount), date: new Date().toISOString().slice(0, 10), note, at: Date.now() }); return true; } catch { return false; }
}

/* ---- Friend side ---- */
export interface Joined { gid: string; name: string; phone: string; code: string }
export const joinedGroups = () => readPref<Joined[]>(PREF_JOINED, []);

export async function joinGroup(phoneRaw: string, code: string): Promise<Joined> {
  const phone = phone10(phoneRaw);
  if (phone.length !== 10) throw new Error('Enter your 10 digit mobile number.');
  if (!/^\d{4}$/.test(code) && !isToken(code.toUpperCase())) throw new Error('The code is 4 digits, or use the invite message.');
  const s = await cloudSession(true);
  const inv = `${phone}_${code.toUpperCase()}`;
  let invite: any;
  try { invite = await fsGet(`invites/${inv}`); } catch { throw new Error('That number and invite do not match any group. Check both with the group owner.'); }
  const gid = invite.gid as string;
  await fsSet(`groups/${gid}/members/${s.uid}`, { phone, email: s.email, name: s.name, inv });
  const g = await fsGet(`groups/${gid}`);
  const j: Joined = { gid, name: g.name || invite.groupName || 'Group', phone, code };
  const all = (await joinedGroups()).filter((x) => x.gid !== gid);
  await writePref(PREF_JOINED, [...all, j]);
  return j;
}
export async function leaveJoined(gid: string) { await writePref(PREF_JOINED, (await joinedGroups()).filter((x) => x.gid !== gid)); }

/* ---- Shared view ---- */
export interface GSplit { id: string; payer: string; merchant: string; amount: number; date: string; note: string; shares: Record<string, number>; at?: number; time?: string }
export interface GPay { id: string; from: string; to: string; amount: number; date: string; note?: string; at?: number }
export interface GroupData { name: string; owner: string; people: { id: string; name: string }[]; splits: GSplit[]; pays: GPay[]; fetched: number }

export async function loadGroup(gid: string): Promise<GroupData> {
  const g = await fsGet(`groups/${gid}`);
  const [splits, pays] = await Promise.all([fsList(`groups/${gid}/splits`), fsList(`groups/${gid}/payments`)]);
  const people = [{ id: 'owner', name: g.ownerName || 'Owner' }, ...((g.people || []) as { phone: string; name: string }[]).map((p) => ({ id: p.phone, name: p.name }))];
  return { name: g.name, owner: g.owner, people, splits: splits as GSplit[], pays: pays as GPay[], fetched: Date.now() };
}

export const feedKey = (date: string, time?: string, at?: number) => date + ' ' + (time || (at ? timeOf(at) : '00:00'));

export interface Balances {
  paid: Record<string, number>; share: Record<string, number>; net: Record<string, number>;
  pairs: { from: string; to: string; amount: number }[];
}
export function balances(d: GroupData): Balances {
  const paid: Record<string, number> = {}, share: Record<string, number> = {}, net: Record<string, number> = {};
  const debt: Record<string, Record<string, number>> = {};
  const add = (a: string, b: string, v: number) => { (debt[a] = debt[a] || {})[b] = ((debt[a] || {})[b] || 0) + v; };
  for (const s of d.splits) {
    paid[s.payer] = (paid[s.payer] || 0) + s.amount;
    for (const [p, v] of Object.entries(s.shares || {})) { share[p] = (share[p] || 0) + v; if (p !== s.payer) add(p, s.payer, v); }
  }
  for (const p of d.pays) add(p.from, p.to, -p.amount);
  for (const p of d.people) net[p.id] = round2((paid[p.id] || 0) - (share[p.id] || 0));
  const pairs: { from: string; to: string; amount: number }[] = [];
  const ids = d.people.map((p) => p.id);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = ids[i], b = ids[j];
    const v = round2(((debt[a] || {})[b] || 0) - ((debt[b] || {})[a] || 0));
    if (v > 0.009) pairs.push({ from: a, to: b, amount: v }); else if (v < -0.009) pairs.push({ from: b, to: a, amount: -v });
  }
  return { paid, share, net, pairs: pairs.sort((x, y) => y.amount - x.amount) };
}

/** A member adds an expense; it is split equally among everyone in the group. */
export async function addGroupExpense(gid: string, d: GroupData, me: string, merchant: string, amount: number, note: string) {
  const each = round2(amount / d.people.length);
  const shares: Record<string, number> = {};
  d.people.forEach((p) => { shares[p.id] = each; });
  shares[me] = round2(amount - each * (d.people.length - 1));
  await fsSet(`groups/${gid}/splits/${uid()}`, { payer: me, merchant, amount, date: new Date().toISOString().slice(0, 10), note, shares, at: Date.now(), time: timeOf(Date.now()) });
}
