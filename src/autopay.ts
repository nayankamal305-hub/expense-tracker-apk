import type { Txn } from './types';

/* AutoPay / auto-debit finder. Works only from real transactions already in the ledger (SMS, email, imports).
 * confirmed = the alert text itself says AutoPay / auto-debit / mandate / NACH / ECS / standing instruction.
 * pattern   = same payee, similar amount, same day each month, at least 3 times (an estimate, not confirmed). */
export const AUTOPAY_RE = /auto[\s-]?pay|auto[\s-]?debit|e-?mandate|\bmandate\b|\bnach\b|\becs\b|standing instruction|\bsi\s+(?:debit|txn|transaction)|recurring (?:payment|debit)|subscription (?:renewal|payment)/i;

export interface AutoPay {
  key: string; name: string; amount: number; kind: 'confirmed' | 'pattern';
  stepMonths: number; // 1 monthly, 3 quarterly, 12 yearly, 0 weekly
  day: number; // usual day of month (weekly: day of week 0-6)
  last: string; // last debit date
  next: string | null; // expected next debit (an estimate from the last debit), null when not seen lately
  running: boolean; count: number; dates: string[]; amountVaries: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const pd = (s: string) => new Date(s + 'T12:00:00');
const dayDiff = (a: string, b: string) => Math.round((pd(b).getTime() - pd(a).getTime()) / 86400000);
const clampDay = (y: number, m: number, day: number) => Math.min(day, new Date(y, m + 1, 0).getDate());
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

function addMonths(date: string, months: number, day: number): string {
  const d = pd(date); const t = new Date(d.getFullYear(), d.getMonth() + months, 1);
  return ymd(new Date(t.getFullYear(), t.getMonth(), clampDay(t.getFullYear(), t.getMonth(), day)));
}

export function detectAutopays(txns: Txn[], today: string): AutoPay[] {
  const groups = new Map<string, { name: string; list: Txn[]; explicit: boolean }>();
  for (const t of txns) {
    if (t.kind !== 'expense' || t.source === 'manual' || t.source === 'recurring' || t.date > today) continue;
    const k = norm(t.merchant); if (!k) continue;
    const g = groups.get(k) || { name: t.merchant, list: [], explicit: false };
    g.list.push(t);
    if (t.source !== 'import' && t.orig && AUTOPAY_RE.test(t.orig)) g.explicit = true;
    groups.set(k, g);
  }
  const out: AutoPay[] = [];
  for (const [key, g] of groups) {
    const list = [...g.list].sort((a, b) => a.date.localeCompare(b.date));
    // one debit per date
    const dates = [...new Set(list.map((t) => t.date))];
    const last = dates[dates.length - 1];
    const lastTx = list.filter((t) => t.date === last).slice(-1)[0];
    const amounts = list.map((t) => t.amount); const med = median(amounts);
    let stepMonths = 1; let day = parseInt(last.slice(8, 10), 10);
    const gaps: number[] = []; for (let i = 1; i < dates.length; i++) gaps.push(dayDiff(dates[i - 1], dates[i]));
    if (gaps.length) {
      const mg = median(gaps);
      if (mg <= 10) stepMonths = 0; else if (mg >= 330) stepMonths = 12; else if (mg >= 75 && mg <= 105) stepMonths = 3; else stepMonths = 1;
    }
    if (stepMonths > 0) day = median(dates.slice(-4).map((d) => parseInt(d.slice(8, 10), 10)));
    else day = pd(last).getDay();
    if (!g.explicit) {
      // pattern only: monthly, 3+ distinct months, similar amount, steady day, recent
      if (stepMonths !== 1) continue;
      const months = new Set(dates.map((d) => d.slice(0, 7)));
      if (months.size < 3) continue;
      const recent = dates.filter((d) => dayDiff(d, today) <= 130 && dayDiff(d, today) >= 0);
      const rm = new Set(recent.map((d) => d.slice(0, 7)));
      if (rm.size < 3) continue;
      const rl = list.filter((t) => recent.includes(t.date));
      const rmed = median(rl.map((t) => t.amount));
      if (rl.filter((t) => Math.abs(t.amount - rmed) <= rmed * 0.1).length < 3) continue;
      const days = recent.map((d) => parseInt(d.slice(8, 10), 10)); if (Math.max(...days) - Math.min(...days) > 4) continue;
    }
    const gapNow = dayDiff(last, today);
    const limit = stepMonths === 0 ? 14 : stepMonths === 1 ? 45 : stepMonths === 3 ? 110 : 390;
    const running = gapNow >= 0 && gapNow <= limit;
    let next: string | null = null;
    if (running) {
      if (stepMonths === 0) { const d = pd(last); d.setDate(d.getDate() + 7); while (ymd(d) < today) d.setDate(d.getDate() + 7); next = ymd(d); }
      else { let n = addMonths(last, stepMonths, day); let guard = 0; while (n < today && guard++ < 24) n = addMonths(n, stepMonths, day); next = n; }
    }
    out.push({ key, name: g.name, amount: lastTx.amount, kind: g.explicit ? 'confirmed' : 'pattern', stepMonths, day, last, next, running, count: dates.length, dates: dates.slice(-6).reverse(), amountVaries: amounts.some((a) => Math.abs(a - med) > med * 0.1) });
  }
  return out.sort((a, b) => (a.running === b.running ? 0 : a.running ? -1 : 1) || (a.next || '9').localeCompare(b.next || '9') || b.amount - a.amount);
}
