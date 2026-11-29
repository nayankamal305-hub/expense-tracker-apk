import { useState } from 'react';
import { googleLogin, signUp, finishSignUp, passwordLogin, resendVerify, forgotPassword, Profile } from './auth';

export default function Login({ done }: { done: (p: Profile) => void }) {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [pw, setPw] = useState('');
  const [tok, setTok] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const run = async (fn: () => Promise<void>) => { setBusy(true); setMsg(''); try { await fn(); } catch (e: any) { setMsg(String(e?.message || e).slice(0, 200)); } setBusy(false); };
  return (
    <div className="screen" style={{ paddingTop: 48 }}>
      <div style={{ textAlign: 'center', fontSize: 44 }}>💸</div>
      <div className="greet" style={{ textAlign: 'center' }}>Expense Tracker</div>
      <div className="sub" style={{ textAlign: 'center', marginBottom: 16 }}>Sign in to continue. Your data stays on this phone.</div>
      {tok ? (
        <div className="card">
          <div className="card-title">Check your email</div>
          <div className="sub">We sent a verification link to <b>{email}</b>. Open it, tap the link, then come back and tap the button below. Check Spam if you cannot find it.</div>
          <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy} onClick={() => run(async () => { done(await finishSignUp(tok, name)); })}>I verified my email</button>
          <button className="btn-small" style={{ marginTop: 8 }} disabled={busy} onClick={() => run(async () => { await resendVerify(tok); setMsg('Sent again.'); })}>Send the email again</button>
        </div>
      ) : (
        <>
          <button className="btn-primary" style={{ width: '100%' }} disabled={busy} onClick={() => run(async () => { done(await googleLogin()); })}>Continue with Google</button>
          <div className="sub" style={{ textAlign: 'center', margin: '14px 0' }}>or use email</div>
          <div className="card">
            {mode === 'up' && <input className="input" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />}
            <input className="input" type="email" placeholder="Email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <input className="input" type="password" placeholder={mode === 'up' ? 'Choose a password (6+ characters)' : 'Password'} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} value={pw} onChange={(e) => setPw(e.target.value)} />
            <button className="btn-primary" style={{ marginTop: 8 }} disabled={busy || !email || pw.length < 6 || (mode === 'up' && !name.trim())} onClick={() => run(async () => {
              if (mode === 'up') { setTok(await signUp(name.trim(), email.trim(), pw)); return; }
              const r = await passwordLogin(email.trim(), pw);
              if ('needVerify' in r) { setTok(r.needVerify); setMsg('Verify your email first. We sent the link again.'); } else done(r);
            })}>{busy ? 'Please wait…' : mode === 'up' ? 'Create account' : 'Sign in'}</button>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10 }}>
              <button className="btn-small" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg(''); }}>{mode === 'in' ? 'New here? Create account' : 'Have an account? Sign in'}</button>
              {mode === 'in' && <button className="btn-small" disabled={busy || !email} onClick={() => run(async () => { await forgotPassword(email.trim()); setMsg('Password reset link sent to your email.'); })}>Forgot password</button>}
            </div>
          </div>
        </>
      )}
      {msg && <div className="notice" style={{ marginTop: 10 }}>{msg}</div>}
    </div>
  );
}
