import type { SplitShare } from './types';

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
