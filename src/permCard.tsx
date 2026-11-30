import { useEffect, useState } from 'react';
import { reconnectList, reconnectAccount } from './google';
import { SmsInbox, isNative, smsPermission, askSmsPermission, notifAccess } from './autosync';

/** Shown on Home when automatic reading is not fully switched on: tells exactly what is missing and opens the right settings page. */
export function PermCard() {
  const [perm, setPerm] = useState('granted');
  const [notif, setNotif] = useState(true);
  const [batt, setBatt] = useState(true);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(true);

  async function refresh() {
    if (!isNative()) return;
    setPerm(await smsPermission());
    setNotif(await notifAccess());
    try { setBatt(!!(await SmsInbox.batteryStatus()).unrestricted); } catch { setBatt(true); }
  }
  useEffect(() => {
    if (!isNative()) return;
    let alive = true;
    (async () => {
      await refresh();
      // first open: ask for SMS access straight away (once per launch while it is missing)
      if (alive && (await smsPermission()) === 'prompt') { await askSmsPermission(); await refresh(); window.dispatchEvent(new Event('et-sync-now')); }
    })();
    const vis = () => { if (document.visibilityState === 'visible') refresh().then(() => window.dispatchEvent(new Event('et-sync-now'))); };
    document.addEventListener('visibilitychange', vis);
    return () => { alive = false; document.removeEventListener('visibilitychange', vis); };
  }, []);

  if (!isNative() || !open || (perm === 'granted' && notif && batt)) return null;

  async function allowSms() {
    const r = await askSmsPermission();
    await refresh();
    if (r !== 'granted') setMsg('Android did not show the permission box. Open App settings, then Permissions, then SMS, then Allow. If SMS is greyed out: tap the three dots (top right) and choose "Allow restricted settings", then come back.');
    else window.dispatchEvent(new Event('et-sync-now'));
  }

  return (
    <div className="card" style={{ border: '1px solid var(--accent)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <div className="card-title">Turn on automatic reading</div>
        <button className="link-danger" onClick={() => setOpen(false)}>Hide</button>
      </div>
      <div className="sub">To add your bank SMS and emails by themselves, these need to be on:</div>
      {perm !== 'granted' && (
        <div style={{ marginTop: 8 }}>
          <div className="sub"><b>SMS access: OFF.</b> Without it, bank SMS cannot be read.</div>
          <button className="btn-primary" style={{ marginTop: 6 }} onClick={allowSms}>Allow SMS access</button>
          <button className="btn-small btn-wide" onClick={() => SmsInbox.openAppSettings()}>Open App settings</button>
        </div>
      )}
      {!notif && (
        <div style={{ marginTop: 8 }}>
          <div className="sub"><b>Notification access: OFF.</b> Needed for bank emails and UPI app alerts.</div>
          <button className="btn-primary" style={{ marginTop: 6 }} onClick={() => SmsInbox.openNotifSettings()}>Turn on notification access</button>
        </div>
      )}
      {!batt && (
        <div style={{ marginTop: 8 }}>
          <div className="sub"><b>Battery: restricted.</b> Samsung can stop the app in the background. Choose "Unrestricted" / "Don't optimise" for Expense Tracker.</div>
          <button className="btn-small btn-wide" onClick={() => SmsInbox.openBatterySettings()}>Open battery settings</button>
        </div>
      )}
      {msg && <div className="sub" style={{ marginTop: 8 }}>{msg}</div>}
    </div>
  );
}

/** Gmail sign-in expired and could not be renewed silently: one clear Reconnect button (and Google's chooser opens by itself, at most every 12 hours). */
export function ReconnectCard() {
  const [need, setNeed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function check() { setNeed(await reconnectList()); }
  async function go() {
    setBusy(true); setMsg('');
    try { const e = await reconnectAccount(); setMsg(`Reconnected ${e}.`); window.dispatchEvent(new Event('et-gmail-now')); } catch (e: any) { setMsg(`Google said: ${String(e?.message || e).slice(0, 120)}`); }
    setBusy(false); check();
  }
  useEffect(() => {
    if (!isNative()) return;
    check();
    const t = setInterval(check, 5000);
    const auto = setTimeout(async () => {
      const l = await reconnectList();
      const last = Number(localStorage.getItem('et_reconnect_prompt') || 0);
      if (l.length && Date.now() - last > 12 * 3600 * 1000) { localStorage.setItem('et_reconnect_prompt', String(Date.now())); go(); }
    }, 6000);
    return () => { clearInterval(t); clearTimeout(auto); };
    // eslint-disable-next-line
  }, []);
  if (!isNative() || (need.length === 0 && !msg)) return null;
  return (
    <div className="card" style={{ border: '1px solid var(--accent)' }}>
      <div className="card-title">Gmail needs to reconnect</div>
      {need.length > 0 && <div className="sub">Google ended the sign-in for {need.join(' and ')}. Bank emails are not being read until you reconnect. Tap the button and pick the account{need.length > 1 ? 's (one at a time)' : ''}.</div>}
      {need.length > 0 && <button className="btn-primary" style={{ marginTop: 8 }} disabled={busy} onClick={go}>{busy ? 'Opening Google…' : 'Reconnect Gmail'}</button>}
      {msg && <div className="sub" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  );
}
