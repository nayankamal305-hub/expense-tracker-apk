import { Preferences } from '@capacitor/preferences';
import { registerPlugin, Capacitor } from '@capacitor/core';
import { DB, ReviewItem } from './types';
import { timeOf, cleanText } from './store';
import { parseBankSMS, toReviewItem, looksLikeBankSMS, smsSenderAllowed, notTxnReason, trustedMailSender, trustedNotif } from './parse';
import { noteBillText, trustedBillSMS, trustedBillNotif } from './bills';
import { isDup, richness, fingerprints } from './dedupe';
import { looksLikeAlert, noteMailStatus, receivedDate } from './google';
import type { GmailUpgrade } from './google';

interface RawMsg { source: string; sender: string; title?: string; body: string; ts: number }

export const SmsInbox = registerPlugin<any>('SmsInbox');
const LAST_SCAN = 'sms_last_scan';

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

export async function smsPermission(): Promise<string> {
  try {
    const r = await SmsInbox.checkPermissions();
    return r.sms || 'unknown';
  } catch { return 'unknown'; }
}

export async function askSmsPermission(): Promise<string> {
  try {
    const r = await SmsInbox.requestPermissions();
    return r.sms || 'unknown';
  } catch { return 'error'; }
}

export async function notifAccess(): Promise<boolean> {
  try { return !!(await SmsInbox.notifAccess()).enabled; } catch { return false; }
}

export function sameTxn(a: { amount: number; date: string; merchant: string }, b: { amount: number; date: string; merchant: string }) {
  return a.date === b.date && Math.abs(a.amount - b.amount) < 0.01 &&
    (a.merchant.toLowerCase() === b.merchant.toLowerCase() || a.merchant.startsWith('Bank ') || b.merchant.startsWith('Bank '));
}

export interface SyncResult { upgrades?: GmailUpgrade[]; items: ReviewItem[]; scanned: number; error?: string; permission: string; notif: boolean }

/** Reads new SMS (inbox + live queue) and bank notifications, returns new Review items. */
export async function autoSync(db: DB, fullScan = false): Promise<SyncResult> {
  if (!isNative()) return { items: [], scanned: 0, permission: 'web', notif: false };
  const perm = await smsPermission();
  const notif = await notifAccess();
  const msgs: RawMsg[] = [];
  let error: string | undefined;
  const diag = { at: Date.now(), perm, notif, queued: 0, inbox: 0, bankLike: 0, parsed: 0, added: 0, err: '' };
  try {
    const q = await SmsInbox.drainQueue();
    for (const m of q.items || []) { msgs.push(m); diag.queued++; }
  } catch (e: any) { error = String(e?.message || e); }
  {
    try {
      const last = (await Preferences.get({ key: LAST_SCAN })).value;
      const all = fullScan || !last || !localStorage.getItem('rescan_v1965'); // one full re-read after the SBI UPI / missed-SMS fix
      localStorage.setItem('rescan_v1919', '1'); localStorage.setItem('rescan_v1965', '1');
      // Look back as long as the app was away (up to 7 days): SMS received while the app was closed must not be missed. Repeats are dropped by the seen/dup checks below.
      const back = Math.min(Math.max(3600000, Date.now() - Number(last || 0)), 7 * 86400000);
      const minDate = all ? 0 : Math.max(0, Number(last) - back);
      const r = await SmsInbox.getMessages({ minDate, limit: all ? 20000 : back > 86400000 ? 5000 : 400 });
      for (const m of r.messages || []) { msgs.push({ source: 'sms', sender: m.sender || '', body: m.body || '', ts: m.ts }); diag.inbox++; }
      await Preferences.set({ key: LAST_SCAN, value: String(Date.now()) });
    } catch (e: any) { if (!/NO_PERMISSION/.test(String(e?.message || e))) error = String(e?.message || e); }
  }
  const known: { amount: number; date: string; merchant: string; raw?: string }[] = [...db.txns, ...db.review];
  const items: ReviewItem[] = [];
  const upgrades: GmailUpgrade[] = [];
  const seenSet = new Set(db.seen || []);
  for (const m of msgs) {
    const isShare = m.source.startsWith('share:');
    const isEmail = m.source.startsWith('notif:') || m.source.startsWith('gmailapi:') || isShare;
    const text = isEmail ? cleanText(`${m.title || ''}. ${m.body}`) : m.body;
    if (!isEmail) noteBillText(text, m.sender || '', m.ts || Date.now(), trustedBillSMS(m.sender || '') || looksLikeBankSMS(m.body, m.sender || ''));
    else if (m.source.startsWith('notif:')) noteBillText(text, m.title || '', m.ts || Date.now(), trustedBillNotif(m.source, m.title || '', m.body, db.emailSenders));
    if (!isEmail && !smsSenderAllowed(m.sender || '', db.smsSenders || [])) continue;
    if (!isEmail && !looksLikeBankSMS(m.body, m.sender)) continue;
    if (!isEmail) { diag.bankLike++; if (notTxnReason(m.body)) continue; }
    if (isEmail && !isShare && !/(debited|credited|spent|paid|received|withdrawn|txn|transaction|upi)/i.test(text)) continue;
    const ttl = (m.title || '').toLowerCase().replace(/<.*$/, '').trim();
    const allowedFrom = isEmail && !isShare && ttl.length >= 3 && (db.allowedSenders || []).some((a) => a && (ttl.includes(a) || a.includes(ttl)));
    if (isEmail && !isShare && !allowedFrom && !looksLikeAlert(text)) continue;
    if (isEmail && !isShare && !allowedFrom) {
      if (m.source.startsWith('gmailapi:')) { const fr = m.source.slice(m.source.indexOf('|') + 1); if (m.source.includes('|') && !trustedMailSender(fr, db.emailSenders)) continue; }
      else if (!trustedNotif(m.source, m.title || '', m.body, db.emailSenders)) continue;
      if (notTxnReason(text)) continue;
    }
    const p = parseBankSMS(text);
    if (!p) continue;
    diag.parsed++;
    if (isEmail) p.date = receivedDate(p.date, m.ts || Date.now(), text);
    else if (!/(\d{1,2}[-\/](\d{1,2}|[A-Za-z]{3})[-\/]\d{2,4}|\d{1,2}(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\d{2,4})/i.test(text)) {
      const d = new Date(m.ts || Date.now());
      p.date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    const it0 = toReviewItem(p, isEmail ? 'email' : 'sms', db.txns, { time: m.ts ? timeOf(m.ts) : undefined, orig: isEmail ? text : m.body, origFrom: isEmail ? (isShare ? 'Email (selected in Gmail)' : m.source.startsWith('gmailapi:') ? `Email · ${m.sender || 'Gmail'}` : `Gmail notification (${m.sender || 'Gmail'})`) : `SMS from ${m.sender || 'unknown'}` });
    const it = it0;
    if (isEmail && ttl) (it as any).fromKey = ttl;
    if (isShare) {
      // text the user selected in the email: complete the matching notification-only item (same amount, same or previous day) instead of adding a copy
      const halves: any[] = (known as any[]).filter((k) => (k.origFrom || '').startsWith('Gmail notification') && k.kind === it.kind && Math.abs(k.amount - it.amount) < 0.01 && Math.abs(Date.parse(k.date) - Date.parse(it.date)) <= 86400000 * 1.5);
      if (halves.length >= 1 && !(known as any[]).some((k) => k.raw === it.raw)) {
        const h = halves.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
        upgrades.push({ id: h.id, orig: it.orig || '', origFrom: it.origFrom || '', merchant: it.merchant, category: it.category });
        known.splice(known.indexOf(h), 1);
        continue;
      }
    }
    if (!isShare && fingerprints(it as any).some((f) => seenSet.has(f))) { if (!(known as any[]).some((k) => isDup(k, it as any))) continue; }
    const dupOf: any = (known as any[]).find((k) => k.raw === it.raw || isDup(k, it as any));
    if (dupOf) {
      // same payment already known (SMS + email + notification + re-read): keep one, but let a fuller description replace a poorer one
      if (dupOf.id && richness(it as any) > richness(dupOf) + 20 && !(dupOf.origFrom || '').startsWith('Email')) upgrades.push({ id: dupOf.id, orig: it.orig || '', origFrom: it.origFrom || '', merchant: it.merchant, category: it.category });
      continue;
    }
    items.push(it);
    known.push(it);
  }
  diag.added = items.length; diag.err = error || '';
  if (diag.inbox || diag.queued || perm !== 'granted') { try { localStorage.setItem('et_sms_diag', JSON.stringify(diag)); } catch { /* ignore */ } }
  const byAcct = new Map<string, number>();
  for (const m of msgs) if (m.source.startsWith('gmailapi:')) byAcct.set(m.sender || m.source.slice(9), (byAcct.get(m.sender || m.source.slice(9)) || 0) + 1);
  for (const [acct, n] of byAcct) await noteMailStatus({ email: acct, read: n, found: items.filter((i) => (i.origFrom || '').includes(acct)).length, completed: upgrades.length }, 'background check');
  return { items, upgrades, scanned: msgs.length, error, permission: perm, notif };
}
