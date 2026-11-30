import { DB, Loan, Txn } from './types';
import { uid } from './store';

/* Ledger: money lent or borrowed with monthly interest. All maths is in integer paise.
   - Interest is charged for each full month counted from the start date (the same day each month, shortened to the month end).
   - Simple: rate x the principal still outstanding when the month begins. Compound: the interest not yet paid is added to that base.
   - A principal payment or extra principal counts from the next month that starts on or after its date.
   - The month still running is shown as "accruing" (by days) and is not due yet. When a loan is settled, that part month is charged by days. */
const P = (x: number) => Math.round((x || 0) * 100);
const R = (p: number) => p / 100;
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parts = (s: string) => { const [y, m, d] = s.split('-').map(Number); return { y, m: (m || 1) - 1, d: d || 1 }; };
const dim = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
export function addMonths(start: string, n: number): string {
  const { y, m, d } = parts(start); const t = m + n; const yy = y + Math.floor(t / 12); const mm = ((t % 12) + 12) % 12;
  return iso(yy, mm, Math.min(d, dim(yy, mm)));
}
const dayNum = (s: string) => { const { y, m, d } = parts(s); return Math.round(Date.UTC(y, m, d) / 86400000); };
export const monthlyPct = (l: Pick<Loan, 'rate' | 'rateUnit'>) => (l.rateUnit === 'year' ? l.rate / 12 : l.rate);

export interface LoanRow { i: number; from: string; to: string; base: number; interest: number; fixed: boolean; paid: number; status: 'paid' | 'part' | 'due' | 'accruing'; posted?: string; settledPart?: boolean }
export interface LoanCalc {
  rows: LoanRow[]; principalOut: number; interestAccrued: number; interestPaid: number; interestDue: number; totalDue: number;
  accruing: number; accruingFrom?: string; totalInterest: number; settled: boolean;
}
/** Everything the screens show for one loan, in rupees (computed from integer paise). */
export function computeLoan(l: Loan, today: string): LoanCalc {
  const end = l.settledOn && l.settledOn < today ? l.settledOn : (l.settledOn || today);
  const pay = [...(l.payments || [])].filter((p) => p.date <= end);
  const prin0 = P(l.principal);
  const mp = monthlyPct(l);
  const rows: LoanRow[] = [];
  const principalAt = (d: string) => prin0 + pay.filter((p) => p.date <= d).reduce((a, p) => a + P(p.added) - P(p.principal), 0);
  const intPaidTo = (d: string) => pay.filter((p) => p.date <= d).reduce((a, p) => a + P(p.interest), 0);
  let accruedBefore = 0; let accruing = 0; let accruingFrom: string | undefined;
  for (let i = 0; i < 1200; i++) {
    const ps = addMonths(l.start, i), pe = addMonths(l.start, i + 1);
    if (ps >= end) break;
    const bp = Math.max(0, principalAt(ps));
    const base = l.compound ? bp + Math.max(0, accruedBefore - intPaidTo(ps)) : bp;
    const full = pe <= end;
    let frac = 1;
    if (!full) frac = (dayNum(end) - dayNum(ps)) / (dayNum(pe) - dayNum(ps));
    const fixed = l.overrides && l.overrides[ps] != null;
    const raw = fixed ? P(l.overrides![ps]) : Math.round(base * mp / 100);
    if (!full) {
      const part = fixed ? Math.round(raw * frac) : Math.round(raw * frac);
      if (l.settledOn) { rows.push({ i, from: ps, to: end, base, interest: part, fixed: !!fixed, paid: 0, status: 'due', settledPart: true, posted: l.posted?.[ps] }); accruedBefore += part; }
      else { accruing = part; accruingFrom = ps; rows.push({ i, from: ps, to: pe, base, interest: part, fixed: !!fixed, paid: 0, status: 'accruing', posted: l.posted?.[ps] }); }
      break;
    }
    rows.push({ i, from: ps, to: pe, base, interest: raw, fixed: !!fixed, paid: 0, status: 'due', posted: l.posted?.[ps] });
    accruedBefore += raw;
  }
  // interest payments clear the oldest months first
  let pool = pay.reduce((a, p) => a + P(p.interest), 0);
  const interestPaid = pool;
  for (const r of rows) {
    if (r.status === 'accruing') continue;
    const take = Math.min(pool, r.interest); r.paid = take; pool -= take;
    r.status = take >= r.interest ? 'paid' : take > 0 ? 'part' : 'due';
  }
  const accrued = rows.filter((r) => r.status !== 'accruing').reduce((a, r) => a + r.interest, 0);
  const principalOut = Math.max(0, principalAt(end));
  const due = Math.max(0, accrued - interestPaid);
  return {
    rows: rows.map((r) => ({ ...r, base: R(r.base), interest: R(r.interest), paid: R(r.paid) })),
    principalOut: R(principalOut), interestAccrued: R(accrued), interestPaid: R(interestPaid), interestDue: R(due), totalDue: R(principalOut + due),
    accruing: R(accruing), accruingFrom, totalInterest: R(accrued + accruing), settled: !!l.settledOn,
  };
}
const rnd = (x: number) => Math.round(x * 100) / 100;
/** A payment: the amount is used for interest due first, the rest reduces the principal (kind 'interest' keeps it all for interest). */
export function splitPayment(l: Loan, amount: number, date: string, kind: 'both' | 'interest' | 'principal'): { interest: number; principal: number } {
  const c = computeLoan({ ...l, settledOn: undefined }, date);
  const a = P(amount);
  if (kind === 'principal') return { interest: 0, principal: rnd(R(a)) };
  const due = P(c.interestDue);
  const iPart = kind === 'interest' ? a : Math.min(a, due);
  return { interest: R(iPart), principal: R(a - iPart) };
}
export function addPayment(l: Loan, p: { date: string; interest: number; principal: number; added?: number; note?: string }): Loan {
  return { ...l, payments: [...(l.payments || []), { id: uid(), date: p.date, interest: rnd(p.interest), principal: rnd(p.principal), added: rnd(p.added || 0), note: p.note }] };
}
/** Settle: charge the part month by days, record a final payment for everything left, close the loan. */
export function settleLoan(l: Loan, date: string): Loan {
  const open = { ...l, settledOn: date };
  const c = computeLoan(open, date);
  const pay = { id: uid(), date, interest: c.interestDue, principal: c.principalOut, added: 0, note: 'Settled' };
  return { ...open, payments: [...(l.payments || []), ...(c.interestDue > 0 || c.principalOut > 0 ? [pay] : [])] };
}
export function reopenLoan(l: Loan): Loan { return { ...l, settledOn: undefined, payments: (l.payments || []).filter((p) => p.note !== 'Settled') }; }

export function summarizeLoans(loans: Loan[], today: string) {
  let toReceive = 0, toPay = 0, intDueIn = 0, intDueOut = 0;
  for (const l of loans) {
    if (l.settledOn) continue;
    const c = computeLoan(l, today);
    if (l.dir === 'lent') { toReceive += P(c.totalDue); intDueIn += P(c.interestDue); } else { toPay += P(c.totalDue); intDueOut += P(c.interestDue); }
  }
  return { toReceive: R(toReceive), toPay: R(toPay), intDueIn: R(intDueIn), intDueOut: R(intDueOut) };
}
/** Put one month's interest in the ledger as an expense (borrowed) or income (lent). A second call for the same month changes nothing. */
export function postInterest(d: DB, loanId: string, periodStart: string, today: string): DB {
  const l = (d.loans || []).find((x) => x.id === loanId); if (!l) return d;
  if (l.posted?.[periodStart] && d.txns.some((t) => t.id === l.posted![periodStart])) return d;
  const row = computeLoan(l, today).rows.find((r) => r.from === periodStart); if (!row || row.status === 'accruing' || row.interest <= 0) return d;
  const t: Txn = { id: uid(), kind: l.dir === 'lent' ? 'income' : 'expense', amount: row.interest, merchant: `Interest ${l.dir === 'lent' ? 'from' : 'to'} ${l.name}`, category: l.dir === 'lent' ? 'Interest' : 'Interest', date: row.to > today ? today : row.to, note: `Loan interest ${row.from} to ${row.to}`, source: 'manual', createdAt: Date.now() };
  return { ...d, txns: [t, ...d.txns], loans: d.loans!.map((x) => (x.id === loanId ? { ...x, posted: { ...(x.posted || {}), [periodStart]: t.id } } : x)) };
}
export function unpostInterest(d: DB, loanId: string, periodStart: string): DB {
  const l = (d.loans || []).find((x) => x.id === loanId); const id = l?.posted?.[periodStart]; if (!l || !id) return d;
  const posted = { ...(l.posted || {}) }; delete posted[periodStart];
  return { ...d, txns: d.txns.filter((t) => t.id !== id), loans: d.loans!.map((x) => (x.id === loanId ? { ...x, posted } : x)) };
}
export function statementText(l: Loan, today: string, fmt: (n: number) => string): string {
  const c = computeLoan(l, today);
  const lines = [`${l.dir === 'lent' ? 'Lent to' : 'Borrowed from'} ${l.name}`, `Principal ${fmt(l.principal)} from ${l.start}, ${l.rate}% per ${l.rateUnit}${l.compound ? ' (compound)' : ' (simple)'}`, ''];
  for (const r of c.rows) lines.push(`${r.from} to ${r.to}: ${fmt(r.interest)} ${r.status === 'accruing' ? '(accruing)' : r.status}`);
  lines.push('', `Interest so far ${fmt(c.interestAccrued)}, paid ${fmt(c.interestPaid)}, due ${fmt(c.interestDue)}`, `Principal left ${fmt(c.principalOut)}`, `Total due ${fmt(c.totalDue)}${l.settledOn ? ' (settled on ' + l.settledOn + ')' : ''}`);
  return lines.join('\n');
}

/** Fill the message template. Placeholders: {name} {principal} {original} {rate} {start} {months} {paid} {due} {total} {accruing} */
export function buildLoanMessage(l: Loan, today: string, template: string, fmt: (n: number) => string): string {
  const c = computeLoan(l, today);
  const mon = c.rows.filter((r) => r.status !== 'accruing').map((r) => `${r.from} to ${r.to}: ${fmt(r.interest)} ${r.status === 'paid' ? '(paid)' : r.status === 'part' ? `(part paid ${fmt(r.paid)})` : '(due)'}`).join('\n');
  const map: Record<string, string> = { name: l.name.split(' ')[0], principal: fmt(c.principalOut), original: fmt(l.principal), rate: `${l.rate}% per ${l.rateUnit}${l.compound ? ' (compound)' : ''}`, start: l.start, months: mon || 'No month is complete yet.', paid: fmt(c.interestPaid), due: fmt(c.interestDue), total: fmt(c.totalDue), accruing: fmt(c.accruing) };
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m));
}
/** Open entries (money lent) with interest due now. */
export function loansWithDue(loans: Loan[], today: string): Loan[] { return loans.filter((l) => l.dir === 'lent' && !l.settledOn && computeLoan(l, today).interestDue > 0); }
/** Dates in the next `days` days (after today) on which a new month of interest falls due and is still unpaid then. */
export function upcomingDue(l: Loan, today: string, days = 62): string[] {
  if (l.settledOn || l.dir !== 'lent') return [];
  const out: string[] = []; const lim = new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  for (let i = 1; i < 1200; i++) { const d = addMonths(l.start, i); if (d > lim) break; if (d > today && computeLoan(l, d).interestDue > 0) out.push(d); }
  return out;
}
