import type { SplitShare, Txn } from './types';

// How a bill is divided: 'equal' = same part for everyone, 'full' = one friend carries the
// whole amount, 'ratio' = parts you type (2:1:1), 'custom' = exact amounts you type.
export type SplitMode = 'equal' | 'full' | 'ratio' | 'custom';

// Split in whole paise so the shares always add up to the exact total: never a negative
// share, never a total bigger than the amount, even for tiny amounts and many people.
// weights[0] is you; the rest are the friends, in the order they are listed.
export function allocPaise(totalPaise: number, weights: number[]): number[] {
  const w = weights.map((x) => (isFinite(x) && x > 0 ? Math.floor(x) : 0));
  const W = w.reduce((a, b) => a + b, 0);
  if (w.length === 0) return [];
  if (W <= 0 || !(totalPaise > 0)) return w.map(() => 0);
  const base = w.map((x) => Math.floor((totalPaise * x) / W));
  const rem = w.map((x) => (totalPaise * x) % W);
  let left = totalPaise - base.reduce((a, b) => a + b, 0);
  // the largest remainders take the last paise; ties go to you first, then the listed order
  const order = w.map((_, i) => i).sort((a, b) => rem[b] - rem[a] || a - b);
  for (let k = 0; k < order.length && left > 0; k++, left--) base[order[k]] += 1;
  return base;
}

export function allocateSplit(amount: number, weights: number[]): { friends: number[]; mine: number } {
  const total = Math.round((isFinite(amount) ? amount : 0) * 100);
  const paise = allocPaise(total, weights);
  return { mine: (paise[0] || 0) / 100, friends: paise.slice(1).map((p) => p / 100) };
}

export function splitWeights(mode: SplitMode, friends: number, parts: number[], youParts: number): number[] {
  const atLeastOne = (n: number) => Math.min(99, Math.max(1, Math.round(n) || 1));
  if (mode === 'full') return [0, ...Array.from({ length: friends }, (_, i) => (i === 0 ? 1 : 0))];
  if (mode === 'ratio') return [atLeastOne(youParts), ...Array.from({ length: friends }, (_, i) => atLeastOne(parts[i] ?? 1))];
  return [1, ...Array.from({ length: friends }, () => 1)];
}

/** What the split setup saves: the mode that was chosen, each friend's part, and the ratio parts. */
export interface SplitChoice {
  mode: SplitMode;
  shares: number[]; // one per friend, in the order they were picked
  parts: number[]; // ratio parts per friend (ratio mode only)
  you: number; // your ratio part (ratio mode only)
}

/** The parts for a set of friends in one mode: exactly what the split setup shows and what gets saved. */
export function setupShares(amount: number, mode: SplitMode, friends: number, parts: number[], youParts: number, custom?: number[]): { shares: number[]; mine: number } {
  if (mode === 'custom') {
    const shares = Array.from({ length: friends }, (_, i) => Math.max(0, Math.round((custom?.[i] || 0) * 100) / 100));
    return { shares, mine: Math.round((amount - shares.reduce((a, b) => a + b, 0)) * 100) / 100 };
  }
  const { friends: shares, mine } = allocateSplit(amount, splitWeights(mode, friends, parts, youParts));
  return { shares, mine };
}

// Which mode a saved split was made in: full when one friend carries the whole amount,
// equal when every share matches an equal split, otherwise custom. Opening a split only
// reads this - nothing is recalculated.
export function detectMode(splits: Pick<SplitShare, 'share'>[], amount: number): SplitMode {
  if (splits.length === 0) return 'equal';
  const total = Math.round((isFinite(amount) ? amount : 0) * 100);
  if (splits.length === 1 && Math.round(splits[0].share * 100) === total) return 'full';
  const eq = allocateSplit(amount, [1, ...splits.map(() => 1)]).friends;
  return splits.every((s, i) => Math.round(s.share * 100) === Math.round((eq[i] ?? 0) * 100)) ? 'equal' : 'custom';
}

// A split edit must never change or drop a share that is already marked settled: the amount
// that was paid would be lost. Returns a sentence for the user, or null when the edit is safe.
export function settledConflict(
  before: Pick<SplitShare, 'name' | 'phone' | 'share' | 'settled'>[] | undefined,
  after: Pick<SplitShare, 'name' | 'phone' | 'share' | 'settled'>[],
  money: (n: number) => string,
): string | null {
  for (const o of before || []) {
    const paid = paidOf(o);
    if (!(paid > 0)) continue;
    const n = after.find((x) => x.name === o.name && (x.phone || '') === (o.phone || ''));
    if (!n) return `${o.name} has already paid ${money(paid)}. Removing that person would lose the amount already paid, so this change is not saved.`;
    if (Math.round(n.share * 100) !== Math.round(p2(o.share))) return `${o.name} has already paid ${money(paid)} of ${money(o.share)}. Changing their part now would move money that is already paid, so it is not saved.`;
  }
  return null;
}

/* ---------- Money that came back: a share can be paid in parts ---------- */
const p2 = (n: number) => Math.round((isFinite(n) ? n : 0) * 100);

/** How much of this share has actually come back. A share marked settled before part payments existed
    counts as fully paid, so old data reads exactly as it always did. */
export function paidOf(s: Pick<SplitShare, 'share' | 'settled' | 'paid'>): number {
  const share = Math.max(0, p2(s.share));
  const p = p2(Number(s.paid) || 0);
  const v = p > 0 ? p : (s.settled ? share : 0);
  return Math.max(0, Math.min(share, v)) / 100;
}

/** What is still owed on this share. */
export function remainingOf(s: Pick<SplitShare, 'share' | 'settled' | 'paid'>): number {
  return Math.max(0, p2(s.share) - p2(paidOf(s))) / 100;
}

export interface SettleLine {
  txnId: string;
  date: string;
  merchant: string;
  share: number; // their part of that bill
  paidBefore: number;
  applied: number; // how much of the money received goes on this bill
  paidAfter: number;
  closes: boolean; // this bill's share is now fully paid
}

/** Spread an amount received over that person's open splits, oldest bill first. Never touches a share
    that is already settled, and never applies more than what is still owed on each bill. */
export function planSettle(rows: PersonSplitRow[], amount: number): { lines: SettleLine[]; applied: number; left: number } {
  const oldest = rows.slice().sort((a, b) =>
    (a.date + ' ' + (a.time || '00:00')).localeCompare(b.date + ' ' + (b.time || '00:00')) || a.createdAt - b.createdAt);
  const total = Math.max(0, p2(amount));
  let left = total;
  const lines: SettleLine[] = [];
  for (const r of oldest) {
    const share = p2(r.share);
    const before = p2(r.paid);
    const rest = share - before;
    if (rest <= 0) continue;
    if (left <= 0) break;
    const applied = Math.min(rest, left);
    left -= applied;
    lines.push({
      txnId: r.id,
      date: r.date,
      merchant: r.merchant,
      share: share / 100,
      paidBefore: before / 100,
      applied: applied / 100,
      paidAfter: (before + applied) / 100,
      closes: before + applied >= share,
    });
  }
  return { lines, applied: (total - left) / 100, left: left / 100 };
}

/** Write a settle plan into the transactions. Only that person's shares move, and only by the amount
    the plan says: a bill the plan did not touch stays exactly as it was. */
export function applySettle(txns: Txn[], name: string, lines: SettleLine[]): Txn[] {
  const by = new Map(lines.map((l) => [l.txnId, l]));
  if (!by.size) return txns;
  return txns.map((t) => {
    const l = by.get(t.id);
    if (!l || !t.splits) return t;
    let changed = false;
    const splits = t.splits.map((s) => {
      if (s.name !== name) return s;
      if (p2(paidOf(s)) !== p2(l.paidBefore)) return s; // the bill moved since the plan was made
      changed = true;
      return { ...s, paid: l.paidAfter, settled: l.closes };
    });
    return changed ? { ...t, splits } : t;
  });
}

/* ---------- One person, every split: what each bill was, their part, your part ---------- */
export interface PersonSplitRow {
  id: string; // the transaction id, so a row can open the full transaction
  date: string;
  time?: string;
  createdAt: number;
  merchant: string;
  category: string;
  amount: number; // the whole bill
  share: number; // that person's part
  mine: number; // your own part of the same bill
  settled: boolean;
  paid: number; // how much of their part has come back
  remaining: number; // what is still owed on this bill
  pub?: boolean;
  phone?: string;
}

/** Every transaction that was split with this person, newest first. Settled ones stay in the list. */
export function personSplitRows(txns: Txn[], name: string): PersonSplitRow[] {
  const rows: PersonSplitRow[] = [];
  for (const t of txns) {
    const s = (t.splits || []).find((x) => x.name === name);
    if (!s || !(s.share > 0)) continue; // a 0 share (a Full split on someone else) is not their expense
    const others = (t.splits || []).reduce((a, x) => a + (x.share > 0 ? x.share : 0), 0);
    rows.push({
      id: t.id,
      date: t.date,
      time: t.time,
      createdAt: t.createdAt || 0,
      merchant: t.merchant,
      category: t.category,
      amount: t.amount,
      share: s.share,
      mine: Math.max(0, Math.round((t.amount - others) * 100) / 100),
      settled: !!s.settled,
      paid: paidOf(s),
      remaining: remainingOf(s),
      pub: s.pub,
      phone: s.phone,
    });
  }
  return rows.sort((a, b) => (b.date + ' ' + (b.time || '00:00')).localeCompare(a.date + ' ' + (a.time || '00:00')) || b.createdAt - a.createdAt);
}

export interface PersonSplitSummary {
  count: number; // every split with this person
  total: number; // all of their parts added up
  dueCount: number;
  due: number; // what they still owe you
  settledCount: number;
  settled: number; // what they already paid back
}

export function personSplitSummary(rows: PersonSplitRow[]): PersonSplitSummary {
  let total = 0, due = 0, settled = 0, dueCount = 0, settledCount = 0;
  for (const r of rows) {
    total += r.share;
    const paid = paidOf(r);
    const rem = Math.max(0, p2(r.share) - p2(paid)) / 100;
    if (rem > 0) { due += rem; dueCount++; }
    if (paid > 0) { settled += paid; settledCount++; }
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { count: rows.length, total: r2(total), dueCount, due: r2(due), settledCount, settled: r2(settled) };
}

/* ---------- One person inside a shared (online) group ---------- */
export interface GroupSplitLike { id: string; payer: string; merchant: string; amount: number; date: string; note?: string; shares: Record<string, number>; at?: number; time?: string }
export interface GroupPayLike { id: string; from: string; to: string; amount: number; date: string; note?: string; at?: number }
export interface GroupPersonRow {
  kind: 'split' | 'pay';
  id: string;
  date: string;
  time?: string;
  at?: number;
  title: string; // merchant, or who paid whom
  amount: number; // their share of a bill, or the money paid
  payer?: string;
  note?: string;
}

/** That person's expenses and payments inside one shared group, newest first. */
export function groupPersonRows(g: { splits: GroupSplitLike[]; pays: GroupPayLike[] }, me: string, personId: string): GroupPersonRow[] {
  const rows: GroupPersonRow[] = [];
  for (const s of g.splits || []) {
    const share = (s.shares || {})[personId] || 0;
    if (!(share > 0)) continue;
    rows.push({ kind: 'split', id: s.id, date: s.date, time: s.time, at: s.at, title: s.merchant, amount: share, payer: s.payer, note: s.note });
  }
  for (const p of g.pays || []) {
    if (!((p.from === me && p.to === personId) || (p.from === personId && p.to === me))) continue;
    rows.push({ kind: 'pay', id: p.id, date: p.date, at: p.at, title: p.from === me ? 'You paid' : 'They paid you', amount: p.amount, note: p.note });
  }
  return rows.sort((a, b) => (b.date + ' ' + (b.time || '00:00')).localeCompare(a.date + ' ' + (a.time || '00:00')) || (b.at || 0) - (a.at || 0));
}
