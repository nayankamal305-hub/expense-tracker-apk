import Papa from 'papaparse';
import { ReviewItem, Txn } from './types';
import { uid, todayStr, cleanText } from './store';

export interface ParsedTxn {
  kind: 'expense' | 'income';
  transfer?: boolean; // money moved between the user's own accounts
  amount: number;
  merchant: string;
  category: string;
  date: string;
  raw: string;
  time?: string;
  orig?: string;
  origFrom?: string;
}

const BANK_HINTS = [
  'sbi', 'hdfc', 'icici', 'axis', 'kotak', 'pnb', 'bob', 'canara', 'union bank',
  'yes bank', 'idfc', 'indusind', 'rbl', 'federal', 'bandhan', 'paytm', 'phonepe',
  'gpay', 'google pay', 'bhim', 'upi', 'visa', 'mastercard', 'rupay', 'sbm', 'slice', 'onecard', 'amex', 'hsbc', 'idbi', 'cred', 'jupiter', 'bank',
];

/** Parse an Indian bank SMS into a transaction. Returns null if it is not a money SMS. */
export function parseBankSMS(body: string): ParsedTxn | null {
  const text = body.replace(/\s+/g, ' ').trim().replace(/\s+-\s?[A-Za-z]{2,12}\s*$/, ''); // drop the "-slice" / "-SBI" signature
  const lower = text.toLowerCase();
  const isMoney = /debited|credited|spent|paid|received|withdrawn|deposited|txn|transaction|upi|neft|imps|\bdr\b|\bcr\b|\bsent\b|credit card|debit card|purchase|\b(?:credit|debit) for\b|has (?:credit|debit)/.test(lower);
  if (!isMoney) return null;

  // Amount: Rs. 1,234.56 / INR 1234 / Rs 1234
  const amtMatch = text.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i) || text.match(/\b(?:debited|credited|sent|paid|spent|withdrawn)\s+(?:by|for|with|of)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!amtMatch) return null;
  const amount = parseFloat(amtMatch[1].replace(/,/g, ''));
  if (!amount || amount <= 0) return null;

  if (/\b(?:txn|transaction|payment|transfer|upi)\b[^.]{0,40}\b(?:failed|declined|unsuccessful|rejected|not (?:successful|completed))\b/i.test(text)) return null;
  const kind = detectKind(text);
  const isCredit = kind === 'income';
  const rrnName = nameBeforeRrn(body);
  const merchant = (rrnName || extractMerchant(text, isCredit) || '').replace(/\s+of\s+(?:rs|inr)\b.*$/i, '') || (isCredit ? creditLabel(text, body) : 'Bank debit');

  // Date: 29-Nov-26 / 29/11/2026 / 29 Nov 2026 / 29Nov26 (SBI UPI writes it with no separators)
  let date = todayStr();
  const dm = text.match(/(\d{1,2})[-\/](\d{1,2}|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-\/](\d{2,4})/i)
    || text.match(/\b(\d{1,2})(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(\d{2,4})\b/i);
  if (dm) {
    const months: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    const day = Number(dm[1]);
    const monRaw = dm[2].toLowerCase();
    const mon = months[monRaw] || Number(dm[2]);
    let yr = Number(dm[3]);
    if (yr < 100) yr += 2000;
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      date = `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const transfer = isOwnTransfer(merchant, text) || (!!rrnName && isOwnLoose(rrnName)) || isOwnLoose(merchant);
  return { kind, transfer: transfer || undefined, amount, merchant: merchant.slice(0, rrnName ? 100 : 60), category: transfer ? 'Transfer' : kind === 'income' ? incomeCategory(text, merchant) : guessCategory(merchant, kind), date, raw: text };
}

/** Income emails: the payer is the text right before the RRN (same line, or the line above), without a leading "From". "From" can occur many times in a mail, RRN once. */
const trimTail = (x: string) => x.split(/\s+(?:on|dated?)\s+\d|\s+via\b|\s+using\b|\.\s+(?:Avl|Bal|Available|Not you|If |Call|Info|Ref|UPI|Txn|Your|Thank|Dear)|\s*\(\s*(?:upi|ref|utr|rrn|txn)|\s+[-–]\s*(?:upi|ref)/i)[0].replace(/[\s:;,(-]+$/, '').replace(/(?<!\.\.)(?<!\b(?:Pvt|Ltd|Co|Inc|Bros|Mr|Ms|Mrs|Dr|Pvt\.? Ltd|[A-Z]))\.$/, '').trim();
export function nameBeforeRrn(raw: string): string {
  const text = String(raw || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '');
  const rm = text.match(/\b(?:RRN|UTR|UPI\s*Ref(?:erence)?(?:\s*(?:No|ID|Number))?|Ref(?:erence)?\s*(?:No|ID|Number)?)\b\.?\s*[:#.\-]?\s*\d/i);
  if (!rm || rm.index === undefined) return '';
  const before = text.slice(0, rm.index);
  const bad = /\b\d{1,2}[-\/][A-Za-z0-9]{1,3}[-\/]\d{2,4}\b|\b(?:credited|debited|account|a\/c|via UPI|Transaction|Hi|Dear)\b|[₹@]|\b(?:rs|inr)\.?\s*\d/i;
  let name = '';
  // everything between the last "From" and RRN, line breaks collapsed, whole and untruncated
  let last = -1, fl = 0; let fm: RegExpExecArray | null;
  for (const re of [/\b(?:From|FROM|To|TO)\b[ \t]*:?[ \t]*/g, /\b(?:from|to)\b[ \t]*:?[ \t]*/g]) { // labels written with a capital first (emails), else plain SMS wording
    while ((fm = re.exec(before))) { last = fm.index; fl = fm[0].length; }
    if (last >= 0) break;
  }
  if (last >= 0) { const cand = trimTail(before.slice(last + fl).replace(/\s+/g, ' ').trim()); if (cand && !bad.test(cand)) name = cand; }
  if (!name && /\n/.test(before.trim())) { // no From: the line right before RRN (mails only; a one-line SMS has no such line) (or the text before RRN on its own line)
    const ls = before.split(/\r?\n/); let cand = (ls.pop() || '').trim(); let j = ls.length - 1;
    while (!cand && j >= 0) cand = ls[j--].trim();
    cand = trimTail(cand.split(/\bvia UPI\b\.?|[.:](?:\s|$)/i).pop()!.trim());
    if (cand && !bad.test(cand)) name = cand.replace(/\s+/g, ' ');
  }
  name = name.replace(/[\s:;,-]+$/, '').trim();
  if (name.length < 2 || name.length > 100 || /^\d+$/.test(name) || NOISE.test(name.split(' ')[0])) return '';
  if (/^(?:npci|bhim)\b/i.test(name)) return name.toUpperCase().replace(/^NPCI BHIM$/, 'NPCI BHIM');
  const flat = name === name.toUpperCase() || name === name.toLowerCase();
  return flat ? name.toLowerCase().replace(/(^|[\s(.&'-])([a-z])/g, (_, a2, c) => a2 + c.toUpperCase()) : name;
}

/** Channel / app words and generic labels that are never a person's name. */
const CHANNEL = /^(?:(?:npci\s+)?bhim(?:\s+upi)?|upi|slice(?:\s+(?:bank|account|upi))?|help|helpline|bank(?:\s+credit)?|unknown|cash|imps|neft|rtgs|vpa|paytm|phonepe|gpay|google\s*pay)$/i;
/** Whole-text scan for who sent the money: the name before RRN/Ref/UTR first, then every other sender layout (Received from, Sender:, From VPA, UPI/CR/ref/NAME, From NAME after the date, name alone on a line). App and channel words never count. */
export function senderName(raw: string, credit = true): string {
  const text = String(raw || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '');
  if (!text.trim()) return '';
  const a = nameBeforeRrn(text);
  if (a && !CHANNEL.test(a) || /^npci bhim$/i.test(a)) return a;
  // "From NAME" written after the date, then a trailing "From Bhim" (no RRN in the copy)
  const body = text.replace(/\s+/g, ' ');
  const re = /\bFrom\b\s*:?\s*([A-Za-z][A-Za-z .&'-]{1,60}?)(?=\s+(?:RRN|UTR|Ref|UPI|Txn|Transaction|Avl|Bal|Best|Regards|From)\b|\s*[(,;]|\s*$)/g;
  let m: RegExpExecArray | null; const cands: string[] = [];
  while ((m = re.exec(body))) { re.lastIndex = m.index + 4; const n = trimTail(m[1].trim()); if (n.length >= 2 && !CHANNEL.test(n) && !NOISE.test(n.split(' ')[0]) && !/\b(?:account|credited|debited|received|bank)\b/i.test(n)) cands.push(n); }
  if (cands.length) { const n = cands[0]; return n === n.toUpperCase() || n === n.toLowerCase() ? n.toLowerCase().replace(/(^|[\s(.&'-])([a-z])/g, (_, a2, c) => a2 + c.toUpperCase()) : n; }
  const b = extractMerchant(text, credit);
  if (b && !CHANNEL.test(b) && !/^(?:bank|upi)\s/i.test(b) && b.length <= 60) return b;
  return '';
}

let EXTRA_OWN: string[] = [];
export function setOwnNames(n: string[]) { EXTRA_OWN = n; }
function ownNames(): string[] {
  const out = EXTRA_OWN.slice();
  try { const p = JSON.parse(localStorage.getItem('et_profile') || 'null'); if (p && p.name) out.push(String(p.name)); } catch { /* no profile */ }
  return out;
}
const toks = (x: string) => x.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
/** Own-name check by "includes": the name must contain ALL words of a multi-word own name (Kamal Nayan: Nayan Kamal, KAMAL NAYAN KUMAR, Mr Kamal Nayan). A lone Kamal / Nayan, or Kamal Sharma, is NOT own. A one-word profile name matches that word. */
export function isOwnLoose(name: string): boolean {
  const mw = new Set(toks(name)); if (!mw.size) return false;
  return ownNames().some((n) => { const t = toks(n); return t.length >= 1 && t.every((w) => mw.has(w)); });
}
/** A name that is only one of the user's words (lone Kamal / Nayan of a two-word profile name): earlier builds wrongly turned these into Transfer. */
export function isLoneOwnWord(name: string): boolean {
  const m = toks(name); if (m.length !== 1 || isOwnLoose(name)) return false;
  return ownNames().some((n) => toks(n).includes(m[0]));
}
/** True when the other side is the user: their own name (profile name) or the alert says own account / self transfer. */
export function isOwnTransfer(merchant: string, text: string): boolean {
  if (/\b(?:own|self|same)\s+(?:a\/c|account|bank)\b|\bself[- ]transfer\b|\bto self\b/i.test(text)) return true;
  const m = toks(merchant);
  if (m.length < 2) return false;
  for (const n of ownNames()) {
    const o = toks(n); if (o.length < 2) continue;
    const small = m.length <= o.length ? m : o, big = m.length <= o.length ? o : m;
    if (small.every((w) => big.includes(w))) return true;
  }
  return false;
}


/** Name for a credit that names nobody: say what the message says (salary, refund, interest), else "Bank credit". */
const BANKS: [RegExp, string][] = [[/\bslice\b/i, 'Slice'], [/\bsbi\b|state bank of india/i, 'SBI'], [/\bhdfc\b/i, 'HDFC'], [/\bicici\b/i, 'ICICI'], [/\baxis\b/i, 'Axis'], [/\bkotak\b/i, 'Kotak'], [/\bpnb\b|punjab national/i, 'PNB'], [/\bbank of baroda\b|\bbob\b/i, 'BoB'], [/\bcanara\b/i, 'Canara'], [/\bunion bank\b/i, 'Union Bank'], [/\byes bank\b/i, 'Yes Bank'], [/\bidfc\b/i, 'IDFC'], [/\bindusind\b/i, 'IndusInd'], [/\brbl\b/i, 'RBL'], [/\bfederal\b/i, 'Federal'], [/\bbandhan\b/i, 'Bandhan'], [/\bidbi\b/i, 'IDBI'], [/\bhsbc\b/i, 'HSBC'], [/\bjupiter\b/i, 'Jupiter'], [/\bonecard\b/i, 'OneCard'], [/\bpaytm\b/i, 'Paytm'], [/\bsbm\b/i, 'SBM']];
/** The bank that received the money, from the alert itself (sender signature or text). */
export function bankOf(...texts: string[]): string { const t = texts.join(' '); for (const [re, n] of BANKS) if (re.test(t)) return n; return ''; }
export function creditLabel(text: string, full = ''): string {
  if (/\b(?:salary|payroll)\b/i.test(text)) return 'Salary';
  if (/\b(?:refund(?:ed)?|reversal|reversed)\b/i.test(text)) { const b = text.match(/\b(?:for|of)\s+(?:your\s+)?([A-Za-z][A-Za-z0-9&' ]{1,24}?)\s+(?:order|purchase|transaction|booking)\b/i); const n = b ? cleanName(b[1]) : ''; return n && !NOISE.test(n.split(' ')[0]) ? titleCase(n) + ' refund' : 'Refund'; }
  if (/\bcashback\b/i.test(text)) return 'Cashback';
  if (/\bcash\s+deposit/i.test(text)) return 'Cash deposit';
  if (/\b(?:interest|int\.?\s*(?:pd|cr|credit))\b/i.test(text) && !/\bupi\b/i.test(text)) return 'Bank interest';
  const b = bankOf(full, text); return b ? `${b} bank credit` : 'Bank credit';
}
/** Income category from what the message says. "Refund" only when the text says refund / reversal / cashback; never from a person's name. */
export function incomeCategory(text: string, merchant: string): string {
  if (/\b(?:salary|payroll)\b/i.test(text) || /^salary$/i.test(merchant)) return 'Salary';
  if (/\b(?:refund(?:ed)?|reversal|reversed|cashback)\b/i.test(text)) return 'Refund';
  if (/^bank interest$/i.test(merchant) || (/\binterest\b/i.test(merchant) && !/\bupi\b/i.test(text))) return 'Interest';
  return guessCategory(merchant, 'income');
}

/** Money direction: the EARLIEST direction cue in the message wins (the first sentence of every bank alert states it). */
export function detectKind(text: string): 'expense' | 'income' {
  const dr = /\b(?:debited|debit(?!\s*card)|dr|sent|paid|spent|withdrawn|purchase[d]?|deducted|charged|trf|transferred|payment\s+to)\b/ig;
  const cr = /\b(?:credited|credit(?!\s*card)|cr|received|deposited|refund(?:ed)?|reversal|cashback|salary)\b/ig;
  const d = text.search(new RegExp(dr.source, 'i'));
  const c = text.search(new RegExp(cr.source, 'i'));
  if (d < 0 && c < 0) return 'expense';
  if (c < 0) return 'expense';
  if (d < 0) return 'income';
  return d <= c ? 'expense' : 'income';
}

const NOISE = /^(your|you|the|a|an|my|our|this|that|account|a\/c|ac|bank|card|credit|debit|rs|inr|date|dated|ref|refno|upi|txn|transaction|information|info|details|any|further|more|us|customer|contact|call|branch|vpa|payee|beneficiary|merchant|not|if|is|has|was|on|in|help|helpline|support|care|customer|assist|assistance|please|kindly|refer|visit|click|tap|note|alert|dear|sir|madam|sender|remitter|payer|received|credited|debited|available|balance|bal|avl|total|limit|minimum|amount)$/i;
function titleCase(x: string): string {
  const up = x === x.toUpperCase() || x === x.toLowerCase();
  let out = up ? x.split(' ').map((w) => (w.length <= 2 && up && x !== x.toLowerCase() ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' ') : x;
  out = out.replace(/\s+(limited|ltd|pvt|private|llp)\b\.?/gi, '').replace(/\s+(limited|ltd|pvt|private)\b\.?/gi, '').trim();
  return out || x;
}
function cleanName(x: string): string {
  let n = x.split(/\.(?:\s|$)/)[0];
  n = n.replace(/\b\d{6,}\b/g, ' ').replace(/@\S*/g, ' ').replace(/[^A-Za-z0-9 .&'-]/g, ' ').replace(/\s+/g, ' ').trim();
  n = n.replace(/^(vpa|upi|p2m|p2a|to|mr|mrs|ms)\s+/i, '').replace(/\s+(on|dated?|successfully|successful|completed|processed|ref|refno|upi|txn|a\/c|bal|avl|available|via|using|if|is|has|was|to|for|your|the|from|with|dr|cr|rrn|utr|id|number|no|mob|not|amount|credited|debited|thank|call|info|will|ending|xx\w*)\b.*$/i, '').replace(/[ .]+$/, '').trim();
  return n;
}
function vpaName(vpa: string): string {
  const local = vpa.split('@')[0].replace(/[._-]+/g, ' ').replace(/\d{5,}/g, ' ').replace(/\s+/g, ' ').trim();
  return local;
}
/** Who the money went to / came from, from real Indian bank alert formats. */
export function extractMerchant(text: string, credit: boolean): string {
  const n = extractMerchantRaw(text, credit).replace(/\b(bhim|npci)\b/gi, (w) => w.toUpperCase()); // exactly as the alert writes it
  return n;
}
function extractMerchantRaw(text: string, credit: boolean): string {
  // the sign-off and footer of an email ('Best, Team slice ... help@slice.bank.in') never names a payer
  const t = text.replace(/\s+/g, ' ').replace(/\s*(?:\bBest,|\bWarm regards\b|\bRegards,|\bTo talk to us\b|\bDigital safety tips\b|\bDo not share\b|\bNever share\b).*$/i, '');
  const ok = (n: string) => n.length >= 2 && !/^(?:rs\.?|inr|₹)\s*\d/i.test(n) && !NOISE.test(n.split(' ')[0]) && !/^\d+$/.test(n);
  let m: RegExpMatchArray | null;
  if (credit && /payment[^.]{0,30}received[^.]{0,40}credit card|credit card[^.]{0,40}payment[^.]{0,20}received/i.test(t)) return 'Credit card payment';
  // labelled line of an alert email: 'To NAME RRN ...' / 'From NAME RRN ...'
  m = t.match(/(?:^|[\s.])From\s+([A-Za-z][A-Za-z0-9 .&'_-]{1,40}?)\s+(?:RRN|UTR|Ref|UPI Ref|Txn|Transaction ID|Reference)\b/);
  if (!(credit && m)) m = t.match(/(?:^|[\s.])(?:From|FROM)\s*:?\s+([A-Za-z][A-Za-z0-9 .&'_-]{1,40}?)\s*(?:\([^)]*\)\s*)?(?=\s+(?:RRN|UTR|Ref|UPI|VPA|Txn|Transaction|Reference|Date|Time|on|via|Bank|A\/c|Account|Balance|Avl|Best|Dated?)\b|\s*[(,;]|\s*$)/);
  if (credit && m) { const n = cleanName(m[1]); if (ok(n)) return /^(?:npci|bhim)\b/i.test(n) ? n.toUpperCase().replace(/^NPCI BHIM$/, 'NPCI BHIM') : titleCase(n); }
  // UPI/P2M/123456789012/PAYEE NAME   or   UPI-123456789012-PAYEE  or  Info: UPI/CR/123/NAME
  m = t.match(/\bUPI[\/-](?:P2[AM]|CR|DR|MOB)?[\/-]?\s*\d{6,}\s*[\/-]\s*([A-Za-z][A-Za-z0-9 .&'_]{1,40}?)(?=\s*[-\/]|\s*$|\s{2,}|\.\s)/i);
  if (m) { const n = cleanName(m[1]); if (ok(n)) return titleCase(n); }
  // slash style: "by UPI/PRATHAM KUMAR/123456789012", "UPI/CR/NAME/bank"
  m = t.match(/\bUPI\/(?:P2[AM]\/|CR\/|DR\/|MOB\/)?(?:\d{6,}\/)?([A-Za-z][A-Za-z .&']{1,40}?)\s*\/(?:\d{6,}|[A-Za-z]{2,10}\b|$)/i);
  if (m) { const n = cleanName(m[1]); if (ok(n)) return titleCase(n); }
  // "UPI-123456789012-PRATHAM KUMAR-name@oksbi"
  m = t.match(/\bUPI[-\/]\d{6,}[-\/]([A-Za-z][A-Za-z .&']{1,40}?)\s*[-\/]/i);
  if (m) { const n = cleanName(m[1]); if (ok(n)) return titleCase(n); }
  // labelled person on credits: "Sender: NAME", "Remitter NAME", "Received from NAME", "Credited by NAME", "Payer: NAME"
  m = t.match(/\b(?:sender|remitter|payer|received from|credited by|deposited by|from account of)\s*(?:name)?\s*:?\s*-?\s*([A-Za-z][A-Za-z .&']{1,40}?)(?=\s*(?:[.,;\/(]|\bon\b|\bvia\b|\bref\b|\bupi\b|\bfor\b|\bto\b|\bwith\b|\bdated?\b|$))/i);
  if (m) { const n = cleanName(m[1]); if (ok(n)) return titleCase(n); }
  // labelled field: "To Chandraprabha petroleum RRN 123" / "Merchant: X" / "Payee X"
  m = t.match(/(?:^|[\s.])(?:To|Merchant|Payee|Beneficiary|Paid to|Sent to)\s*:?\s+([A-Za-z][A-Za-z0-9 .&'_-]{1,40}?)\s+(?:RRN|UTR|Ref|UPI Ref|Txn|Transaction ID|Reference)\b/);
  if (m) { const n = cleanName(m[1]); if (ok(n)) return titleCase(n); }
  // to/from VPA handle@bank NAME     (HDFC style)
  m = t.match(/\b(?:to|from|by)\s+(?:VPA\s+)?([A-Za-z0-9._-]+@[A-Za-z0-9]+(?!\.[A-Za-z0-9]))\s*(?:\(([^)]{2,40})\)|([A-Za-z][A-Za-z .&'-]{1,40}?)(?=\s+(?:on|dated?|ref|upi|via|txn|rrn|utr|\.|,|$)|\s*[.,]|$))?/i);
  if (m) {
    const nm = cleanName(m[2] || m[3] || '');
    if (ok(nm)) return titleCase(nm);
    const v = vpaName(m[1]);
    if (v.length >= 2 && !/^\d+$/.test(v)) return titleCase(v);
    if (/^\d{8,}$/.test(m[1].split('@')[0])) return 'UPI ' + m[1].split('@')[0];
    return 'UPI ' + m[1].split('@')[0];
  }
  // trf to NAME Refno / transfer to NAME / paid to NAME / sent to NAME
  m = t.match(/\b(?:trf|transfer(?:red)?|paid|sent|payment)\s+(?:to|at)\s+([A-Za-z][A-Za-z0-9 .&'_-]{1,40})/i);
  if (m) { const n = cleanName(m[1]); if (ok(n)) return titleCase(n); }
  if (credit) {
    const fb = /\b(?:from|by)\s+([A-Za-z][A-Za-z0-9 .&'_-]{1,40})/gi; let fm: RegExpExecArray | null;
    while ((fm = fb.exec(t))) { fb.lastIndex = fm.index + 1; const n = cleanName(fm[1]); if (ok(n) && !/^(?:cash|atm|cheque|clearing|neft|imps|rtgs|upi|transfer|trf|credit|debit)\b/i.test(n)) return titleCase(n); }
  }
  // card spend: "at MERCHANT on", "towards MERCHANT", "Info: MERCHANT"
  m = t.match(/\b(?:at|towards|info:?)\s+([A-Za-z0-9][A-Za-z0-9 .&'_*-]{1,40})/i);
  if (m) { const n = cleanName(m[1].replace(/\*/g, ' ')); if (ok(n)) return titleCase(n); }
  // generic: first "to X" that is not boilerplate
  const kw = /\b(?:to|via|for)\s+([A-Za-z0-9][A-Za-z0-9 .&'_@-]{1,40})/gi;
  let km: RegExpExecArray | null;
  while ((km = kw.exec(t))) {
    const n = cleanName(km[1]);
    if (ok(n)) return titleCase(n);
  }
  return '';
}

/** One short line for lists and details: "Paid ₹250 to Swiggy · 29 Nov 2026". No ref numbers, no boilerplate. */
export function shortDesc(t: { kind: string; amount: number; merchant: string; date: string; orig?: string; source?: string }): string {
  const own = detailText(t);
  if (own) return own;
  return genDesc(t);
}

/** All payment details of the message (amount, card, UPI, date, To, RRN...), with greeting, sign-off, footer, links and HTML removed. */
export function detailText(t: { kind: string; merchant: string; orig?: string }): string {
  if (!t.orig) return '';
  let c = cleanText(t.orig).replace(/\b(rs|inr|no|ref|a\/c|avl|bal)\./gi, '$1');
  // field labels on one line each (flat text from notifications/snippets)
  c = c.replace(/(?<=\d{2,4})\s+(?=To\s+[A-Z])/g, '\n').replace(/\s+(?=(?:Transaction date|Txn date|Date & time|RRN|UTR|UPI Ref(?:erence)?(?: No)?|Ref(?:erence)? (?:No|Number)|Merchant|Payee|Beneficiary|Card (?:no|number)|Available (?:balance|limit)|Avl (?:bal|limit))\b)/g, '\n');
  const END = /\s*(?:\b(?:Best|Warm|Kind|Regards|Thanks|Thank you|Sincerely|Team\s+\w+)\b[,!]?|\bTo talk to us\b|\bDo not share\b|\bNever share\b|\bIf you did not\b|\bIf not (?:you|u)\b|\bNot u\b|\bIf this is not\b|\bIf this wasn'?t you\b|\bNot you\b|\bThis is a system\b|\bDigital safety\b|\bUnsubscribe\b|©|\bAll rights reserved\b|\bFor any (?:queries|assistance)\b|\bCustomer care\b)/i;
  const lines = c.split(/\n+/).map((x) => x.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  const out: string[] = [];
  let started = !lines.some((l) => /(?:rs\.?|inr|₹)\s*[\d,]+/i.test(l));
  for (let ln of lines) {
    if (!started) {
      // skip subject/brand/greeting lines until the one that carries the amount
      const am = ln.match(/(?:rs\.?|inr|₹)\s*[\d,]+/i);
      if (!am) continue;
      // keep from the amount sentence onward (drop "Dear Customer," style lead-in)
      const idx = ln.search(/(?:rs\.?|inr|₹)\s*[\d,]+/i);
      const lead = ln.slice(0, idx).match(/^.*[.!]\s+/);
      if (lead) ln = ln.slice(lead[0].length);
      ln = ln.replace(/^(?:(?:hi|hello|dear)\b[^,]{0,30},\s*)+/i, '');
      started = true;
    }
    const e = ln.search(END);
    if (e === 0) break;
    if (e > 0) { ln = ln.slice(0, e).trim(); if (ln) out.push(ln); break; }
    if (/^(https?:|www\.)/i.test(ln) || /^(?:hi|hello|dear)\b[^.]{0,30},?$/i.test(ln)) continue;
    out.push(ln);
  }
  // the subject line is usually the start of the body sentence: keep only the fuller one
  const uniq = out.filter((l, i) => !out.slice(i + 1).some((m) => l.length > 8 && (m.startsWith(l.replace(/[.\s]+$/, '')) || m === l)));
  let res = uniq.join('\n').replace(/\n{2,}/g, '\n').trim();
  if (!res) return '';
  const generic = /^bank (debit|credit)$/i.test(t.merchant);
  const first = t.merchant.toLowerCase().split(' ')[0];
  if (!generic && first && !res.toLowerCase().includes(first)) res += `\n${t.kind === 'income' ? 'From' : 'To'} ${t.merchant}`;
  return res.length > 600 ? res.slice(0, 597) + '…' : res;
}
function fmtDate(date: string): string {
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [y, mo, d] = date.split('-').map(Number);
  return y ? `${d}-${MON[mo - 1]}-${String(y).slice(2)}` : date;
}
function genDesc(t: { kind: string; amount: number; merchant: string; date: string }): string {
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [y, mo, d] = t.date.split('-').map(Number);
  const ds = y ? `${d} ${MON[mo - 1]} ${y}` : t.date;
  const amt = '₹' + t.amount.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const generic = /^bank (debit|credit)$/i.test(t.merchant);
  const who = generic ? '' : t.merchant;
  if (t.kind === 'income') return `Received ${amt}${who ? ' from ' + who : ''} · ${ds}`;
  return `Paid ${amt}${who ? ' to ' + who : ''} · ${ds}`;
}

/** Fix kind/merchant of items saved by older versions by re-reading their saved original text. */
export function reparseSaved<T extends { kind: any; merchant: string; category: string; orig?: string; source?: string }>(t: T): { item: T; changed: boolean } {
  if (t.source === 'manual' || t.kind === 'transfer' || (t as any).renamed || (t as any).userCat) return { item: t, changed: false };
  if (!t.orig || (t.source !== 'sms' && t.source !== 'email')) {
    return (t.category === 'Other' || t.category === 'Transport') && t.kind === 'expense' && guessCategory(t.merchant, 'expense') === 'Fuel' ? { item: { ...t, category: 'Fuel' }, changed: true } : { item: t, changed: false };
  }
  const p = parseBankSMS(t.orig);
  if (!p) return { item: t, changed: false };
  const old = t.merchant;
  const noisy = /^bank (debit|credit)$/i.test(old) || /^(help|helpline|support|care|customer|sender|remitter|payer|info|alert|note|dear|upi|unknown)\b/i.test(old) || /@|\d{6,}|\bvpa\b/i.test(old) || old.length > 38;
  const kindChanged = p.kind !== t.kind;
  const merchChanged = noisy && p.merchant !== old && !/^bank (debit|credit)$/i.test(p.merchant);
  const fuel = (t.category === 'Other' || t.category === 'Transport') && guessCategory(old, p.kind) === 'Fuel';
  if (fuel && !kindChanged && !merchChanged) return { item: { ...t, category: 'Fuel' }, changed: true };
  if (!kindChanged && !merchChanged) return { item: t, changed: false };
  const item = { ...t, kind: p.kind, merchant: merchChanged ? p.merchant : old };
  if (kindChanged || merchChanged) item.category = guessCategory(item.merchant, p.kind);
  return { item, changed: true };
}

export function guessCategory(merchant: string, kind: 'expense' | 'income'): string {
  if (kind === 'income') {
    if (/salary|payroll|employer/i.test(merchant)) return 'Salary';
    return 'Other Income';
  }
  const m = ' ' + merchant.toLowerCase().replace(/[^a-z0-9&+ ]/g, ' ').replace(/\s+/g, ' ') + ' ';
  // On-device keyword map (free, offline). First match wins; order matters.
  const MAP: [string, RegExp][] = [
    ['Fuel', /petrol|petroleum|\bfuel|diesel|\bcng\b|\blpg\b|filling station|service station|\bpump\b|bharat petroleum|bpcl|hpcl|hindustan petroleum|\bhp\b(?! gas)|indian oil|iocl|indianoil|\bshell\b|nayara|essar|reliance bp|jio-bp|jio bp|energy station|fuels?\b/],
    ['Health', /pharm|medic|medical|chemist|apollo|1mg|netmeds|practo|hospital|clinic|doctor|\bdr\b|dental|diagnos|pathlab|\blab\b|healthcare|wellness|optical|lenskart|physio|gym|fitness|cult fit|cultfit/],
    ['Groceries', /bigbasket|big basket|blinkit|grofers|zepto|instamart|jiomart|dmart|d mart|grocer|kirana|supermarket|super market|reliance fresh|reliance smart|more retail|spencer|nature basket|milk|dairy|amul|mother dairy|vegetable|sabzi|fruit|general store|provision|bazaar|bazar|mart /],
    ['Food & Dining', /swiggy|zomato|eatsure|dominos|domino|pizza|burger|kfc|mcdonald|subway|starbucks|chaayos|chai|tea |cafe|coffee|bakery|biryani|restaurant|restro|dhaba|hotel food|tadka|\bmess\b|canteen|tiffin|bhojanalay|vada pav|pav bhaji|lassi|snacks|kitchen|sweets|haldiram|bikaner|tiffin|mess |canteen|juice|ice cream|icecream|baskin|barbeque|food|dining|eatery|bhojan|thali|paratha|dosa|momo|wow |faasos|behrouz|box8|magicpin/],
    ['Transport', /uber|\bola\b|ola cab|rapido|namma yatri|meru|blu smart|cab |taxi|metro|dmrc|irctc|railway|redbus|abhibus|ksrtc|msrtc|bmtc|best bus|bus |fastag|toll|parking|auto |indigo|air india|vistara|spicejet|akasa|airlines|airways/],
    ['Travel', /makemytrip|goibibo|cleartrip|ixigo|yatra|easemytrip|airbnb|oyo|treebo|fabhotel|\bhotel\b(?!.*(?:tadka|dhaba|veg|restaurant|biryani|food|tiffin|mess|canteen|bhojan))|resort|homestay|hostel|trip|tour|travels/],
    ['Entertainment', /netflix|prime video|hotstar|disney|spotify|gaana|jiosaavn|youtube|zee5|sonyliv|sony liv|bookmyshow|pvr|inox|cinema|movie|steam|playstation|xbox|google play|app store|apple.com|games?\b|dream11|\bmpl\b|gaming/],
    ['Bills & Utilities', /electric|bescom|msedcl|mseb|tata power|adani electricity|torrent power|bijli|gas|mahanagar|indane|hp gas|bharatgas|water|broadband|wifi|act fibernet|jio|airtel|\bvi\b|vodafone|idea|bsnl|recharge|postpaid|prepaid|dth|dish tv|tata play|tatasky|sun direct|rent|maintenance|society|insurance|lic |premium|emi|loan|credit card bill|cred |municipal|property tax|challan/],
    ['Education', /school|college|university|institute|academy|tuition|coaching|course|udemy|coursera|byju|unacademy|physics wallah|vedantu|exam|fees|library|books?\b|stationery|upgrad|skillshare/],
    ['Shopping', /amazon|flipkart|myntra|ajio|meesho|nykaa|tata cliq|snapdeal|croma|reliance digital|vijay sales|decathlon|nike|adidas|puma|zara|h&m|lifestyle|pantaloons|westside|max fashion|shoppers stop|ikea|pepperfry|urban ladder|mall|mobile|electronics|garments|fashion|boutique|footwear|jewel|store|shop|mart/],
    ['Personal', /salon|parlour|parlor|spa|barber|urban company|urbanclap|laundry|dry clean|tailor|gift/],
  ];
  for (const [cat, re] of MAP) if (re.test(m)) return cat;
  return 'Other';
}

export function looksLikeBankSMS(body: string, sender: string): boolean {
  const s = sender.toLowerCase();
  const b = body.toLowerCase();
  if (BANK_HINTS.some((h) => s.includes(h))) return true;
  if (/^[a-z]{2}-[a-z0-9]+(-[a-oq-z])?$/.test(s.trim()) && /rs\.?|inr|₹/.test(b) && /debited|credited|spent|paid|received|withdrawn|sent|deducted|purchase|txn|transaction|upi/.test(b)) return true;
  return /debited|credited|spent|withdrawn|deducted/.test(b) && /rs\.?|inr|₹/.test(b);
}

/** User-chosen SMS senders: an empty list keeps the auto-detect behaviour; a non-empty list reads only those sender ids (substring match, e.g. SBIUPI matches JK-SBIUPI-S). */
export function smsSenderAllowed(sender: string, chosen: string[]): boolean {
  const list = (chosen || []).map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 3);
  if (!list.length) return true;
  const s = (sender || '').toLowerCase();
  return list.some((x) => s.includes(x));
}

export function toReviewItem(p: ParsedTxn, source: 'sms' | 'email' | 'import', existing: Txn[], extra?: { time?: string; orig?: string; origFrom?: string }): ReviewItem {
  const duplicate = existing.some(
    (t) => t.date === p.date && Math.abs(t.amount - p.amount) < 0.01 && t.merchant.toLowerCase() === p.merchant.toLowerCase()
  );
  return {
    id: uid(),
    kind: p.transfer ? 'transfer' : p.kind,
    amount: p.amount,
    merchant: p.merchant,
    category: p.category,
    date: p.date,
    source,
    raw: p.raw,
    time: extra?.time ?? p.time,
    orig: extra?.orig ?? p.orig ?? (source === 'import' ? undefined : p.raw),
    origFrom: extra?.origFrom ?? p.origFrom,
    duplicate,
  };
}

/** CSV import: fuzzy header mapping for date/amount/merchant/category. */
export function parseCSVFile(text: string): ParsedTxn[] {
  const res = Papa.parse<string[]>(text, { skipEmptyLines: true });
  const rows = res.data as string[][];
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.toLowerCase().trim());
  const findCol = (...names: string[]) => {
    for (const n of names) {
      const i = header.findIndex((h) => h.includes(n));
      if (i >= 0) return i;
    }
    return -1;
  };
  const dateCol = findCol('date', 'txn date', 'transaction date');
  const amtCol = findCol('amount', 'debit', 'withdrawal', 'value');
  const descCol = findCol('description', 'narration', 'merchant', 'particulars', 'payee', 'details');
  const typeCol = findCol('type', 'dr/cr', 'debit/credit', 'cr/dr');
  const timeCol = header.findIndex((h) => h === 'time' || h === 'timestamp' || h === 'datetime' || h === 'date time');
  const textCol = header.findIndex((h) => ['email text', 'text', 'snippet', 'original', 'body', 'email', 'message', 'sms'].includes(h));
  const acctCol = header.findIndex((h) => h === 'account' || h === 'from');
  const out: ParsedTxn[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    const amtRaw = (row[amtCol] || '').replace(/[₹,\s]/g, '');
    const amount = parseFloat(amtRaw);
    if (!amount || amount <= 0) continue;
    const merchant = (row[descCol] || 'Statement entry').trim().slice(0, 60) || 'Statement entry';
    const date = normaliseDate((row[dateCol] || '').slice(0, 10)) || normaliseDate(row[dateCol] || '') || todayStr();
    const tm = (timeCol >= 0 ? row[timeCol] : row[dateCol] || '').match(/(\d{1,2}):(\d{2})/);
    let kind: 'expense' | 'income' = 'expense';
    if (typeCol >= 0) {
      const t = (row[typeCol] || '').toLowerCase();
      if (/cr|credit|deposit/.test(t)) kind = 'income';
    }
    out.push({ kind, amount: Math.abs(amount), merchant, category: guessCategory(merchant, kind), date, raw: row.join(' | ').slice(0, 200), time: tm ? `${tm[1].padStart(2, '0')}:${tm[2]}` : undefined, orig: textCol >= 0 && row[textCol] ? row[textCol] : undefined, origFrom: acctCol >= 0 && row[acctCol] ? `Imported · ${row[acctCol]}` : undefined });
  }
  return out;
}

export function normaliseDate(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  // DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD, DD-Mon-YYYY
  let m = t.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) {
    let yr = Number(m[3]);
    if (yr < 100) yr += 2000;
    return `${yr}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = t.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[-\s](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-\s](\d{2,4})$/i);
  if (m) {
    const months: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
    let yr = Number(m[3]);
    if (yr < 100) yr += 2000;
    return `${yr}-${months[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/** Parse an Excel file (first sheet) into transactions. */
export async function parseExcelFile(buf: ArrayBuffer): Promise<ParsedTxn[]> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  const out: ParsedTxn[] = [];
  for (const row of rows) {
    const keys = Object.keys(row);
    const lower = keys.map((k) => k.toLowerCase());
    const pick = (...names: string[]) => {
      for (const n of names) {
        const i = lower.findIndex((k) => k.includes(n));
        if (i >= 0) return String(row[keys[i]] ?? '');
      }
      return '';
    };
    const amtRaw = pick('amount', 'debit', 'withdrawal').replace(/[₹,\s]/g, '');
    const amount = parseFloat(amtRaw);
    if (!amount || amount <= 0) continue;
    const merchant = (pick('description', 'narration', 'merchant', 'particulars', 'payee') || 'Statement entry').slice(0, 60);
    const date = normaliseDate(pick('date')) || todayStr();
    const type = pick('type', 'dr/cr').toLowerCase();
    const kind: 'expense' | 'income' = /cr|credit/.test(type) ? 'income' : 'expense';
    out.push({ kind, amount: Math.abs(amount), merchant, category: guessCategory(merchant, kind), date, raw: JSON.stringify(row).slice(0, 200) });
  }
  return out;
}

/** Parse PDF statement text: lines that contain a date and an amount. */
export function parsePDFText(text: string): ParsedTxn[] {
  const out: ParsedTxn[] = [];
  const lines = text.split(/\n+/);
  for (const line of lines) {
    const date = normaliseDate(line.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}\s(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s\d{2,4})/i)?.[0] || '');
    if (!date) continue;
    const amtMatch = line.match(/(?:rs\.?|inr)?\s*([\d,]{3,}(?:\.\d{2})?)/i);
    if (!amtMatch) continue;
    const amount = parseFloat(amtMatch[1].replace(/,/g, ''));
    if (!amount || amount <= 0 || amount > 100000000) continue;
    const merchant = line
      .replace(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}\s(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s\d{2,4})/gi, '')
      .replace(/(?:rs\.?|inr)?\s*[\d,]+(?:\.\d{2})?/gi, '')
      .replace(/[^A-Za-z0-9 .&'_-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Statement entry';
    const kind: 'expense' | 'income' = /credit|cr\b|received/i.test(line) ? 'income' : 'expense';
    out.push({ kind, amount, merchant, category: guessCategory(merchant, kind), date, raw: line.trim().slice(0, 200) });
  }
  return out;
}

/** Email filter: true only for a COMPLETED debit or credit. Promos, offers, statements, reminders, OTPs, failed or pending payments return a reason string instead. */
export function notTxnReason(text: string): string | null {
  const t = text.replace(/\s+/g, ' ').trim();
  const head = t.slice(0, 400);
  const AMT = '(?:rs\\.?|inr|₹)\\s*[\\d,]+(?:\\.\\d{1,2})?';
  const VERB = '(?:debited|credited|spent|paid|received|withdrawn|deposited|deducted|transferred|refunded|sent|purchased)';
  const strong = new RegExp(`\\b(?:has )?(?:credit|debit)(?:ed)? for\\b[^.]{0,60}${AMT}|\\btxn\\b[^.]{0,25}${AMT}[^.]{0,40}\\bdone\\b|${AMT}[^.]{0,70}\\b${VERB}\\b|\\b${VERB}\\b[^.]{0,70}${AMT}|\\b(?:debited|credited)\\b[^.]{0,40}\\b(?:by|with|for)\\s+[\\d,]+(?:\\.\\d{1,2})?`, 'i').test(t);
  if (!strong) return 'no completed debit/credit with an amount';
  const om = t.search(/\b(?:otp|one[- ]?time (?:password|pin)|verification code)\b/i);
  const v0 = t.search(new RegExp(`\\b${VERB}\\b`, 'i'));
  if (om >= 0 && (v0 < 0 || om < v0)) return 'OTP / security code';
  const vm = t.search(new RegExp(`\\b${VERB}\\b`, 'i'));
  // account evidence: card / account / UPI identifiers next to the amount (rule of thumb: amount + account details + completed verb = real)
  const ev = /\b(?:a\/c|acct?\.?|account|card|xx+\s?\d{3,4}|x{2,}\d{3,4}|\*{2,}\d{3,4}|ending(?: with| in)? \d{3,4}|vpa|upi(?:\s*(?:ref|id|txn|transaction))?|rrn|utr|imps|neft|rtgs|ref(?:erence)?\.?\s*(?:no\.?|number|#|:)?\s*\d{5,}|txn\s*(?:id|no)|transaction (?:id|no))\b/i.test(t);
  const before = (re: RegExp) => { const i = head.search(re); return i >= 0 && vm >= 0 && i < vm; };
  // hard exclusions: never a completed transaction, whatever else the text says
  if (/\b(?:failed|declined|unsuccessful|unable to (?:process|complete)|could not be (?:processed|completed)|not (?:successful|completed)|rejected|cancell?ed|insufficient (?:funds|balance)|reversed? failed)\b/i.test(head)) return 'failed or declined';
  if (/\b(?:will be (?:debited|credited|deducted|charged|processed)|scheduled|upcoming|auto-?pay (?:set|will)|to be debited)\b/i.test(head)) return 'pending or scheduled';
  if (/\b(?:payment due|amount due|due (?:on|by|date)|min(?:imum)? (?:amount )?due|total (?:amount )?due|bill (?:generated|is ready|due)|pay (?:now|before|by)|overdue|requested? (?:money|payment)|payment request|collect request|requests? you)\b/i.test(head) && (!ev || before(/\b(?:payment due|amount due|due (?:on|by|date)|min(?:imum)? (?:amount )?due|total (?:amount )?due|bill (?:generated|is ready|due)|pay (?:now|before|by)|overdue|requested? (?:money|payment)|payment request|collect request|requests? you)\b/i))) return 'bill due or payment request';
  // soft exclusions: only when they come BEFORE the money movement, or there is no account evidence
  if ((before(/\b(?:pending|processing|in progress|initiated|awaiting)\b/i)) || (!ev && /\b(?:pending|processing|in progress|initiated|awaiting)\b/i.test(head))) return 'pending or scheduled';
  if (before(/\b(?:reminder|statement|e-?statement|account statement)\b/i) || (!ev && /\b(?:reminder|statement|e-?statement)\b/i.test(head))) return 'statement or reminder';
  const pm = head.search(/\b(?:offer|offers|win|coupon|voucher|discount|% off|flat \d+|sale|hurry|apply now|pre-?approved|limited (?:time|period)|exclusive|reward points? (?:expire|offer)|earn up to|get up to|cashback up to|upto|save up to|congratulations|lucky|deal)\b/i);
  if (pm >= 0 && ((vm < 0 && !ev) || (vm >= 0 && pm < vm)) && !(ev && /\b(?:debited|credited|spent|paid|withdrawn)\b[^.]{0,20}\b(?:rs\.?|inr|₹)/i.test(head.slice(0, pm + 1)))) return 'promo or offer';
  if (!ev && /\b(?:use code|promo code|coupon code|t&c apply|terms (?:and conditions )?apply)\b/i.test(t)) return 'promo or offer';
  if (!ev && /\bbalance\b/i.test(head) && !/\b(?:debited|credited|spent|paid|received|withdrawn|deducted|sent)\b/i.test(head)) return 'balance only';
  return null;
}

/* ---------- who may create an email transaction: real bank / card / UPI senders only ---------- */
export const BANK_DOMAINS = [
  'sbi.co.in', 'sbicard.com', 'onlinesbi.com', 'sbi.bank.in', 'hdfcbank.com', 'hdfcbank.net', 'hdfc.bank.in', 'icicibank.com', 'icici.bank.in', 'axisbank.com', 'axis.bank.in', 'kotak.com', 'kotak.bank.in', 'kotakbank.com',
  'slice.bank.in', 'sliceit.com', 'yesbank.in', 'yes.bank.in', 'idfcfirstbank.com', 'idfcbank.com', 'indusind.com', 'indusindbank.com', 'pnb.co.in', 'pnbindia.in', 'bankofbaroda.com', 'bankofbaroda.co.in', 'bob.bank.in',
  'canarabank.com', 'canarabank.in', 'unionbankofindia.co.in', 'unionbankofindia.bank.in', 'federalbank.co.in', 'rblbank.com', 'bandhanbank.com', 'aubank.in', 'idbibank.in', 'bankofindia.co.in', 'centralbank.in', 'iob.in',
  'phonepe.com', 'paytm.com', 'paytmbank.com', 'bhimupi.org.in', 'npci.org.in', 'cred.club', 'jupiter.money', 'fi.money', 'onecard.fi', 'amex.com', 'americanexpress.com', 'hsbc.co.in', 'sc.com', 'citi.com', 'dbs.com',
];
const BANK_NAME = /\b(sbi|state bank|hdfc|icici|axis bank|kotak|slice|yes bank|idfc|indusind|pnb|punjab national|bank of baroda|canara|union bank|federal bank|rbl|bandhan|au small|phonepe|paytm|google pay|gpay|bhim|npci|cred|jupiter|onecard|american express|amex|hsbc|standard chartered|citi|dbs|idbi|bank of india)\b/i;
const BANK_PKG = /(phonepe|paisa|paytm|bhim|npci|hdfc|sbi|icici|axis|kotak|slice|yesbank|idfc|indusind|pnb|barodaconnect|canara|unionbank|federal|rbl|bandhan|aubank|cred|jupiter|onecard|amex|hsbc|idbi)/i;
export function senderDomain(from: string): string {
  const m = (from || '').match(/[\w.+-]+@([\w.-]+\.[a-z]{2,})/i);
  return m ? m[1].toLowerCase() : '';
}
/** from: raw From header (address, optionally with a name). extra: domains the user added in the sender list. */
export function trustedMailSender(from: string, extra: string[] = []): boolean {
  const d = senderDomain(from);
  if (!d) return false;
  const list = [...BANK_DOMAINS, ...extra.map((x) => x.toLowerCase().replace(/^.*@/, '').trim()).filter(Boolean)];
  return list.some((x) => d === x || d.endsWith('.' + x));
}
/** Notification source: Gmail notifications only carry the sender NAME as title, bank/UPI apps are known by package. */
export function trustedNotif(source: string, title: string, body: string, extra: string[] = []): boolean {
  const pkg = source.replace(/^notif:/, '');
  if (!/com\.google\.android\.gm|\.gm$/i.test(pkg) && source.startsWith('notif:')) return BANK_PKG.test(pkg);
  const t = `${title || ''}`;
  if (senderDomain(t)) return trustedMailSender(t, extra);
  if (BANK_NAME.test(t) || BANK_NAME.test(body || '') || /\bxx\s?\d{3,4}\b|\bRRN\b|\bUTR\b|\bVPA\b/i.test(body || '')) return true;
  return extra.some((x) => x && t.toLowerCase().includes(x.toLowerCase().split('.')[0]));
}

/** For emails already saved (the sender is not stored): the text must read like a bank / card / UPI alert. */
export function badEmailReason(orig: string, origFrom = ''): string | null {
  const w = notTxnReason(orig);
  if (w) return w;
  if (origFrom.startsWith('Gmail notification')) return null; // cut-off preview: the next Gmail read completes it or drops it
  if (BANK_NAME.test(orig) || /\bxx\s?\d{3,4}\b|[x*]{2,}\d{3,4}\b|\b(?:a\/c|acct|account|card)\b[^.]{0,20}\d{4}\b|\bRRN\b|\bUTR\b|\bVPA\b|@(?:ok|ybl|paytm|upi|axl|ibl|sbi|icici|hdfcbank|okhdfcbank|oksbi|okaxis|slc)\b/i.test(orig)) return null;
  return 'not from a bank / UPI sender';
}
