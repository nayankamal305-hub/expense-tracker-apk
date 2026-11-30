import { useEffect, useMemo, useState } from 'react';
import { CURRENCIES, Rates, cachedRates, convert, curInfo, getCurrency, loadRates, setCurrency } from './currency';

const PAIRS: [string, string][] = [['USD', 'INR'], ['INR', 'USD'], ['INR', 'EUR'], ['INR', 'CNY'], ['INR', 'AED'], ['EUR', 'INR'], ['GBP', 'INR'], ['INR', 'JPY']];

function fmtNum(x: number): string {
  const d = Math.abs(x) >= 1000 ? 2 : Math.abs(x) >= 1 ? 4 : 6;
  return x.toLocaleString('en-US', { maximumFractionDigits: d });
}
function ago(t: number): string {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}

export function CurrencyScreen({ back }: { back: () => void }) {
  const [cur, setCur] = useState(getCurrency());
  const [rates, setRates] = useState<Rates>(cachedRates());
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('1');
  const [from, setFrom] = useState('USD');
  const [to, setTo] = useState('INR');
  const refresh = async (force: boolean) => { setBusy(true); setRates(await loadRates(force)); setBusy(false); };
  useEffect(() => { refresh(false); }, []);
  const codes = useMemo(() => {
    const known = CURRENCIES.map((c) => c.code);
    const extra = Object.keys(rates.rates).filter((k) => !known.includes(k)).sort();
    return [...known, ...extra];
  }, [rates]);
  const label = (c: string) => { const i = CURRENCIES.find((x) => x.code === c); return i ? `${c} · ${i.name}` : c; };
  const n = parseFloat(amount.replace(/[^\d.]/g, ''));
  const out = isNaN(n) ? null : convert(n, from, to, rates);
  const one = convert(1, from, to, rates);
  const status = rates.src === 'live' ? `Live rate, updated ${ago(rates.t)}` : rates.src === 'cached' ? `Saved rates from ${ago(rates.t)}${rates.note ? ' (offline)' : ''}` : (rates.note || 'Built-in rates');
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Currency</div>

      <div className="card">
        <div className="card-title">App currency</div>
        <div className="sub">Amounts across the app are shown in this currency. Switching changes the symbol and format only. Your saved numbers are not converted.</div>
        <select className="input" style={{ marginTop: 8 }} value={cur} onChange={(e) => { setCurrency(e.target.value); setCur(e.target.value); }}>
          {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.sym} {c.code} · {c.name}</option>)}
        </select>
        <div className="sub" style={{ marginTop: 6 }}>Now: <b>{curInfo(cur).sym} {cur}</b></div>
      </div>

      <div className="card">
        <div className="card-title">Currency converter</div>
        <input className="input big-amount" inputMode="decimal" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8 }}>
          <select className="input" style={{ flex: 1 }} value={from} onChange={(e) => setFrom(e.target.value)}>{codes.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select>
          <button className="btn-small" onClick={() => { setFrom(to); setTo(from); }} aria-label="Swap">⇄</button>
          <select className="input" style={{ flex: 1 }} value={to} onChange={(e) => setTo(e.target.value)}>{codes.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select>
        </div>
        <div className="conv-out">{out === null ? '—' : `${fmtNum(out)} ${to}`}</div>
        {one !== null && <div className="sub">1 {from} = {fmtNum(one)} {to}</div>}
        <div className="sub" style={{ marginTop: 4 }}>{busy ? 'Updating rates…' : status}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
          {PAIRS.map(([a, b]) => <button key={a + b} className="chip" style={from === a && to === b ? { background: 'var(--accent)', color: 'var(--onaccent)' } : undefined} onClick={() => { setFrom(a); setTo(b); }}>{a} → {b}</button>)}
        </div>
        <button className="btn-small" style={{ marginTop: 10 }} onClick={() => refresh(true)} disabled={busy}>{busy ? '…' : '↻ Refresh rates'}</button>
        <div className="sub" style={{ marginTop: 8 }}>Rates: open.er-api.com, free, no key (backup: currency-api on jsDelivr). Market mid-rates, not what a bank or card will charge. They refresh when you open this screen, at most once an hour, and the last rates are kept for offline use.</div>
      </div>
    </div>
  );
}
