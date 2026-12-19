import { getTheme, setTheme, Theme } from './theme';
import { curSym } from './currency';
import { PermCard, ReconnectCard } from './permCard';
import { summarize } from './accounts';
import { Suspense, lazy, memo, useEffect, useMemo, useState } from 'react';
const TrendCharts = lazy(() => import('./charts').then((m) => ({ default: m.TrendCharts })));
import {
  DB,
  Txn,
  Period,
  CustomCategory,
} from './types';
import {
  fmtINR,
  todayStr,
  periodRange,
  periodMonths,
  periodLabel,
  shiftPeriod,
  txnsInRange,
  buildSummary,
  monthKey,
  prevMonthKey,
  categoryColor,
  allCategories,
  exportCSV,
  parseDate,
  toDateStr,
  fmtTime,
  budgetLimit,
  cmpNewest,
  timeOf,
  dayLabel,
} from './store';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { CatIcon, catIcon, NewCategorySheet } from './cat';
import { searchMore } from './moreSearch';
import { getProfile, setProfile, firstName, signOutLocal } from './auth';
import { useBack } from './extra';

/** Display only: drops stacked combining marks and invisible characters that draw on top of the line above. */
export const shownName = (n: string) => (n || '').replace(/[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
export interface Ctx {
  db: DB;
  update: (fn: (db: DB) => DB) => void;
  openAdd: (prefill?: Partial<Txn>) => void;
  openReview: () => void;
  openScreen: (s: string) => void;
  editTxn: (t: Txn) => void;
  openDetail: (t: Txn) => void;
  deleteTxn: (id: string) => void;
}

/* ---------- shared bits ---------- */

export function Donut({ segments, total, centerLabel, onPick }: { onPick?: (label: string) => void; segments: { label: string; value: number; color: string; icon?: string }[]; total: number; centerLabel: string }) {
  const [dAll, setDAll] = useState(false);
  const r = 70;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <svg width="170" height="170" viewBox="0 0 170 170">
        <circle cx="85" cy="85" r={r} fill="none" style={{ stroke: "var(--ring)" }} strokeWidth="18" />
        {segments.map((s, i) => {
          if (total <= 0 || s.value <= 0) return null;
          const frac = s.value / total;
          const dash = frac * c;
          const el = (
            <circle
              key={i}
              cx="85"
              cy="85"
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth="18"
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 85 85)"
              style={{ cursor: onPick ? 'pointer' : undefined, pointerEvents: 'stroke' }}
              onClick={() => onPick?.(s.label)}
            />
          );
          offset += dash;
          return el;
        })}
        <text x="85" y="80" textAnchor="middle" style={{ fill: "var(--text)" }} fontSize="17" fontWeight="700">{fmtINR(total)}</text>
        <text x="85" y="100" textAnchor="middle" style={{ fill: "var(--muted)" }} fontSize="11">{centerLabel}</text>
      </svg>
      <div style={{ flex: 1, minWidth: 0 }}>
        {(dAll ? segments : segments.slice(0, 5)).map((s) => (
          <div key={s.label} onClick={() => onPick?.(s.label)} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0', cursor: onPick ? 'pointer' : undefined }}>
            <span style={{ color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <span style={{ display: 'inline-block', width: 20, textAlign: 'center', marginRight: 5, fontSize: 14 }}>{s.icon || '•'}</span>
              {s.label}
            </span>
            <span style={{ color: 'var(--text)', fontWeight: 600 }}>{total > 0 ? Math.round((s.value / total) * 100) : 0}%</span>
          </div>
        ))}
        {segments.length > 5 && <button className="btn-small" onClick={() => setDAll(!dAll)}>{dAll ? 'Less' : `More (${segments.length - 5})`}</button>}
      </div>
    </div>
  );
}

export const TxnRow = memo(function TxnRow({ t, db, onEdit, onDelete }: { t: Txn; db: DB; onEdit: (t: Txn) => void; onDelete: (id: string) => void }) {
  const color = categoryColor(db, t.category);
  return (
    <div className="txn-row" onClick={() => onEdit(t)}>
      <CatIcon db={db} name={t.category} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block', minWidth: 0, lineHeight: 1.3 }}>{shownName(t.merchant)}</span>
          <span style={{ fontWeight: 700, color: t.kind === 'income' ? 'var(--pos)' : 'var(--text)', whiteSpace: 'nowrap' }}>
            {t.kind === 'transfer' ? '⇄ ' : t.kind === 'income' ? '+' : '−'}{fmtINR(t.amount)}
          </span>
        </div>
        <div className="txn-meta">
          {t.category} · {dayLabel(t.date, t.time || timeOf(t.createdAt))}
          {t.location ? ` · 📍 ${t.location}` : ''}
          {t.splits && t.splits.length > 0 ? ' · 👥 split' : ''}
          {t.receipt ? ' · 🧾' : ''}
        </div>
        {t.kind === 'expense' && !(t.splits && t.splits.length) && <button className="btn-small" style={{ marginTop: 6 }} onClick={(e) => { e.stopPropagation(); onEdit(t); }}>👥 Split</button>}
      </div>
      <button className="icon-btn" onClick={(e) => { e.stopPropagation(); onDelete(t.id); }} aria-label="Delete">✕</button>
    </div>
  );
}, (a, b) => a.t === b.t && a.db.customCategories === b.db.customCategories); // rows redraw only when their own transaction (or the category list) changes

/* ---------- Home ---------- */

function fmtDue(d: string) { const x = new Date(d + 'T00:00:00'); return isNaN(+x) ? d : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }

export function HomeScreen({ ctx }: { ctx: Ctx }) {
  const { db } = ctx;
  const [query, setQuery] = useState('');
  const [catView, setCatView] = useState<string | null>(null);
  const mk = monthKey(todayStr());
  const pmk = prevMonthKey(mk);
  const thisMonth = db.txns.filter((t) => monthKey(t.date) === mk);
  const prevMonth = db.txns.filter((t) => monthKey(t.date) === pmk);
  const spent = thisMonth.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0);
  const income = thisMonth.filter((t) => t.kind === 'income').reduce((a, t) => a + t.amount, 0);
  const prevSpent = prevMonth.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0);
  const delta = prevSpent > 0 ? Math.round(((spent - prevSpent) / prevSpent) * 100) : null;

  const byCat = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of thisMonth) if (t.kind === 'expense') m.set(t.category, (m.get(t.category) || 0) + t.amount);
    return [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ label, value, color: categoryColor(db, label), icon: catIcon(db, label) }));
  }, [db, mk]);

  const acctCount = useMemo(() => summarize(db.txns).length, [db.txns]);
  const dayNum = new Date().getDate();
  const daysInMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
  const todaySpent = thisMonth.filter((t) => t.kind === 'expense' && t.date === todayStr()).reduce((a, t) => a + t.amount, 0);
  const dailyAvg = spent / Math.max(1, dayNum);
  const projected = dailyAvg * daysInMonth;
  const unpaid = db.bills.filter((b) => !b.paid).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  const recent = [...db.txns]
    .sort(cmpNewest)
    .filter((t) => !query || matchesQuery(t, query.toLowerCase()))
    .slice(0, 25);

  return (
    <div className="screen">
      <div className="greet">Hi {firstName(getProfile()?.name || '')} 👋</div>
      <div className="sub">{periodLabel('month', todayStr())}</div>
      <ReconnectCard />
      <PermCard />
      {db.review.length > 0 && (
        <button className="review-banner" onClick={ctx.openReview}>
          📥 {db.review.length} transaction{db.review.length > 1 ? 's' : ''} waiting in Review — tap to confirm
        </button>
      )}

      <div className="section-title">This month</div>
      <div className="sub" style={{ marginTop: -6 }}>What came in, what went out, and the pace.</div>

      <div className="card hero">
        <div className="stat-label" style={{ marginBottom: 6 }}>This month only · tap a slice for details</div>
        <Donut segments={byCat} total={spent} centerLabel="Spent" onPick={setCatView} />
        <div className="stat-row">
          <div><div className="stat-label">Income</div><div className="stat-val" style={{ color: 'var(--pos)' }}>{fmtINR(income)}</div></div>
          <div><div className="stat-label">Spent</div><div className="stat-val">{fmtINR(spent)}</div></div>
          <div><div className="stat-label">Saved</div><div className="stat-val" style={{ color: 'var(--accent)' }}>{fmtINR(income - spent)}</div></div>
        </div>
        {delta !== null && (
          <div className="delta">{delta > 0 ? '▲' : '▼'} {Math.abs(delta)}% vs last month</div>
        )}
      </div>

      <TotalBudgetCard db={db} update={ctx.update} spent={spent} monthKeys={[monthKey(todayStr())]} label={periodLabel('month', todayStr())} singleMonth={monthKey(todayStr())} />

      <div className="card">
        <div className="card-title">Today &amp; pace</div>
        <div className="insight">
          <div><span className="stat-label">Spent today</span><b>{fmtINR(todaySpent)}</b></div>
          <div><span className="stat-label">Daily average</span><b>{fmtINR(dailyAvg)}</b></div>
          <div><span className="stat-label">Month-end pace</span><b>{fmtINR(projected)}</b></div>
        </div>
      </div>

      <Insights db={db} thisMonth={thisMonth} prevMonth={prevMonth} />
      {acctCount > 0 && <div className="card" onClick={() => ctx.openScreen('accounts')} style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><div><div style={{ fontWeight: 600 }}>💳 Accounts &amp; cards</div><div className="sub">{acctCount} found from your SMS and email · tap for spent, received, top payees</div></div><div>›</div></div>}
      {catView && <CategorySheet db={db} label={catView} thisMonth={thisMonth} prevMonth={prevMonth} close={() => setCatView(null)} onEdit={(t) => { setCatView(null); ctx.openDetail(t); }} onDelete={ctx.deleteTxn} />}

      <div className="section-title">Bills & dues</div>
      <div className="card">
        {unpaid ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 600 }}>{unpaid.name}</div>
              <div className="sub">{fmtINR(unpaid.amount)} due on {fmtDue(unpaid.dueDate)}</div>
            </div>
            <button className="btn-small" onClick={() => ctx.openScreen('bills')}>View</button>
          </div>
        ) : (
          <div className="sub">No dues pending 🎉</div>
        )}
      </div>

      <input className="input" placeholder="🔍 Search transactions, shops, places…" value={query} onChange={(e) => setQuery(e.target.value)} />

      <div className="section-title">Recent transactions</div>
      <div className="sub" style={{ marginTop: -6 }}>Newest first. Tap one for details, or search above.</div>
      {recent.length === 0 ? (
        <div className="empty">No transactions yet. Tap + to add your first expense, or sync from bank SMS / email.</div>
      ) : (
        recent.map((t) => <TxnRow key={t.id} t={t} db={db} onEdit={ctx.openDetail} onDelete={ctx.deleteTxn} />)
      )}
    </div>
  );
}

/* ---------- Analyse ---------- */


/** One overall monthly budget: set it, see the limit for the period, what is spent and what is left. */
function TotalBudgetCard({ db, update, spent, monthKeys, label, singleMonth }: { db: DB; update: (fn: (d: DB) => DB) => void; spent: number; monthKeys: string[]; label: string; singleMonth?: string }) {
  const tb = db.totalBudget;
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState('');
  const limit = tb ? monthKeys.reduce((a, k) => a + budgetLimit(tb, k), 0) : 0;
  const left = limit - spent;
  const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
  const num = parseFloat(val.replace(/[^\d.]/g, ''));
  const ok = !isNaN(num) && num > 0;
  const save = (onlyThisMonth: boolean) => {
    update((d) => {
      const old = d.totalBudget;
      if (onlyThisMonth && singleMonth) return { ...d, totalBudget: { category: 'Total', monthlyLimit: old?.monthlyLimit ?? num, months: { ...(old?.months || {}), [singleMonth]: num } } };
      return { ...d, totalBudget: { category: 'Total', monthlyLimit: num, months: old?.months } };
    });
    setEdit(false);
  };
  return (
    <div className="card">
      <div className="card-title">Total budget · {label}</div>
      {tb && limit > 0 ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <div><div className="stat-label">Budget</div><div className="stat-val">{fmtINR(limit)}</div></div>
            <div><div className="stat-label">Spent</div><div className="stat-val">{fmtINR(spent)}</div></div>
            <div><div className="stat-label">{left >= 0 ? 'Left' : 'Over by'}</div><div className="stat-val" style={{ color: left >= 0 ? 'var(--pos)' : '#ff4757' }}>{fmtINR(Math.abs(left))}</div></div>
          </div>
          <div className="ring" style={{ marginTop: 8 }}><div style={{ width: `${Math.min(100, pct)}%`, background: pct > 100 ? '#ff4757' : 'var(--accent)' }} /></div>
          <div className="sub">{pct}% used</div>
        </>
      ) : <div className="sub">No total budget set{tb ? ' for this period' : ''}. Set one to see how much is left.</div>}
      {!edit ? (
        <button className="btn-small" style={{ marginTop: 8 }} onClick={() => { setVal(tb ? String(singleMonth ? budgetLimit(tb, singleMonth) : tb.monthlyLimit) : ''); setEdit(true); }}>{tb ? 'Change total budget' : 'Set total budget'}</button>
      ) : (
        <div style={{ marginTop: 8 }}>
          <input className="input" inputMode="decimal" placeholder={`Monthly total budget (${curSym()})`} value={val} onChange={(e) => setVal(e.target.value)} />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            <button className="btn-small" disabled={!ok} onClick={() => save(false)}>Save for every month</button>
            {singleMonth && <button className="btn-small" disabled={!ok} onClick={() => save(true)}>Only this month</button>}
            {tb && <button className="btn-small" style={{ color: 'var(--neg)' }} onClick={() => { if (confirm('Remove the total budget?')) { update((d) => ({ ...d, totalBudget: undefined })); setEdit(false); } }}>Remove</button>}
            <button className="btn-small" onClick={() => setEdit(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function AnalyseScreen({ ctx }: { ctx: Ctx }) {
  const { db } = ctx;
  const [period, setPeriod] = useState<Period>('month');
  const [anchor, setAnchor] = useState(todayStr());
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [catSel, setCatSel] = useState<string | null>(null);
  const [catAll, setCatAll] = useState(false);
  const [budAll, setBudAll] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [showCatForm, setShowCatForm] = useState(false);
  const [showIncCatForm, setShowIncCatForm] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState('#ff9f43');
  const [newCatBudget, setNewCatBudget] = useState('');

  const [s, e] = periodRange(period, anchor, db);
  const tx = txnsInRange(db, s, e).filter((t) => t.kind === kind);
  const total = tx.reduce((a, t) => a + t.amount, 0);
  const months = periodMonths(period, anchor, db);

  const byCat = useMemo(() => {
    const m = new Map<string, { value: number; count: number }>();
    for (const t of tx) {
      const cur = m.get(t.category) || { value: 0, count: 0 };
      cur.value += t.amount;
      cur.count += 1;
      m.set(t.category, cur);
    }
    return [...m.entries()]
      .sort((a, b) => b[1].value - a[1].value)
      .map(([label, v]) => ({ label, value: v.value, count: v.count, color: categoryColor(db, label), icon: catIcon(db, label) }));
  }, [tx, db]);

  const byShop = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tx) m.set(t.merchant, (m.get(t.merchant) || 0) + t.amount);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [tx]);

  const budgets = db.budgets.map((b) => {
    const spent = tx.filter((t) => t.category === b.category).reduce((a, t) => a + t.amount, 0);
    const scaled = period === 'month' ? budgetLimit(b, monthKey(anchor)) : (() => { let tot = 0; const sd = parseDate(s); for (let i = 0; i < months; i++) tot += budgetLimit(b, monthKey(toDateStr(new Date(sd.getFullYear(), sd.getMonth() + i, 1)))); return tot; })();
    return { ...b, spent, scaled, pct: scaled > 0 ? Math.round((spent / scaled) * 100) : 0 };
  });
  const customBudgets = db.customCategories
    .filter((c) => c.budget && c.kind !== 'income')
    .map((c) => {
      const spent = tx.filter((t) => t.category === c.name).reduce((a, t) => a + t.amount, 0);
      const scaled = (c.budget || 0) * months;
      return { category: c.name, spent, scaled, pct: scaled > 0 ? Math.round((spent / scaled) * 100) : 0 };
    });

  const upcoming = useMemo(() => {
    const today = todayStr();
    const in30 = toDateStr(new Date(Date.now() + 30 * 86400000));
    const bills = db.bills.filter((b) => !b.paid && b.dueDate >= today && b.dueDate <= in30).map((b) => ({ name: b.name, amount: b.amount, date: b.dueDate, what: 'Bill' }));
    const rec = db.recurring.filter((r) => r.active && r.nextDate >= today && r.nextDate <= in30).map((r) => ({ name: r.name, amount: r.amount, date: r.nextDate, what: 'Recurring' }));
    return [...bills, ...rec].sort((a, b) => a.date.localeCompare(b.date));
  }, [db]);

  return (
    <div className="screen">
      <div className="greet">Analyse</div>
      <div className="sub">Where the money went, budgets, and what is coming up.</div>
      <div className="seg">
        {(['month', 'quarter', 'year', 'all'] as Period[]).map((p) => (
          <button key={p} className={period === p ? 'seg-on' : ''} onClick={() => setPeriod(p)}>{p === 'all' ? 'All time' : p[0].toUpperCase() + p.slice(1)}</button>
        ))}
      </div>
      {period !== 'all' && (
        <div className="period-nav">
          <button onClick={() => setAnchor(shiftPeriod(anchor, period as 'month' | 'quarter' | 'year', -1))}>‹</button>
          <span>{periodLabel(period, anchor)}</span>
          <button onClick={() => setAnchor(shiftPeriod(anchor, period as 'month' | 'quarter' | 'year', 1))}>›</button>
        </div>
      )}
      <div className="seg">
        <button className={kind === 'expense' ? 'seg-on' : ''} onClick={() => setKind('expense')}>Expenses</button>
        <button className={kind === 'income' ? 'seg-on' : ''} onClick={() => setKind('income')}>Income</button>
      </div>

      <div className="card">
        <div className="card-title">{kind === 'expense' ? 'Total spent' : 'Total income'} · {periodLabel(period, anchor)}</div>
        <div style={{ fontSize: 28, fontWeight: 800 }}>{fmtINR(total)}</div>
        <div className="sub">{tx.length} transaction{tx.length === 1 ? '' : 's'}</div>
        <div style={{ marginTop: 12 }}>
          <Donut segments={byCat} total={total} centerLabel={kind === 'expense' ? 'Spent' : 'Income'} onPick={setCatSel} />
        </div>
      </div>

      <Suspense fallback={null}><TrendCharts db={db} period={period} anchor={anchor} kind={kind} onShift={(d) => setAnchor(shiftPeriod(anchor, period as 'month' | 'quarter' | 'year', d))} colorOf={(c) => categoryColor(db, c)} /></Suspense>

      <TotalBudgetCard db={db} update={ctx.update} spent={txnsInRange(db, s, e).filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0)} monthKeys={(() => { const k: string[] = []; const sd = parseDate(s); for (let i = 0; i < months; i++) k.push(monthKey(toDateStr(new Date(sd.getFullYear(), sd.getMonth() + i, 1)))); return period === 'month' ? [monthKey(anchor)] : k; })()} label={periodLabel(period, anchor)} singleMonth={period === 'month' ? monthKey(anchor) : undefined} />

      <div className="card">
        <div className="card-title">Budgets {months > 1 ? `(× ${months} months)` : ''}</div>
        {budgets.length === 0 && customBudgets.length === 0 ? (
          <div className="sub">No budgets yet — set one below or in a custom category.</div>
        ) : (
          [...budgets, ...customBudgets].map((b) => (
            <div key={b.category} style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span>{b.category}</span>
                <span>{fmtINR(b.spent)} / {fmtINR(b.scaled)} · {b.pct}%</span>
              </div>
              <div className="ring"><div style={{ width: `${Math.min(100, b.pct)}%`, background: b.pct > 100 ? '#ff4757' : 'var(--accent)' }} /></div>
            </div>
          ))
        )}
        <div className="sub" style={{ marginTop: 6 }}>Set a monthly budget per category:</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          {(budAll ? allCategories(db) : allCategories(db).slice(0, 5)).map((c) => {
            const cur = db.budgets.find((b) => b.category === c.name);
            return (
              <button
                key={c.name}
                className="chip"
                onClick={() => {
                  const mk = monthKey(anchor);
                  const v = prompt(`Budget for ${c.name} (${curSym()}). Leave empty to remove.`, cur ? String(budgetLimit(cur, mk)) : '');
                  if (v === null) return;
                  const n = parseFloat(v.replace(/[^\d.]/g, ''));
                  const thisMonthOnly = !isNaN(n) && n > 0 && !!cur && !confirm(`Set ${curSym()}${n} for EVERY month?\nOK = every month\nCancel = only ${periodLabel('month', anchor)}`);
                  ctx.update((d) => {
                    const old = d.budgets.find((b) => b.category === c.name);
                    const rest = d.budgets.filter((b) => b.category !== c.name);
                    if (isNaN(n) || n <= 0) return { ...d, budgets: rest };
                    if (thisMonthOnly && old) return { ...d, budgets: [...rest, { ...old, months: { ...(old.months || {}), [mk]: n } }] };
                    return { ...d, budgets: [...rest, { category: c.name, monthlyLimit: n, months: old?.months }] };
                  });
                }}
              >
                {c.name}{cur ? ` · ${curSym()}${budgetLimit(cur, monthKey(anchor))}` : ' +'}
              </button>
            );
          })}
          {allCategories(db).length > 5 && <button className="chip" onClick={() => setBudAll(!budAll)}>{budAll ? 'Less' : `More (${allCategories(db).length - 5})`}</button>}
        </div>
      </div>

      {catSel && <CatTxnSheet db={db} label={catSel} kind={kind} list={tx.filter((t) => t.category === catSel)} periodText={periodLabel(period, anchor)} close={() => setCatSel(null)} onEdit={(t) => { setCatSel(null); ctx.openDetail(t); }} onDelete={ctx.deleteTxn} />}
      {byCat.length > 0 && (
        <div className="card">
          <div className="card-title">Categories <span className="sub">(tap to see all)</span></div>
          {(catAll ? byCat : byCat.slice(0, 5)).map((c) => (
            <div key={c.label} onClick={() => setCatSel(c.label)} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '6px 0', cursor: 'pointer' }}>
              <span>{c.icon} {c.label} <span style={{ color: 'var(--muted)' }}>({c.count} payment{c.count > 1 ? 's' : ''})</span></span>
              <span style={{ fontWeight: 600 }}>{fmtINR(c.value)} · {total > 0 ? Math.round((c.value / total) * 100) : 0}%</span>
            </div>
          ))}
          {byCat.length > 5 && <button className="btn-small btn-wide" onClick={() => setCatAll(!catAll)}>{catAll ? 'Show less' : `More (${byCat.length - 5} more)`}</button>}
        </div>
      )}

      {byShop.length > 0 && (
        <div className="card">
          <div className="card-title">Top shops & people</div>
          {byShop.map(([m, v]) => (
            <div key={m} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span>{m}</span><span style={{ fontWeight: 600 }}>{fmtINR(v)}</span>
              </div>
              <div className="ring"><div style={{ width: `${Math.max(4, Math.round((v / (byShop[0]?.[1] || 1)) * 100))}%`, background: '#1e90ff' }} /></div>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="card-title">AI money summary <span className="tag">on-device</span></div>
        {summary ? (
          <div className="summary">{summary}</div>
        ) : (
          <button className="btn-primary" onClick={() => setSummary(buildSummary(db, period, anchor))}>
            Summarise {period === 'all' ? 'all time' : `my ${period}`}
          </button>
        )}
        <div className="sub" style={{ marginTop: 8 }}>Built only from your real numbers — no data leaves the phone.</div>
      </div>

      <div className="card">
        <div className="card-title">Coming up · next 30 days</div>
        {upcoming.length === 0 ? (
          <div className="sub">Nothing due in the next 30 days.</div>
        ) : (
          upcoming.map((u, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '3px 0' }}>
              <span>{u.name} <span style={{ color: 'var(--muted)' }}>· {u.what} · {u.date.slice(5)}</span></span>
              <span style={{ fontWeight: 600 }}>{fmtINR(u.amount)}</span>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <div className="card-title">Your categories</div>
        {db.customCategories.length === 0 && <div className="sub">No custom categories yet.</div>}
        {db.customCategories.map((c: CustomCategory) => (
          <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, padding: '4px 0' }}>
            <span><CatIcon db={db} name={c.name} size={22} /> {c.name}{c.kind === 'income' ? ' · income' : ''}{c.budget ? ` · ${curSym()}${c.budget}/mo` : ''}</span>
            <button className="icon-btn" onClick={() => ctx.update((d) => ({ ...d, customCategories: d.customCategories.filter((x) => x.name !== c.name) }))}>✕</button>
          </div>
        ))}
        <button className="btn-small" style={{ marginTop: 8 }} onClick={() => setShowCatForm(true)}>+ Add custom category</button>
        <button className="btn-small" style={{ marginTop: 8, marginLeft: 8 }} onClick={() => setShowIncCatForm(true)}>+ Add income category</button>
        {showIncCatForm && <NewCategorySheet kind="income" db={db} update={ctx.update} close={() => setShowIncCatForm(false)} onCreated={() => {}} />}
        {showCatForm && <NewCategorySheet db={db} update={ctx.update} close={() => setShowCatForm(false)} onCreated={() => {}} />}
      </div>
    </div>
  );
}

/** Search by name, category, place, note, amount (300 or 300.00), source or the kind of payment. */
function matchesQuery(t: { merchant: string; category: string; location?: string; note?: string; amount: number; source?: string; kind?: string }, q: string): boolean {
  const n = q.replace(/[₹,\s]/g, '');
  return t.merchant.toLowerCase().includes(q) || t.category.toLowerCase().includes(q) || (t.location || '').toLowerCase().includes(q) || (t.note || '').toLowerCase().includes(q) || (!!n && /^[\d.]+$/.test(n) && String(t.amount).startsWith(n)) || (t.source || '') === q || (t.kind || '') === q;
}

/* ---------- History ---------- */

export function HistoryScreen({ ctx }: { ctx: Ctx }) {
  const { db } = ctx;
  const [period, setPeriod] = useState<Period>('month');
  const [anchor, setAnchor] = useState(todayStr());
  const [query, setQuery] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const [limit, setLimit] = useState(60);
  const [sort, setSort] = useState<'new' | 'old' | 'high' | 'low'>('new');

  const [s, e] = periodRange(period, anchor, db);
  let tx = txnsInRange(db, s, e);
  if (day) tx = tx.filter((t) => t.date === day);
  if (query) {
    const q = query.toLowerCase();
    tx = tx.filter((t) => matchesQuery(t, q));
  }
  tx = [...tx].sort(sort === 'old' ? (a, b) => -cmpNewest(a, b) : sort === 'high' ? (a, b) => b.amount - a.amount : sort === 'low' ? (a, b) => a.amount - b.amount : cmpNewest);
  const spent = tx.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0);
  const income = tx.filter((t) => t.kind === 'income').reduce((a, t) => a + t.amount, 0);

  // Calendar for the anchor month
  const d0 = parseDate(anchor);
  const y = d0.getFullYear();
  const m = d0.getMonth();
  const firstDow = (new Date(y, m, 1).getDay() + 6) % 7; // Monday-first
  const dim = new Date(y, m + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(firstDow).fill(null)];
  for (let d = 1; d <= dim; d++) cells.push(toDateStr(new Date(y, m, d)));
  const daySpend = new Map<string, number>();
  for (const t of db.txns) if (t.kind === 'expense') daySpend.set(t.date, (daySpend.get(t.date) || 0) + t.amount);
  const maxDay = Math.max(1, ...[...daySpend.values()]);

  async function downloadCSV() {
    const csv = exportCSV(tx);
    const fileName = `expenses-${s}-to-${e}.csv`;
    try {
      await Filesystem.writeFile({ path: fileName, data: btoa(unescape(encodeURIComponent(csv))), directory: Directory.Cache });
      const uri = await Filesystem.getUri({ path: fileName, directory: Directory.Cache });
      await Share.share({ title: 'Expense export', url: uri.uri, dialogTitle: 'Save or share CSV' });
    } catch {
      // Web fallback: browser download
      const blob = new Blob([csv], { type: 'text/csv' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      a.click();
    }
  }

  return (
    <div className="screen">
      <div className="greet">History</div>
      <div className="sub">Every transaction. Pick a period, a day, or tap a row for details.</div>
      <div className="seg">
        {(['month', 'quarter', 'year', 'all'] as Period[]).map((p) => (
          <button key={p} className={period === p ? 'seg-on' : ''} onClick={() => { setPeriod(p); setDay(null); }}>{p === 'all' ? 'All time' : p[0].toUpperCase() + p.slice(1)}</button>
        ))}
      </div>
      {period !== 'all' && (
        <div className="period-nav">
          <button onClick={() => { setAnchor(shiftPeriod(anchor, period as 'month' | 'quarter' | 'year', -1)); setDay(null); }}>‹</button>
          <span>{periodLabel(period, anchor)}</span>
          <button onClick={() => { setAnchor(shiftPeriod(anchor, period as 'month' | 'quarter' | 'year', 1)); setDay(null); }}>›</button>
        </div>
      )}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <div><div className="stat-label">Spent</div><div className="stat-val">{fmtINR(spent)}</div></div>
          <div><div className="stat-label">Income</div><div className="stat-val" style={{ color: 'var(--pos)' }}>{fmtINR(income)}</div></div>
          <div><div className="stat-label">Net</div><div className="stat-val" style={{ color: 'var(--accent)' }}>{fmtINR(income - spent)}</div></div>
        </div>
        <button className="btn-small" style={{ marginTop: 10 }} onClick={downloadCSV}>⬇ Export CSV ({tx.length})</button>
      </div>

      {period === 'month' && (
        <div className="card">
          <div className="cal-grid">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <div key={i} className="cal-head">{d}</div>)}
            {cells.map((ds, i) => {
              if (!ds) return <div key={i} />;
              const v = daySpend.get(ds) || 0;
              const heat = v > 0 ? 0.15 + 0.85 * (v / maxDay) : 0;
              return (
                <button
                  key={ds}
                  className={`cal-day ${day === ds ? 'cal-day-on' : ''}`}
                  style={{ background: v > 0 ? `rgba(var(--accent-rgb),${heat})` : 'var(--cell)', color: 'var(--text)' }}
                  onClick={() => setDay(day === ds ? null : ds)}
                >
                  {Number(ds.slice(8))}
                </button>
              );
            })}
          </div>
          {day && <div className="sub" style={{ marginTop: 6 }}>Showing {day} — tap again to clear.</div>}
        </div>
      )}

      <input className="input" placeholder="🔍 Search name, category, amount, note…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="seg" style={{ marginTop: 6 }}>
        {([['new', 'Newest'], ['old', 'Oldest'], ['high', 'Highest'], ['low', 'Lowest']] as const).map(([k, l]) => <button key={k} className={sort === k ? 'seg-on' : ''} onClick={() => setSort(k)}>{l}</button>)}
      </div>
      {tx.length === 0 ? (
        <div className="empty">No transactions in this range.</div>
      ) : (
        <>
          {tx.slice(0, limit).map((t) => <TxnRow key={t.id} t={t} db={db} onEdit={ctx.openDetail} onDelete={ctx.deleteTxn} />)}
          {tx.length > limit && <button className="btn-small btn-wide" onClick={() => setLimit(limit + 100)}>Show more ({tx.length - limit} left)</button>}
        </>
      )}
    </div>
  );
}

/* ---------- Bills ---------- */

export function BillsScreen({ ctx }: { ctx: Ctx }) {
  const { db } = ctx;
  const [name, setName] = useState('');
  const [type, setType] = useState<'credit_card' | 'utility' | 'subscription' | 'other'>('utility');
  const [amount, setAmount] = useState('');
  const [due, setDue] = useState(todayStr());
  const [showForm, setShowForm] = useState(false);

  const sorted = [...db.bills].sort((a, b) => (a.paid === b.paid ? a.dueDate.localeCompare(b.dueDate) : a.paid ? 1 : -1));

  return (
    <div className="screen">
      <div className="greet">Bills & dues</div>
      {sorted.length === 0 && <div className="empty">No pending bills. Bills in your bank or biller SMS and emails (amount and due date) show up here by themselves, or add one yourself.</div>}
      {sorted.map((b) => (
        <div key={b.id} className="card" style={{ opacity: b.paid ? 0.55 : 1 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 700 }}>{b.name}</div>
              <div className="sub">{fmtINR(b.amount)} due on {fmtDue(b.dueDate)}{b.minDue ? ` · minimum ${fmtINR(b.minDue)}` : ''} · {b.type.replace('_', ' ')}{b.auto ? ' · found in SMS/email' : ''}</div>
            </div>
            <button
              className="btn-small" style={b.paid ? undefined : { background: 'var(--accent)', color: 'var(--onaccent)', border: 'none', flexShrink: 0 }}
              onClick={() => ctx.update((d) => ({ ...d, bills: d.bills.map((x) => (x.id === b.id ? { ...x, paid: !x.paid } : x)) }))}
            >
              {b.paid ? 'Paid ✓' : 'Mark as paid'}
            </button>
          </div>
          <button className="link-danger" onClick={() => ctx.update((d) => ({ ...d, bills: d.bills.filter((x) => x.id !== b.id) }))}>Delete bill</button>
        </div>
      ))}
      {showForm ? (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input className="input" placeholder="Bill name (e.g. HDFC card, BESCOM)" value={name} onChange={(e) => setName(e.target.value)} />
          <select className="input" value={type} onChange={(e) => setType(e.target.value as any)}>
            <option value="credit_card">Credit card</option>
            <option value="utility">Utility (electricity / gas / water / mobile / Wi-Fi / DTH)</option>
            <option value="subscription">Subscription</option>
            <option value="other">Other</option>
          </select>
          <input className="input" placeholder={`Amount ${curSym()}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          <button
            className="btn-primary"
            onClick={() => {
              const n = parseFloat(amount.replace(/[^\d.]/g, ''));
              if (!name.trim() || isNaN(n)) return;
              ctx.update((d) => ({ ...d, bills: [...d.bills, { id: Math.random().toString(36).slice(2, 10), name: name.trim(), type, amount: n, dueDate: due, paid: false }] }));
              setName(''); setAmount(''); setShowForm(false);
            }}
          >
            Add bill
          </button>
        </div>
      ) : (
        <button className="btn-primary" onClick={() => setShowForm(true)}>+ Add bill</button>
      )}
      <div className="sub" style={{ marginTop: 12 }}>No Pay Later, no loans — this app only tracks bills you owe.</div>
    </div>
  );
}

/* ---------- More ---------- */

export function MoreScreen({ ctx }: { ctx: Ctx }) {
  const { db } = ctx;
  const [theme, setThemeState] = useState<Theme>(getTheme());
  const total = db.accounts.reduce((a, x) => a + x.balance, 0);
  const items: { label: string; sub: string; screen: string }[] = [
    { label: '📧 Email auto-sync', sub: db.lastSync ? `Last sync: ${db.lastSyncResult || db.lastSync}` : 'Read bank emails into Review', screen: 'email' },
    { label: '💬 Add from bank SMS', sub: 'Paste an SMS, or read your phone inbox', screen: 'sms' },
    { label: '📄 Import statement', sub: 'PDF, CSV or Excel file → Review', screen: 'import' },
    { label: '🏦 Accounts & deposits', sub: db.accounts.length ? `${db.accounts.length} accounts · Total ${fmtINR(total)}` : 'Add bank, card, wallet or FD', screen: 'deposits' },
    { label: '🗓️ Daily trackers', sub: db.trackers.length ? `${db.trackers.length} tracker${db.trackers.length > 1 ? 's' : ''} · tiffin, milk, paper…` : 'Tiffin, milk, newspaper: reminders + monthly count', screen: 'trackers' },
    { label: '🧾 Bill split: friends & who owes you', sub: 'Friends you split bills with, who owes you, and every expense split with each person', screen: 'friends' },
    { label: '🧾 Bill split: groups', sub: 'Trip or flat groups: invite on WhatsApp, see who owes whom', screen: 'shared' },
    { label: '🔁 Recurring & subscriptions', sub: db.recurring.filter((r) => r.active).length ? `${db.recurring.filter((r) => r.active).length} active` : 'Salary, rent, Netflix…', screen: 'recurring' },
    { label: '🏷️ Auto-categorise rules', sub: db.rules.length ? `${db.rules.length} rule${db.rules.length > 1 ? 's' : ''} — e.g. Swiggy → Food` : 'Set a category once per shop', screen: 'rules' },
    { label: '💾 Backup & restore', sub: db.lastBackup ? `Last backup: ${db.lastBackupResult || db.lastBackup}` : 'Save or restore all data as a file', screen: 'backup' },
    { label: '🧾 Receipts', sub: 'All receipt photos: search, filter, zoom, share', screen: 'receipts' },
    { label: '🏠 Family & function budget (shared)', sub: 'One shared home or function budget with family, invited on WhatsApp', screen: 'family' },
    { label: '🛠️ Repair names & transfers', sub: 'Fix wrong income names and move own-account transfers out of income/spending: preview first', screen: 'repair' },
    { label: '🤝 Ledger & interest', sub: 'Money lent or borrowed: monthly interest, payments, settle', screen: 'ledger' },
    { label: '🔁 AutoPay', sub: 'Auto-debits found in SMS, email and imports: how many, and when the next debit is due', screen: 'autopay' },
    { label: '💳 Accounts & cards', sub: 'Found automatically from SMS and email: spent, received, top payees', screen: 'accounts' },
    { label: '💱 Currency & converter', sub: 'App currency, live rates: USD ⇄ INR, EUR, CNY…', screen: 'currency' },
    { label: '⚙️ Settings & customize', sub: 'Theme, accent colour, paise, start screen, Gmail check time', screen: 'settings' },
    { label: '📤 Export data', sub: 'CSV, Excel, PDF or JSON with category, date and account filters', screen: 'export' },
    { label: '🔒 App lock', sub: (() => { try { return localStorage.getItem('et_lock_v1') ? 'ON: PIN asked when you open the app' : 'Off: set a PIN or fingerprint'; } catch { return 'PIN or fingerprint'; } })(), screen: 'lock' },
    { label: '🔐 Google account', sub: 'Sign in, Gmail accounts to read, Drive backup', screen: 'google' },
  ];
  const byScreen = new Map(items.map((i) => [i.screen, i]));
  const sections: { title: string; hint: string; keys: string[] }[] = [
    { title: 'Add your money data', hint: 'Bring in bank messages, emails and files', keys: ['sms', 'email', 'import', 'receipts'] },
    { title: 'My money', hint: 'Accounts, auto-debits, bills and loans', keys: ['accounts', 'deposits', 'autopay', 'recurring', 'trackers', 'ledger'] },
    { title: 'Bill split with friends', hint: 'Split a trip or flat bill and see who owes whom', keys: ['friends', 'shared', 'person', 'person wise', 'split person', 'every expense'] },
    { title: 'Family & function budget', hint: 'One budget shared with family members', keys: ['family'] },
    { title: 'Tools', hint: 'Rules, fixes, export and backup', keys: ['rules', 'repair', 'export', 'backup'] },
    { title: 'Settings', hint: 'Look, lock, currency and sign-in', keys: ['settings', 'currency', 'lock', 'google'] },
  ];
  const [q, setQ] = useState('');
  const [famNames, setFamNames] = useState<string[]>([]);
  useEffect(() => { import('./familyApi').then((m) => m.famMine()).then((l) => setFamNames(l.map((x) => x.name))).catch(() => {}); }, []);
  const hits = useMemo(() => searchMore(db, q, items, famNames), [db, q, famNames]);
  const row = (it: { label: string; sub: string; screen: string }) => (
    <button key={it.screen} className="menu-item" onClick={() => ctx.openScreen(it.screen)}>
      <div><div style={{ fontWeight: 600 }}>{it.label}</div><div className="sub">{it.sub}</div></div>
      <span>›</span>
    </button>
  );
  return (
    <div className="screen">
      <div className="greet">More</div>
      <input className="input" type="search" placeholder="🔎 Search: backup, lock, budget, group, dark…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search settings and features" />
      {q.trim() ? (
        <>
          {hits.length === 0 && <div className="empty">Nothing found for "{q}". Try another word, like backup, lock, group or budget.</div>}
          {hits.map((h) => (
            <button key={h.title + h.screen} className="menu-item" onClick={() => ctx.openScreen(h.screen)}>
              <div><div style={{ fontWeight: 600 }}>{h.title}</div><div className="sub">in {h.where}</div></div>
              <span>›</span>
            </button>
          ))}
        </>
      ) : (
        <>
          {sections.map((sec) => (
            <div key={sec.title}>
              <div className="card-title" style={{ marginTop: 14 }}>{sec.title}</div>
              <div className="sub" style={{ marginBottom: 6 }}>{sec.hint}</div>
              {sec.keys.map((k) => byScreen.get(k)).filter(Boolean).map((it) => row(it!))}
              {sec.title === 'Settings' && (
                <button className="menu-item" onClick={() => { const n: Theme = theme === 'dark' ? 'light' : 'dark'; setTheme(n); setThemeState(n); }}>
                  <div><div style={{ fontWeight: 600 }}>{theme === 'dark' ? '🌙 Dark theme' : '☀️ Light theme'}</div><div className="sub">Tap to switch to {theme === 'dark' ? 'light' : 'dark'}</div></div>
                  <span>⇄</span>
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {!q.trim() && <ProfileCard />}
      {!q.trim() && <div className="card">
        <div className="card-title">About this build</div>
        <div className="sub">
          Expense Tracker v1.9.70 (build 83). Data stays on this phone (and your own Google Drive backup). Bank SMS and Gmail bank emails (Gmail API, your accounts) are read automatically and added to your ledger. Duplicates are skipped and non-transactions go to an Ignored list you can restore. Sideloaded build, not on Play Store.
        </div>
      </div>}
    </div>
  );
}

function ProfileCard() {
  const p = getProfile();
  const [name, setName] = useState(p?.name || '');
  const [saved, setSaved] = useState(false);
  if (!p) return null;
  return (
    <div className="card">
      <div className="card-title">Your account</div>
      <div className="sub">Signed in as {p.email} ({p.method === 'google' ? 'Google' : 'email'}). The greeting uses your name.</div>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <input className="input" style={{ flex: 1, margin: 0 }} value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} placeholder="Your name" />
        <button className="btn-small" disabled={!name.trim() || name.trim() === p.name} onClick={() => { setProfile({ ...p, name: name.trim() }); setSaved(true); }}>Save</button>
      </div>
      {saved && <div className="sub" style={{ marginTop: 4 }}>Saved. You will see "Hi {firstName(name)}" on Home.</div>}
      <button className="btn-small" style={{ marginTop: 8 }} onClick={() => { if (confirm('Sign out? Your data stays on this phone. You will sign in again when you open the app.')) { signOutLocal(); location.reload(); } }}>Sign out</button>
    </div>
  );
}

/* ---------- Pie slice detail + insights ---------- */

type SortMode = 'recent' | 'high' | 'low';
function sortTx(list: Txn[], mode: SortMode): Txn[] {
  const a = [...list];
  if (mode === 'high') return a.sort((x, y) => y.amount - x.amount);
  if (mode === 'low') return a.sort((x, y) => x.amount - y.amount);
  return a.sort((x, y) => (y.date + (y.time || '')).localeCompare(x.date + (x.time || '')));
}
function SortChips({ mode, setMode }: { mode: SortMode; setMode: (m: SortMode) => void }) {
  return (
    <div style={{ display: 'flex', gap: 6, margin: '6px 0' }}>
      {([['recent', 'Most recent'], ['high', 'High → low'], ['low', 'Low → high']] as [SortMode, string][]).map(([m, l]) => (
        <button key={m} className="chip" style={mode === m ? { background: 'var(--accent)', color: 'var(--onaccent)' } : undefined} onClick={() => setMode(m)}>{l}</button>
      ))}
    </div>
  );
}
function CatTxnSheet({ db, label, kind, list, periodText, close, onEdit, onDelete }: { db: DB; label: string; kind: string; list: Txn[]; periodText: string; close: () => void; onEdit: (t: Txn) => void; onDelete: (id: string) => void }) {
  const [mode, setMode] = useState<SortMode>('recent');
  const [lim, setLim] = useState(15);
  useBack(true, close);
  const total = list.reduce((a, t) => a + t.amount, 0);
  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title"><CatIcon db={db} name={label} size={30} /> {label}</div>
        <div className="sub">{periodText} · {list.length} {kind} transaction{list.length === 1 ? '' : 's'}</div>
        <div style={{ fontSize: 28, fontWeight: 800, margin: '6px 0' }}>{fmtINR(total)}</div>
        <SortChips mode={mode} setMode={setMode} />
        {sortTx(list, mode).slice(0, lim).map((t) => <TxnRow key={t.id} t={t} db={db} onEdit={onEdit} onDelete={onDelete} />)}
        {list.length > 15 && <button className="btn-small btn-wide" onClick={() => setLim(lim > 15 ? 15 : list.length)}>{lim > 15 ? 'Show less' : `Show more (${list.length - 15} more)`}</button>}
        <button className="btn-primary" style={{ marginTop: 12, width: '100%' }} onClick={close}>Close</button>
      </div>
    </div>
  );
}

function CategorySheet({ db, label, thisMonth, prevMonth, close, onEdit, onDelete }: { db: DB; label: string; thisMonth: Txn[]; prevMonth: Txn[]; close: () => void; onEdit: (t: Txn) => void; onDelete: (id: string) => void }) {
  const [mode, setMode] = useState<SortMode>('recent');
  const list = thisMonth.filter((t) => t.kind === 'expense' && t.category === label);
  const total = list.reduce((a, t) => a + t.amount, 0);
  const all = thisMonth.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0);
  const prev = prevMonth.filter((t) => t.kind === 'expense' && t.category === label).reduce((a, t) => a + t.amount, 0);
  const days = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
  const perDay = new Array(days).fill(0);
  for (const t of list) { const d = parseInt(t.date.slice(8, 10), 10); if (d >= 1 && d <= days) perDay[d - 1] += t.amount; }
  const maxDay = Math.max(1, ...perDay);
  const byShop = new Map<string, { sum: number; n: number }>();
  for (const t of list) { const k = t.merchant; const v = byShop.get(k) || { sum: 0, n: 0 }; v.sum += t.amount; v.n++; byShop.set(k, v); }
  const shops = [...byShop.entries()].sort((a, b) => b[1].sum - a[1].sum).slice(0, 6);
  const color = categoryColor(db, label);
  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title"><CatIcon db={db} name={label} size={30} /> {label}</div>
        <div className="sub">This month · {list.length} transaction{list.length === 1 ? '' : 's'} · {all > 0 ? Math.round((total / all) * 100) : 0}% of all spending</div>
        <div style={{ fontSize: 28, fontWeight: 800, margin: '6px 0' }}>{fmtINR(total)}</div>
        {prev > 0 ? <div className="delta">{total >= prev ? '▲' : '▼'} {Math.abs(Math.round(((total - prev) / prev) * 100))}% vs last month ({fmtINR(prev)})</div> : <div className="sub">Nothing in this category last month.</div>}
        <div className="card-title" style={{ marginTop: 12 }}>By day</div>
        <svg width="100%" height="70" viewBox={`0 0 ${days * 10} 70`} preserveAspectRatio="none">
          {perDay.map((v, i) => <rect key={i} x={i * 10 + 1} y={66 - (v / maxDay) * 62} width="8" height={Math.max(v > 0 ? 3 : 1, (v / maxDay) * 62)} rx="2" fill={v > 0 ? color : 'var(--ring)'} />)}
        </svg>
        <div style={{ display: 'flex', justifyContent: 'space-between' }} className="sub"><span>1</span><span>{days}</span></div>
        <div className="card-title" style={{ marginTop: 12 }}>Where the money went</div>
        {shops.map(([name, v]) => (
          <div key={name} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 14 }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name} <span className="sub">× {v.n}</span></span>
            <b>{fmtINR(v.sum)}</b>
          </div>
        ))}
        <div className="card-title" style={{ marginTop: 12 }}>All transactions</div>
        <SortChips mode={mode} setMode={setMode} />
        {sortTx(list, mode).map((t) => <TxnRow key={t.id} t={t} db={db} onEdit={onEdit} onDelete={onDelete} />)}
        <button className="btn-primary" style={{ marginTop: 12, width: '100%' }} onClick={close}>Close</button>
      </div>
    </div>
  );
}

function Insights({ db, thisMonth, prevMonth }: { db: DB; thisMonth: Txn[]; prevMonth: Txn[] }) {
  const ex = thisMonth.filter((t) => t.kind === 'expense');
  if (ex.length < 3) return null;
  const lines: string[] = [];
  const shop = new Map<string, number>();
  for (const t of ex) shop.set(t.merchant, (shop.get(t.merchant) || 0) + t.amount);
  const top = [...shop.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top) lines.push(`Most paid to: ${top[0]}, ${fmtINR(top[1])}`);
  const big = [...ex].sort((a, b) => b.amount - a.amount)[0];
  lines.push(`Biggest expense: ${fmtINR(big.amount)} to ${big.merchant} (${big.date.slice(8, 10)}/${big.date.slice(5, 7)})`);
  const cat = (l: Txn[]) => { const m = new Map<string, number>(); for (const t of l) if (t.kind === 'expense') m.set(t.category, (m.get(t.category) || 0) + t.amount); return m; };
  const a = cat(thisMonth), b = cat(prevMonth);
  let best: [string, number] | null = null;
  for (const [k, v] of a) { const pv = b.get(k) || 0; if (pv >= 500 && v > pv * 1.3 && (!best || v - pv > best[1])) best = [k, v - pv]; }
  if (best) lines.push(`${best[0]} is up ${fmtINR(best[1])} vs last month`);
  const wk = ex.filter((t) => { const d = new Date(t.date + 'T00:00:00').getDay(); return d === 0 || d === 6; }).reduce((s, t) => s + t.amount, 0);
  const tot = ex.reduce((s, t) => s + t.amount, 0);
  if (tot > 0) lines.push(`Weekends: ${Math.round((wk / tot) * 100)}% of spending`);
  return (
    <div className="card">
      <div className="card-title">Insights this month</div>
      {lines.map((l) => <div key={l} className="sub" style={{ padding: '3px 0', color: 'var(--text2)' }}>• {l}</div>)}
    </div>
  );
}
