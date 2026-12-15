import { useEffect, useState } from 'react';
import { curSym } from './currency';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { DB, Tracker } from './types';
import { fmtINR, uid } from './store';
import { useBack } from './extra';
import { clampStartDay, addMonthKey, periodRange, periodOf, periodStats, isPausedOn } from './trackerPeriod';

const IDS_KEY = 'et_tracker_notif_ids';
const native = () => Capacitor.isNativePlatform();
const todayKey = () => dkey(new Date());
function dkey(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function nid(tid: string, slot: number) { let h = 7; for (const c of `${tid}:${slot}`) h = (h * 31 + c.charCodeAt(0)) % 2000000000; return h + 1; }

/** Daily local reminders (free, on the phone): "<name> taken?" with Yes / No buttons. */
export async function scheduleTrackers(trackers: Tracker[]) {
  if (!native()) return;
  try {
    const old: number[] = JSON.parse(localStorage.getItem(IDS_KEY) || '[]');
    if (old.length) await LocalNotifications.cancel({ notifications: old.map((id) => ({ id })) });
    const list: any[] = [];
    for (const t of trackers) { if (isPausedOn(t.pause, todayKey())) continue; t.times.forEach((tm, i) => {
      const [h, m] = tm.split(':').map(Number);
      if (isNaN(h) || isNaN(m)) return;
      list.push({ id: nid(t.id, i), title: t.name, body: `${t.name} taken?`, actionTypeId: 'TRACK', schedule: { on: { hour: h, minute: m }, allowWhileIdle: true }, extra: { tid: t.id, slot: i } });
    }); }
    localStorage.setItem(IDS_KEY, JSON.stringify(list.map((x) => x.id)));
    if (list.length) {
      const p = await LocalNotifications.checkPermissions();
      if (p.display !== 'granted') { const r = await LocalNotifications.requestPermissions(); if (r.display !== 'granted') return; }
      await LocalNotifications.registerActionTypes({ types: [{ id: 'TRACK', actions: [{ id: 'yes', title: '✓ Yes' }, { id: 'no', title: '✗ No' }] }] });
      await LocalNotifications.schedule({ notifications: list });
    }
  } catch { /* ignore */ }
}

let registered = false;
export function registerTrackerActions(update: (fn: (d: DB) => DB) => void) {
  if (!native() || registered) return;
  registered = true;
  LocalNotifications.addListener('localNotificationActionPerformed', (ev: any) => {
    const x = ev?.notification?.extra; const a = ev?.actionId;
    if (!x || (a !== 'yes' && a !== 'no')) return;
    update((d) => ({ ...d, trackers: d.trackers.map((t) => (t.id === x.tid ? mark(t, todayKey(), x.slot, a === 'yes' ? 'y' : 'n') : t)) }));
  });
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const tm12 = (v: string) => { const [h, m] = v.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
function mark(t: Tracker, date: string, slot: number, v: 'y' | 'n' | null): Tracker {
  const row = [...(t.log[date] || [])]; while (row.length < t.times.length) row.push(null);
  row[slot] = v;
  // remember when it was marked, only for today's entry (a day filled in later would get a wrong time); older entries stay without a time
  let at = t.at;
  if (date === todayKey()) { const a = [...((t.at || {})[date] || [])]; while (a.length < t.times.length) a.push(null); a[slot] = v ? hhmm(new Date()) : null; at = { ...(t.at || {}), [date]: a }; }
  return { ...t, log: { ...t.log, [date]: row }, ...(at ? { at } : {}) };
}

const curMonth = () => todayKey().slice(0, 7);
/** Today + n days, as YYYY-MM-DD. */
const addDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return dkey(d); };
/** One month from today, minus a day: 15 Dec -> 14 Jan. */
const plusMonth = () => { const d = new Date(); d.setMonth(d.getMonth() + 1); d.setDate(d.getDate() - 1); return dkey(d); };
const prevDay = (s: string) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() - 1); return dkey(d); };
function rangeLabel(d: string) { return new Date(d + 'T12:00:00').toLocaleString('en-IN', { day: 'numeric', month: 'short' }); }
function monthName(m: string) { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' }); }

export function TrackerScreen({ ctx }: { ctx: { db: DB; update: (fn: (d: DB) => DB) => void; back: () => void } }) {
  const { db, update } = ctx;
  const [form, setForm] = useState<Tracker | null>(null);
  const [sel, setSel] = useState<Record<string, string>>({});
  const [mon, setMon] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [editDay, setEditDay] = useState<Record<string, string>>({});
  const [pauseFor, setPauseFor] = useState('');
  const [pauseEnd, setPauseEnd] = useState('');
  useBack(true, () => { if (form) setForm(null); else ctx.back(); });
  useEffect(() => { scheduleTrackers(db.trackers); /* eslint-disable-next-line */ }, [JSON.stringify(db.trackers.map((t) => [t.id, t.name, t.times, t.pause]))]);
  const setT = (t: Tracker) => update((d) => ({ ...d, trackers: d.trackers.map((x) => (x.id === t.id ? t : x)) }));
  /** Pause from today until `to` (null = until the user resumes). */
  const pauseTo = (t: Tracker, to: string | null) => { setT({ ...t, pause: [...(t.pause || []), { from: todayKey(), to }] }); setPauseFor(''); };
  /** Resume now: today stops being paused, so today counts normally again. */
  const resumeNow = (t: Tracker) => {
    const end = prevDay(todayKey());
    setT({ ...t, pause: (t.pause || []).map((p) => (p.to === null || p.to >= todayKey() ? { ...p, to: end } : p)).filter((p) => p.to === null || p.from <= p.to) });
  };
  const activePause = (t: Tracker) => (t.pause || []).find((p) => p.from <= todayKey() && (p.to === null || p.to >= todayKey())) || null;

  if (form) {
    const set = (p: Partial<Tracker>) => setForm({ ...form, ...p });
    const n = form.times.length;
    return (
      <div className="screen">
        <button className="back-btn" onClick={() => setForm(null)}>‹ Back</button>
        <div className="greet">{db.trackers.some((x) => x.id === form.id) ? 'Edit tracker' : 'New tracker'}</div>
        <div className="card">
          <input className="input" placeholder="Name (Tiffin, Milk, Newspaper…)" value={form.name} onChange={(e) => set({ name: e.target.value })} />
          <input className="input" inputMode="decimal" placeholder={`Price per time (optional, ${curSym()})`} value={form.price ? String(form.price) : ''} onChange={(e) => set({ price: parseFloat(e.target.value) || undefined })} />
          <div className="sub" style={{ marginTop: 8 }}>Start counting from</div>
          <input className="input" type="month" value={form.start || curMonth()} onChange={(e) => set({ start: e.target.value || curMonth() })} />
          <div className="sub" style={{ marginTop: 8 }}>Month starts on day (1 to 28)</div>
          <input className="input" type="number" inputMode="numeric" min={1} max={28} value={clampStartDay(form.startDay)} onChange={(e) => set({ startDay: clampStartDay(e.target.value) })} />
          <div className="sub">1 = normal calendar month. With 5, a month runs 5th to 4th of the next month, and the count and bill follow that.</div>
          <div className="sub" style={{ marginTop: 8 }}>How many times a day?</div>
          <div className="seg">
            {[1, 2, 3].map((k) => (
              <button key={k} className={n === k ? 'seg-on' : ''} onClick={() => set({ times: Array.from({ length: k }, (_, i) => form.times[i] || ['13:00', '20:00', '08:00'][i]) })}>{k}×</button>
            ))}
          </div>
          {form.times.map((tm, i) => (
            <div key={i} className="split-row"><span style={{ flex: 1 }}>Reminder {i + 1}</span>
              <input className="input" type="time" style={{ width: 130, margin: 0 }} value={tm} onChange={(e) => set({ times: form.times.map((x, j) => (j === i ? e.target.value || x : x)) })} /></div>
          ))}
          <div className="sub">At each time your phone shows "{form.name || 'Tracker'} taken?" with Yes / No buttons.</div>
          <button className="btn-primary" style={{ marginTop: 10 }} onClick={() => {
            if (!form.name.trim()) return;
            const t = { ...form, name: form.name.trim() };
            update((d) => ({ ...d, trackers: d.trackers.some((x) => x.id === t.id) ? d.trackers.map((x) => (x.id === t.id ? t : x)) : [...d.trackers, t] }));
            setForm(null);
          }}>Save tracker</button>
          {db.trackers.some((x) => x.id === form.id) && <button className="link-danger" onClick={() => { if (confirm('Delete this tracker and its history?')) { update((d) => ({ ...d, trackers: d.trackers.filter((x) => x.id !== form.id) })); setForm(null); } }}>Delete tracker</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      <button className="back-btn" onClick={ctx.back}>‹ Back</button>
      <div className="greet">Daily trackers</div>
      <div className="sub">Tiffin, milk, newspaper… Get a reminder, tap Yes or No, and check each month's count against the vendor's bill.</div>
      {db.trackers.length === 0 && <div className="empty">No trackers yet.</div>}
      {db.trackers.map((t) => {
        const SD = clampStartDay(t.startDay);
        const m = mon[t.id] || periodOf(todayKey(), SD);
        const s = periodStats(t, m, todayKey());
        const startKey = `${t.start || '0000-00'}-${String(SD).padStart(2, '0')}`;
        const canPrev = periodRange(addMonthKey(m, -1), SD)[1] >= startKey;
        const canNext = periodRange(m, SD)[1] < todayKey();
        const title = SD === 1 ? monthName(m) : `${rangeLabel(s.from)} to ${rangeLabel(s.to)}`;
        const day = sel[t.id] || todayKey();
        const startM = t.start || curMonth();
        const ap = activePause(t);
        const rowSlots = (k: string) => t.log[k] || [];
        const row = t.log[day] || [];
        return (
          <div key={t.id} className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <b style={{ fontSize: 17 }}>{t.name}</b>
              <div style={{ display: 'flex', gap: 6 }}>
                {ap
                  ? <button className="btn-small" style={{ background: 'var(--accent)', color: 'var(--onaccent)' }} onClick={() => resumeNow(t)}>Resume</button>
                  : <button className="btn-small" onClick={() => { setPauseFor(pauseFor === t.id ? '' : t.id); setPauseEnd(''); }}>Pause</button>}
                <button className="btn-small" onClick={() => setForm(t)}>Edit</button>
              </div>
            </div>
            <div className="sub">{t.times.length}× a day at {t.times.join(', ')}{t.price ? ` · ${fmtINR(t.price)} each` : ''}</div>
            {ap && <div className="sub" style={{ color: 'var(--accent)' }}>Paused {ap.to ? `till ${rangeLabel(ap.to)}` : 'until you resume'} · no reminder, not counted</div>}
            {pauseFor === t.id && (
              <div className="card" style={{ marginTop: 8 }}>
                <div className="card-title">Pause {t.name}</div>
                <div className="sub">Paused days are not counted and no reminder comes. Days you already marked stay as they are.</div>
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <button className="btn-small" style={{ flex: 1 }} onClick={() => pauseTo(t, todayKey())}>Today</button>
                  <button className="btn-small" style={{ flex: 1 }} onClick={() => pauseTo(t, addDays(6))}>7 days</button>
                  <button className="btn-small" style={{ flex: 1 }} onClick={() => pauseTo(t, plusMonth())}>1 month</button>
                </div>
                <div className="split-row" style={{ marginTop: 6 }}><span style={{ flex: 1 }}>Till</span>
                  <input className="input" type="date" style={{ width: 160, margin: 0 }} min={todayKey()} value={pauseEnd} onChange={(e) => setPauseEnd(e.target.value)} /></div>
                <button className="btn-primary" style={{ marginTop: 8, opacity: pauseEnd ? 1 : .4 }} disabled={!pauseEnd} onClick={() => pauseTo(t, pauseEnd)}>Pause till this day</button>
                <button className="btn-small" style={{ marginTop: 6, width: '100%' }} onClick={() => pauseTo(t, null)}>Pause until I resume</button>
                <button className="btn-small" style={{ marginTop: 6, width: '100%' }} onClick={() => setPauseFor('')}>Cancel</button>
              </div>
            )}
            <div className="period-nav">
              <button disabled={!canPrev} style={{ opacity: !canPrev ? .35 : 1 }} onClick={() => setMon({ ...mon, [t.id]: addMonthKey(m, -1) })}>‹</button>
              <span>{title}</span>
              <button disabled={!canNext} style={{ opacity: !canNext ? .35 : 1 }} onClick={() => setMon({ ...mon, [t.id]: addMonthKey(m, 1) })}>›</button>
            </div>
            <div className="cal-grid" style={{ gridTemplateColumns: 'repeat(10, 1fr)', margin: '10px 0 6px' }}>
              {s.days.map((d) => {
                const bg = d.y > 0 ? (d.y >= t.times.length ? 'var(--accent)' : 'rgba(var(--accent-rgb),.45)') : d.n > 0 ? 'rgba(245,138,160,.55)' : d.paused ? 'var(--paused)' : 'var(--cell)';
                const on = d.y > 0 && d.y >= t.times.length;
                return <button key={d.key} className="cal-day" disabled={d.off} onClick={() => setSel({ ...sel, [t.id]: d.key })} style={{ opacity: d.off && !d.paused ? .35 : 1, background: bg, color: on ? 'var(--onaccent)' : d.paused ? 'var(--muted)' : 'var(--text)', padding: '7px 0', fontSize: 12, outline: d.key === day ? '2px solid var(--text)' : 'none' }}>{d.label}</button>;
              })}
            </div>
            <div className="legend"><span><i style={{ background: 'var(--accent)' }} />Taken</span><span><i style={{ background: 'rgba(245,138,160,.55)' }} />Missed</span><span><i style={{ background: 'var(--cell)' }} />Not marked</span>{s.pausedDays > 0 && <span><i style={{ background: 'var(--paused)' }} />Paused</span>}</div>
            <div className="kv" style={{ marginTop: 8 }}><span>{day === todayKey() ? 'Today' : day}</span><span /></div>
            {t.times.map((tm, i) => (
              <div key={i} className="split-row"><span style={{ flex: 1 }}>{tm}</span>
                <button className="btn-small" style={row[i] === 'y' ? { background: 'var(--accent)', color: 'var(--onaccent)' } : undefined} onClick={() => setT(mark(t, day, i, row[i] === 'y' ? null : 'y'))}>✓ Yes</button>
                <button className="btn-small" style={row[i] === 'n' ? { background: 'rgba(245,138,160,.6)' } : undefined} onClick={() => setT(mark(t, day, i, row[i] === 'n' ? null : 'n'))}>✗ No</button></div>
            ))}
            <div className="stat-row">
              <div><div className="stat-label">Taken</div><div className="stat-val">{s.units}{t.times.length > 1 ? ' times' : ' days'}</div></div>
              <div><div className="stat-label">Missed days</div><div className="stat-val">{s.missedDays}</div></div>
              {t.price ? <div><div className="stat-label">Bill for {SD === 1 ? monthName(m).split(' ')[0] : title}</div><div className="stat-val" style={{ color: 'var(--accent)' }}>{fmtINR(s.cost)}</div></div> : null}
            </div>
            {s.pausedDays > 0 && <div className="sub">{s.pausedDays} paused day{s.pausedDays > 1 ? 's' : ''} this month: no reminder, not counted, not charged.</div>}
            {t.price ? <div className="sub">{s.units} × {fmtINR(t.price)} = {fmtINR(s.cost)}. Compare with the vendor's bill. Counting starts from {monthName(startM)}.</div> : null}

            <button className="btn-small" style={{ marginTop: 8, width: '100%' }} onClick={() => setOpen({ ...open, [t.id]: !open[t.id] })}>{open[t.id] ? '▾ Hide date-wise' : '▸ Date-wise'}</button>
            {open[t.id] && (
              <div style={{ marginTop: 6 }}>
                {s.days.filter((d) => !d.off).length === 0 && <div className="sub">No days to show in this period yet.</div>}
                {s.days.filter((d) => !d.off).map((d) => {
                  const slots = rowSlots(d.key); const wd = new Date(d.key + 'T12:00:00').toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
                  const atRow = (t.at || {})[d.key] || [];
                  const takenAt = t.times.map((tt, i) => (slots[i] === 'y' ? `${t.times.length > 1 ? tm12(tt) + ' slot: ' : ''}${atRow[i] ? 'at ' + tm12(atRow[i] as string) : 'time not saved'}` : '')).filter(Boolean);
                  const status = d.y > 0 ? `Taken${t.times.length > 1 ? ` ${d.y}/${t.times.length}` : ''}` : d.n > 0 ? 'Missed' : d.paused ? 'Paused' : 'Not marked';
                  const ed = editDay[t.id] === d.key;
                  return (
                    <div key={d.key}>
                      <div className="kv" style={{ cursor: 'pointer', padding: '6px 0' }} onClick={() => setEditDay({ ...editDay, [t.id]: ed ? '' : d.key })}>
                        <span>{wd}</span>
                        <span style={{ color: d.y > 0 ? 'var(--accent)' : d.n > 0 ? '#f58aa0' : 'var(--muted)', textAlign: 'right' }}>{status}{t.price && d.y > 0 ? ` · ${fmtINR(d.y * t.price)}` : ''}</span>
                      </div>
                      {d.y > 0 && <div className="sub" style={{ marginTop: -2, marginBottom: 4, fontSize: 11 }}>{takenAt.join(' · ')}</div>}
                      {ed && t.times.map((tm, i) => (
                        <div key={i} className="split-row"><span style={{ flex: 1 }}>{tm}</span>
                          <button className="btn-small" style={slots[i] === 'y' ? { background: 'var(--accent)', color: 'var(--onaccent)' } : undefined} onClick={() => setT(mark(t, d.key, i, slots[i] === 'y' ? null : 'y'))}>✓ Yes</button>
                          <button className="btn-small" style={slots[i] === 'n' ? { background: 'rgba(245,138,160,.6)' } : undefined} onClick={() => setT(mark(t, d.key, i, slots[i] === 'n' ? null : 'n'))}>✗ No</button></div>
                      ))}
                    </div>
                  );
                })}
                <div className="kv" style={{ marginTop: 6, fontWeight: 700 }}><span>Total</span><span>{s.units}{t.times.length > 1 ? ' times' : ' days'}{t.price ? ` · ${fmtINR(s.cost)}` : ''}</span></div>
              </div>
            )}
          </div>
        );
      })}
      <button className="btn-primary" onClick={() => setForm({ id: uid(), name: '', times: ['13:00'], start: curMonth(), log: {} })}>+ New tracker</button>
    </div>
  );
}
