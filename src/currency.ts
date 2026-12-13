import { getSettings } from './settings';
/* Currency: display currency for the whole app + live rates (free, no key). Rates are cached; a built-in snapshot is the last-resort fallback. */
export interface Cur { code: string; sym: string; name: string; locale: string }
export const CURRENCIES: Cur[] = [
  { code: 'INR', sym: '₹', name: 'Indian Rupee', locale: 'en-IN' },
  { code: 'USD', sym: '$', name: 'US Dollar', locale: 'en-US' },
  { code: 'EUR', sym: '€', name: 'Euro', locale: 'de-DE' },
  { code: 'GBP', sym: '£', name: 'British Pound', locale: 'en-GB' },
  { code: 'AED', sym: 'AED', name: 'UAE Dirham', locale: 'en-AE' },
  { code: 'CNY', sym: '¥', name: 'Chinese Yuan', locale: 'zh-CN' },
  { code: 'JPY', sym: '¥', name: 'Japanese Yen', locale: 'ja-JP' },
  { code: 'AUD', sym: 'A$', name: 'Australian Dollar', locale: 'en-AU' },
  { code: 'CAD', sym: 'C$', name: 'Canadian Dollar', locale: 'en-CA' },
  { code: 'SGD', sym: 'S$', name: 'Singapore Dollar', locale: 'en-SG' },
  { code: 'CHF', sym: 'CHF', name: 'Swiss Franc', locale: 'de-CH' },
  { code: 'SAR', sym: 'SAR', name: 'Saudi Riyal', locale: 'ar-SA' },
  { code: 'NPR', sym: 'Rs', name: 'Nepalese Rupee', locale: 'en-NP' },
  { code: 'BDT', sym: '৳', name: 'Bangladeshi Taka', locale: 'en-BD' },
  { code: 'LKR', sym: 'Rs', name: 'Sri Lankan Rupee', locale: 'en-LK' },
  { code: 'PKR', sym: 'Rs', name: 'Pakistani Rupee', locale: 'en-PK' },
  { code: 'THB', sym: '฿', name: 'Thai Baht', locale: 'th-TH' },
  { code: 'MYR', sym: 'RM', name: 'Malaysian Ringgit', locale: 'ms-MY' },
  { code: 'KRW', sym: '₩', name: 'South Korean Won', locale: 'ko-KR' },
  { code: 'RUB', sym: '₽', name: 'Russian Ruble', locale: 'ru-RU' },
  { code: 'ZAR', sym: 'R', name: 'South African Rand', locale: 'en-ZA' },
  { code: 'BRL', sym: 'R$', name: 'Brazilian Real', locale: 'pt-BR' },
  { code: 'IDR', sym: 'Rp', name: 'Indonesian Rupiah', locale: 'id-ID' },
  { code: 'TRY', sym: '₺', name: 'Turkish Lira', locale: 'tr-TR' },
  { code: 'HKD', sym: 'HK$', name: 'Hong Kong Dollar', locale: 'en-HK' },
  { code: 'NZD', sym: 'NZ$', name: 'New Zealand Dollar', locale: 'en-NZ' },
  { code: 'SEK', sym: 'kr', name: 'Swedish Krona', locale: 'sv-SE' },
  { code: 'NOK', sym: 'kr', name: 'Norwegian Krone', locale: 'nb-NO' },
  { code: 'DKK', sym: 'kr', name: 'Danish Krone', locale: 'da-DK' },
  { code: 'PHP', sym: '₱', name: 'Philippine Peso', locale: 'en-PH' },
  { code: 'VND', sym: '₫', name: 'Vietnamese Dong', locale: 'vi-VN' },
  { code: 'QAR', sym: 'QAR', name: 'Qatari Riyal', locale: 'ar-QA' },
  { code: 'KWD', sym: 'KWD', name: 'Kuwaiti Dinar', locale: 'ar-KW' },
  { code: 'OMR', sym: 'OMR', name: 'Omani Rial', locale: 'ar-OM' },
  { code: 'BHD', sym: 'BHD', name: 'Bahraini Dinar', locale: 'ar-BH' },
  { code: 'EGP', sym: 'E£', name: 'Egyptian Pound', locale: 'ar-EG' },
];
const KEY = 'et_currency';
let current = (() => { try { return localStorage.getItem(KEY) || 'INR'; } catch { return 'INR'; } })();
export const getCurrency = () => current;
export const curInfo = (code = current): Cur => CURRENCIES.find((c) => c.code === code) || CURRENCIES[0];
export const curSym = () => curInfo().sym;
export function setCurrency(code: string) {
  current = code;
  try { localStorage.setItem(KEY, code); } catch { /* ignore */ }
  window.dispatchEvent(new Event('et-currency'));
}
/** Format an amount in the chosen app currency. INR keeps the Indian digit grouping. */
export function formatMoney(n: number, code = current, forceDec = false): string {
  const neg = n < 0;
  if (code === 'INR') {
    const dec = forceDec || getSettings().decimals;
    const paise = Math.round(Math.abs(n) * 100);
    const abs = dec ? Math.floor(paise / 100) : Math.round(Math.abs(n));
    const s = String(abs);
    const last3 = s.slice(-3);
    const rest = s.slice(0, -3);
    const grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    return (neg ? '-₹' : '₹') + (rest ? grouped + ',' + last3 : last3) + (dec ? '.' + String(paise % 100).padStart(2, '0') : '');
  }
  const c = curInfo(code);
  const abs = Math.abs(n);
  let digits = code === 'JPY' || code === 'KRW' || code === 'VND' || code === 'IDR' ? 0 : abs >= 1000 ? 0 : 2;
  if (forceDec && Math.round(abs * 100) % 100 !== 0) digits = 2;
  let body: string;
  try { body = new Intl.NumberFormat(c.locale, { minimumFractionDigits: digits === 2 && Math.round(abs * 100) % 100 === 0 ? 0 : digits, maximumFractionDigits: digits }).format(abs); } catch { body = abs.toFixed(digits); }
  const sym = c.sym.length > 2 ? c.sym + ' ' : c.sym;
  return (neg ? '-' : '') + sym + body;
}

/* ---------- live rates: open.er-api.com (no key), fallback jsdelivr currency-api, cache, built-in snapshot ---------- */
export interface Rates { t: number; rates: Record<string, number>; src: 'live' | 'cached' | 'builtin'; note?: string }
const RK = 'et_rates_v1';
const SNAPSHOT: Record<string, number> = {"USD":1,"INR":93.154575,"EUR":0.914315,"GBP":0.763443,"AED":3.6725,"CNY":6.663913,"JPY":159.541396,"AUD":1.504784,"CAD":1.425061,"SGD":1.29066,"CHF":0.83653,"SAR":3.75,"NPR":149.044238,"BDT":125.030783,"LKR":332.947281,"PKR":276.488833,"THB":33.921018,"MYR":4.122247,"KRW":1334.281525,"RUB":82.184399,"ZAR":17.366992,"BRL":5.542813,"IDR":18341.963701,"TRY":50.794201,"HKD":7.828584,"NZD":1.83006,"SEK":10.261643,"NOK":9.800725,"DKK":6.82285,"PHP":63.801722,"VND":25828.817019,"QAR":3.64,"KWD":0.311722,"OMR":0.384497,"BHD":0.376,"EGP":54.686418};
const SNAPSHOT_DATE = "30 Nov 2026";
export function cachedRates(): Rates {
  try { const c = JSON.parse(localStorage.getItem(RK) || 'null'); if (c && c.rates && c.t) return { t: c.t, rates: c.rates, src: 'cached' }; } catch { /* ignore */ }
  return { t: 0, rates: SNAPSHOT, src: 'builtin', note: 'Built-in rates from ' + SNAPSHOT_DATE + ' (UTC). Connect to the internet to refresh.' };
}
async function getJSON(url: string, ms = 12000): Promise<any> {
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } finally { clearTimeout(tm); }
}
/** Fetch fresh rates (base USD). Never throws: on failure returns the cached or built-in rates. */
export async function loadRates(force = false): Promise<Rates> {
  const c = cachedRates();
  if (!force && c.src === 'cached' && Date.now() - c.t < 3600000) return c;
  try {
    const j = await getJSON('https://open.er-api.com/v6/latest/USD');
    if (j?.result === 'success' && j.rates?.INR) { const o = { t: Date.now(), rates: j.rates as Record<string, number> }; localStorage.setItem(RK, JSON.stringify(o)); return { ...o, src: 'live' }; }
  } catch { /* try the second source */ }
  try {
    const j = await getJSON('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json');
    const rates: Record<string, number> = {};
    for (const [k, v] of Object.entries(j?.usd || {})) if (/^[a-z]{3}$/.test(k) && typeof v === 'number') rates[k.toUpperCase()] = v as number;
    if (rates.INR) { rates.USD = 1; const o = { t: Date.now(), rates }; localStorage.setItem(RK, JSON.stringify(o)); return { ...o, src: 'live' }; }
  } catch { /* offline */ }
  return { ...c, note: c.src === 'builtin' ? c.note : 'Offline: showing the last saved rates.' };
}
export function convert(amount: number, from: string, to: string, r: Rates): number | null {
  const a = r.rates[from], b = r.rates[to];
  if (!a || !b) return null;
  return (amount / a) * b;
}
