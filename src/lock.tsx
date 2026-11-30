import { useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { BiometricAuth } from '@aparajita/capacitor-biometric-auth';

/* App lock: optional PIN (4 to 6 digits) and optional fingerprint. Stored on this phone only, never in the data or in backups.
   It only hides the screen. It never touches or encrypts the data, and "Forgot PIN" removes the lock without losing anything. */
const LK = 'et_lock_v1';
interface Lock { salt: string; hash: string; bio: boolean }
const RELOCK_MS = 20000;

export function getLock(): Lock | null { try { const r = JSON.parse(localStorage.getItem(LK) || 'null'); return r && r.hash ? r : null; } catch { return null; } }
function putLock(l: Lock | null) { try { if (l) localStorage.setItem(LK, JSON.stringify(l)); else localStorage.removeItem(LK); } catch { /* ignore */ } }
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export async function hashPin(pin: string, salt: string): Promise<string> {
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256));
  } catch { let h = 5381; for (const c of salt + pin) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return 'x' + h; }
}
const newSalt = () => hex(crypto.getRandomValues(new Uint8Array(12)).buffer);
export async function setPin(pin: string, bio: boolean) { const salt = newSalt(); putLock({ salt, hash: await hashPin(pin, salt), bio }); window.dispatchEvent(new Event('et-lock-changed')); }
export function removeLock() { putLock(null); window.dispatchEvent(new Event('et-lock-changed')); }
export async function checkPin(pin: string): Promise<boolean> { const l = getLock(); return !!l && (await hashPin(pin, l.salt)) === l.hash; }
export async function bioAvailable(): Promise<boolean> { try { return !!(await BiometricAuth.checkBiometry()).isAvailable; } catch { return false; } }
async function bioAsk(): Promise<boolean> { try { await BiometricAuth.authenticate({ reason: 'Unlock Expense Tracker', cancelTitle: 'Use PIN', allowDeviceCredential: false }); return true; } catch { return false; } }

export function LockGate({ children }: { children: React.ReactNode }) {
  const [locked, setLocked] = useState<boolean>(() => !!getLock());
  const hidden = useRef<number>(0);
  useEffect(() => {
    const away = () => { if (getLock() && !hidden.current) hidden.current = Date.now(); };
    const back = () => { const t = hidden.current; hidden.current = 0; if (t && getLock() && Date.now() - t > RELOCK_MS) setLocked(true); };
    const vis = () => (document.visibilityState === 'hidden' ? away() : back());
    document.addEventListener('visibilitychange', vis);
    let h: any;
    CapApp.addListener('appStateChange', (s) => (s.isActive ? back() : away())).then((x) => { h = x; }).catch(() => {});
    const chg = () => { if (!getLock()) setLocked(false); };
    window.addEventListener('et-lock-changed', chg);
    return () => { document.removeEventListener('visibilitychange', vis); window.removeEventListener('et-lock-changed', chg); try { h?.remove(); } catch { /* ignore */ } };
  }, []);
  return (<>{children}{locked && getLock() && <LockScreen done={() => setLocked(false)} />}</>);
}

function LockScreen({ done }: { done: () => void }) {
  const [pin, setPin2] = useState('');
  const [bad, setBad] = useState(0);
  const [forgot, setForgot] = useState(false);
  const [em, setEm] = useState('');
  const [msg, setMsg] = useState('');
  const lk = getLock()!;
  async function tryBio() { if (lk.bio && (await bioAsk())) done(); }
  useEffect(() => { tryBio(); /* eslint-disable-next-line */ }, []);
  async function submit(p: string) {
    if (await checkPin(p)) { done(); return; }
    if (p.length >= 4) { setBad((b) => b + 1); setPin2(''); setMsg('Wrong PIN'); }
  }
  function press(d: string) {
    if (pin.length >= 6) return;
    const p = pin + d; setPin2(p); setMsg('');
    if (p.length >= 4) checkPin(p).then((ok) => { if (ok) done(); });
  }
  let profEmail = ''; try { profEmail = String(JSON.parse(localStorage.getItem('et_profile') || '{}').email || '').toLowerCase(); } catch { /* ignore */ }
  const reset = () => { if ((profEmail && em.trim().toLowerCase() === profEmail) || em.trim() === 'RESET') { removeLock(); done(); } else setMsg('That did not match'); };
  return (
    <div className="lock-screen" role="dialog" aria-label="App locked">
      <div style={{ fontSize: 44 }}>🔒</div>
      <div className="lock-title">Enter PIN</div>
      <div className="lock-dots">{Array.from({ length: Math.max(4, pin.length) }).map((_, i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
      <div className="lock-msg">{msg || ' '}</div>
      <div className="lock-pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)}>{d}</button>)}
        <button onClick={() => { setPin2(pin.slice(0, -1)); setMsg(''); }} aria-label="Delete">⌫</button>
        <button onClick={() => press('0')}>0</button>
        <button onClick={() => submit(pin)} aria-label="Unlock">OK</button>
      </div>
      {lk.bio && <button className="lock-link" onClick={tryBio}>Use fingerprint</button>}
      {bad >= 2 && !forgot && <button className="lock-link" onClick={() => setForgot(true)}>Forgot PIN?</button>}
      {forgot && (
        <div className="lock-forgot">
          <div className="sub">Your data is safe. Type the email you signed in with{profEmail ? '' : ' (or the word RESET)'} to remove the lock.</div>
          <input className="input" value={em} onChange={(e) => setEm(e.target.value)} placeholder={profEmail ? 'your email' : 'RESET'} autoCapitalize="off" />
          <button className="btn-primary" onClick={reset}>Remove lock</button>
        </div>
      )}
    </div>
  );
}

export function LockSettings({ back }: { back: () => void }) {
  const [lk, setLk] = useState<Lock | null>(getLock());
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [cur, setCur] = useState('');
  const [msg, setMsg] = useState('');
  const [bioOk, setBioOk] = useState(false);
  useEffect(() => { bioAvailable().then(setBioOk); }, []);
  const refresh = () => setLk(getLock());
  async function turnOn() {
    if (!/^\d{4,6}$/.test(a)) { setMsg('PIN must be 4 to 6 digits.'); return; }
    if (a !== b) { setMsg('The two PINs are different.'); return; }
    if (lk && !(await checkPin(cur))) { setMsg('Current PIN is wrong.'); return; }
    await setPin(a, lk?.bio || false); refresh(); setA(''); setB(''); setCur(''); setMsg(lk ? 'PIN changed.' : 'App lock is ON. It asks for the PIN when you open the app after leaving it.');
  }
  async function turnOff() { if (!(await checkPin(cur))) { setMsg('Enter your current PIN to turn it off.'); return; } removeLock(); refresh(); setCur(''); setMsg('App lock is OFF.'); }
  async function toggleBio() {
    if (!lk) return;
    if (!lk.bio) { if (!(await bioAsk())) { setMsg('Fingerprint did not work. Nothing changed.'); return; } }
    putLock({ ...lk, bio: !lk.bio }); refresh();
  }
  return (
    <div className="screen">
      <div className="top-row"><button className="back" onClick={back}>‹ Back</button></div>
      <div className="greet">App lock</div>
      <div className="card">
        <div className="sub">{lk ? 'App lock is ON.' : 'App lock is OFF.'} The lock only hides the app; your data is not changed. If you forget the PIN, "Forgot PIN" on the lock screen removes the lock and keeps all data.</div>
        {lk && <input className="input" type="password" inputMode="numeric" maxLength={6} placeholder="Current PIN" value={cur} onChange={(e) => setCur(e.target.value.replace(/\D/g, ''))} />}
        <input className="input" type="password" inputMode="numeric" maxLength={6} placeholder={lk ? 'New PIN (4 to 6 digits)' : 'Choose a PIN (4 to 6 digits)'} value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} />
        <input className="input" type="password" inputMode="numeric" maxLength={6} placeholder="Repeat PIN" value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ''))} />
        <button className="btn-primary" onClick={turnOn}>{lk ? 'Change PIN' : 'Turn on app lock'}</button>
        {lk && <button className="btn-small" onClick={turnOff}>Turn off lock</button>}
        {lk && bioOk && <button className="btn-small" style={{ marginLeft: 8 }} onClick={toggleBio}>{lk.bio ? 'Fingerprint: ON (tap to turn off)' : 'Use fingerprint too'}</button>}
        {lk && !bioOk && <div className="sub" style={{ marginTop: 8 }}>Fingerprint is not set up on this phone, so only the PIN is used.</div>}
        {msg && <div className="sub" style={{ marginTop: 8 }}>{msg}</div>}
      </div>
    </div>
  );
}
