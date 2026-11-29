import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { ReviewItem, Txn } from './types';
import { uid, todayStr } from './store';

export interface ParsedTxn {
  kind: 'expense' | 'income';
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
  'gpay', 'google pay', 'bhim', 'upi', 'visa', 'mastercard', 'rupay', 'sbm',
];

/** Parse an Indian bank SMS into a transaction. Returns null if it is not a money SMS. */
export function parseBankSMS(body: string): ParsedTxn | null {
  const text = body.replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  const isMoney = /debited|credited|spent|paid|received|withdrawn|deposited|txn|transaction|upi|neft|imps/.test(lower);
  if (!isMoney) return null;

  // Amount: Rs. 1,234.56 / INR 1234 / Rs 1234
  const amtMatch = text.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!amtMatch) return null;
  const amount = parseFloat(amtMatch[1].replace(/,/g, ''));
  if (!amount || amount <= 0) return null;

  const isCredit = /credited|received|deposited|refund|\bcr\b/.test(lower) && !/debited|spent|withdrawn|purchase/.test(lower);
  const kind: 'expense' | 'income' = isCredit ? 'income' : 'expense';

  // Merchant: after "at", "to", "via", "towards", "for", "from"
  let merchant = '';
  const STOP = /^(your|you|the|a|an|my|our|this|that|account|a\/c|ac|bank|card|credit|debit|sbi|rs|inr|date|dated|ref|upi|txn|transaction|information|info|details|any|further|more|us|customer|contact|call|branch)\b/i;
  const tidy = (x: string) => x
    .replace(/^(vpa|upi)\s+/i, '')
    .replace(/@\S*/, '')
    .replace(/\s*\b(on|dated?|ref|upi|txn|a\/c|bal|avl|available|via|using|from|towards|for)\b.*/i, '')
    .replace(/[^A-Za-z0-9 .&'_-]/g, '')
    .trim();
  const kw = /\b(at|to|via|towards|for)\s+([A-Za-z0-9][A-Za-z0-9 .&'_@-]{1,40})/gi;
  let km: RegExpExecArray | null;
  while ((km = kw.exec(text))) {
    if (STOP.test(km[2].trim())) { kw.lastIndex = km.index + km[1].length; continue; }
    const c = tidy(km[2]);
    if (c.length >= 2) { merchant = c; break; }
  }
  if (!merchant) {
    const m2 = text.match(/(?:from)\s+([A-Za-z0-9][A-Za-z0-9 .&'_-]{1,40})/i);
    if (m2) merchant = m2[1].replace(/\s*(on|dated?|ref|upi|txn|a\/c|bal|avl|available).*/i, '').trim();
  }
  if (!merchant) merchant = isCredit ? 'Bank credit' : 'Bank debit';

  // Date: 29-Nov-26 / 29/11/2026 / 29 Nov 2026
  let date = todayStr();
  const dm = text.match(/(\d{1,2})[-\/](\d{1,2}|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-\/](\d{2,4})/i);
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

  return { kind, amount, merchant: merchant.slice(0, 60), category: guessCategory(merchant, kind), date, raw: text };
}

export function guessCategory(merchant: string, kind: 'expense' | 'income'): string {
  if (kind === 'income') {
    if (/salary|payroll|employer/i.test(merchant)) return 'Salary';
    return 'Other Income';
  }
  const m = ' ' + merchant.toLowerCase().replace(/[^a-z0-9&+ ]/g, ' ').replace(/\s+/g, ' ') + ' ';
  // On-device keyword map (free, offline). First match wins; order matters.
  const MAP: [string, RegExp][] = [
    ['Health', /pharm|medic|chemist|apollo|1mg|netmeds|practo|hospital|clinic|doctor|\bdr\b|dental|diagnos|pathlab|\blab\b|healthcare|wellness|optical|lenskart|physio|gym|fitness|cult fit|cultfit/],
    ['Groceries', /bigbasket|big basket|blinkit|grofers|zepto|instamart|jiomart|dmart|d mart|grocer|kirana|supermarket|super market|reliance fresh|reliance smart|more retail|spencer|nature basket|milk|dairy|amul|mother dairy|vegetable|sabzi|fruit|general store|provision|mart /],
    ['Food & Dining', /swiggy|zomato|eatsure|dominos|domino|pizza|burger|kfc|mcdonald|subway|starbucks|chaayos|chai|tea |cafe|coffee|bakery|biryani|restaurant|restro|dhaba|kitchen|sweets|haldiram|bikaner|tiffin|mess |canteen|juice|ice cream|icecream|baskin|barbeque|food|dining|eatery|bhojan|thali|paratha|dosa|momo|wow |faasos|behrouz|box8|magicpin/],
    ['Transport', /uber|\bola\b|ola cab|rapido|namma yatri|meru|blu smart|cab |taxi|metro|dmrc|irctc|railway|redbus|abhibus|ksrtc|msrtc|bmtc|best bus|bus |fastag|toll|parking|petrol|diesel|fuel|bharat petroleum|bpcl|hpcl|hindustan petroleum|indian oil|iocl|shell |nayara|auto |indigo|air india|vistara|spicejet|akasa|airlines|airways/],
    ['Travel', /makemytrip|goibibo|cleartrip|ixigo|yatra|easemytrip|airbnb|oyo|treebo|fabhotel|hotel|resort|homestay|hostel|trip|tour|travels/],
    ['Entertainment', /netflix|prime video|hotstar|disney|spotify|gaana|jiosaavn|youtube|zee5|sonyliv|sony liv|bookmyshow|pvr|inox|cinema|movie|steam|playstation|xbox|google play|app store|apple.com|games?\b|dream11|mpl|gaming/],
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
  if (/^[a-z]{2}-[a-z]+$/.test(s) && /rs\.?|inr|₹|debited|credited/.test(b)) return true;
  return /debited|credited/.test(b) && /rs\.?|inr|₹/.test(b);
}

export function toReviewItem(p: ParsedTxn, source: 'sms' | 'email' | 'import', existing: Txn[], extra?: { time?: string; orig?: string; origFrom?: string }): ReviewItem {
  const duplicate = existing.some(
    (t) => t.date === p.date && Math.abs(t.amount - p.amount) < 0.01 && t.merchant.toLowerCase() === p.merchant.toLowerCase()
  );
  return {
    id: uid(),
    kind: p.kind,
    amount: p.amount,
    merchant: p.merchant,
    category: p.category,
    date: p.date,
    source,
    raw: p.raw,
    time: extra?.time ?? p.time,
    orig: extra?.orig ?? p.orig,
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
export function parseExcelFile(buf: ArrayBuffer): ParsedTxn[] {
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
