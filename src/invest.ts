/* Investments: parsers, holdings and valuation.
   Pure functions only - no network, no React, no Capacitor - so every rule here is unit tested against
   the user's real mails and PDFs (see tests/invest.test.ts).
   Money is integer paise everywhere in this file; the screen converts to rupees only for display. */

export type InvKind = 'mf' | 'etf' | 'stock';

export interface InvLot {
  id: string;
  kind: InvKind;
  name: string;
  symbol?: string;
  units: number;
  amountP: number;
  nav?: number;
  date: string;
  folio?: string;
  isin?: string;
  src: string;
}

export interface InvFd {
  id: string;
  bank: string;
  no: string;
  principalP: number;
  rate: number;
  start: string;
  maturity: string;
  maturityP?: number;
  src: string;
}

export type ManualType = 'gold' | 'ppf' | 'rd' | 'nsc' | 'cash' | 'other';

export interface InvManual {
  id: string;
  name: string;
  type: ManualType;
  investedP: number;
  currentP?: number;
  grams?: number;
  purity?: '22K' | '24K';
  rateP?: number; // per gram, paise
  rate?: number; // % a year, for display only
  asOf?: string;
  note?: string;
}

export interface InvPrice {
  p: number; // paise per unit / per gram
  d: string; // yyyy-mm-dd of the price
  s: string; // where it came from
}

/* One demat line from the CDSL statement: what he actually holds, by ISIN. */
export type DematKind = 'etf' | 'stock' | 'bond';

export interface InvDemat {
  isin: string;
  name: string;
  kind: DematKind;
  units: number;
  priceP?: number; // CDSL's own market price on asOn
  valueP?: number; // CDSL's own value on asOn
  sym?: string; // NSE symbol, once looked up
  asOn: string;
}

/* One mutual fund scheme from the CDSL statement: units, money put in, and the statement's valuation. */
export interface InvMfH {
  isin: string;
  name: string;
  srcName?: string; // official AMFI scheme name, once matched
  units: number;
  investedP: number;
  valueP?: number;
  asOn: string;
}

export interface InvSnapshot {
  at: string;
  investedP: number;
  currentP: number;
  stocksP: number;
  stocksPct: number;
  etfsP: number;
  etfsPct: number;
  mfP: number;
  mfPct: number;
}

export interface InvState {
  v: 1;
  lots: InvLot[];
  fds: InvFd[];
  manual: InvManual[];
  nps?: { pran?: string; valueP?: number; investedP?: number; asOf?: string };
  snap?: InvSnapshot;
  prices: Record<string, InvPrice>;
  navAt?: string;
  lastRun?: string;
  lastMsg?: string;
  pan?: string;
  pdfPass?: string;
  needPass?: boolean;
  needPan?: boolean;
  lockedBanks?: string[];
  demat?: InvDemat[];
  mfH?: InvMfH[];
  casAt?: string;
  casMsg?: string;
  casMsgId?: string;
  lastSteps?: string[];
  symMap?: Record<string, string>;
  goldRate?: InvPrice;
}

export const emptyInvest = (): InvState => ({ v: 1, lots: [], fds: [], manual: [], prices: {} });

/* ---------------- small helpers ---------------- */

const MONEY = /(?:₹|Rs\.?|INR)\s*/i;

export function normSpace(s: string): string {
  return String(s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

export function num(s: string | undefined | null): number {
  if (s == null) return NaN;
  return parseFloat(String(s).replace(/,/g, '').replace(/[^\d.\-]/g, ''));
}

export function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/** "Invesco India Flexi Cap Fund Direct Growth" and AMFI's "Invesco India Flexi Cap Fund;Direct Plan;Growth"
    become the same key: lowercase, the word plan dropped, everything non-alphanumeric removed. */
export function normScheme(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/\bplan\b/g, ' ')
    .replace(/\b(direct|regular)\s*$/g, (m) => ' ' + m.trim() + ' ')
    .replace(/[^a-z0-9]/g, '');
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "21-12-2026" and AMFI's "21-Dec-2026" both become 2026-12-21. */
function ddmmyyyyToIso(s: string): string {
  const t = String(s || '').trim();
  let m = t.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/(\d{1,2})[\s-]([A-Za-z]{3,})[\s-](\d{4})/);
  if (m) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    if (mo > 0) return `${m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return '';
}

export function isoToday(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysBetween(a: string, b: string): number {
  const t1 = Date.parse(a + 'T00:00:00Z');
  const t2 = Date.parse(b + 'T00:00:00Z');
  if (!isFinite(t1) || !isFinite(t2)) return 0;
  return Math.round((t2 - t1) / 86400000);
}

/* ---------------- Dhan weekly portfolio mail ----------------
   Real body (19 Dec 2026), whitespace collapsed:
   "Overall P&L ₹907 (7.65%) Investment Current Value ₹ 11,862 ₹ 12,769 Stocks ₹ 0.00 0.00% ETFs ₹ 7,255.36 2.75% Mutual Funds ₹ 5,513.95 14.85%"
   The numbers printed are: total invested, total current value, then each class's current value and its
   gain percentage. Per-class invested is not printed, so it is derived from the printed pair and marked so. */
export function parseDhanSnapshot(body: string, at: string): InvSnapshot | null {
  const t = normSpace(body);
  const pair = t.match(new RegExp('Investment\\s*Current\\s*Value\\s*' + MONEY.source + '([\\d,]+(?:\\.\\d+)?)\\s*' + MONEY.source + '([\\d,]+(?:\\.\\d+)?)', 'i'));
  if (!pair) return null;
  const investedP = toPaise(num(pair[1]));
  const currentP = toPaise(num(pair[2]));
  if (!isFinite(investedP) || !isFinite(currentP)) return null;
  const cls = (label: string) => {
    const m = t.match(new RegExp(label + '\\s*' + MONEY.source + '([\\d,]+(?:\\.\\d+)?)\\s*(-?[\\d.]+)\\s*%', 'i'));
    if (!m) return { p: 0, pct: 0 };
    return { p: toPaise(num(m[1])), pct: num(m[2]) };
  };
  const st = cls('Stocks?');
  const et = cls('ETFs?');
  const mf = cls('Mutual\\s+Funds?');
  return { at, investedP, currentP, stocksP: st.p, stocksPct: st.pct, etfsP: et.p, etfsPct: et.pct, mfP: mf.p, mfPct: mf.pct };
}

/** invested implied by a printed value and gain percentage: value / (1 + pct/100). */
export function investedFromPct(valueP: number, pct: number): number {
  const f = 1 + (isFinite(pct) ? pct : 0) / 100;
  if (!isFinite(f) || f === 0) return valueP;
  return Math.round(valueP / f);
}

/* ---------------- Dhan "MF units allotted" mail ----------------
   "Scheme Name Invesco India Flexi Cap Fund Direct Growth Invested Amount: ₹ 200.00 Units Allotted: 8.9560
    NAV: 22.3300 Folio Number: 31047889914 Status: Portfolio Updated" */
export function parseDhanAllotment(body: string, dateIso: string, src = 'Dhan mail'): InvLot | null {
  const t = normSpace(body);
  const scheme = t.match(/Scheme\s*Name\s+(.+?)\s+Invested\s*Amount/i);
  const amount = t.match(/Invested\s*Amount\s*:?\s*(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i);
  const units = t.match(/Units\s*Allotted\s*:?\s*([\d,]+(?:\.\d+)?)/i);
  const nav = t.match(/\bNAV\s*:?\s*([\d,]+(?:\.\d+)?)/i);
  const folio = t.match(/Folio\s*Number\s*:?\s*([\w-]+)/i);
  if (!scheme || !units) return null;
  const u = num(units[1]);
  const amt = amount ? toPaise(num(amount[1])) : Math.round(u * num(nav?.[1] || '0') * 100);
  if (!isFinite(u) || u <= 0 || !isFinite(amt) || amt <= 0) return null;
  const name = normSpace(scheme[1]);
  return {
    id: `mf|${normScheme(name)}|${dateIso}|${u}`,
    kind: 'mf',
    name,
    units: u,
    amountP: amt,
    nav: nav ? num(nav[1]) : undefined,
    date: dateIso,
    folio: folio ? folio[1] : undefined,
    src,
  };
}

/* ---------------- AMFI NAVAll ----------------
   "149763;INF205KA1494;-;Invesco India Flexi Cap Fund;Direct Plan;Growth;22.58;21-Dec-2026" */
export interface AmfiRow {
  code: number;
  isin: string;
  name: string;
  plan: string;
  option: string;
  nav: number;
  date: string;
  key: string;
}

export function parseAmfi(text: string): AmfiRow[] {
  const out: AmfiRow[] = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line || line.indexOf(';') < 0) continue;
    const f = line.split(';');
    if (f.length < 8) continue;
    const code = parseInt(f[0], 10);
    const nav = num(f[6]);
    if (!isFinite(code) || !isFinite(nav) || nav <= 0) continue;
    const name = normSpace(f[3]);
    out.push({ code, isin: (f[1] || '').trim(), name, plan: normSpace(f[4]), option: normSpace(f[5]), nav, date: ddmmyyyyToIso(f[7]) || normSpace(f[7]), key: normScheme(name + ' ' + f[4] + ' ' + f[5]) });
  }
  return out;
}

/** Words of a scheme name, for comparing "LIC MF Gold ETF FoF" with AMFI's "LIC MF Gold ETF Fund of Fund". */
export function tokensOf(s: string): Set<string> {
  const stop = new Set(['plan', 'option', 'fund', 'funds', 'of', 'the', 'scheme']);
  return new Set(
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((t) => t.length > 1 && !stop.has(t))
  );
}

/** Find the AMFI row for a holding name. Exact normalised match wins, then containment, then token overlap.
    A regular-plan row never beats a direct-plan row when the holding says Direct. */
export function matchAmfi(holdingName: string, rows: AmfiRow[]): AmfiRow | null {
  const want = normScheme(holdingName);
  if (!want) return null;
  const wantsDirect = /direct/i.test(holdingName);
  const wantsGrowth = /growth/i.test(holdingName);
  const ok = (r: AmfiRow) => (!wantsDirect || /direct/i.test(r.plan)) && (!wantsGrowth || /growth/i.test(r.option));
  const a = tokensOf(holdingName);
  let best: AmfiRow | null = null;
  let bestScore = 0;
  for (const r of rows) {
    if (!ok(r)) continue;
    let score = 0;
    if (r.key === want) score = 1000;
    else if (r.key.indexOf(want) >= 0 || want.indexOf(r.key) >= 0) score = 500 + Math.min(want.length, r.key.length);
    else {
      const b = tokensOf(r.name + ' ' + r.plan + ' ' + r.option);
      if (!a.size) continue;
      let hit = 0;
      a.forEach((t) => { if (b.has(t)) hit++; });
      const share = hit / a.size;
      if (share >= 0.75) score = Math.round(share * 400);
    }
    if (score > bestScore) { bestScore = score; best = r; }
  }
  return bestScore >= 300 ? best : null;
}

/* ---------------- NSE bhavcopy ----------------
   SYMBOL,SERIES,DATE1,PREV_CLOSE,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,LAST_PRICE,CLOSE_PRICE,AVG_PRICE,... */
export function parseBhavcopy(csv: string): { by: Record<string, number>; date: string } {
  const by: Record<string, number> = {};
  let date = '';
  const lines = String(csv || '').split(/\r?\n/);
  if (!lines.length) return { by, date };
  const head = lines[0].split(',').map((h) => h.trim().toUpperCase());
  const iSym = head.indexOf('SYMBOL');
  const iSer = head.indexOf('SERIES');
  const iClose = head.indexOf('CLOSE_PRICE');
  const iDate = head.indexOf('DATE1');
  if (iSym < 0 || iClose < 0) return { by, date };
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    if (f.length <= iClose) continue;
    const ser = iSer >= 0 ? f[iSer].trim().toUpperCase() : 'EQ';
    if (ser !== 'EQ' && ser !== 'BE') continue;
    const close = num(f[iClose]);
    if (!isFinite(close) || close <= 0) continue;
    by[f[iSym].trim().toUpperCase()] = toPaise(close);
    if (!date && iDate >= 0) {
      const m = f[iDate].trim().match(/(\d{2})-([A-Za-z]{3})-(\d{4})/);
      if (m) {
        const mo = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase()) + 1;
        if (mo > 0) date = `${m[3]}-${String(mo).padStart(2, '0')}-${m[1]}`;
      }
    }
  }
  return { by, date };
}

/* ---------------- Yahoo chart ----------------
   {"chart":{"result":[{"meta":{"regularMarketPrice":1235.0,...}}]}} */
export function parseYahoo(json: any): number {
  try {
    const r = json?.chart?.result?.[0];
    const p = r?.meta?.regularMarketPrice;
    return isFinite(p) && p > 0 ? toPaise(p) : 0;
  } catch {
    return 0;
  }
}

/* ---------------- NPS Trust NAV file ----------------
   ID  DATE OF NAV  PFM NAME  SCHEME ID  SCHEME NAME  NAV VALUE  (tab separated) */
export function parseNpsNav(tsv: string): { by: Record<string, { nav: number; date: string }>; date: string } {
  const by: Record<string, { nav: number; date: string }> = {};
  let date = '';
  const lines = String(tsv || '').split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split('\t');
    if (f.length < 6) continue;
    const id = f[3].trim().toUpperCase();
    const nav = num(f[5]);
    if (!id || !isFinite(nav) || nav <= 0) continue;
    const d = (f[1] || '').trim().slice(0, 10);
    by[id] = { nav, date: d };
    if (!date) date = d;
  }
  return { by, date };
}

/* ---------------- Fixed deposit receipt (bank PDF text) ----------------
   Real SBM receipt text, whitespace collapsed:
   "Confirmation of receipt for TERM DEPOSIT ACCOUNT on 20-08-2026: ... Deposit no. : 20012522051570
    Interest rate per annum : 6.5% ... Deposit amount : INR 5357.00 Deposit value date : 20-08-2026
    Deposit term : 0 Months 390 Days Maturity date : 14-09-2027 Maturity amount : INR 5739.23" */
export function parseFdText(text: string, bank: string, src = 'Bank mail'): InvFd | null {
  const t = normSpace(text);
  const no = t.match(/Deposit\s*(?:no\.?|number)\s*:?\s*([0-9]{6,})/i);
  const rate = t.match(/Interest\s*rate\s*per\s*annum\s*:?\s*([\d.]+)\s*%/i);
  /* the label and the number often land on different lines ("Deposit" ... "amount" ... "INR 5357.00"),
     so "amount" is optional and the currency symbol is the anchor */
  const amount = t.match(/Deposit\s*(?:amount)?\s*:?\s*(?:INR|₹|Rs\.?)\s*([\d,]+(?:\.\d+)?)/i);
  const start = t.match(/(?:Deposit\s*value\s*(?:date)?|TERM\s*DEPOSIT\s*ACCOUNT\s*on)\s*:?\s*([\d]{2}[-/][\d]{2}[-/][\d]{4})/i);
  const maturity = t.match(/Maturity\s*date\s*:?\s*([\d]{2}[-/][\d]{2}[-/][\d]{4})/i);
  const maturityAmt = t.match(/Maturity\s*(?:amount)?\s*:?\s*(?:INR|₹|Rs\.?)\s*([\d,]+(?:\.\d+)?)/i);
  if (!amount || !maturity) return null;
  const principalP = toPaise(num(amount[1]));
  if (!isFinite(principalP) || principalP <= 0) return null;
  return {
    id: `fd|${bank}|${no ? no[1] : principalP + '|' + (maturity[1] || '')}`,
    bank,
    no: no ? no[1] : '',
    principalP,
    rate: rate ? num(rate[1]) : 0,
    start: start ? ddmmyyyyToIso(start[1]) : '',
    maturity: ddmmyyyyToIso(maturity[1]),
    maturityP: maturityAmt ? toPaise(num(maturityAmt[1])) : undefined,
    src,
  };
}

/** Value of a deposit today: principal plus interest compounded quarterly up to today, simple for the stub.
    Capped at the printed maturity value so it never reads higher than what the bank will pay. */
export function fdValueP(fd: InvFd, today: string): number {
  if (!fd.rate || !fd.start) return fd.principalP;
  const end = fd.maturity && fd.maturity < today ? fd.maturity : today;
  const days = Math.max(0, daysBetween(fd.start, end));
  const total = Math.max(1, daysBetween(fd.start, fd.maturity || today));
  const quarters = Math.floor(days / 91.25);
  const stubDays = days - quarters * 91.25;
  let v = fd.principalP * Math.pow(1 + fd.rate / 400, quarters) * (1 + (fd.rate / 100) * (stubDays / 365));
  if (fd.maturityP && days >= total) v = fd.maturityP;
  if (fd.maturityP) v = Math.min(v, Math.max(fd.maturityP, fd.principalP));
  return Math.round(v);
}

/* ---------------- CDSL Consolidated Account Statement (CAS) -------------
   This is the file that actually lists every holding, by ISIN. The mail says the password is the PAN in
   capitals. Two tables are read:
   1. "HOLDING STATEMENT AS ON dd-mm-yyyy" - the CDSL and NSDL demat accounts: units, market price and
      value for each ISIN. This is where the per-symbol ETF and stock rows come from.
   2. "MUTUAL FUND UNITS HELD AS ON dd-mm-yyyy" - units, NAV, money invested and valuation per scheme.
   pdfText() gives one visual line per printed row, so the ISIN and its numbers share a line and the
   security name wraps onto the lines just above and below it. Numbers are matched by the printed
   arithmetic (units x price = value), which holds on both the CDSL and the NSDL table. */

const CAS_ISIN = /\b([A-Z]{2}[A-Z0-9]{9}[0-9])\b/;
const CAS_HEADER = /ISIN|Security|Market|Price|Value|Face|Pledge|Current|Frozen|\bBal\b|Free|Setup|Remat|Locked|Pending|Central Depository|CONSOLIDATED|Summary|DP Name|STATEMENT|Scheme Name|Folio|Closing|Cumulative|Average|Commission|Unreal|\bTER\b|Units|NAV|Invested|Valuation|Portfolio|HOLDING|Page \d+ of|Regular Direct|terms - in|\bAmount\b|\bINR\b|A Wing|Lower Parel|CIN/i;

function casNums(s: string): number[] {
  const out: number[] = [];
  for (const t of String(s || '').split(/\s+/)) {
    if (!/^-?[\d,]*\.?\d+$/.test(t)) continue;
    const v = num(t);
    if (isFinite(v)) out.push(v);
  }
  return out;
}

function casClean(raw: string): string {
  let s = normSpace(raw);
  const hash = s.lastIndexOf('#');
  if (hash >= 0) s = s.slice(hash + 1);
  /* a scheme's own code ("02T - ", "IFD1 - ") marks where its name starts; anything before it is the
     tail of the row above */
  const marks = Array.from(s.matchAll(/\b(?!ARN\b|DIRECT\b|INR\b|TER\b|RS\b)[A-Z0-9]{2,5}\s*-\s+/g));
  if (marks.length) {
    const first = marks[0];
    s = s.slice((first.index || 0) + first[0].length);
    const second = s.match(/\s(?!ARN\b|DIRECT\b|INR\b|TER\b|RS\b)[A-Z0-9]{2,5}\s*-\s+/);
    if (second && second.index != null) s = s.slice(0, second.index);
  }
  s = s.replace(/\bARN\s*-?/gi, ' ').replace(/\bDIRECT\b/g, ' ');
  s = s.replace(/^[A-Z0-9]{2,5}\s*-\s*/, '');
  s = s.replace(/^.*?\bMF\s*-\s*/i, '');
  s = s.replace(/\s*-\s*$/, '');
  return normSpace(s);
}

/** Words before an ISIN on its line, with folio numbers and dashes dropped. */
export function casBefore(line: string, isin: string): string {
  const i = line.indexOf(isin);
  const head = i > 0 ? line.slice(0, i) : '';
  return normSpace(head.split(/\s+/).filter((t) => /[A-Za-z]/.test(t)).join(' '));
}

/** Words right after an ISIN on its line, up to the first number: the rest of a wrapped security name. */
export function casAfter(line: string, isin: string): string {
  const i = line.indexOf(isin);
  const rest = i >= 0 ? line.slice(i + isin.length) : '';
  const out: string[] = [];
  for (const t of rest.trim().split(/\s+/)) {
    if (!t || t === '--' || /\d/.test(t)) break;
    out.push(t);
  }
  return normSpace(out.join(' '));
}

/** The name of a holding, taken from the lines that wrap around its row: the start of it sits before the
    ISIN, the middle after it, and the rest on the line above or below. A bond keeps its issuer and coupon. */
export function casName(lines: string[], i: number, before: string, after: string): string {
  const NOISE = /^(arn|direct|inr|ter|rs|gr|₹|-|--|\(|\)|%|\.)+$/i;
  const filler = (l: string) => !l || l.split(/\s+/).every((t) => !/[A-Za-z]/.test(t) || NOISE.test(t));
  const nameish = (l: string) => !!l && /[A-Za-z]{3}/.test(l) && !CAS_HEADER.test(l) && !CAS_ISIN.test(l);
  const plain = (l: string) => nameish(l) && casNums(l).length <= 1;
  const prev: string[] = [];
  for (const j of [i - 1, i - 2, i - 3]) {
    const l = lines[j];
    if (filler(l)) continue;
    if (!nameish(l)) break;
    prev.unshift(l);
  }
  const next: string[] = [];
  for (const j of [i + 1, i + 2]) {
    const l = lines[j];
    if (filler(l)) continue;
    if (!plain(l)) break;
    next.push(l);
    break;
  }
  const near = [...prev, before, after, ...next, lines[i + 1]].join(' ');
  if (/NCD|BOND|DEBENTURE|\bSEC\b/i.test(near)) {
    const bondPrev: string[] = [];
    for (const j of [i - 1, i - 2, i - 3, i - 4]) {
      const l = lines[j];
      if (filler(l)) continue;
      if (!nameish(l)) break;
      bondPrev.unshift(l);
    }
    const bondNext: string[] = [];
    for (const j of [i + 1, i + 2, i + 3]) {
      const l = lines[j];
      if (filler(l)) continue;
      if (!plain(l)) break;
      bondNext.push(l);
    }
    const raw = normSpace([...bondPrev, before, after, ...bondNext].join(' '));
    const hash = raw.lastIndexOf('#');
    let issuer = normSpace(hash >= 0 ? raw.slice(0, hash) : raw.replace(/\bNCD\b[\s\S]*$/i, ''));
    /* the issuer name wraps above the coupon line, so the row above can leak in: keep the name that ends
       the block ("... LTD", "... LIMITED") and drop anything before it */
    if (/\b(LTD|LIMITED|PVT|FINANCE|CAPITAL)\.?$/i.test(issuer)) {
      const w = issuer.split(' ');
      if (w.length > 3) issuer = w.slice(-3).join(' ');
    }
    const coupon = raw.match(/(\d+(?:\.\d+)?)\s*%/);
    if (issuer) return normSpace(`${issuer}${coupon ? ' ' + coupon[1] + '%' : ''} NCD`);
  }
  return casClean([...prev, before, after, ...next].join(' '));
}

export function dematKindOf(name: string, isin: string): DematKind {
  if (/ETF/i.test(name)) return 'etf';
  if (/NCD|BOND|DEBENTURE|\bSEC\b|SR\s+[IVX]+/i.test(name)) return 'bond';
  if (/^IN[EF]/.test(isin) && /^INF/.test(isin)) return 'etf';
  return 'stock';
}

/** units, price and value of one demat row: the last two numbers are price and value, and the units are
    the number that makes units x price = value. */
function dematRow(nums: number[]): { units: number; priceP?: number; valueP?: number } | null {
  if (nums.length < 2) return null;
  const value = nums[nums.length - 1];
  const price = nums[nums.length - 2];
  if (!(price > 0)) return null;
  let units = 0;
  if (value > 0) {
    for (let i = nums.length - 3; i >= 0; i--) {
      const t = nums[i];
      if (t > 0 && Math.abs(t * price - value) <= Math.max(1, value * 0.01)) { units = t; break; }
    }
  }
  return { units, priceP: toPaise(price), valueP: toPaise(value) };
}

/** units, NAV, invested and valuation of one scheme row: four numbers in a row where units x NAV = value. */
function mfRow(nums: number[]): { units: number; nav: number; investedP: number; valueP: number } | null {
  for (let i = 0; i + 3 < nums.length; i++) {
    const u = nums[i];
    const nav = nums[i + 1];
    const inv = nums[i + 2];
    const val = nums[i + 3];
    if (!(u > 0) || !(nav > 0) || !(inv > 0) || !(val > 0)) continue;
    if (Math.abs(u * nav - val) <= Math.max(1, val * 0.01)) return { units: u, nav, investedP: toPaise(inv), valueP: toPaise(val) };
  }
  return null;
}

export interface CasResult {
  asOn: string;
  demat: InvDemat[];
  mf: InvMfH[];
  dematValueP: number;
  mfValueP: number;
}

/** A mail attachment is a PDF when its declared type says so, or when its file name ends in .pdf.
    CDSL sends the statement as "bin" and some banks as application/octet-stream, so the name decides too. */
export function isPdfPart(mime: string, name: string): boolean {
  const m = String(mime || '').toLowerCase().trim();
  if (m === 'application/pdf' || m === 'application/x-pdf') return true;
  return /\.pdf$/i.test(String(name || '').trim());
}

/** Read a CDSL CAS. Returns null when the text is not a CAS (or the password was wrong and it came out empty). */
export function parseCas(text: string): CasResult | null {
  const t = String(text || '');
  if (!/CONSOLIDATED ACCOUNT STATEMENT|HOLDING STATEMENT/i.test(t)) return null;
  const lines = t.split(/\r?\n/).map((l) => normSpace(l));
  const dm = t.match(/HOLDING STATEMENT AS ON\s+(\d{2})-(\d{2})-(\d{4})/i);
  const asOn = dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : '';
  const demat: InvDemat[] = [];
  const mf: InvMfH[] = [];
  let mode: 'none' | 'hold' | 'mf' = 'none';
  const seenD = new Set<string>();
  const seenM = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/HOLDING STATEMENT AS ON/i.test(l)) { mode = 'hold'; continue; }
    if (/MUTUAL FUND UNITS HELD AS ON/i.test(l)) { mode = 'mf'; continue; }
    if (/^Portfolio Value/i.test(l) || /^Grand Total/i.test(l) || /Load Structures/i.test(l)) { mode = 'none'; continue; }
    if (mode === 'none') continue;
    const m = l.match(CAS_ISIN);
    if (!m) continue;
    const isin = m[1];
    const nums = casNums(l.replace(CAS_ISIN, ' '));
    if (mode === 'hold') {
      const r = dematRow(nums);
      if (!r || seenD.has(isin)) continue;
      seenD.add(isin);
      const name = casName(lines, i, casBefore(l, isin), casAfter(l, isin));
      demat.push({ isin, name, kind: dematKindOf(name, isin), units: r.units, priceP: r.priceP, valueP: r.valueP, asOn });
    } else {
      const r = mfRow(nums);
      if (!r || seenM.has(isin)) continue;
      seenM.add(isin);
      const name = casName(lines, i, casBefore(l, isin), casAfter(l, isin));
      mf.push({ isin, name, units: r.units, investedP: r.investedP, valueP: r.valueP, asOn });
    }
  }
  if (!demat.length && !mf.length) return null;
  const dematValueP = demat.reduce((s, d) => s + (d.valueP || 0), 0);
  const mfValueP = mf.reduce((s, d) => s + (d.valueP || 0), 0);
  return { asOn, demat, mf, dematValueP, mfValueP };
}

/** AMFI row for an ISIN: the direct growth line of a scheme is the one that carries its ISIN. */
export function matchAmfiByIsin(isin: string, rows: AmfiRow[]): AmfiRow | null {
  const want = String(isin || '').toUpperCase();
  if (!want) return null;
  for (const r of rows) if (r.isin.toUpperCase() === want) return r;
  return null;
}

/* ---------------- XIRR ---------------- */

export function xirr(flows: { d: string; v: number }[]): number | null {
  const f = flows.filter((x) => isFinite(x.v) && x.v !== 0 && !!Date.parse(x.d + 'T00:00:00Z'));
  if (f.length < 2) return null;
  if (!f.some((x) => x.v < 0) || !f.some((x) => x.v > 0)) return null;
  const t0 = Date.parse(f[0].d + 'T00:00:00Z');
  const yrs = (d: string) => (Date.parse(d + 'T00:00:00Z') - t0) / (365 * 86400000);
  const npv = (r: number) => f.reduce((s, x) => s + x.v / Math.pow(1 + r, yrs(x.d)), 0);
  let lo = -0.9999;
  let hi = 10;
  let flo = npv(lo);
  let fhi = npv(hi);
  if (!isFinite(flo) || !isFinite(fhi) || flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-6) return mid;
    if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}

/* ---------------- valuation ---------------- */

export type RowKind = 'mf' | 'eq' | 'fd' | 'nps' | 'gold' | 'other';

export interface Holding {
  key: string;
  kind: RowKind;
  name: string;
  sub?: string;
  units?: number;
  investedP: number;
  valueP: number | null;
  priceDate?: string;
  priceSrc?: string;
  gainP: number | null;
  gainPct: number | null;
  approx?: boolean; // value derived from a printed total, not from a per-unit price
  note?: string;
}

export interface InvRow {
  kind: RowKind;
  label: string;
  investedP: number;
  valueP: number | null;
  gainP: number | null;
  gainPct: number | null;
  holdings: Holding[];
}

export interface InvSummary {
  investedP: number;
  valueP: number;
  gainP: number;
  gainPct: number;
  partial: boolean;
  unpriced: number;
  rows: InvRow[];
  asOn: string;
  xirrPct: number | null;
}

function pct(gainP: number, investedP: number): number | null {
  if (!investedP) return null;
  return (gainP / investedP) * 100;
}

export function holdingValueP(units: number, price: InvPrice | undefined): number | null {
  if (!price || !isFinite(price.p) || price.p <= 0) return null;
  return Math.round(units * price.p);
}

export function summarize(state: InvState, today = isoToday()): InvSummary {
  const rows: InvRow[] = [];
  let unpriced = 0;
  const casAt = state.casAt || '';

  /* ---------- mutual funds ----------
     The CDSL statement gives each scheme's units, money invested and valuation as on its date. Allotment
     mails dated after the statement add to that scheme; with no statement at all they are the only source. */
  const mf: Holding[] = [];
  const mfByIsin = new Map<string, Holding>();
  for (const h of state.mfH || []) {
    const key = 'MF:' + (h.isin || normScheme(h.name));
    const price = state.prices[key];
    const live = holdingValueP(h.units, price);
    const valueP = live == null ? h.valueP ?? null : live;
    if (valueP == null) unpriced++;
    const holding: Holding = {
      key,
      kind: 'mf',
      name: h.srcName || h.name,
      sub: `${h.units} units${h.asOn ? ' · as on ' + h.asOn : ''}`,
      units: h.units,
      investedP: h.investedP,
      valueP,
      priceDate: price?.d || h.asOn,
      priceSrc: price?.s || 'CDSL NAV',
      gainP: valueP == null ? null : valueP - h.investedP,
      gainPct: valueP == null ? null : pct(valueP - h.investedP, h.investedP),
    };
    mf.push(holding);
    if (h.isin) mfByIsin.set(h.isin.toUpperCase(), holding);
  }
  const lotMap = new Map<string, InvLot[]>();
  const priceKeyOf = new Map<string, string>();
  for (const l of state.lots || []) {
    if (l.kind !== 'mf') continue;
    const pk = l.isin || normScheme(l.name);
    const k = pk.toUpperCase();
    const arr = lotMap.get(k) || [];
    arr.push(l);
    lotMap.set(k, arr);
    priceKeyOf.set(k, pk);
  }
  const mfByName = new Map<string, Holding>();
  for (const h of mf) mfByName.set(normScheme(h.name), h);
  lotMap.forEach((lots, k) => {
    const base = mfByIsin.get(k) || mfByName.get(normScheme(lots[0].name));
    const fresh = casAt ? lots.filter((l) => l.date > casAt) : lots;
    const units = fresh.reduce((s, l) => s + l.units, 0);
    const investedP = fresh.reduce((s, l) => s + l.amountP, 0);
    if (!units && !investedP) return;
    const price = state.prices['MF:' + (priceKeyOf.get(k) || k)] || state.prices['MF:' + k];
    if (base) {
      const totalUnits = Math.round((base.units || 0) * 10000 + units * 10000) / 10000;
      const live = holdingValueP(totalUnits, price);
      const valueP = live == null ? base.valueP ?? null : live;
      base.units = totalUnits;
      base.investedP += investedP;
      base.valueP = valueP;
      base.gainP = valueP == null ? null : valueP - base.investedP;
      base.gainPct = valueP == null ? null : pct(valueP - base.investedP, base.investedP);
      base.note = `CDSL statement ${casAt || ''} + ${fresh.length} nayi allotment${fresh.length === 1 ? '' : 's'}`.trim();
      return;
    }
    const live = holdingValueP(units, price);
    if (live == null) unpriced++;
    mf.push({
      key: 'MF:' + k,
      kind: 'mf',
      name: lots[0].name,
      sub: `${lots.length} instalment${lots.length === 1 ? '' : 's'}`,
      units,
      investedP,
      valueP: live,
      priceDate: price?.d,
      priceSrc: price?.s,
      gainP: live == null ? null : live - investedP,
      gainPct: live == null ? null : pct(live - investedP, investedP),
    });
  });
  rows.push(makeRow('mf', 'Mutual funds', mf));

  /* ---------- stocks and ETFs ----------
     Per symbol from the CDSL statement when it has been read; otherwise Dhan's printed class total. */
  const eq: Holding[] = [];
  const other: Holding[] = [];
  for (const d of state.demat || []) {
    if (!d.units) continue;
    const sym = d.sym || state.symMap?.[d.isin];
    const price = sym ? state.prices['EQ:' + sym] : undefined;
    const live = price && price.p > 0 ? Math.round(d.units * price.p) : null;
    const valueP = live == null ? d.valueP ?? null : live;
    const investedP = d.valueP != null && d.valueP > 0 ? d.valueP : 0;
    const h: Holding = {
      key: 'D:' + d.isin,
      kind: d.kind === 'bond' ? 'other' : 'eq',
      name: d.name || sym || d.isin,
      sub: [d.kind === 'bond' ? 'Bond' : d.kind === 'etf' ? 'ETF' : 'Stock', sym || '', `${d.units} units`, d.asOn ? 'as on ' + d.asOn : ''].filter(Boolean).join(' · '),
      units: d.units,
      investedP,
      valueP,
      priceDate: live != null ? price?.d : d.asOn,
      priceSrc: live != null ? price?.s : 'CDSL price',
      gainP: null,
      gainPct: null,
      note: d.kind === 'bond'
        ? 'Bond ka price live nahi milta, CDSL ka value dikha rahe hain'
        : `Kharidne ka rate CDSL statement mein nahi hota, isliye ${d.asOn} ki value ko invested maana hai`,
    };
    if (valueP == null) unpriced++;
    if (d.kind === 'bond') other.push(h);
    else eq.push(h);
  }
  if (!eq.length) {
    const lots = (state.lots || []).filter((l) => l.kind !== 'mf' && l.symbol);
    const bySym = new Map<string, InvLot[]>();
    for (const l of lots) {
      const k = (l.symbol as string).toUpperCase();
      const arr = bySym.get(k) || [];
      arr.push(l);
      bySym.set(k, arr);
    }
    bySym.forEach((ls, sym) => {
      const units = ls.reduce((s, l) => s + l.units, 0);
      const investedP = ls.reduce((s, l) => s + l.amountP, 0);
      const price = state.prices['EQ:' + sym];
      const valueP = holdingValueP(units, price);
      if (valueP == null) unpriced++;
      eq.push({
        key: 'EQ:' + sym, kind: 'eq', name: sym, sub: `${units} units`, units, investedP, valueP,
        priceDate: price?.d, priceSrc: price?.s,
        gainP: valueP == null ? null : valueP - investedP,
        gainPct: valueP == null ? null : pct(valueP - investedP, investedP),
      });
    });
  }
  if (!eq.length && state.snap && state.snap.etfsP + state.snap.stocksP > 0) {
    const valP = state.snap.etfsP + state.snap.stocksP;
    const invP = investedFromPct(state.snap.etfsP, state.snap.etfsPct) + investedFromPct(state.snap.stocksP, state.snap.stocksPct);
    eq.push({
      key: 'EQ:*',
      kind: 'eq',
      name: 'Stocks & ETFs (combined)',
      sub: 'Dhan total',
      investedP: invP,
      valueP: valP,
      priceDate: state.snap.at,
      priceSrc: 'Dhan mail',
      gainP: valP - invP,
      gainPct: pct(valP - invP, invP),
      approx: true,
      note: 'Per-symbol detail ke liye CDSL statement chahiye (PAN)',
    });
  }
  rows.push(makeRow('eq', 'Stocks & ETFs', eq));

  /* ---------- fixed deposits ---------- */
  const fd: Holding[] = (state.fds || []).map((f) => {
    const valueP = fdValueP(f, today);
    return {
      key: f.id,
      kind: 'fd' as RowKind,
      name: `${f.bank} FD`,
      sub: [f.no, f.rate ? f.rate + '%' : '', f.maturity ? 'matures ' + f.maturity : ''].filter(Boolean).join(' · '),
      investedP: f.principalP,
      valueP,
      priceDate: today,
      priceSrc: 'interest to today',
      gainP: valueP - f.principalP,
      gainPct: pct(valueP - f.principalP, f.principalP),
    };
  });
  rows.push(makeRow('fd', 'Fixed deposits', fd));

  /* ---------- NPS ---------- */
  const nps: Holding[] = [];
  if (state.nps && (state.nps.valueP || state.nps.investedP)) {
    const valP = state.nps.valueP || state.nps.investedP || 0;
    const invP = state.nps.investedP || valP;
    nps.push({
      key: 'NPS',
      kind: 'nps',
      name: 'NPS',
      sub: [state.nps.pran ? 'PRAN ' + state.nps.pran : '', 'tumne daala'].filter(Boolean).join(' · '),
      investedP: invP,
      valueP: valP,
      priceDate: state.nps.asOf,
      priceSrc: 'manual',
      gainP: valP - invP,
      gainPct: pct(valP - invP, invP),
      approx: true,
    });
  }
  rows.push(makeRow('nps', 'NPS', nps));

  /* ---------- gold and everything else the user adds by hand ---------- */
  const gold: Holding[] = [];
  for (const m of state.manual || []) {
    let valueP: number | null = m.currentP ?? null;
    let src = 'tumne daala';
    let date = m.asOf;
    if (valueP == null && m.grams && m.rateP) {
      valueP = Math.round(m.grams * m.rateP);
      src = 'rate';
      date = m.asOf || today;
    }
    if (valueP == null && m.type === 'gold' && m.grams && state.goldRate) {
      const f = m.purity === '22K' ? 0.916 : 1;
      valueP = Math.round(m.grams * state.goldRate.p * f);
      src = 'gold rate (ETF se andaza)';
      date = state.goldRate.d;
    }
    const h: Holding = {
      key: m.id,
      kind: m.type === 'gold' ? 'gold' : 'other',
      name: m.name,
      sub: m.type === 'gold' && m.grams ? `${m.grams} g${m.purity ? ' ' + m.purity : ''}` : m.type.toUpperCase(),
      units: m.grams,
      investedP: m.investedP,
      valueP,
      priceDate: date,
      priceSrc: src,
      gainP: valueP == null ? null : valueP - m.investedP,
      gainPct: valueP == null ? null : pct(valueP - m.investedP, m.investedP),
      approx: m.type !== 'gold',
      note: valueP == null ? 'Iska value nahi mila — current value daal do' : undefined,
    };
    if (valueP == null) unpriced++;
    if (m.type === 'gold') gold.push(h);
    else other.push(h);
  }
  rows.push(makeRow('gold', 'Gold', gold));
  rows.push(makeRow('other', 'Other', other));

  /* totals: a holding with no price counts at what was put in, and the total says so */
  let investedP = 0;
  let valueP = 0;
  for (const r of rows) {
    for (const h of r.holdings) {
      investedP += h.investedP;
      valueP += h.valueP == null ? h.investedP : h.valueP;
    }
  }
  const gainP = valueP - investedP;

  /* XIRR from dated purchases to today's value, when the dates are real */
  const flows: { d: string; v: number }[] = [];
  for (const l of state.lots || []) if (l.date) flows.push({ d: l.date, v: -l.amountP / 100 });
  for (const f of state.fds || []) if (f.start) flows.push({ d: f.start, v: -f.principalP / 100 });
  flows.push({ d: today, v: valueP / 100 });
  const rate = flows.length >= 3 ? xirr(flows) : null;

  const asOn = [state.snap ? 'Dhan ' + state.snap.at : '', state.casAt ? 'CDSL ' + state.casAt : state.navAt ? 'NAV ' + state.navAt : ''].filter(Boolean).join(' · ');
  return { investedP, valueP, gainP, gainPct: pct(gainP, investedP), partial: unpriced > 0, unpriced, rows, asOn, xirrPct: rate == null ? null : rate * 100 };
}

function makeRow(kind: RowKind, label: string, holdings: Holding[]): InvRow {
  const investedP = holdings.reduce((s, h) => s + h.investedP, 0);
  const known = holdings.filter((h) => h.valueP != null);
  const valueP = known.length ? holdings.reduce((s, h) => s + (h.valueP == null ? h.investedP : h.valueP), 0) : null;
  const gainP = valueP == null ? null : valueP - investedP;
  return { kind, label, investedP, valueP, gainP, gainPct: gainP == null ? null : pct(gainP, investedP), holdings };
}

/* ---------------- mail classification ---------------- */

export const INVEST_SENDERS = ['no-reply@dhan.co', 'statements@dhan.co', 'dhan.co', 'sbmbank.co.in', 'invescomf@kfintech.com', 'nps-statements@mailer.proteantech.in', 'ecas@cdslstatement.com'];

/** How old a CDSL statement may be before the screen says the units can have moved. */
export function casStaleDays(asOn: string, today = isoToday()): number {
  if (!asOn) return 999;
  return daysBetween(asOn, today);
}

export function isInvestMail(from: string, subject: string): boolean {
  const f = (from || '').toLowerCase();
  const s = (subject || '').toLowerCase();
  if (f.indexOf('cdslstatement.com') >= 0) return /consolidated account statement/.test(s);
  if (f.indexOf('dhan.co') >= 0) return /units allotted|weekly portfolio|statement of funds/.test(s);
  if (/fixed deposit (e-)?receipt|fd receipt|term deposit receipt/.test(s)) return true;
  if (f.indexOf('kfintech.com') >= 0 && /sip confirmation/.test(s)) return true;
  return false;
}

export function mergeLots(old: InvLot[], add: InvLot[]): InvLot[] {
  const seen = new Set(old.map((l) => l.id));
  const out = old.slice();
  for (const l of add) if (!seen.has(l.id)) { seen.add(l.id); out.push(l); }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

export function mergeFds(old: InvFd[], add: InvFd[]): InvFd[] {
  const byId = new Map(old.map((f) => [f.id, f]));
  for (const f of add) byId.set(f.id, { ...byId.get(f.id), ...f });
  return Array.from(byId.values());
}
