import { useMemo, useRef, useState } from 'react';
import { DB, Txn, Period } from './types';
import { fmtINR, periodRange, shiftPeriod } from './store';

/* Light SVG charts for the Analyse tab: income vs expense per period as bars or dotted lines, savings, running balance, averages,
   peaks, change vs the previous period, categories stacked per bucket, top payees, weekday pattern. Transfers are never counted. */
export type By = 'day' | 'week' | 'month' | 'quarter' | 'year';
export interface Bucket { label: string; full: string; inc: number; exp: number; n: number }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const num = (s: string) => Number(s);
const ymd = (d: string) => ({ y: num(d.slice(0, 4)), m: num(d.slice(5, 7)), d: num(d.slice(8, 10)) });
const dayNo = (d: string) => { const p = ymd(d); return Math.floor(Date.UTC(p.y, p.m - 1, p.d) / 86400000); };
export const byOptions = (p: Period): By[] => (p === 'month' ? ['day', 'week'] : p === 'quarter' ? ['month', 'week'] : p === 'year' ? ['month', 'quarter'] : ['year', 'month']);
const idxOf = (by: By, s: string) => {
  const a = ymd(s);
  if (by === 'day') { const b = dayNo(s); return (d: string) => dayNo(d) - b; }
  if (by === 'week') { const b = dayNo(s); return (d: string) => Math.floor((dayNo(d) - b) / 7); }
  if (by === 'month') { const b = a.y * 12 + a.m - 1; return (d: string) => num(d.slice(0, 4)) * 12 + num(d.slice(5, 7)) - 1 - b; }
  if (by === 'quarter') { const b = a.y * 4 + Math.floor((a.m - 1) / 3); return (d: string) => num(d.slice(0, 4)) * 4 + Math.floor((num(d.slice(5, 7)) - 1) / 3) - b; }
  const b = a.y; return (d: string) => num(d.slice(0, 4)) - b;
};
/** Number of buckets and their names for a date range. */
export function bucketNames(by: By, s: string, e: string): { label: string; full: string }[] {
  const ix = idxOf(by, s); const n = ix(e) + 1; const a = ymd(s); const out: { label: string; full: string }[] = [];
  for (let i = 0; i < n; i++) {
    if (by === 'day') { const dt = new Date(a.y, a.m - 1, a.d + i); out.push({ label: String(dt.getDate()), full: `${dt.getDate()} ${MON[dt.getMonth()]} ${dt.getFullYear()}` }); }
    else if (by === 'week') { const d1 = new Date(a.y, a.m - 1, a.d + i * 7), d2 = new Date(a.y, a.m - 1, a.d + i * 7 + 6); out.push({ label: `${d1.getDate()} ${MON[d1.getMonth()]}`, full: `${d1.getDate()} ${MON[d1.getMonth()]} to ${d2.getDate()} ${MON[d2.getMonth()]} ${d2.getFullYear()}` }); }
    else if (by === 'month') { const t = a.y * 12 + a.m - 1 + i; const y = Math.floor(t / 12), m = t % 12; out.push({ label: MON[m], full: `${MON[m]} ${y}` }); }
    else if (by === 'quarter') { const t = a.y * 4 + Math.floor((a.m - 1) / 3) + i; out.push({ label: 'Q' + ((t % 4) + 1), full: `Q${(t % 4) + 1} ${Math.floor(t / 4)}` }); }
    else out.push({ label: String(a.y + i), full: String(a.y + i) });
  }
  return out;
}
/** One pass over the transactions: income and expense per bucket (transfers skipped). */
export function buildBuckets(txns: Txn[], by: By, s: string, e: string): Bucket[] {
  const names = bucketNames(by, s, e); const ix = idxOf(by, s);
  const bs: Bucket[] = names.map((x) => ({ ...x, inc: 0, exp: 0, n: 0 }));
  for (const t of txns) {
    if (t.date < s || t.date > e) continue;
    if (t.kind !== 'income' && t.kind !== 'expense') continue;
    const b = bs[ix(t.date)]; if (!b) continue;
    if (t.kind === 'income') b.inc += t.amount; else b.exp += t.amount; b.n++;
  }
  return bs;
}
export function totalsOf(txns: Txn[], s: string, e: string) {
  let inc = 0, exp = 0, n = 0;
  for (const t of txns) { if (t.date < s || t.date > e) continue; if (t.kind === 'income') { inc += t.amount; n++; } else if (t.kind === 'expense') { exp += t.amount; n++; } }
  return { inc, exp, sav: inc - exp, n };
}
export const compact = (v: number) => { const a = Math.abs(v), sg = v < 0 ? '-' : ''; return a >= 1e7 ? sg + +(a / 1e7).toFixed(1) + 'Cr' : a >= 1e5 ? sg + +(a / 1e5).toFixed(1) + 'L' : a >= 1e3 ? sg + +(a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'k' : sg + Math.round(a); };
const C = { inc: '#2ed573', exp: '#ff6b81', sav: '#70a1ff', bal: '#f9ca24' };
const W = 340, H = 190, PL = 40, PR = 8, PT = 16, PB = 22;

function niceMax(v: number) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }

type Metric = 'both' | 'savings' | 'balance';
export function TrendCharts({ db, period, anchor, kind, onShift, colorOf }: { db: DB; period: Period; anchor: string; kind: 'expense' | 'income'; onShift: (d: 1 | -1) => void; colorOf: (c: string) => string }) {
  const [s, e] = periodRange(period, anchor, db);
  const opts = byOptions(period);
  const [byPick, setBy] = useState<By>(opts[0]);
  const by: By = opts.includes(byPick) ? byPick : opts[0];
  const [mode, setMode] = useState<'bars' | 'line'>('bars');
  const [metric, setMetric] = useState<Metric>('both');
  const [sel, setSel] = useState<number | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const touch = useRef<number | null>(null);

  const bs = useMemo(() => buildBuckets(db.txns, by, s, e), [db.txns, by, s, e]);
  const cur = useMemo(() => totalsOf(db.txns, s, e), [db.txns, s, e]);
  const prev = useMemo(() => { if (period === 'all') return null; const [ps, pe] = periodRange(period, shiftPeriod(anchor, period, -1), db); return totalsOf(db.txns, ps, pe); }, [db.txns, period, anchor, db]);
  const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);

  // series for the chosen metric
  const series = useMemo(() => {
    let run = 0;
    const bal = bs.map((b) => (run += b.inc - b.exp));
    if (metric === 'savings') return [{ key: 'sav', color: C.sav, name: 'Savings', v: bs.map((b) => b.inc - b.exp) }];
    if (metric === 'balance') return [{ key: 'bal', color: C.bal, name: 'Cumulative savings', v: bal }];
    return [{ key: 'inc', color: C.inc, name: 'Income', v: bs.map((b) => b.inc) }, { key: 'exp', color: C.exp, name: 'Expense', v: bs.map((b) => b.exp) }];
  }, [bs, metric]);
  const all = series.flatMap((x) => x.v);
  const hi = niceMax(Math.max(0, ...all)); const lo = Math.min(0, ...all); const loN = lo < 0 ? -niceMax(-lo) : 0;
  const y = (v: number) => PT + (1 - (v - loN) / (hi - loN || 1)) * (H - PT - PB);
  const n = bs.length || 1; const gw = (W - PL - PR) / n; const cx = (i: number) => PL + gw * (i + 0.5);
  const ticks = [0, 1, 2, 3, 4].map((i) => loN + ((hi - loN) * i) / 4);
  const every = Math.ceil(n / 12);
  const mode2 = metric === 'balance' ? 'line' : mode; // a running balance only reads as a line

  const mainKey = metric === 'both' ? 'exp' : series[0].key; const mainV = series.find((x) => x.key === mainKey)!.v;
  const nz = mainV.map((v, i) => [v, i] as const).filter(([v]) => v !== 0);
  const pk = nz.length > 2 ? nz.reduce((a, b) => (b[0] > a[0] ? b : a)) : null; const lw = nz.length > 2 ? nz.reduce((a, b) => (b[0] < a[0] ? b : a)) : null;
  const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

  // detail of the tapped bucket
  const detail = useMemo(() => {
    if (sel === null || !bs[sel]) return null;
    const ix = idxOf(by, s); const rows = db.txns.filter((t) => t.date >= s && t.date <= e && (t.kind === 'income' || t.kind === 'expense') && ix(t.date) === sel);
    const top = (k: string) => rows.filter((t) => t.kind === k).sort((a, b) => b.amount - a.amount).slice(0, 3);
    return { b: bs[sel], inc: top('income'), exp: top('expense') };
  }, [sel, bs, db.txns, by, s, e]);

  // categories stacked per bucket
  const cats = useMemo(() => {
    const ix = idxOf(by, s); const tot = new Map<string, number>(); const per: Map<string, number>[] = bs.map(() => new Map());
    for (const t of db.txns) { if (t.kind !== kind || t.date < s || t.date > e) continue; const i = ix(t.date); if (!per[i]) continue; tot.set(t.category, (tot.get(t.category) || 0) + t.amount); per[i].set(t.category, (per[i].get(t.category) || 0) + t.amount); }
    const order = [...tot.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c); const top = order.slice(0, 5);
    return { top, hasOther: order.length > 5, per, order };
  }, [db.txns, by, s, e, bs, kind]);
  const wk = useMemo(() => { // average per weekday over the days of the period that have passed
    const sum = [0, 0, 0, 0, 0, 0, 0], cnt = [0, 0, 0, 0, 0, 0, 0]; const last = e < new Date().toISOString().slice(0, 10) ? e : new Date().toISOString().slice(0, 10);
    for (let d = dayNo(s); d <= dayNo(last); d++) cnt[(d + 3) % 7]++; // 1970-01-01 was a Thursday; index 0 = Monday
    for (const t of db.txns) if (t.kind === kind && t.date >= s && t.date <= e) sum[(dayNo(t.date) + 3) % 7] += t.amount;
    return sum.map((v, i) => (cnt[i] ? v / cnt[i] : 0));
  }, [db.txns, kind, s, e]);

  const stackMax = niceMax(Math.max(1, ...cats.per.map((m) => [...m.values()].reduce((a, b) => a + b, 0))));
  const ys = (v: number) => PT + (1 - v / stackMax) * (H - PT - PB);
  const wkMax = Math.max(1, ...wk);

  const Chip = ({ on, label, go }: { on: boolean; label: string; go: () => void }) => <button className={on ? 'seg-on' : ''} onClick={go}>{label}</button>;
  const stat = (label: string, v: number, p: number | null, good: 'up' | 'down' | 'none') => (
    <div style={{ flex: 1, minWidth: 0 }}><div className="stat-label">{label}</div><div style={{ fontWeight: 700, fontSize: 15 }}>{fmtINR(v)}</div>
      {p !== null && <div style={{ fontSize: 11, color: good === 'none' ? 'var(--muted)' : (p > 0) === (good === 'up') ? C.inc : C.exp }}>{p > 0 ? '▲' : p < 0 ? '▼' : '='} {Math.abs(p)}% vs last</div>}</div>
  );
  const svgProps = { viewBox: `0 0 ${W} ${H}`, style: { width: '100%', touchAction: 'pan-y' as const } };

  return (
    <>
      <div className="card" onTouchStart={(ev) => { touch.current = ev.touches[0].clientX; }} onTouchEnd={(ev) => { if (touch.current === null || period === 'all') return; const dx = ev.changedTouches[0].clientX - touch.current; touch.current = null; if (Math.abs(dx) > 70) { setSel(null); onShift(dx < 0 ? 1 : -1); } }}>
        <div className="card-title">Income, expense and savings</div>
        <div style={{ display: 'flex', gap: 10, marginBottom: 8 }}>
          {stat('Income', cur.inc, prev ? pct(cur.inc, prev.inc) : null, 'up')}
          {stat('Expense', cur.exp, prev ? pct(cur.exp, prev.exp) : null, 'down')}
          {stat('Saved', cur.sav, prev && prev.sav > 0 ? pct(cur.sav, prev.sav) : null, 'up')}
        </div>
        <div className="seg" style={{ marginBottom: 6 }}><Chip on={mode2 === 'bars'} label="Bars" go={() => setMode('bars')} /><Chip on={mode2 === 'line'} label="Line" go={() => setMode('line')} /></div>
        <div className="seg" style={{ marginBottom: 6 }}><Chip on={metric === 'both'} label="Income + expense" go={() => setMetric('both')} /><Chip on={metric === 'savings'} label="Savings" go={() => setMetric('savings')} /><Chip on={metric === 'balance'} label="Cumulative" go={() => setMetric('balance')} /></div>
        <div className="seg" style={{ marginBottom: 4 }}>{opts.map((o) => <Chip key={o} on={by === o} label={'By ' + o} go={() => { setBy(o); setSel(null); }} />)}</div>
        <svg {...svgProps} role="img" aria-label="Income and expense chart">
          {ticks.map((t, i) => <g key={i}><line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={t === 0 ? 1 : 0.5} /><text x={PL - 4} y={y(t) + 3} textAnchor="end" fontSize="8" style={{ fill: 'var(--muted)' }}>{compact(t)}</text></g>)}
          {sel !== null && <rect x={PL + gw * sel} y={PT} width={gw} height={H - PT - PB} fill="rgba(255,255,255,.07)" />}
          {mode2 === 'bars' && series.map((sr, si) => sr.v.map((v, i) => { const bw = Math.max(1.5, Math.min(16, gw * (series.length > 1 ? 0.38 : 0.6))); const x = series.length > 1 ? cx(i) + (si === 0 ? -bw : 0.5) : cx(i) - bw / 2; const y0 = y(0), y1 = y(v); return <rect key={sr.key + i} x={x} y={Math.min(y0, y1)} width={bw} height={Math.max(v === 0 ? 0 : 1, Math.abs(y0 - y1))} fill={sr.key === 'sav' && v < 0 ? C.exp : sr.color} rx="1" />; }))}
          {mode2 === 'line' && series.map((sr) => <g key={sr.key}>
            <polyline fill="none" stroke={sr.color} strokeWidth="2" strokeLinejoin="round" points={sr.v.map((v, i) => `${cx(i)},${y(v)}`).join(' ')} />
            {sr.v.map((v, i) => <circle key={i} cx={cx(i)} cy={y(v)} r={n > 40 ? 1.6 : 3} fill={sr.color} />)}
            {n <= 8 && sr.v.map((v, i) => { const o = series.length > 1 ? series.find((z) => z.key !== sr.key)!.v[i] : v - 1; const below = series.length > 1 && v < o; const ty = below ? y(v) + 12 : y(v) - 6; return (v !== 0 || n <= 6) && <text key={"t" + i} x={Math.min(W - PR - 8, Math.max(PL + 8, cx(i)))} y={Math.min(H - PB - 3, Math.max(PT + 8, ty))} textAnchor="middle" fontSize="9" stroke="#1b1f27" strokeWidth="2.5" paintOrder="stroke" style={{ fill: sr.color }}>{compact(v)}</text>; })}
          </g>)}
          {metric !== 'balance' && series.map((sr) => <line key={'a' + sr.key} x1={PL} x2={W - PR} y1={y(avg(sr.v))} y2={y(avg(sr.v))} stroke={sr.color} strokeDasharray="4 3" strokeWidth="1" opacity=".7" />)}
          {pk && <text x={cx(pk[1])} y={y(pk[0]) - 3} textAnchor="middle" fontSize="9" style={{ fill: '#fff' }}>▲</text>}
          {lw && <text x={cx(lw[1])} y={y(lw[0]) + (mode2 === 'bars' ? -3 : 11)} textAnchor="middle" fontSize="9" style={{ fill: '#fff' }}>▼</text>}
          {bs.map((b, i) => i % every === 0 && <text key={'l' + i} x={cx(i)} y={H - 7} textAnchor="middle" fontSize="8" style={{ fill: 'var(--muted)' }}>{b.label}</text>)}
          {bs.map((_, i) => <rect key={'h' + i} x={PL + gw * i} y={PT} width={gw} height={H - PT - PB} fill="transparent" onClick={() => setSel(sel === i ? null : i)} />)}
        </svg>
        {metric === 'balance' && <div className="sub">Cumulative savings: income minus expense added up over the selected period, starting from 0. It is not your bank balance.</div>}
        <div className="legend" style={{ flexWrap: 'wrap' }}>{series.map((sr) => <span key={sr.key}><i style={{ background: sr.color }} /> {sr.name} (avg {compact(avg(sr.v))})</span>)}</div>
        {pk && lw && <div className="sub" style={{ marginTop: 4 }}>▲ highest {metric === 'both' ? 'expense' : series[0].name.toLowerCase()}: {bs[pk[1]].full}, {fmtINR(pk[0])} · ▼ lowest: {bs[lw[1]].full}, {fmtINR(lw[0])}. Dashed line is the average. Swipe left or right to change period.</div>}
        {detail && (
          <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
            <div style={{ fontWeight: 700 }}>{detail.b.full}</div>
            <div className="kv"><span>Income</span><b style={{ color: C.inc }}>{fmtINR(detail.b.inc)}</b></div>
            <div className="kv"><span>Expense</span><b style={{ color: C.exp }}>{fmtINR(detail.b.exp)}</b></div>
            <div className="kv"><span>Saved</span><b>{fmtINR(detail.b.inc - detail.b.exp)}</b></div>
            <div className="sub">{detail.b.n} transaction{detail.b.n === 1 ? '' : 's'}</div>
            {detail.exp.length > 0 && <div className="sub" style={{ marginTop: 4 }}>Top expenses: {detail.exp.map((t) => `${t.merchant} ${fmtINR(t.amount)}`).join(' · ')}</div>}
            {detail.inc.length > 0 && <div className="sub">Top income: {detail.inc.map((t) => `${t.merchant} ${fmtINR(t.amount)}`).join(' · ')}</div>}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-title">{kind === 'expense' ? 'Spending' : 'Income'} by category, per {by}</div>
        <svg {...svgProps} role="img" aria-label="Categories stacked per period">
          {[0, 1, 2, 3, 4].map((i) => { const t = (stackMax * i) / 4; return <g key={i}><line x1={PL} x2={W - PR} y1={ys(t)} y2={ys(t)} stroke="var(--line)" strokeWidth={0.5} /><text x={PL - 4} y={ys(t) + 3} textAnchor="end" fontSize="8" style={{ fill: 'var(--muted)' }}>{compact(t)}</text></g>; })}
          {cats.per.map((m, i) => { let acc = 0; const bw = Math.max(2, Math.min(22, gw * 0.7)); const parts: [string, number][] = []; let other = 0; for (const [c, v] of m) { if (cats.top.includes(c)) parts.push([c, v]); else other += v; } if (other) parts.push(['Other', other]); parts.sort((a, b) => cats.top.indexOf(a[0]) - cats.top.indexOf(b[0]) || 0);
            return <g key={i} onClick={() => setSel(sel === i ? null : i)}>{parts.filter(([c]) => !focus || c === focus || (focus === 'Other' && !cats.top.includes(c))).map(([c, v]) => { const y0 = ys(acc), y1 = ys(acc + v); acc += v; return <rect key={c} x={cx(i) - bw / 2} y={y1} width={bw} height={Math.max(0.8, y0 - y1)} fill={c === 'Other' ? '#8395a7' : colorOf(c)} />; })}<rect x={PL + gw * i} y={PT} width={gw} height={H - PT - PB} fill="transparent" /></g>; })}
          {bs.map((b, i) => i % every === 0 && <text key={'l' + i} x={cx(i)} y={H - 7} textAnchor="middle" fontSize="8" style={{ fill: 'var(--muted)' }}>{b.label}</text>)}
        </svg>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          {[...cats.top, ...(cats.hasOther ? ['Other'] : [])].map((c) => <button key={c} className="chip" style={{ borderColor: focus === c ? '#fff' : 'transparent', opacity: !focus || focus === c ? 1 : 0.45 }} onClick={() => setFocus(focus === c ? null : c)}><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, marginRight: 5, background: c === 'Other' ? '#8395a7' : colorOf(c) }} />{c}</button>)}
        </div>
        <div className="sub" style={{ marginTop: 4 }}>Tap a category to see only that one in every {by}. Tap a bar for that {by}'s numbers above.</div>
      </div>

      <div className="card">
        <div className="card-title">Which day of the week</div>
        <svg viewBox={`0 0 ${W} 110`} style={{ width: '100%' }} role="img" aria-label="Average per weekday">
          {wk.map((v, i) => { const h = (v / wkMax) * 70; const x = 14 + i * 46; return <g key={i}><rect x={x} y={80 - h} width="30" height={Math.max(1, h)} fill={kind === 'expense' ? C.exp : C.inc} rx="2" opacity={v === Math.max(...wk) ? 1 : 0.6} /><text x={x + 15} y={76 - h} textAnchor="middle" fontSize="8" style={{ fill: 'var(--muted)' }}>{compact(v)}</text><text x={x + 15} y="94" textAnchor="middle" fontSize="9" style={{ fill: 'var(--muted)' }}>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}</text></g>; })}
        </svg>
        <div className="sub">Average {kind === 'expense' ? 'spent' : 'received'} on that weekday in this period.</div>
      </div>

    </>
  );
}
