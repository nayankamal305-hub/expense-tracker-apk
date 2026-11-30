import { useEffect, useState } from 'react';
import { getSettings, setSettings, ACCENTS, StartTab } from './settings';
import { getTheme, setTheme } from './theme';
import { fmtINR } from './store';

export function SettingsScreen({ back, go }: { back: () => void; go: (s: string) => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((x) => x + 1); window.addEventListener('et-settings', f); return () => window.removeEventListener('et-settings', f); }, []);
  const s = getSettings();
  const row = (label: string, sub: string, control: React.ReactNode) => (
    <div className="kv" style={{ alignItems: 'center', gap: 10 }}><span style={{ flex: 1 }}>{label}<div className="sub">{sub}</div></span>{control}</div>
  );
  const tabs: [StartTab, string][] = [['home', 'Home'], ['analyse', 'Analyse'], ['history', 'History'], ['bills', 'Bills'], ['more', 'More']];
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Settings</div>
      <div className="card">
        <div className="card-title">Look</div>
        {row('Theme', 'Dark or light', <select className="btn-small" value={getTheme()} onChange={(e) => { setTheme(e.target.value as any); tick((x) => x + 1); }}><option value="dark">Dark</option><option value="light">Light</option></select>)}
        <div className="sub" style={{ marginTop: 8 }}>Accent colour</div>
        <div style={{ display: 'flex', gap: 10, margin: '6px 0', flexWrap: 'wrap' }}>
          {ACCENTS.map((a) => <button key={a.name} aria-label={a.name} onClick={() => setSettings({ accent: a.color })} style={{ width: 34, height: 34, borderRadius: 17, background: a.color || '#86e8b8', border: s.accent === a.color ? '3px solid #fff' : '2px solid #3a3f47' }} />)}
        </div>
        {row('Compact lists', 'Less space between rows', <input type="checkbox" checked={s.compact} onChange={(e) => setSettings({ compact: e.target.checked })} />)}
        {row('Show paise', `Amounts as ${fmtINR(1234.5)} instead of rounding (INR)`, <input type="checkbox" checked={s.decimals} onChange={(e) => setSettings({ decimals: e.target.checked })} />)}
      </div>
      <div className="card">
        <div className="card-title">Behaviour</div>
        {row('Open on', 'The screen the app starts on', <select className="btn-small" value={s.startTab} onChange={(e) => setSettings({ startTab: e.target.value as StartTab })}>{tabs.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>)}
        {row('Month starts on day', 'For salary cycles. Home, analysis and history use this month. Budgets stay by calendar month', <select className="btn-small" value={s.monthStart} onChange={(e) => setSettings({ monthStart: Number(e.target.value) })}>{Array.from({ length: 28 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}</select>)}
        {row('Ledger rate is per', 'Default for a new loan', <select className="btn-small" value={s.loanRate} onChange={(e) => setSettings({ loanRate: e.target.value as any })}><option value="month">Month</option><option value="year">Year</option></select>)}
        {row('Ledger interest', 'Default for a new loan', <select className="btn-small" value={s.loanCompound ? 'c' : 's'} onChange={(e) => setSettings({ loanCompound: e.target.value === 'c' })}><option value="s">Simple</option><option value="c">Compound monthly</option></select>)}
        {row('Check Gmail every', 'While the app is open, and in the background on the phone (the phone may run it a little later to save battery)', <select className="btn-small" value={s.mailEvery} onChange={(e) => setSettings({ mailEvery: Number(e.target.value) })}><option value={15}>15 min</option><option value={30}>30 min</option><option value={60}>1 hour</option><option value={180}>3 hours</option><option value={0}>Manual only</option></select>)}
      </div>
      <div className="card">
        <div className="card-title">More controls</div>
        {[['Currency & converter', 'currency'], ['App lock (PIN / fingerprint)', 'lock'], ['Auto-categorise rules', 'rules'], ['Recurring & subscriptions', 'recurring'], ['Export data', 'export'], ['Backup & restore', 'backup']].map(([l, k]) => <button key={k} className="menu-item" onClick={() => go(k)}>{l} ›</button>)}
      </div>
    </div>
  );
}
