import { Preferences } from '@capacitor/preferences';
import { DB, Txn } from './types';
import { cloudSession, fsSet, fsGet, fsDel, fsList, jfetch, enc, decDoc, FS } from './cloud';
import { uid, timeOf } from './store';
import { shareable } from './shareRule';
import { newToken, isToken, TOKEN_LEN } from './invite';

/* Family and function groups on the free Firebase Spark plan. Everything money-related is stored as integer paise.
   Local data stays on the phone; only expenses of a group the user joined are sent (family: automatic, switch per group). */

export type FamKind = 'family' | 'function';
export interface FamMine { fid: string; name: string; kind: FamKind; role: 'admin' | 'member'; code: string; share: boolean; since: number; shareFrom?: string } // share = auto-share my transactions (family only)
export interface FamInfo { id: string; name: string; kind: FamKind; admin: string; adminName: string; budgetPaise: number; code: string; created: number; shareFrom?: string; inviteToken?: string }
export interface FamMember { id: string; role: 'admin' | 'member'; name: string; canAdd: boolean }
export interface FamTx { id: string; by: string; byName: string; amountPaise: number; kind: 'expense' | 'income'; merchant: string; category: string; date: string; time?: string; note?: string; at: number; split?: { total: number; mine: number; shares: { name: string; share: number; settled: boolean }[] } }
export interface FamData { info: FamInfo; members: FamMember[]; tx: FamTx[]; fetched: number; from: string }

const K_MINE = 'fam_mine_v1', K_OUT = 'fam_outbox_v1', K_SENT = 'fam_sent_v1', K_CACHE = 'fam_cache_v1';
async function rd<T>(k: string, d: T): Promise<T> { try { const r = await Preferences.get({ key: k }); return r.value ? JSON.parse(r.value) : d; } catch { return d; } }
async function wr(k: string, v: unknown) { await Preferences.set({ key: k, value: JSON.stringify(v) }); }

export const famMine = () => rd<FamMine[]>(K_MINE, []);
const saveMine = (l: FamMine[]) => wr(K_MINE, l);
export const toPaise = (rupees: number) => Math.round(rupees * 100);
export const fromPaise = (p: number) => p / 100;
const monthStart = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;

/** 6 characters, no 0/O/1/I: about a billion codes, so guessing is not practical. */
export function newFamCode(): string {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const b = new Uint8Array(6); crypto.getRandomValues(b);
  return Array.from(b, (x) => A[x % A.length]).join('');
}
const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

/* ---------- create / join / leave ---------- */
export async function createFamily(name: string, kind: FamKind, budgetRupees: number): Promise<FamMine> {
  const s = await cloudSession(true);
  const fid = uid() + uid(); const code = newFamCode(); const adminName = (s.name || s.email.split('@')[0] || 'Admin').split(' ')[0];
  await fsSet(`families/${fid}`, { name: name.slice(0, 40), kind, admin: s.uid, adminName, budgetPaise: toPaise(budgetRupees), code, created: Date.now() });
  await fsSet(`families/${fid}/members/${s.uid}`, { role: 'admin', name: adminName, canAdd: true, code: '' });
  await fsSet(`famcodes/${code}`, { fid, name: name.slice(0, 40), kind });
  const m: FamMine = { fid, name, kind, role: 'admin', code, share: true, since: Date.now() };
  await saveMine([...(await famMine()).filter((x) => x.fid !== fid), m]);
  return m;
}

export async function joinFamily(codeRaw: string): Promise<FamMine> {
  const code = normCode(codeRaw);
  if (code.length !== 6 && !isToken(code)) throw new Error('The invite code has 6 letters and numbers, or use the invite message.');
  const s = await cloudSession(true);
  let c: any;
  try { c = await fsGet(`famcodes/${code}`); } catch { throw new Error('No group found for this code. Check it with the group admin.'); }
  const fid = c.fid as string;
  const name = (s.name || s.email.split('@')[0] || 'Member').split(' ')[0];
  let exists = false; try { await fsGet(`families/${fid}/members/${s.uid}`); exists = true; } catch { /* not a member yet */ }
  if (!exists) await fsSet(`families/${fid}/members/${s.uid}`, { role: 'member', name, canAdd: true, code });
  const info = await fsGet(`families/${fid}`);
  const m: FamMine = { fid, name: info.name || c.name, kind: (info.kind || c.kind) as FamKind, role: info.admin === s.uid ? 'admin' : 'member', code, share: true, since: Date.now() };
  await saveMine([...(await famMine()).filter((x) => x.fid !== fid), m]);
  return m;
}

export async function leaveFamily(fid: string) {
  const s = await cloudSession(true);
  await fsDel(`families/${fid}/members/${s.uid}`);
  await saveMine((await famMine()).filter((x) => x.fid !== fid));
}

/** Admin only: delete the group online (members, expenses, code). */
export async function deleteFamily(fid: string, code: string) {
  const tx = await fsList(`families/${fid}/tx`); for (const t of tx) await fsDel(`families/${fid}/tx/${t.id}`);
  const ms = await fsList(`families/${fid}/members`);
  await fsDel(`famcodes/${code}`);
  for (const m of ms) await fsDel(`families/${fid}/members/${m.id}`);
  await fsDel(`families/${fid}`);
  await saveMine((await famMine()).filter((x) => x.fid !== fid));
}

/** Sharing ON starts a new sharing period: only expenses made from now on go up, never those made while it was OFF.
 *  Sharing OFF drops every upload still waiting for this group (deletes stay: they only remove). */
export async function setShare(fid: string, on: boolean) {
  const now = Date.now();
  await saveMine((await famMine()).map((x) => (x.fid === fid ? { ...x, share: on, since: on ? now : x.since } : x)));
  if (!on) {
    const pre = `families/${fid}/tx/`;
    const q = await rd<Op[]>(K_OUT, []);
    const dropped = q.filter((o) => o.path.startsWith(pre) && o.data !== null).map((o) => o.path.slice(pre.length));
    await wr(K_OUT, q.filter((o) => !(o.path.startsWith(pre) && o.data !== null)));
    if (dropped.length) { const sent = await rd<Record<string, Record<string, string>>>(K_SENT, {}); for (const id of dropped) if (sent[fid]) delete sent[fid][id]; await wr(K_SENT, sent); }
  }
}

/** Admin only: one long invite token for the WhatsApp invite. Any holder can join; the admin can revoke it and remove members. The 6-letter code keeps working. */
export async function shareFamilyInvite(f: FamInfo): Promise<string> {
  const token = f.inviteToken && f.inviteToken.length === TOKEN_LEN ? f.inviteToken : newToken();
  if (!f.inviteToken) {
    await fsSet(`famcodes/${token}`, { fid: f.id, name: f.name, kind: f.kind });
    await fsSet(`families/${f.id}`, { inviteToken: token });
  }
  return token;
}

/** Admin only: the WhatsApp invite stops working (the 6-letter code keeps working). */
export async function revokeFamilyInvite(f: FamInfo): Promise<void> {
  if (!f.inviteToken) return;
  await fsDel(`famcodes/${f.inviteToken}`);
  await fsSet(`families/${f.id}`, { inviteToken: '' });
}

/** Admin only: new invite code (old one stops working). */
export async function newInviteCode(f: FamInfo): Promise<string> {
  const code = newFamCode();
  await fsSet(`famcodes/${code}`, { fid: f.id, name: f.name, kind: f.kind });
  await fsSet(`families/${f.id}`, { name: f.name, kind: f.kind, admin: f.admin, adminName: f.adminName, budgetPaise: f.budgetPaise, code, created: f.created, ...(f.shareFrom ? { shareFrom: f.shareFrom } : {}) });
  await fsDel(`famcodes/${f.code}`);
  await saveMine((await famMine()).map((x) => (x.fid === f.id ? { ...x, code } : x)));
  return code;
}
export async function setBudget(f: FamInfo, budgetRupees: number) {
  await fsSet(`families/${f.id}`, { name: f.name, kind: f.kind, admin: f.admin, adminName: f.adminName, budgetPaise: toPaise(budgetRupees), code: f.code, created: f.created, ...(f.shareFrom ? { shareFrom: f.shareFrom } : {}) });
}
/** Admin only: everybody's transactions go to the group only from this date on ('' = from the day each person turns sharing on). */
export async function setShareFrom(f: FamInfo, date: string) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
  await fsSet(`families/${f.id}`, { name: f.name, kind: f.kind, admin: f.admin, adminName: f.adminName, budgetPaise: f.budgetPaise, code: f.code, created: f.created, ...(d ? { shareFrom: d } : {}) });
  await saveMine((await famMine()).map((x) => (x.fid === f.id ? { ...x, shareFrom: d || undefined } : x)));
}
/** A member's own choice: also share my earlier expenses, back to the group's start date (imported rows are still never shared). */
export async function includeEarlier(fid: string, shareFrom: string) {
  const t0 = Date.parse(shareFrom + 'T00:00:00');
  await saveMine((await famMine()).map((x) => (x.fid === fid ? { ...x, share: true, since: isNaN(t0) ? x.since : Math.min(x.since, t0) } : x)));
}
export async function setMemberAdd(fid: string, m: FamMember, canAdd: boolean) { await fsSet(`families/${fid}/members/${m.id}`, { role: m.role, name: m.name, canAdd, code: '' }); }
export async function removeMember(fid: string, id: string) { await fsDel(`families/${fid}/members/${id}`); }

/* ---------- reading (only the month asked for: small, fast) ---------- */
async function queryTx(fid: string, fromDate: string): Promise<FamTx[]> {
  const s = await cloudSession(false);
  const body = { structuredQuery: { from: [{ collectionId: 'tx' }], where: { fieldFilter: { field: { fieldPath: 'date' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: fromDate } } }, limit: 1000 } };
  const j = await jfetch(`${FS}/families/${fid}:runQuery`, { method: 'POST', headers: { Authorization: `Bearer ${s.idToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return (j || []).filter((r: any) => r.document).map((r: any) => decDoc(r.document) as FamTx);
}
export const sortFeed = (l: FamTx[]) => [...l].sort((a, b) => (b.date + (b.time || '') + b.at).localeCompare(a.date + (a.time || '') + a.at));

/** Function groups show everything since the start; family groups show the current month by default. */
export async function loadFamily(fid: string, all = false): Promise<FamData> {
  const from = all ? '0000-00-00' : monthStart();
  const [info, members, tx] = await Promise.all([fsGet(`families/${fid}`), fsList(`families/${fid}/members`), queryTx(fid, from)]);
  { const sf = (info as any)?.shareFrom as string | undefined; const ml = await famMine(); if (ml.some((x) => x.fid === fid && x.shareFrom !== sf)) await saveMine(ml.map((x) => (x.fid === fid ? { ...x, shareFrom: sf } : x))); }
  const d: FamData = { info: info as FamInfo, members: members as FamMember[], tx: sortFeed(tx), fetched: Date.now(), from };
  const cache = await rd<Record<string, FamData>>(K_CACHE, {}); cache[fid] = d; await wr(K_CACHE, cache);
  return d;
}
export async function cachedFamily(fid: string): Promise<FamData | null> { return (await rd<Record<string, FamData>>(K_CACHE, {}))[fid] || null; }

/* ---------- writing: outbox, works offline ---------- */
interface Op { path: string; data: any | null }
async function enqueue(ops: Op[]) { if (!ops.length) return; const q = await rd<Op[]>(K_OUT, []); const m = new Map(q.map((o) => [o.path, o])); ops.forEach((o) => m.set(o.path, o)); await wr(K_OUT, [...m.values()]); }
let flushing = false;
export async function flushOutbox(): Promise<number> {
  if (flushing) return 0; flushing = true; let done = 0;
  try {
    let q = await rd<Op[]>(K_OUT, []);
    while (q.length) {
      const o = q[0];
      try { if (o.data === null) await fsDel(o.path); else await fsSet(o.path, o.data); } catch (e: any) {
        if (e?.status === 403 || e?.status === 404) { /* not allowed any more (removed member / group deleted): drop it */ } else break; // offline or sign-in needed: try again later
      }
      q = q.slice(1); done++; await wr(K_OUT, q);
    }
  } finally { flushing = false; }
  return done;
}
export const outboxSize = async () => (await rd<Op[]>(K_OUT, [])).length;

/** Function groups: a member adds an expense directly. */
export async function addFamTx(fid: string, merchant: string, amountRupees: number, category: string, note: string) {
  const s = await cloudSession(true); const now = Date.now(); const d = new Date(now);
  const id = uid();
  await enqueue([{ path: `families/${fid}/tx/${id}`, data: { by: s.uid, byName: (s.name || s.email.split('@')[0]).split(' ')[0], amountPaise: toPaise(amountRupees), kind: 'expense', merchant: merchant.slice(0, 60), category, date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, time: timeOf(now), note: note.slice(0, 120), at: now } }]);
  return flushOutbox();
}
export async function removeFamTx(fid: string, id: string) { await enqueue([{ path: `families/${fid}/tx/${id}`, data: null }]); return flushOutbox(); }

/* ---------- automatic share of my own transactions to my Family groups ---------- */
const sig = (t: Txn) => `${t.amount}|${t.merchant}|${t.category}|${t.date}|${t.time || ''}|${t.kind}|${t.note || ''}|${(t.splits || []).map((x) => x.name + x.share + x.settled).join(',')}`;
/** Compares the phone ledger with what was already sent and queues the changes. Cheap: runs after each change, sends only the difference. */
let lastInfoCheck = 0;
export async function syncShared(db: DB): Promise<number> {
  let mine = (await famMine()).filter((m) => m.kind === 'family');
  if (!mine.length) return 0;
  let s; try { s = await cloudSession(false); } catch { return 0; }
  if (Date.now() - lastInfoCheck > 10 * 60000) { // pick up a start date the admin changed
    lastInfoCheck = Date.now();
    let changed = false; const all = await famMine();
    for (const f of mine) { try { const i: any = await fsGet(`families/${f.fid}`); const sf = i?.shareFrom || undefined; if (sf !== f.shareFrom) { const x = all.find((y) => y.fid === f.fid); if (x) { x.shareFrom = sf; changed = true; } } } catch { /* offline: keep the saved date */ } }
    if (changed) { await saveMine(all); mine = all.filter((m) => m.kind === 'family'); }
  }
  const sent = await rd<Record<string, Record<string, string>>>(K_SENT, {});
  const ops: Op[] = []; const name = (s.name || s.email.split('@')[0]).split(' ')[0];
  for (const f of mine) {
    const rec = (sent[f.fid] = sent[f.fid] || {});
    const exists = new Set(db.txns.map((t) => t.id));
    if (f.share) for (const t of db.txns) {
      if (!shareable(t, f.since, f.shareFrom)) continue;
      const h = sig(t); if (rec[t.id] === h) continue;
      ops.push({ path: `families/${f.fid}/tx/${t.id}`, data: { by: s.uid, byName: name, amountPaise: toPaise(t.amount), kind: 'expense', merchant: t.merchant.slice(0, 60), category: t.category, date: t.date, time: t.time || timeOf(t.createdAt), note: (t.note || '').slice(0, 120), at: t.createdAt, ...(t.splits?.length ? { split: { total: toPaise(t.amount), mine: toPaise(Math.max(0, t.amount - t.splits.reduce((a, x) => a + x.share, 0))), shares: t.splits.map((x) => ({ name: x.name.slice(0, 40), share: toPaise(x.share), settled: !!x.settled })) } } : {}) } });
      rec[t.id] = h;
    }
    // deleted on this phone: remove it from the group too (switching sharing off keeps what was already shared)
    for (const id of Object.keys(rec)) if (!exists.has(id)) { ops.push({ path: `families/${f.fid}/tx/${id}`, data: null }); delete rec[id]; }
  }
  if (!ops.length) return 0;
  await wr(K_SENT, sent); await enqueue(ops);
  return flushOutbox();
}
