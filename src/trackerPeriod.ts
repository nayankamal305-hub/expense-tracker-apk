/** Tracker periods: a "month" can start on any day 1..28 (per tracker). Pure helpers, no UI. Day 1 gives the plain calendar month as before. */
import type { TrackerPause } from './types';
const pad = (n: number) => String(n).padStart(2, '0');
export const clampStartDay = (v: unknown): number => { const n = Math.round(Number(v) || 1); return n >= 2 && n <= 28 ? n : 1; };
export const addMonthKey = (m: string, k: number) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
/** First and last date (YYYY-MM-DD) of the period named by month m, e.g. startDay 5, "2026-12" -> 2026-12-05 .. 2027-01-04. */
export function periodRange(m: string, startDay: number): [string, string] {
  const S = clampStartDay(startDay);
  if (S === 1) { const [y, mo] = m.split('-').map(Number); return [`${m}-01`, `${m}-${pad(new Date(y, mo, 0).getDate())}`]; }
  const nxt = addMonthKey(m, 1); const [y, mo, d] = `${nxt}-${pad(S - 1)}`.split('-').map(Number);
  return [`${m}-${pad(S)}`, `${y}-${pad(mo)}-${pad(d)}`];
}
/** Which period a date falls in (its name is the month the period starts in). */
export function periodOf(date: string, startDay: number): string {
  const S = clampStartDay(startDay); const m = date.slice(0, 7);
  return Number(date.slice(8, 10)) >= S ? m : addMonthKey(m, -1);
}
export function datesIn(from: string, to: string): string[] {
  const out: string[] = []; let [y, mo, d] = from.split('-').map(Number);
  for (let i = 0; i < 400; i++) { const k = `${y}-${pad(mo)}-${pad(d)}`; out.push(k); if (k >= to) break; const n = new Date(y, mo - 1, d + 1); y = n.getFullYear(); mo = n.getMonth() + 1; d = n.getDate(); }
  return out;
}
export interface DayStat { key: string; label: number; y: number; n: number; off: boolean; paused: boolean; slots: ('y' | 'n' | null)[] }
/** Is this date inside one of the tracker's paused stretches? (to = null means still paused) */
export function isPausedOn(pause: TrackerPause[] | undefined, date: string): boolean {
  for (const p of pause || []) if (p && p.from && date >= p.from && (!p.to || date <= p.to)) return true;
  return false;
}
/** Counts for one period. Days before the tracker's counting start (start month + start day) and days after today are off and never counted. */
export function periodStats(t: { start?: string; startDay?: number; log: Record<string, ('y' | 'n' | null)[]>; price?: number; pause?: TrackerPause[] }, m: string, today: string) {
  const S = clampStartDay(t.startDay); const [from, to] = periodRange(m, S);
  const startKey = `${t.start || '0000-00'}-${pad(S)}`;
  const days: DayStat[] = datesIn(from, to).map((key) => {
    const row = t.log[key] || [];
    const y = row.filter((x) => x === 'y').length; const n = row.filter((x) => x === 'n').length;
    // a paused day is skipped only while it carries no mark: anything the user already marked keeps counting
    return { key, label: Number(key.slice(8, 10)), y, n, off: key < startKey || key > today, paused: y === 0 && n === 0 && isPausedOn(t.pause, key), slots: row };
  });
  const units = days.filter((d) => d.key >= startKey).reduce((a, d) => a + d.y, 0);
  return { days, from, to, units, missedDays: days.filter((d) => d.y === 0 && d.n > 0).length, pausedDays: days.filter((d) => d.paused && d.key >= startKey).length, cost: units * (t.price || 0) };
}
