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
  const amount = t.match(/Deposit\s*amount\s*:?\s*(?:INR|₹|Rs\.?)\s*([\d,]+(?:\.\d+)?)/i);
  const start = t.match(/(?:Deposit\s*value\s*(?:date)?|TERM\s*DEPOSIT\s*ACCOUNT\s*on)\s*:?\s*([\d]{2}[-/][\d]{2}[-/][\d]{4})/i);
  const maturity = t.match(/Maturity\s*date\s*:?\s*([\d]{2}[-/][\d]{2}[-/][\d]{4})/i);
  const maturityAmt = t.match(/Maturity\s*amount\s*:?\s*(?:INR|₹|Rs\.?)\s*([\d,]+(?:\.\d+)?)/i);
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

  /* mutual funds: one holding per scheme, units summed from every allotment */
  const mfMap = new Map<string, InvLot[]>();
  for (const l of state.lots || []) {
    if (l.kind !== 'mf') continue;
    const k = normScheme(l.name);
    const arr = mfMap.get(k) || [];
    arr.push(l);
    mfMap.set(k, arr);
  }
  const mf: Holding[] = [];
  mfMap.forEach((lots, k) => {
    const units = lots.reduce((s, l) => s + l.units, 0);
    const investedP = lots.reduce((s, l) => s + l.amountP, 0);
    const price = state.prices['MF:' + k];
    const valueP = holdingValueP(units, price);
    if (valueP == null) unpriced++;
    mf.push({
      key: 'MF:' + k,
      kind: 'mf',
      name: lots[0].name,
      sub: `${lots.length} instalment${lots.length === 1 ? '' : 's'}`,
      units,
      investedP,
      valueP,
      priceDate: price?.d,
      priceSrc: price?.s,
      gainP: valueP == null ? null : valueP - investedP,
      gainPct: valueP == null ? null : pct(valueP - investedP, investedP),
    });
  });
  rows.push(makeRow('mf', 'Mutual funds', mf));

  /* stocks and ETFs: per symbol when the demat statement is readable, otherwise Dhan's printed class total */
  const eq: Holding[] = [];
  const eqMap = new Map<string, InvLot[]>();
  for (const l of state.lots || []) {
    if (l.kind === 'mf') continue;
    const k = (l.symbol || l.name).toUpperCase();
    const arr = eqMap.get(k) || [];
    arr.push(l);
    eqMap.set(k, arr);
  }
  eqMap.forEach((lots, sym) => {
    const units = lots.reduce((s, l) => s + l.units, 0);
    const investedP = lots.reduce((s, l) => s + l.amountP, 0);
    const price = state.prices['EQ:' + sym];
    const valueP = holdingValueP(units, price);
    if (valueP == null) unpriced++;
    eq.push({
      key: 'EQ:' + sym,
      kind: 'eq',
      name: sym,
      sub: lots[0].name !== sym ? lots[0].name : undefined,
      units,
      investedP,
      valueP,
      priceDate: price?.d,
      priceSrc: price?.s,
      gainP: valueP == null ? null : valueP - investedP,
      gainPct: valueP == null ? null : pct(valueP - investedP, investedP),
    });
  });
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
      note: 'Per-symbol detail needs PAN once',
    });
  }
  rows.push(makeRow('eq', 'Stocks & ETFs', eq));

  /* fixed deposits */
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

  /* NPS */
  const nps: Holding[] = [];
  if (state.nps && (state.nps.valueP || state.nps.investedP)) {
    const valP = state.nps.valueP || state.nps.investedP || 0;
    const invP = state.nps.investedP || valP;
    nps.push({
      key: 'NPS',
      kind: 'nps',
      name: 'NPS',
      sub: [state.nps.pran ? 'PRAN ' + state.nps.pran : '', 'entered by you'].filter(Boolean).join(' · '),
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

  /* gold and everything else the user adds by hand */
  const gold: Holding[] = [];
  const other: Holding[] = [];
  for (const m of state.manual || []) {
    let valueP: number | null = m.currentP ?? null;
    let src = 'entered by you';
    let date = m.asOf;
    if (m.type === 'gold' && m.grams && m.rateP) {
      valueP = Math.round(m.grams * m.rateP);
      src = 'rate';
      date = m.asOf || today;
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

  const asOn = [state.snap ? 'Dhan ' + state.snap.at : '', state.navAt ? 'NAV ' + state.navAt : ''].filter(Boolean).join(' · ');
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

export const INVEST_SENDERS = ['no-reply@dhan.co', 'statements@dhan.co', 'dhan.co', 'sbmbank.co.in', 'invescomf@kfintech.com', 'nps-statements@mailer.proteantech.in'];

export function isInvestMail(from: string, subject: string): boolean {
  const f = (from || '').toLowerCase();
  const s = (subject || '').toLowerCase();
  if (f.indexOf('dhan.co') >= 0) return /units allotted|weekly portfolio/.test(s);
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
