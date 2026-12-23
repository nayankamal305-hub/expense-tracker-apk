// Invest tab: every parser and the valuation rules, run against the user's real mails, PDFs and price files.
// Run with: npm test  (bundles with esbuild, runs with node, no extra packages)
import {
  emptyInvest,
  investedFromPct,
  matchAmfi,
  mergeLots,
  normScheme,
  parseAmfi,
  parseBhavcopy,
  parseDhanAllotment,
  parseDhanSnapshot,
  parseFdText,
  isPdfPart,
  parseCas,
  parseNpsNav,
  parseYahoo,
  fdValueP,
  summarize,
  xirr,
  InvLot,
  InvState,
} from '../src/invest';

let pass = 0;
let fail = 0;
function check(ok: boolean, label: string, extra?: any) {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra === undefined ? '' : ' -> ' + JSON.stringify(extra)}`);
}
const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;

/* ---------- 1. Dhan weekly portfolio snapshot: the real body of the 19 Dec 2026 mail ---------- */
const SNAP = `Weekly Portfolio Snapshot. 📊
Hey Kamal
Thank you for trusting Dhan with your Investing & Trading
journey. Here is a quick
snapshot of your Portfolio as well as Market Summary for you:
Overall P&L
₹907
(7.65%)
Investment Current Value
₹ 11,862 ₹ 12,769
Stocks ₹
0.00 0.00%
ETFs ₹
7,255.36 2.75%
Mutual Funds ₹
5,513.95 14.85%
View Portfolio on Dhan
Key Indices
Nifty 50 25,728.56 -0.78%
`;
{
  const s = parseDhanSnapshot(SNAP, '2026-12-19');
  check(!!s, 'snapshot parses');
  check(s?.investedP === 1186200, 'snapshot invested 11862', s?.investedP);
  check(s?.currentP === 1276900, 'snapshot current 12769', s?.currentP);
  check(s?.etfsP === 725536, 'snapshot ETFs 7255.36', s?.etfsP);
  check(s?.mfP === 551395, 'snapshot MF 5513.95', s?.mfP);
  check(s?.stocksP === 0, 'snapshot stocks 0', s?.stocksP);
  check(s?.mfPct === 14.85 && s?.etfsPct === 2.75, 'snapshot percentages', [s?.etfsPct, s?.mfPct]);
  check(parseDhanSnapshot('nothing here', '2026-12-19') === null, 'snapshot: unrelated mail gives null');
  const etfInv = investedFromPct(725536, 2.75);
  check(near(etfInv, 706118, 200), 'ETF invested derived from printed 2.75%', etfInv);
}

/* ---------- 2. Dhan units-allotted mail: real body ---------- */
const ALLOT = `Mutual Funds Units are Allotted
Hey
Kamal 👋
Investing is great, let's keep going with it! Your recent investment in Invesco India Flexi Cap Fund Direct Growth was successful. Here are the allotment details:
Scheme Name Invesco India Flexi Cap Fund Direct Growth
Invested Amount: ₹ 200.00
Units Allotted: 8.9560
NAV: 22.3300
Folio Number: 31047889914
Status: Portfolio Updated
View Portfolio
Let's stay invested, and build wealth for the long-term with Mutual Funds. Thank you for your trust in us.
`;
const ALLOT_LARGE = `Mutual Funds Units are Allotted
Hey
Kamal 👋
Scheme Name Invesco India Largecap Fund Direct Growth
Invested Amount: ₹ 200.00
Units Allotted: 2.1200
NAV: 94.3300
Folio Number: 31047889914
Status: Portfolio Updated
`;
{
  const lot = parseDhanAllotment(ALLOT, '2026-12-08');
  check(!!lot, 'allotment parses');
  check(lot?.units === 8.956, 'allotment units 8.956', lot?.units);
  check(lot?.amountP === 20000, 'allotment amount Rs 200', lot?.amountP);
  check(lot?.nav === 22.33, 'allotment NAV 22.33', lot?.nav);
  check(lot?.folio === '31047889914', 'allotment folio', lot?.folio);
  check(lot?.name === 'Invesco India Flexi Cap Fund Direct Growth', 'allotment scheme name', lot?.name);
  check(lot?.kind === 'mf', 'allotment kind mf');
  const again = parseDhanAllotment(ALLOT, '2026-12-08');
  check(!!lot && !!again && lot.id === again.id, 'allotment id is stable (no duplicate on re-read)');
  const merged = mergeLots([lot as InvLot], [again as InvLot]);
  check(merged.length === 1, 'same allotment read twice stays one lot', merged.length);
  check(parseDhanAllotment('no details here', '2026-12-08') === null, 'allotment: junk gives null');
}

/* ---------- 3. SBM FD receipt: text extracted from his real PDF ---------- */
const FD = `MR.KAMAL NAYAN
Address : SO RANJEET KUMAR GRAMLAXMAN BIGHA, PSPARAIYA LACHHUMAN BIGHA , GAYA - 824209,
Ph no: +917033167496
Confirmation of receipt for TERM DEPOSIT ACCOUNT on 20-08-2026:
Customer ID no.
: R009282192
PAN no.
: XXXXXX126Q
Nature of deposit
: FD (TD ZET MAGNET)
Deposit no.
: 20012522051570
Interest rate per annum
: 6.5%
Interest pay-out frequency
: On Maturity
Mode of operations
: SELF
Deposit
amount
: INR 5357.00
Deposit value : 20-08-2026
date
Deposit term : 0 Months 390
Days
Maturity date : 14-09-2027
Maturity
amount
: INR 5739.23
`;
{
  const fd = parseFdText(FD, 'SBMBANK', 'Bank mail');
  check(!!fd, 'FD receipt parses');
  check(fd?.no === '20012522051570', 'FD deposit number', fd?.no);
  check(fd?.principalP === 535700, 'FD principal 5357', fd?.principalP);
  check(fd?.rate === 6.5, 'FD rate 6.5%', fd?.rate);
  check(fd?.start === '2026-08-20', 'FD start date', fd?.start);
  check(fd?.maturity === '2027-09-14', 'FD maturity date', fd?.maturity);
  check(fd?.maturityP === 573923, 'FD maturity value 5739.23', fd?.maturityP);
  const v = fdValueP(fd!, '2026-12-22');
  check(v > 535700 && v < 573923, 'FD value today between principal and maturity', v);
  check(near(v, 547600, 3000), 'FD value today ~5476 (quarterly compounding)', v);
  const atMaturity = fdValueP(fd!, '2027-09-14');
  check(atMaturity === 573923, 'FD value on maturity equals printed maturity amount', atMaturity);
  check(parseFdText('no fd here', 'X') === null, 'FD: junk gives null');
}

/* ---------- 4. AMFI NAVAll: real lines ---------- */
const AMFI = `Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date

Open Ended Schemes(Equity Scheme - Flexi Cap Fund)
149763;INF205KA1494;-;Invesco India Flexi Cap Fund;Direct Plan;Growth;22.58;21-Dec-2026
149765;INF205KA1486;INF205KA1502;Invesco India Flexi Cap Fund;Direct Plan;IDCW;20.21;21-Dec-2026
149766;INF205KA1460;-;Invesco India Flexi Cap Fund;Regular Plan;Growth;21.02;21-Dec-2026
149764;INF205KA1452;INF205KA1478;Invesco India Flexi Cap Fund;Regular Plan;IDCW;18.69;21-Dec-2026
`;
{
  const rows = parseAmfi(AMFI);
  check(rows.length === 4, 'AMFI: 4 scheme rows parsed', rows.length);
  check(rows[0].code === 149763 && rows[0].nav === 22.58, 'AMFI: first row code and NAV', [rows[0]?.code, rows[0]?.nav]);
  check(rows[0].date === '2026-12-21', 'AMFI: date converted to iso', rows[0]?.date);
  const hit = matchAmfi('Invesco India Flexi Cap Fund Direct Growth', rows);
  check(hit?.code === 149763, 'AMFI match: Direct Growth picked, not Regular', hit?.code);
  const large = matchAmfi('Invesco India Largecap Fund Direct Growth', [
    { code: 1, isin: '', name: 'Invesco India Large Cap Fund', plan: 'Direct Plan', option: 'Growth', nav: 94.33, date: '2026-12-21', key: normScheme('Invesco India Large Cap Fund Direct Plan Growth') },
    { code: 2, isin: '', name: 'Invesco India Large Cap Fund', plan: 'Regular Plan', option: 'Growth', nav: 90.1, date: '2026-12-21', key: normScheme('Invesco India Large Cap Fund Regular Plan Growth') },
  ]);
  check(large?.code === 1, 'AMFI match: "Largecap" one word matches "Large Cap"', large?.code);
  const fof = matchAmfi('LIC MF Gold ETF FoF Fund Direct - Growth', [
    { code: 151974, isin: 'INF397L01BU4', name: 'LIC MF Gold ETF Fund of Fund', plan: 'Direct Plan', option: 'Growth', nav: 33.8965, date: '2026-12-21', key: normScheme('LIC MF Gold ETF Fund of Fund Direct Plan Growth') },
    { code: 151973, isin: 'INF397L01992', name: 'LIC MF Gold ETF Fund of Fund', plan: 'Regular Plan', option: 'Growth', nav: 32.0168, date: '2026-12-21', key: normScheme('LIC MF Gold ETF Fund of Fund Regular Plan Growth') },
  ]);
  check(fof?.code === 151974, 'AMFI match: "FoF" matches "Fund of Fund", Direct over Regular', fof?.code);
  check(matchAmfi('Some Fund Nobody Has', rows) === null, 'AMFI match: unknown fund gives null');
}

/* ---------- 5. NSE bhavcopy: real header and rows ---------- */
const BH = `SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER
20MICRONS, EQ, 18-Dec-2026, 167.92, 167.97, 172.06, 166.12, 167.00, 167.58, 167.92, 22159, 37.21, 1146, 11774, 53.13
RELIANCE, EQ, 18-Dec-2026, 1244.00, 1247.90, 1261.00, 1239.20, 1246.00, 1246.00, 1251.48, 14151721, 177105.79, 158907, 8375506, 59.18
`;
{
  const b = parseBhavcopy(BH);
  check(b.by.RELIANCE === 124600, 'bhavcopy: RELIANCE close 1246', b.by.RELIANCE);
  check(b.by['20MICRONS'] === 16758, 'bhavcopy: 20MICRONS close 167.58', b.by['20MICRONS']);
  check(b.date === '2026-12-18', 'bhavcopy: date parsed from DATE1', b.date);
  check(Object.keys(b.by).length === 2, 'bhavcopy: two symbols', Object.keys(b.by).length);
}

/* ---------- 6. Yahoo fallback ---------- */
{
  const json = { chart: { result: [{ meta: { currency: 'INR', symbol: 'RELIANCE.NS', regularMarketPrice: 1235.0 } }] } };
  check(parseYahoo(json) === 123500, 'yahoo: 1235 -> 123500 paise', parseYahoo(json));
  check(parseYahoo({ chart: { result: [] } }) === 0, 'yahoo: empty gives 0 (keeps last known)');
}

/* ---------- 7. NPS Trust NAV file ---------- */
const NPS = `ID\tDATE OF NAV\tPFM NAME\tSCHEME ID\tSCHEME NAME\tNAV VALUE
1\t2026-12-21\tSBI Pension Funds Pvt. Ltd.\tSM001012\tSBI PENSION FUND SCHEME A - TIER I\t10
2\t2026-12-21\tSBI Pension Funds Pvt. Ltd.\tSM001001\tSBI PENSION FUND SCHEME - CENTRAL GOVT\t51.5963
`;
{
  const n = parseNpsNav(NPS);
  check(n.by.SM001001?.nav === 51.5963, 'NPS: scheme NAV parsed', n.by.SM001001?.nav);
  check(n.date === '2026-12-21', 'NPS: NAV date', n.date);
}

/* ---------- 8. Valuation: his actual MF positions at a real AMFI NAV ---------- */
{
  const flexi1 = parseDhanAllotment(ALLOT.replace('8.9560', '9.4200').replace('22.3300', '21.2300'), '2026-11-06')!;
  const flexi2 = parseDhanAllotment(ALLOT, '2026-12-08')!;
  const large = parseDhanAllotment(ALLOT_LARGE, '2026-12-08')!;
  const st: InvState = { ...emptyInvest(), lots: [flexi1, flexi2, large] };
  st.prices['MF:' + normScheme(flexi2.name)] = { p: 2258, d: '2026-12-21', s: 'AMFI 149763' };
  const s = summarize(st, '2026-12-22');
  const mfRow = s.rows.find((r) => r.kind === 'mf')!;
  check(mfRow.holdings.length === 2, 'valuation: two schemes (Flexi merged, Large separate)', mfRow.holdings.length);
  const flexiH = mfRow.holdings.find((h) => /Flexi/.test(h.name))!;
  check(near(flexiH.units || 0, 18.376, 0.001), 'valuation: Flexi units summed 18.376', flexiH.units);
  check(flexiH.investedP === 40000, 'valuation: Flexi invested Rs 400', flexiH.investedP);
  check(flexiH.valueP === Math.round(18.376 * 2258), 'valuation: Flexi value = units x AMFI NAV', flexiH.valueP);
  check(s.partial === true && s.unpriced === 1, 'valuation: the scheme with no price is counted as unpriced', [s.partial, s.unpriced]);
  check(s.investedP === 60000, 'valuation: total invested Rs 600', s.investedP);
  check(s.valueP === 41493 + 20000, 'valuation: total counts the unpriced scheme at cost', s.valueP);
}

/* ---------- 9. Valuation: demat holdings from the Dhan total when no symbols are known ---------- */
{
  const st: InvState = { ...emptyInvest(), snap: parseDhanSnapshot(SNAP, '2026-12-19')! };
  const s = summarize(st, '2026-12-22');
  const eq = s.rows.find((r) => r.kind === 'eq')!;
  check(eq.holdings.length === 1, 'fallback: one combined stocks & ETFs holding', eq.holdings.length);
  check(eq.valueP === 725536, 'fallback: value is Dhan\'s printed ETF value', eq.valueP);
  check(near(eq.investedP, 706118, 200), 'fallback: invested derived from the printed percentage', eq.investedP);
  check(eq.holdings[0].approx === true, 'fallback: marked approximate');
  check(s.investedP === 1186200 || near(s.investedP, 706118, 200), 'fallback: total invested comes from Dhan', s.investedP);
}

/* ---------- 10. XIRR ---------- */
{
  const r = xirr([{ d: '2026-01-01', v: -1000 }, { d: '2026-12-31', v: 1100 }]);
  check(r != null && r > 0.08 && r < 0.12, 'xirr: 1000 -> 1100 in a year is about 10%', r);
  check(xirr([{ d: '2026-01-01', v: -1000 }]) === null, 'xirr: one flow gives null');
}

/* ---------- 11. Sanity: empty state renders zero, not NaN ---------- */
{
  const s = summarize(emptyInvest(), '2026-12-22');
  check(s.investedP === 0 && s.valueP === 0 && s.gainP === 0, 'empty state is all zero');
  check(s.rows.length === 6, 'six rows always exist (MF, stocks, FD, NPS, gold, other)', s.rows.map((r) => r.kind).join(','));
}


/* ---------- 12. CDSL statement: the real table shapes, with the numbers kept and the names generic ---------- */
const CAS = `CONSOLIDATED ACCOUNT STATEMENT (CAS) FOR SECURITIES HELD IN DEMAT
FORM AND INVESTMENTS IN MUTUAL FUNDS
HOLDING STATEMENT AS ON 30-09-2026
Market
ISIN Security Price / Value (\`)
ACME AMC LTD#ACME MF-
INF000AA0001 10.000 -- -- -- 10.000 82.8300 828.30
ACME SENSEX ETF
BOND ISSUER LTD#9.50% SEC
INE000BB0002 5 987.35 4,936.75
NCD 24AP26
Portfolio Value \` 5,765.05 as on 30-09-2026
MUTUAL FUND UNITS HELD AS ON 30-09-2026
Scheme Name ISIN Folio No. ARN Code Bal NAV (\`) Valuation (\`)
380Y - Some AMC
Life Fund - INF000CC0003 1048502152 20.752 28.1788 500.00 584.77 0 .81 0 84.77 16.95
Gr. DIRECT DIRECT
Grand Total 500.00 584.77
`;
{
  const cas = parseCas(CAS);
  check(!!cas, 'CAS parses');
  check(cas?.asOn === '2026-09-30', 'CAS: as-on date', cas?.asOn);
  check(cas?.demat.length === 2, 'CAS: two demat rows', cas?.demat.length);
  const etf = cas?.demat.find((d) => d.isin === 'INF000AA0001')!;
  check(etf?.kind === 'etf', 'CAS: ETF row kind', etf?.kind);
  check(etf?.units === 10, 'CAS: ETF units 10', etf?.units);
  check(etf?.priceP === 8283, 'CAS: ETF price 82.83', etf?.priceP);
  check(etf?.valueP === 82830, 'CAS: ETF value 828.30', etf?.valueP);
  check(/SENSEX ETF/.test(etf?.name || ''), 'CAS: ETF name read from the wrapped lines', etf?.name);
  const bond = cas?.demat.find((d) => d.isin === 'INE000BB0002')!;
  check(bond?.kind === 'bond', 'CAS: bond row kind', bond?.kind);
  check(bond?.units === 5, 'CAS: bond units 5', bond?.units);
  check(bond?.valueP === 493675, 'CAS: bond value 4936.75', bond?.valueP);
  check(/BOND ISSUER/.test(bond?.name || ''), 'CAS: bond keeps its issuer name', bond?.name);
  check(cas?.dematValueP === 82830 + 493675, 'CAS: demat total', cas?.dematValueP);
  check(cas?.mf.length === 1, 'CAS: one MF scheme', cas?.mf.length);
  const mf = cas?.mf[0]!;
  check(mf?.units === 20.752, 'CAS: MF units 20.752', mf?.units);
  check(mf?.investedP === 50000, 'CAS: MF invested Rs 500', mf?.investedP);
  check(mf?.valueP === 58477, 'CAS: MF value 584.77', mf?.valueP);
  check(parseCas('no statement here') === null, 'CAS: junk gives null');
  check(parseCas('') === null, 'CAS: empty gives null');
}

/* ---------- 13. FD receipt as the phone reads it: the label and the number split over two lines ---------- */
const FD_PDF = `MR.KAMAL NAYAN
Address : SOME ADDRESS, GAYA - 824209,
Ph no: +917033167496
Confirmation of receipt for TERM DEPOSIT ACCOUNT on 20-08-2026:
Customer ID no. : R009282192
Deposit : INR 5357.00
PAN no. : XXXXXX126Q
amount
Nature of deposit : FD (TD ZET MAGNET)
Deposit value : 20-08-2026
Deposit no. : 20012522051570
Interest rate per annum : 6.5%
Deposit term : 0 Months 390
Maturity date : 14-09-2027
Maturity : INR 5739.23
amount
`;
{
  const fd = parseFdText(FD_PDF, 'SBMBANK');
  check(!!fd, 'FD from pdf-style text parses');
  check(fd?.principalP === 535700, 'FD: principal 5357', fd?.principalP);
  check(fd?.maturityP === 573923, 'FD: maturity 5739.23', fd?.maturityP);
  check(fd?.maturity === '2027-09-14', 'FD: maturity date', fd?.maturity);
}

/* ---------- 14. Per-symbol demat valuation, bonds in Other, zero-unit rows dropped ---------- */
{
  const cas = parseCas(CAS)!;
  const st: InvState = { ...emptyInvest(), demat: cas.demat, mfH: cas.mf, casAt: cas.asOn };
  st.demat = [...st.demat, { isin: 'INF000DD0004', name: 'EMPTY ETF', kind: 'etf', units: 0, priceP: 10000, valueP: 0, asOn: cas.asOn }];
  st.prices['EQ:ACMEETF'] = { p: 9000, d: '2026-12-22', s: 'Yahoo' };
  st.demat = st.demat.map((d) => (d.isin === 'INF000AA0001' ? { ...d, sym: 'ACMEETF' } : d));
  st.prices['MF:INF000CC0003'] = { p: 2900, d: '2026-12-22', s: 'AMFI 1' };
  const s = summarize(st, '2026-12-22');
  const eq = s.rows.find((r) => r.kind === 'eq')!;
  check(eq.holdings.length === 1, 'demat: only the ETF with units is shown', eq.holdings.length);
  check(eq.holdings[0].valueP === 90000, 'demat: value is units x live price', eq.holdings[0].valueP);
  check(eq.holdings[0].priceSrc === 'Yahoo', 'demat: live price source named', eq.holdings[0].priceSrc);
  const other = s.rows.find((r) => r.kind === 'other')!;
  check(other.holdings.length === 1 && other.holdings[0].kind === 'other', 'demat: bond sits under Other', other.holdings.length);
  const mfRow = s.rows.find((r) => r.kind === 'mf')!;
  check(mfRow.holdings.length === 1, 'CAS: one MF holding', mfRow.holdings.length);
  check(mfRow.holdings[0].valueP === Math.round(20.752 * 2900), 'CAS MF: units x AMFI NAV', mfRow.holdings[0].valueP);
  check(s.partial === false && s.unpriced === 0, 'demat: everything priced', [s.partial, s.unpriced]);
}

/* ---------- 15. NPS and gold actually show a value once added ---------- */
{
  const st: InvState = { ...emptyInvest() };
  st.nps = { investedP: 500000, valueP: 560000, asOf: '2026-12-20' };
  st.manual = [
    { id: 'g1', name: 'Sona', type: 'gold', investedP: 1000000, grams: 2, purity: '22K' },
    { id: 'g2', name: 'PPF', type: 'ppf', investedP: 2000000, currentP: 2140000 },
  ];
  st.goldRate = { p: 1000000, d: '2026-12-22', s: 'GOLDBEES x100' }; // Rs 10,000 a gram
  const s = summarize(st, '2026-12-22');
  const nps = s.rows.find((r) => r.kind === 'nps')!;
  check(nps.holdings.length === 1 && nps.holdings[0].valueP === 560000, 'NPS: value shown', nps.holdings[0]?.valueP);
  check(nps.holdings[0].gainP === 60000, 'NPS: gain is value minus invested', nps.holdings[0]?.gainP);
  const gold = s.rows.find((r) => r.kind === 'gold')!;
  check(gold.holdings.length === 1 && gold.holdings[0].valueP === 1832000, 'gold: 2g 22K at Rs 10,000/g is Rs 18,320', gold.holdings[0]?.valueP);
  const other = s.rows.find((r) => r.kind === 'other')!;
  check(other.holdings.length === 1 && other.holdings[0].valueP === 2140000, 'PPF: entered value shown', other.holdings[0]?.valueP);
  check(s.partial === false, 'nothing left unpriced');
}

/* ---------- 16. Nothing found means an empty row, never a fake zero ---------- */
{
  const s = summarize(emptyInvest(), '2026-12-22');
  for (const r of s.rows) {
    check(r.holdings.length === 0 && r.valueP === null, `empty: ${r.kind} row has no holdings and no value`);
  }
}

/* ---------- 17. A PDF attachment is recognised by its name, not only its declared type ---------- */
{
  check(isPdfPart('application/pdf', 'a.pdf'), 'pdf: declared type');
  check(isPdfPart('bin', 'SEP2026_AA76712069_TXN.pdf'), 'pdf: CDSL sends the statement as "bin"');
  check(isPdfPart('application/octet-stream', 'FD.PDF'), 'pdf: octet-stream with a .pdf name');
  check(!isPdfPart('image/jpeg', 'photo.jpg'), 'not a pdf: a photo');
  check(!isPdfPart('bin', ''), 'not a pdf: an unnamed binary part');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
