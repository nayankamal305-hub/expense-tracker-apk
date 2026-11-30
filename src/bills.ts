import { Bill, DB } from './types';
import { trustedMailSender, trustedNotif } from './parse';

/* Bills found in bank / biller SMS and emails: "Rs X due on date". Shown in Bills & dues; marked paid when the matching payment arrives. */

const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
const fixYear = (y: number) => (y < 100 ? 2000 + y : y);
function ymd(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** First date written in the text: 15-12-2026, 15/12/26, 15 Dec 2026, 15th Dec, Dec 15, 2026, 2026-12-15. */
export function findDate(s: string, refTs: number): string | null {
  let m = s.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/\b(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})\b/);
  if (m) return ymd(fixYear(+m[3]), +m[2], +m[1]);
  m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3})[a-z]*[\s,.-]+(\d{2,4})\b/);
  if (m && MON[m[2].toLowerCase()]) return ymd(fixYear(+m[3]), MON[m[2].toLowerCase()], +m[1]);
  m = s.match(/\b([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/);
  if (m && MON[m[1].toLowerCase()]) return ymd(+m[3], MON[m[1].toLowerCase()], +m[2]);
  m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3})[a-z]*\b/);
  if (m && MON[m[2].toLowerCase()]) {
    const ref = new Date(refTs);
    let y = ref.getFullYear();
    let r = ymd(y, MON[m[2].toLowerCase()], +m[1]);
    if (r && r < `${y}-${pad(ref.getMonth() + 1)}-${pad(ref.getDate())}` && ref.getMonth() >= 9 && MON[m[2].toLowerCase()] <= 3) r = ymd(y + 1, MON[m[2].toLowerCase()], +m[1]);
    return r;
  }
  return null;
}

const AMT = '(?:rs\\.?|inr|₹)\\s*([\\d,]+(?:\\.\\d{1,2})?)';
const num = (s: string) => Number(s.replace(/,/g, ''));

export const BANKS: [RegExp, string][] = [
  [/hdfc/i, 'HDFC'], [/icici/i, 'ICICI'], [/\bsbi\b|state bank/i, 'SBI'], [/axis/i, 'Axis'], [/kotak/i, 'Kotak'], [/\bslice\b/i, 'Slice'], [/yes bank/i, 'Yes Bank'],
  [/idfc/i, 'IDFC First'], [/indusind/i, 'IndusInd'], [/\bpnb\b|punjab national/i, 'PNB'], [/baroda|\bbob\b/i, 'Bank of Baroda'], [/canara/i, 'Canara'], [/federal/i, 'Federal'],
  [/\brbl\b/i, 'RBL'], [/onecard|one card/i, 'OneCard'], [/amex|american express/i, 'Amex'], [/hsbc/i, 'HSBC'], [/\bau (?:small|bank)/i, 'AU'], [/\bcred\b/i, 'CRED'], [/idbi/i, 'IDBI'],
];
const BILLERS: [RegExp, string][] = [
  [/jio/i, 'Jio'], [/airtel/i, 'Airtel'], [/\bvi\b|vodafone/i, 'Vi'], [/bsnl/i, 'BSNL'], [/tata power/i, 'Tata Power'], [/adani electricity/i, 'Adani Electricity'], [/bescom/i, 'BESCOM'],
  [/msedcl|mahavitaran/i, 'MSEDCL'], [/torrent/i, 'Torrent Power'], [/mahanagar gas|\bmgl\b/i, 'Mahanagar Gas'], [/indane|indian oil/i, 'Indane Gas'], [/act fibernet/i, 'ACT Fibernet'],
  [/tata ?play|tata ?sky/i, 'Tata Play'], [/dish ?tv/i, 'Dish TV'], [/lic\b/i, 'LIC'],
];
const BILLER_DOMAIN = /(jio\.com|airtel\.(?:com|in)|myvi\.in|vi\.in|bsnl\.co\.in|tatapower|adanielectricity|bescom|mahadiscom|msedcl|torrentpower|mahanagargas|actcorp|tataplay|dishtv|licindia|bharatpe|billdesk|paytm|phonepe|cred\.club)/i;

export interface ParsedBill { name: string; type: Bill['type']; amount: number; minDue?: number; dueDate: string; last4?: string; issuer: string }

/** Is this text a bill/due notice (not a completed payment)? Returns the bill or null. */
export function parseBillDue(textIn: string, sender: string, refTs: number): ParsedBill | null {
  const t = textIn.replace(/\s+/g, ' ').trim();
  if (t.length < 20) return null;
  if (/\b(?:otp|one[- ]?time password|verification code)\b/i.test(t)) return null;
  const dueWord = /\b(?:payment due|amount due|total (?:amount )?due|min(?:imum)? (?:amount )?due|due (?:on|by|date)|bill (?:of|for|amount|is due|due|generated)|pay (?:by|before)|is due|will be due|statement (?:for|of|is)[^.]{0,60}due)\b/i;
  if (!dueWord.test(t)) return null;
  // completed payments are not bills
  if (/\b(?:payment (?:of|for)[^.]{0,40}(?:received|successful|done|made)|successfully (?:paid|received)|thank you for (?:your )?payment|has been (?:received|credited to your card)|we have received your payment|payment received)\b/i.test(t.slice(0, 160)) && !/\bdue (?:on|by|date)\b/i.test(t.slice(0, 160))) return null;
  if (/\b(?:offer|cashback|win |coupon|discount|apply now|pre-?approved|upgrade)\b/i.test(t.slice(0, 120))) return null;

  const mm = t.match(new RegExp(`min(?:imum)?\\s*(?:amount\\s*)?(?:payment\\s*)?due[^\\d₹]{0,20}${AMT}`, 'i'));
  const tm = t.match(new RegExp(`(?:total\\s*(?:amount\\s*)?(?:payment\\s*)?due|amount\\s*due|payment\\s*due|bill\\s*amount|outstanding)[^\\d₹]{0,25}${AMT}`, 'i'))
    || t.match(new RegExp(`${AMT}[^.]{0,40}\\b(?:is |are )?(?:due|payable|outstanding)\\b`, 'i'))
    || t.match(new RegExp(`(?:bill|statement|invoice)[^.]{0,50}${AMT}`, 'i'));
  const amount = tm ? num(tm[1]) : mm ? num(mm[1]) : 0;
  if (!(amount > 0)) return null;

  // due date: the date after "due on / due date / pay by / before"
  const dm = t.match(/(?:due\s*(?:on|by|date|:)?|pay\s*(?:by|before|on)|payable by|last date|on or before)\s*[:\-]?\s*(.{0,32})/i);
  let due: string | null = dm ? findDate(dm[1], refTs) : null;
  if (!due) {
    const i = t.search(/\bdue\b/i);
    due = i >= 0 ? findDate(t.slice(i, i + 80), refTs) : null;
  }
  if (!due) return null;

  const hay = `${sender} ${t}`;
  const bank = BANKS.find(([r]) => r.test(hay));
  const biller = BILLERS.find(([r]) => r.test(hay));
  const l4 = t.match(/(?:card|a\/c|account|no\.?|number|ending|ending with|xx+|x+)\s*(?:no\.?\s*)?(?:ending\s*(?:with|in)?\s*)?[x*\s]*(\d{4})\b/i);
  const isCard = /credit card|card (?:no|ending|number)|\bcard\b.*\b(?:statement|due)|total (?:amount )?due|min(?:imum)? (?:amount )?due/i.test(t) || /card/i.test(sender);
  let name: string;
  let type: Bill['type'] = 'other';
  let issuer = '';
  if (isCard && bank) { issuer = bank[1]; name = `${bank[1]} credit card${l4 ? ' ' + l4[1] : ''}`; type = 'credit_card'; }
  else if (biller) { issuer = biller[1]; name = `${biller[1]} bill`; type = 'utility'; }
  else if (bank) { issuer = bank[1]; name = `${bank[1]} bill`; type = isCard ? 'credit_card' : 'other'; }
  else {
    const bm = t.match(/your ([A-Za-z][A-Za-z &]{2,24}?) (?:bill|statement|invoice|payment)/i);
    if (!bm) return null;
    issuer = bm[1].trim(); name = `${issuer} bill`; type = 'utility';
  }
  return { name, type, amount, minDue: mm && tm ? num(mm[1]) : undefined, dueDate: due, last4: l4?.[1], issuer };
}

/* in-memory queue: sync code pushes, App drains into the database */
const queue: ParsedBill[] = [];
export function noteBillText(text: string, sender: string, ts: number, trusted: boolean) {
  if (!trusted) return;
  try {
    const b = parseBillDue(text, sender, ts);
    if (b && b.dueDate >= todayLocal()) queue.push(b);
  } catch { /* ignore */ }
}
export function trustedBillSender(from: string, extra: string[] = []): boolean {
  return trustedMailSender(from, extra) || BILLER_DOMAIN.test(from);
}
export function trustedBillNotif(source: string, title: string, body: string, extra: string[] = []): boolean {
  return trustedNotif(source, title, body, extra) || BILLER_DOMAIN.test(`${source} ${title}`);
}
export function trustedBillSMS(sender: string): boolean {
  return /^[A-Za-z]{2}-[A-Za-z0-9]{3,}/.test(sender.trim()) || /^[A-Za-z][A-Za-z0-9]{4,10}$/.test(sender.trim()) || /bank|card|hdfc|icici|sbi|axis|kotak|jio|airtel/i.test(sender);
}
export function drainBills(): ParsedBill[] { return queue.splice(0, queue.length); }

export const billId = (b: ParsedBill) => 'auto_' + `${b.issuer}|${b.last4 || ''}|${b.dueDate}`.toLowerCase().replace(/[^a-z0-9|]/g, '');

/** Add new bills; same card/biller + due date is one bill (amount refreshed, never duplicated, paid state kept). */
export function addBills(d: DB, found: ParsedBill[]): DB {
  if (!found.length) return d;
  let bills = d.bills;
  let changed = false;
  for (const f of found) {
    const id = billId(f);
    const ex = bills.find((b) => b.id === id || (b.auto && b.name === f.name && b.dueDate === f.dueDate));
    if (ex) {
      if (!ex.paid && (ex.amount !== f.amount || ex.minDue !== f.minDue)) { bills = bills.map((b) => (b === ex ? { ...b, amount: f.amount, minDue: f.minDue } : b)); changed = true; }
      continue;
    }
    if (bills.some((b) => b.paid && b.auto && b.name === f.name && b.dueDate === f.dueDate)) continue;
    bills = [...bills, { id, name: f.name, type: f.type, amount: f.amount, minDue: f.minDue, dueDate: f.dueDate, paid: false, auto: true, issuer: f.issuer, last4: f.last4, addedOn: todayLocal() }];
    changed = true;
  }
  return changed ? { ...d, bills } : d;
}

/** Mark auto-found bills paid when a matching payment (same amount as the total or minimum due, same card/biller) shows in the ledger. */
export function reconcileBills(d: DB): DB {
  let changed = false;
  const bills = d.bills.map((b) => {
    if (b.paid || !b.auto) return b;
    const from = b.addedOn || '0000';
    const hit = d.txns.find((t: any) => {
      if (t.date < from || t.source === 'manual') return false;
      const a = Math.abs(t.amount - b.amount) < 1 || (b.minDue ? Math.abs(t.amount - b.minDue) < 1 : false);
      if (!a) return false;
      const text = `${t.merchant} ${t.orig || ''} ${t.note || ''} ${t.origFrom || ''}`;
      const named = b.issuer && new RegExp(b.issuer.replace(/[^A-Za-z0-9 ]/g, ''), 'i').test(text);
      const billy = /credit card|card bill|card payment|bill ?pay|billdesk|cred\b|electric|recharge|postpaid|broadband|\bbill\b/i.test(text);
      return !!(named && billy) || (!!named && t.kind === 'income' && /payment/i.test(text));
    });
    if (hit) { changed = true; return { ...b, paid: true }; }
    return b;
  });
  return changed ? { ...d, bills } : d;
}
